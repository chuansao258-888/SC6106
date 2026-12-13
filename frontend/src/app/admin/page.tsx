"use client";

// FR-14 operator console: participants verify and pick their own roles; the
// admin only suspends / reactivates wallets and pauses activity. Profiles
// come from the API, the authoritative role/active/pause flags from the
// chain; every write is one signed sequence through useTx.

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useReadContracts } from "wagmi";

import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL, RoleGate } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { useTx, type TxStep } from "@/hooks/useTx";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { participantRegistryAbi, invoiceRegistryAbi, financingPoolAbi } from "@/lib/abi";
import { messageFor } from "@/lib/errors";
import { listParticipants } from "@/lib/endpoints";
import { fmtDate, shortAddr } from "@/lib/format";
import { ROLE_ENUM } from "@/lib/types";
import { pollUntil } from "@/lib/terms";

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

  const busy = tx.active || !addrs;

  // the badge reads the on-chain flag first, so it has to be refreshed with the list
  const refreshParticipants = () => {
    void queryClient.invalidateQueries({ queryKey: ["participants"] });
    void activeQ.refetch();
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
        kicker="Operator console"
        title="Participants"
        desc="Participants verify their identity and choose their own roles from the Account page. Here you suspend or reactivate wallets and pause activity while keeping repayments open."
      />

      <section className="mb-10 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-gborder bg-gsurface p-5">
        <div>
          <h2 className="text-base">Emergency pause</h2>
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
              ? `Switch MetaMask to ${targetChain.name} first`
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

      <section>
        <h2 className="mb-3 text-base">Register ({rows.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-gborder bg-gsurface">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-gborder text-left text-[13px] text-gtext2">
                <th className="px-4 py-3 font-medium">Participant</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">UEN</th>
                <th className="px-4 py-3 font-medium">Since</th>
                {/* inset by the pill's px-3 and the button's px-4 so header and cell text line up */}
                <th className="py-3 pl-7 pr-4 font-medium">Status</th>
                <th className="py-3 pl-4 pr-8 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, idx) => {
                const chain = onChainActive(idx);
                const active = chain ?? p.active;
                return (
                  <tr key={`${p.address.toLowerCase()}:${p.role}`} className="border-b border-gborder last:border-0 hover:bg-galt/60">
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
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-3 py-1 text-xs font-medium ${active ? "bg-gsuccess/10 text-gsuccess" : "bg-gerror/10 text-gerror"}`}>
                        {active ? "Active" : "Suspended"}
                      </span>
                      {chain !== null && chain !== p.active && (
                        <span className="ml-2 text-[11px] text-gneutral" title="New activity can take up to 30 seconds to appear.">
                          updating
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
                              ? "A suspended wallet cannot register, confirm, list or fund"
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
                    No participants yet. Wallets verify an identity and add roles themselves from the Account page.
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
