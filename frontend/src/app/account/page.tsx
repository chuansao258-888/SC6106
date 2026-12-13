"use client";

// Self-service account page: prove an identity once (the backend verifier
// confirms it on chain), then add roles with one wallet transaction each.

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import type { Hex } from "viem";

import { ConnectWallet } from "@/components/ConnectWallet";
import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { Field, inputCls } from "@/components/ui/Field";
import { MetaPill } from "@/components/ui/MetaPill";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { useTx } from "@/hooks/useTx";
import { participantRegistryAbi } from "@/lib/abi";
import { addressesSafe, explorerTxUrl, targetChain } from "@/lib/contracts";
import { getMe, verifyIdentity } from "@/lib/endpoints";
import { messageFor, type MessagePair } from "@/lib/errors";
import { normalizeUenInput, roleChoices, type IdentityKind } from "@/lib/account";
import { parseVerifyRoles, type BusinessRole } from "@/lib/roles";
import { useSession } from "@/lib/session";
import { ROLE_ENUM, type MeProfile, type VerificationResult } from "@/lib/types";
import { useHydrated } from "@/lib/useHydrated";
import { pollState } from "@/lib/terms";

const ROLE_LABEL: Record<BusinessRole, string> = {
  supplier: "Supplier",
  buyer: "Buyer",
  financier: "Financier",
};

const ROLE_BLURB: Record<BusinessRole, string> = {
  supplier: "Issue invoices and send them to a buyer for confirmation.",
  buyer: "Confirm invoices and repay them on their due date.",
  financier: "Fund listed invoices from your wallet and earn the fee when the buyer repays.",
};

export default function AccountPage() {
  const hydrated = useHydrated();
  const { isConnected } = useAccount();
  const session = useSession();

  // wallet detection is client-only, like the role gates
  if (!hydrated) return <main className={PAGE_SHELL} />;

  if (!isConnected) {
    return (
      <main className={PAGE_SHELL}>
        <PageHead
          kicker="Account"
          title="Your account needs a wallet"
          desc="Connect and sign in with MetaMask to verify an identity and choose your roles."
        />
        <div className="flex flex-wrap items-center gap-3">
          <ConnectWallet />
        </div>
      </main>
    );
  }

  if (session.status !== "signedIn") {
    return (
      <main className={PAGE_SHELL}>
        <PageHead
          kicker="Account"
          title="Sign in to open your account"
          desc="Sign one message in MetaMask to prove the wallet is yours."
        />
        <div className="flex flex-wrap items-center gap-3">
          <Btn disabled={session.status === "signingIn"} onClick={() => void session.signIn()}>
            {session.status === "signingIn" ? "Confirm in MetaMask…" : "Sign in"}
          </Btn>
          {session.error && (
            <p className="text-xs text-gerror">
              {session.error.title} — {session.error.detail}
            </p>
          )}
        </div>
      </main>
    );
  }

  return <AccountWorkspace />;
}

