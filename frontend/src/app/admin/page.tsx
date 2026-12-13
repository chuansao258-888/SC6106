"use client";

// FR-02/FR-03/FR-14 operator console: profiles come from the API, the
// authoritative role/active/pause flags from the chain; every write is one
// signed sequence through useTx.

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddress } from "viem";
import type { Address } from "viem";
import { useAccount, useReadContracts } from "wagmi";

import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL, RoleGate } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { Field, inputCls } from "@/components/ui/Field";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { useTx, type TxStep } from "@/hooks/useTx";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { participantRegistryAbi, invoiceRegistryAbi, financingPoolAbi } from "@/lib/abi";
import { messageFor, type MessagePair } from "@/lib/errors";
import { createParticipant, listParticipants } from "@/lib/endpoints";
import { fmtDate, shortAddr } from "@/lib/format";
import { ROLE_ENUM, type ParticipantRole } from "@/lib/types";
import { pollUntil } from "@/lib/terms";

const UEN_INPUT = /^\d{8}[A-Z]$/;

interface OnboardDraft {
  name: string;
  role: ParticipantRole;
  uen: string;
  address: string;
}

const emptyDraft: OnboardDraft = { name: "", role: "supplier", uen: "", address: "" };

export default function AdminPage() {
  return (
    <RoleGate role="admin" label="Admin dashboard">
      <AdminWorkspace />
    </RoleGate>
  );
}