function AccountWorkspace() {
  const session = useSession();
  const queryClient = useQueryClient();
  const addrs = useMemo(() => addressesSafe(), []);
  const { chainId } = useAccount();
  const onTarget = chainId === targetChain.id;
  const tx = useTx();

  const meQ = useQuery({ queryKey: ["me"], queryFn: getMe });
  const me = meQ.data;
  const held = parseVerifyRoles(me) ?? [];
  const busy = tx.active || !addrs;
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // kept so the confirmation survives the form being replaced by step 2
  const [justVerified, setJustVerified] = useState<VerificationResult | null>(null);

  const afterVerify = (res: VerificationResult) => {
    setJustVerified(res);
    setUpgradeOpen(false);
    void session.refresh();
    void queryClient.invalidateQueries({ queryKey: ["me"] });
    void queryClient.invalidateQueries({ queryKey: ["participants"] });
  };

  // After the wallet transaction mines, keep re-reading the profile (through a
  // refreshed token) until the new role shows up in the index.
  const addRole = async (role: BusinessRole) => {
    if (!addrs) return;
    const ok = await tx.run(
      [
        {
          label: `Add ${ROLE_LABEL[role]} role`,
          to: addrs.ParticipantRegistry,
          abi: participantRegistryAbi,
          functionName: "addRole",
          args: [ROLE_ENUM[role]],
        },
      ],
      {
        waitIndexed: pollState(
          async () => {
            await session.refresh();
            return getMe();
          },
          (m) => parseVerifyRoles(m)?.includes(role) ?? false,
        ),
      },
    );
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      void queryClient.invalidateQueries({ queryKey: ["participants"] });
    }
  };

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="Account"
        title="Your identity and roles"
        desc="Verify who you are once, then add the roles you want. Each role takes one confirmation in MetaMask; no operator approval is needed."
      />

      {meQ.isPending && <p className="text-sm text-gtext2">Reading your profile…</p>}
      {meQ.isError && <MessageBlock msg={messageFor(meQ.error)} />}

      {me && !me.verified && <VerifyForm onDone={afterVerify} />}

      {me?.verified && (
        <div className="space-y-8">
          {justVerified && (
            <MessageBlock
              tone="success"
              msg={{
                title: justVerified.kind === "company" ? "Company verified" : "Identity verified",
                detail: `You can add your roles below.${justVerified.uen ? ` The company UEN ${justVerified.uen} is on record.` : ""}`,
              }}
            />
          )}
          {/* an individual can prove a company identity later; the form reopens with Company picked */}
          <IdentityCard me={me} onUpgrade={() => setUpgradeOpen(true)} />
          <section>
            <h2 className="mb-3 text-base">Step 2 · Choose your roles</h2>
            <div className="overflow-hidden rounded-xl border border-gborder bg-gsurface">
              {roleChoices(me.profile?.kind ?? "individual", held).map(({ role, state }) => (
                <div
                  key={role}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-gborder px-5 py-3.5 last:border-0"
                >
                  <div>
                    <p className="text-sm font-medium">{ROLE_LABEL[role]}</p>
                    <p className="text-xs text-gtext2">{ROLE_BLURB[role]}</p>
                  </div>
                  {state === "held" && <MetaPill cls="bg-gsuccess/10 text-gsuccess">Added</MetaPill>}
                  {state === "available" && (
                    <Btn
                      disabled={busy || !onTarget}
                      title={
                        !onTarget
                          ? `Switch MetaMask to ${targetChain.name} first`
                          : `Adds ${ROLE_LABEL[role]} to this wallet`
                      }
                      onClick={() => void addRole(role)}
                    >
                      Add role
                    </Btn>
                  )}
                  {state === "needs_company" && (
                    <span className="text-xs text-gneutral">Needs a company identity</span>
                  )}
                </div>
              ))}
            </div>
          </section>
          {upgradeOpen && <VerifyForm forcedKind="company" onDone={afterVerify} />}
        </div>
      )}

      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Account transaction"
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

/** Shows the verified kind, name and UEN; individuals get the company upgrade path. */
function IdentityCard({ me, onUpgrade }: { me: MeProfile; onUpgrade: () => void }) {
  const profile = me.profile;
  const isCompany = profile?.kind === "company";
  return (
    <section className="rounded-xl border border-gborder bg-gsurface p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base">Verified identity</h2>
          <div className="mt-2 flex flex-wrap items-baseline gap-2.5">
            <MetaPill cls={isCompany ? "bg-gp-soft text-gp-hover" : "bg-galt text-gtext2"}>
              {isCompany ? "Company" : "Individual"}
            </MetaPill>
            {profile && <span className="text-sm font-medium">{profile.name}</span>}
            {isCompany && profile?.uen && (
              <span className="text-sm text-gtext2">
                UEN <span className="font-mono">{profile.uen}</span>
              </span>
            )}
          </div>
          <p className="mt-2 max-w-prose text-xs text-gneutral">
            A company UEN unlocks the supplier and buyer roles; any verified wallet can be a financier.
          </p>
        </div>
        {!isCompany && (
          <Btn tone="outline" onClick={onUpgrade} title="Needed for the supplier and buyer roles">
            Verify a company
          </Btn>
        )}
      </div>
    </section>
  );
}