function AdminWorkspace() {
  const queryClient = useQueryClient();
  const addrs = useMemo(() => addressesSafe(), []);
  const tx = useTx();
  const { address, chainId } = useAccount();
  const onTarget = chainId === targetChain.id;

  const participantsQ = useQuery({ queryKey: ["participants"], queryFn: listParticipants });
  const rows = participantsQ.data ?? [];

  // FR-14: both registries pause independently; the switch shows each state.
  const pausedQ = useReadContracts({
    contracts: addrs
      ? [
          { address: addrs.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "paused" },
          { address: addrs.FinancingPool, abi: financingPoolAbi, functionName: "paused" },
        ]
      : [],
    query: { enabled: !!addrs && onTarget && !!address, refetchInterval: 30_000 },
  });
  const [irPaused, fpPaused] = useMemo<[boolean | null, boolean | null]>(() => {
    const d = pausedQ.data;
    if (!d) return [null, null];
    return d.map((r) => (r.status === "success" ? Boolean(r.result) : null)) as [boolean | null, boolean | null];
  }, [pausedQ.data]);

  // The on-chain flag is authoritative (chain is truth, the API is a projection).
  const activeQ = useReadContracts({
    contracts:
      addrs && rows.length > 0
        ? rows.map((p) => ({
            address: addrs.ParticipantRegistry,
            abi: participantRegistryAbi,
            functionName: "isActive" as const,
            args: [p.address, ROLE_ENUM[p.role]] as const,
          }))
        : [],
    query: { enabled: !!addrs && onTarget && rows.length > 0 },
  });
  const onChainActive = (i: number): boolean | null => {
    const r = activeQ.data?.[i];
    return r && r.status === "success" ? Boolean(r.result) : null;
  };

  const [draft, setDraft] = useState<OnboardDraft>(emptyDraft);
  const [formError, setFormError] = useState<MessagePair | null>(null);
  const busy = tx.active || !addrs;

  // the badge reads the on-chain flag first, so it has to be refreshed with the list
  const refreshParticipants = () => {
    void queryClient.invalidateQueries({ queryKey: ["participants"] });
    void activeQ.refetch();
  };

  const onboard = async () => {
    if (!addrs) return;
    if (!draft.name.trim()) return setFormError({ title: "Name is required", detail: "It labels the register row; only the UEN hash goes on chain (SR-05)." });
    if (!UEN_INPUT.test(draft.uen)) return setFormError({ title: "UEN must be 8 digits + a letter", detail: "Format: 201523411K." });
    if (!isAddress(draft.address.trim())) return setFormError({ title: "Wallet address is not valid", detail: "Paste the participant's 0x address." });
    setFormError(null);

    const addr = draft.address.trim() as Address;
    let profile;
    try {
      profile = await createParticipant({
        address: addr,
        role: draft.role,
        uen: draft.uen,
        name: draft.name.trim(),
      });
    } catch (e) {
      // 409 duplicate UEN+role lands here with the code-mapped wording (API-04).
      setFormError(messageFor(e));
      refreshParticipants();
      return;
    }
    const ok = await tx.run(
      [
        {
          label: "Onboard on chain",
          to: addrs.ParticipantRegistry,
          abi: participantRegistryAbi,
          functionName: "onboard",
          args: [addr, ROLE_ENUM[draft.role], profile.uenHash],
        },
      ],
      {
        waitIndexed: () =>
          pollUntil(async () => {
            const list = await listParticipants();
            const row = list.find((p) => p.address.toLowerCase() === addr.toLowerCase());
            return row !== undefined && row.active;
          }),
      },
    );
    refreshParticipants();
    if (ok) setDraft(emptyDraft);
  };

  const setActive = async (p: (typeof rows)[number], active: boolean) => {
    if (!addrs) return;
    const ok = await tx.run(
      [
        {
          label: `${active ? "Reactivate" : "Suspend"} ${p.name}`,
          to: addrs.ParticipantRegistry,
          abi: participantRegistryAbi,
          functionName: "setActive",
          args: [p.address, active],
        },
      ],
      {
        waitIndexed: () =>
          pollUntil(async () => {
            const list = await listParticipants();
            const row = list.find((x) => x.address.toLowerCase() === p.address.toLowerCase());
            return row !== undefined && row.active === active;
          }),
      },
    );
    if (ok) refreshParticipants();
  };

  // Only send the transactions the current state actually needs: OZ Pausable
  // reverts EnforcedPause/ExpectedPause on a repeat. Pausing wins when any
  // registry is still live (X6 intent), unpausing only when both are paused.
  const togglePause = async () => {
    if (!addrs) return;
    const anyLive = irPaused === false || fpPaused === false;
    const steps: TxStep[] = [];
    if (anyLive) {
      if (irPaused === false)
        steps.push({ label: "Pause InvoiceRegistry", to: addrs.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "pause", args: [] });
      if (fpPaused === false)
        steps.push({ label: "Pause FinancingPool", to: addrs.FinancingPool, abi: financingPoolAbi, functionName: "pause", args: [] });
    } else {
      if (irPaused === true)
        steps.push({ label: "Unpause InvoiceRegistry", to: addrs.InvoiceRegistry, abi: invoiceRegistryAbi, functionName: "unpause", args: [] });
      if (fpPaused === true)
        steps.push({ label: "Unpause FinancingPool", to: addrs.FinancingPool, abi: financingPoolAbi, functionName: "unpause", args: [] });
    }
    if (steps.length === 0) return;
    const wantPause = anyLive;
    await tx.run(steps, {
      waitIndexed: () =>
        pollUntil(async () => {
          const r = await pausedQ.refetch();
          return !!r.data && r.data.every((x) => x.status === "success" && x.result === wantPause);
        }),
    });
  };

  const readingPause = irPaused === null || fpPaused === null;
  const bothPaused = irPaused === true && fpPaused === true;

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="FR-16 · operator console"
        title="Participants"
        desc="Who may register, confirm and finance — and the emergency switch that stops the registry while repayment stays open (X6)."
      />

      <section className="mb-10 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-gborder bg-gsurface p-5">
        <div>
          <h2 className="text-base">Emergency pause · FR-14</h2>
          <p className="mt-1 max-w-prose text-[13px] text-gtext2">
            Pausing closes register, list and fund on both registries. Repayment stays open so buyers are
            never forced into default.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
            <PauseFlag label="InvoiceRegistry" paused={irPaused} />
            <PauseFlag label="FinancingPool" paused={fpPaused} />
          </div>
        </div>
        <Btn
          tone={readingPause || !bothPaused ? "danger" : "solid"}
          disabled={busy || readingPause || !onTarget}
          title={
            !onTarget
              ? `Switch MetaMask to ${targetChain.name} first (UR-04)`
              : readingPause
                ? "Reading the current pause state from the chain…"
                : bothPaused
                  ? "Resume both registries"
                  : "Pause whichever registries are still live (up to two transactions)"
          }
          onClick={() => void togglePause()}
        >
          {bothPaused ? "Unpause registry" : "Pause registry"}
        </Btn>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-base">Onboard participant · FR-02</h2>
        <form
          className="rounded-xl border border-gborder bg-gsurface p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void onboard();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name" htmlFor="p-name">
              <input id="p-name" required className={inputCls} placeholder="Marina Bay Construction" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label="Role" htmlFor="p-role">
              <select id="p-role" className={inputCls} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as ParticipantRole })}>
                <option value="supplier">Supplier</option>
                <option value="buyer">Buyer</option>
                <option value="financier">Financier</option>
              </select>
            </Field>
            <Field label="UEN" htmlFor="p-uen" hint="8 digits + letter, e.g. 201523411K">
              <input id="p-uen" required pattern="[0-9]{8}[A-Z]" className={`${inputCls} font-mono`} value={draft.uen} onChange={(e) => setDraft({ ...draft, uen: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Wallet address" htmlFor="p-addr">
              <input id="p-addr" required className={`${inputCls} font-mono`} placeholder="0x…" value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} />
            </Field>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-gborder pt-4">
            <span className="text-xs text-gneutral">
              The profile is stored off-chain first; only the UEN hash reaches the contract (SR-05, SR-10).
            </span>
            <Btn type="submit" disabled={busy || !onTarget}>
              Add &amp; sign
            </Btn>
          </div>
          {formError && (
            <div className="mt-4">
              <MessageBlock msg={formError} />
            </div>
          )}
        </form>
      </section>

      <section>
        <h2 className="mb-3 text-base">Register ({rows.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-gborder bg-gsurface">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-gborder text-left text-[13px] text-gtext2">
                <th className="px-4 py-3 font-medium">Participant</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-mono font-medium">UEN</th>
                <th className="px-4 py-3 font-medium">Since</th>
                <th className="px-4 py-3 text-right font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, idx) => {
                const chain = onChainActive(idx);
                const active = chain ?? p.active;
                return (
                  <tr key={p.address.toLowerCase()} className="border-b border-gborder last:border-0 hover:bg-galt/60">
                    <td className="px-4 py-3">
                      <p className="font-medium">{p.name}</p>
                      <p className="font-mono text-[11px] text-gneutral" title={p.address}>
                        {shortAddr(p.address)} · {p.uenHash.slice(0, 10)}…
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[13px] capitalize">{p.role}</td>
                    <td className="px-4 py-3 font-mono text-[13px]">{p.uen}</td>
                    <td className="px-4 py-3 text-[13px] text-gtext2" title={utcOf(p.createdAt)}>
                      {fmtDate(p.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className={`rounded-full px-3 py-1 text-xs font-medium ${active ? "bg-gsuccess/10 text-gsuccess" : "bg-gerror/10 text-gerror"}`}>
                        {active ? "Active" : "Suspended"}
                      </span>
                      {chain !== null && chain !== p.active && (
                        <span className="ml-2 text-[11px] text-gneutral" title="The indexer has not caught up with the chain yet (NFR-03)">
                          index stale
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Btn
                        tone={active ? "danger" : "outline"}
                        disabled={busy || !onTarget}
                        title={
                          !onTarget
                            ? `Switch MetaMask to ${targetChain.name} first`
                            : active
                              ? "A suspended wallet cannot register, confirm, list or fund (SR-01)"
                              : "Restore this wallet's role"
                        }
                        onClick={() => void setActive(p, !active)}
                      >
                        {active ? "Suspend" : "Reactivate"}
                      </Btn>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-sm text-gtext2">
                    No participants yet. Onboard the first one above — sign-in resolves a role only from this
                    register (FR-02).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {participantsQ.isError && (
          <div className="mt-4">
            <MessageBlock msg={messageFor(participantsQ.error)} />
          </div>
        )}
      </section>

      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Operator transaction"
          body="Approve the request in MetaMask."
          phase={tx.phase}
          hash={tx.hash}
          error={tx.error}
          finished={tx.finished}
          lagged={tx.lagged}
          steps={tx.steps}
          stepIndex={tx.stepIndex}
          onClose={tx.reset}
          onCancel={tx.reset}
        />
      )}
    </main>
  );
}

function utcOf(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function PauseFlag({ label, paused }: { label: string; paused: boolean | null }) {
  const cls =
    paused === null
      ? "bg-galt text-gneutral"
      : paused
        ? "bg-gerror/10 text-gerror"
        : "bg-gsuccess/10 text-gsuccess";
  const text = paused === null ? "reading…" : paused ? "paused" : "live";
  return (
    <span className={`inline-flex h-7 items-center rounded-full px-3 font-mono text-[11px] font-medium ${cls}`}>
      {label} · {text}
    </span>
  );
}