function VerifyForm({
  forcedKind,
  onDone,
}: {
  forcedKind?: IdentityKind;
  onDone: (res: VerificationResult) => void;
}) {
  const [kind, setKind] = useState<IdentityKind>(forcedKind ?? "company");
  const [name, setName] = useState("");
  const [uen, setUen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessagePair | null>(null);
  const [result, setResult] = useState<{ uen: string; txHash: Hex } | null>(null);

  const submit = async () => {
    if (!name.trim()) return setError({ title: "Name is required", detail: "Enter the name this identity will be registered under." });
    // LB-01: accept exactly what the backend accepts; send the normalised value.
    const normalizedUen = kind === "company" ? normalizeUenInput(uen) : null;
    if (kind === "company" && !normalizedUen)
      return setError({
        title: "UEN format not recognised",
        detail: "Use 8 digits + a letter (53123456K), 9 digits + a letter (201523411K), or T/S/R + 2 digits + 2 letters + 4 digits + a letter (T09LL0001B).",
      });
    setError(null);
    setBusy(true);
    try {
      const res = await verifyIdentity({
        kind,
        name: name.trim(),
        ...(kind === "company" && normalizedUen ? { uen: normalizedUen } : {}),
      });
      setResult({ uen: res.uen, txHash: res.txHash });
      onDone(res);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mb-10">
      <h2 className="mb-3 text-base">{forcedKind ? "Add a company identity" : "Step 1 · Verify your identity"}</h2>
      <form
        className="max-w-2xl rounded-xl border border-gborder bg-gsurface p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!forcedKind && (
          <div className="mb-4 flex gap-2">
            {(["company", "individual"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`h-9 rounded-md px-4 text-sm font-medium transition-colors ${
                  kind === k ? "bg-gp text-white" : "border border-gborder text-gtext2 hover:bg-galt"
                }`}
              >
                {k === "company" ? "Company" : "Individual"}
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind === "company" ? "Company name" : "Full name"} htmlFor="v-name">
            <input
              id="v-name"
              required
              className={inputCls}
              placeholder={kind === "company" ? "Marina Bay Construction" : "Ada Lim"}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {kind === "company" && (
            <Field label="UEN" htmlFor="v-uen" hint="e.g. 53123456K or 201523411K">
              <input
                id="v-uen"
                required
                pattern="[0-9]{8,9}[A-Z]|[TSR][0-9]{2}[A-Z]{2}[0-9]{4}[A-Z]"
                className={`${inputCls} font-mono`}
                value={uen}
                onChange={(e) => setUen(e.target.value.toUpperCase())}
              />
            </Field>
          )}
        </div>
        <p className="mt-4 text-xs text-gneutral">
          An automatic check confirms this identity on chain. Name and UEN stay off-chain; only a hash of
          the UEN is recorded.
        </p>
        <div className="mt-5 flex items-center justify-end gap-3">
          {busy && <span className="text-sm text-gtext2">Checking your identity… this takes a moment.</span>}
          <Btn type="submit" disabled={busy}>
            {busy ? "Verifying…" : "Verify"}
          </Btn>
        </div>
        {error && (
          <div className="mt-4">
            <MessageBlock msg={error} />
          </div>
        )}
        {result && (
          <div className="mt-4">
            <MessageBlock
              tone="success"
              msg={{
                title: "Identity verified",
                detail: `Confirmed on chain${result.uen ? ` for UEN ${result.uen}` : ""}. ${explorerTxUrl(result.txHash) ? "See the transaction below." : `Transaction ${result.txHash}.`}`,
              }}
            />
            {explorerTxUrl(result.txHash) && (
              <a
                href={explorerTxUrl(result.txHash)!}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 inline-block text-xs text-gp hover:underline"
              >
                View the verification transaction
              </a>
            )}
          </div>
        )}
      </form>
    </section>
  );
}
