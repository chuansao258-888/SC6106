"use client";

// FR-16 financier dashboard: marketplace from API-11 with the advisory risk
// score (FR-17), two-step approve → fund (FR-11), and a portfolio whose
// declare-default unlocks only after due + the on-chain grace period (FR-13).

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useReadContract } from "wagmi";

import { DueCell } from "@/components/DueCell";
import { GradePill } from "@/components/GradePill";
import { InvoiceTable } from "@/components/InvoiceTable";
import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL, RoleGate } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { MetaPill } from "@/components/ui/MetaPill";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { useNow } from "@/hooks/useNow";
import { useTx } from "@/hooks/useTx";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { financingPoolAbi, mockStablecoinAbi } from "@/lib/abi";
import { messageFor } from "@/lib/errors";
import { invoiceReaches, listInvoices, listOpenListings } from "@/lib/endpoints";
import { duration, fmtDate, fmtDateTime, shortAddr, sgd, utcLabel } from "@/lib/format";
import type { Invoice, MarketListing } from "@/lib/types";
import {
  advanceCents,
  defaultAvailableAt,
  feeCents,
  isOverdue,
  pctFromBps,
} from "@/lib/terms";

export default function FinancierPage() {
  return (
    <RoleGate role="financier" label="Financier dashboard">
      <FinancierWorkspace />
    </RoleGate>
  );
}

function FinancierWorkspace() {
  const queryClient = useQueryClient();
  const addrs = useMemo(() => addressesSafe(), []);
  const tx = useTx();
  const now = useNow(60_000);
  const { address, chainId } = useAccount();
  const [selected, setSelected] = useState<MarketListing | null>(null);

  const listingsQ = useQuery({ queryKey: ["listings"], queryFn: listOpenListings });
  const portfolioQ = useQuery({
    queryKey: ["invoices", "financier"],
    queryFn: () => listInvoices({ role: "financier" }),
  });

  const listings = listingsQ.data ?? [];
  const portfolio = (portfolioQ.data?.items ?? []).filter(
    (i) => i.status === "Financed" || i.status === "Defaulted",
  );
  const financedCents = portfolio
    .filter((i) => i.status === "Financed")
    .reduce((sum, i) => sum + (i.listing?.advanceCents ?? 0), 0);

  const onTarget = chainId === targetChain.id;
  const balanceQ = useReadContract({
    address: addrs?.MockStablecoin,
    abi: mockStablecoinAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!addrs && !!address && onTarget && listings.length > 0 },
  });

  // FR-13: the default window is chain state, read live from the pool.
  const graceQ = useReadContract({
    address: addrs?.FinancingPool,
    abi: financingPoolAbi,
    functionName: "gracePeriod",
    query: { enabled: !!addrs && onTarget },
  });
  const graceSeconds = (graceQ.data as bigint | undefined) ?? null;

  // Keep the detail panel honest when the listing leaves the market.
  const shown = selected
    ? listings.find((l) => l.tokenId === selected.tokenId) ?? null
    : null;

  const advanceOf = (i: Invoice) =>
    i.listing ? advanceCents(i.amountCents, i.listing.advanceBps) : 0;

  const fund = async (i: MarketListing) => {
    if (!addrs) return;
    const advance = advanceOf(i);
    const ok = await tx.run(
      [
        {
          label: "Approve tSGD",
          to: addrs.MockStablecoin,
          abi: mockStablecoinAbi,
          functionName: "approve",
          args: [addrs.FinancingPool, BigInt(advance)],
        },
        {
          label: "Fund the listing",
          to: addrs.FinancingPool,
          abi: financingPoolAbi,
          functionName: "fund",
          args: [BigInt(i.tokenId)],
        },
      ],
      { waitIndexed: invoiceReaches(i.tokenId, (inv) => inv.status === "Financed") },
    );
    queryClient.invalidateQueries({ queryKey: ["listings"] });
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    if (ok) setSelected(null);
  };

  const declareDefault = async (i: Invoice) => {
    if (!addrs) return;
    const ok = await tx.run(
      [
        {
          label: `Declare default on #${i.tokenId}`,
          to: addrs.FinancingPool,
          abi: financingPoolAbi,
          functionName: "declareDefault",
          args: [BigInt(i.tokenId)],
        },
      ],
      { waitIndexed: invoiceReaches(i.tokenId, (inv) => inv.status === "Defaulted") },
    );
    if (ok) queryClient.invalidateQueries({ queryKey: ["invoices"] });
  };

  const busy = tx.active || !addrs;
  const balance = balanceQ.data as bigint | undefined;

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="FR-16 · financier dashboard"
        title="Marketplace"
        desc="Confirmed invoices listed by suppliers. Risk grade is computed from the buyer's on-chain record (FR-17) — advisory only: funding is your decision."
      />

      {listingsQ.isError && (
        <div className="mb-6">
          <MessageBlock msg={messageFor(listingsQ.error)} />
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-5 md:grid-cols-2">
          {listingsQ.isLoading && <p className="text-sm text-gtext2">Loading listings…</p>}
          {listings.map((i) => {
            const advance = advanceOf(i);
            const duePassed = now !== null && isOverdue(i.dueDate, now);
            const short = balance !== undefined && balance < BigInt(advance) ? Number(BigInt(advance) - balance) : 0;
            return (
              <article
                key={i.tokenId}
                className={`lift rounded-xl border bg-gsurface p-6 ${
                  shown?.tokenId === i.tokenId ? "border-gp" : "border-gborder"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/invoice/${i.tokenId}`}
                      className="font-medium text-gp no-underline hover:underline"
                    >
                      {i.invoiceNo ?? `#${i.tokenId}`}
                    </Link>
                    <p className="mt-0.5 truncate font-mono text-[12px] text-gtext2">
                      {shortAddr(i.supplier)} → {shortAddr(i.buyer)}
                    </p>
                  </div>
                  <GradePill risk={i.risk} />
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 border-y border-gborder py-3 text-sm">
                  <div>
                    <dt className="text-[11px] uppercase tracking-[0.06em] text-gneutral">Face value</dt>
                    <dd className="mt-0.5 font-mono font-medium tnum">{sgd(i.amountCents)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-[0.06em] text-gneutral">Advance</dt>
                    <dd className="mt-0.5 font-mono tnum">
                      {i.listing ? pctFromBps(i.listing.advanceBps) : "—"}%
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-[0.06em] text-gneutral">Fee</dt>
                    <dd className="mt-0.5 font-mono tnum">
                      {i.listing ? pctFromBps(i.listing.feeBps) : "—"}%
                    </dd>
                  </div>
                </dl>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-gtext2">
                    Tenor {i.tenorDays} days · due{" "}
                    <span title={utcLabel(i.dueDate)}>{fmtDate(i.dueDate)}</span>
                  </p>
                  <Btn
                    disabled={busy || duePassed || short > 0}
                    title={
                      duePassed
                        ? "Past due — the pool refuses funding (InvoiceOverdue)"
                        : short > 0
                          ? `Your tSGD balance is ${sgd(short)} short of the advance (FR-11)`
                          : `Approve ${sgd(advance)}, then fund (FR-11)`
                    }
                    onClick={() => void fund(i)}
                  >
                    Fund ({sgd(advance)})
                  </Btn>
                </div>
                {(duePassed || short > 0) && (
                  <p className="mt-2 text-[11px] text-gwarning">
                    {duePassed
                      ? "The due date has passed; this listing can no longer be funded."
                      : <>Short {sgd(short)} — <Link href="/" className="text-gp underline no-underline">claim tSGD on the faucet</Link>.</>}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setSelected(shown?.tokenId === i.tokenId ? null : i)}
                  className="mt-3 text-[12px] text-gp underline-offset-2 hover:underline"
                >
                  {shown?.tokenId === i.tokenId ? "Hide risk detail" : "Risk detail"}
                </button>
              </article>
            );
          })}
          {!listingsQ.isLoading && listings.length === 0 && (
            <p className="rounded-xl border border-dashed border-gborder bg-gsurface p-8 text-sm text-gtext2 md:col-span-2">
              No open listings. Suppliers list invoices after their buyer confirms — check back later.
            </p>
          )}
        </div>

        <aside className="rounded-xl border border-gborder bg-gsurface p-5 lg:sticky lg:top-20">
          <h2 className="text-base">Listing detail</h2>
          {shown ? (
            <div className="mt-3 space-y-4 text-sm">
              <div>
                <Link href={`/invoice/${shown.tokenId}`} className="font-medium text-gp no-underline hover:underline">
                  {shown.invoiceNo ?? `#${shown.tokenId}`}
                </Link>
                <p className="mt-0.5 font-mono text-[11px] text-gneutral">
                  buyer {shortAddr(shown.buyer)}
                </p>
              </div>
              <p className="text-[13px] text-gtext2">
                Repayable {sgd(shown.amountCents)} at{" "}
                <span title={utcLabel(shown.dueDate)}>{fmtDate(shown.dueDate)}</span>; you advance{" "}
                {sgd(advanceOf(shown))} and share{" "}
                {shown.listing
                  ? sgd(advanceOf(shown) + feeCents(shown.amountCents, shown.listing.feeBps))
                  : "—"}{" "}
                on repayment (flat fee, ADR-004).
              </p>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-gneutral">
                  Risk score · FR-17
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <GradePill risk={shown.risk} />
                  <span className="text-[12px] text-gtext2">of 100</span>
                </div>
                <ul className="mt-2 space-y-1">
                  {shown.risk.rules.map((r) => (
                    <li key={r.id} className="flex justify-between gap-3 text-[13px]">
                      <span>{r.label}</span>
                      <span className="font-mono tnum text-gerror">{r.adjustment}</span>
                    </li>
                  ))}
                  {shown.risk.rules.length === 0 && (
                    <li className="text-[13px] text-gsuccess">No rules fired — clean record.</li>
                  )}
                </ul>
                {shown.risk.limitedHistory && (
                  <p className="mt-2 rounded-md bg-gwarning/10 px-2.5 py-1.5 text-[12px] text-gwarning">
                    Limited history — the buyer has too few settled invoices for a firm grade (FR-17).
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-gtext2">
              Pick “Risk detail” on a card to see the rules behind its grade and what funding pays back.
            </p>
          )}
        </aside>
      </div>

      <section className="mt-10">
        <h2 className="mb-1 text-base">
          Portfolio · {portfolio.length} position{portfolio.length === 1 ? "" : "s"} ·{" "}
          <span className="font-mono tnum">{sgd(financedCents)}</span> financed
        </h2>
        <p className="mb-3 text-[13px] text-gtext2">
          Declare default opens once the due day plus the grace period
          {graceSeconds === null ? " (loading the on-chain value…)" : ` of ${duration(Number(graceSeconds) * 1000)}`}{" "}
          has passed (FR-13); recovery itself happens off-chain.
        </p>
        <InvoiceTable
          rows={portfolio}
          counterpartyLabel="Buyer"
          emptyHint="Fund a listing and it will settle here."
          due={(i) => <DueCell dueDate={i.dueDate} now={now} financed={i.status === "Financed"} />}
          counterparty={(i) => (
            <span className="block">
              <span className="font-mono text-[12px]" title={i.buyer}>
                {shortAddr(i.buyer)}
              </span>
              {i.listing?.advanceCents != null && (
                <span className="mt-0.5 block text-[11px] text-gneutral tnum">
                  expects {sgd(i.listing.advanceCents + feeCents(i.amountCents, i.listing.feeBps))}
                </span>
              )}
            </span>
          )}
          statusExtra={(i) =>
            i.status === "Financed" && now !== null && isOverdue(i.dueDate, now) ? (
              <div className="mt-1">
                <MetaPill cls="bg-gwarning/10 text-gwarning">OVERDUE</MetaPill>
              </div>
            ) : null
          }
          actions={(i) => <DefaultButton invoice={i} now={now} graceSeconds={graceSeconds} busy={busy} onRun={() => void declareDefault(i)} />}
        />
      </section>

      <p className="mt-8 text-xs text-gneutral">
        Holding a financed receivable means the buyer repays you through the pool — no direct transfer is possible.
      </p>

      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Financier transaction"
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

// FR-13: enabled only while Financed and past due + grace; the title says
// when it becomes available.
function DefaultButton({
  invoice,
  now,
  graceSeconds,
  busy,
  onRun,
}: {
  invoice: Invoice;
  now: number | null;
  graceSeconds: bigint | null;
  busy: boolean;
  onRun: () => void;
}) {
  if (invoice.status === "Defaulted") {
    return <span className="self-center text-[12px] text-gerror">Default declared</span>;
  }
  if (invoice.status !== "Financed") return null;
  if (graceSeconds === null || now === null) {
    return (
      <Btn tone="danger" disabled title="Reading the grace period from the pool…">
        Declare default
      </Btn>
    );
  }
  const availableAt = defaultAvailableAt(invoice.dueDate, graceSeconds);
  if (availableAt === null) return null;
  const unlocked = now > availableAt;
  const label = fmtDateTime(availableAt);
  return (
    <Btn
      tone="danger"
      disabled={busy || !unlocked}
      title={
        unlocked
          ? "Mark the position defaulted after due + grace; the buyer's default count rises (FR-13)"
          : `Available ${label} · ${duration(availableAt - now)} left of grace (FR-13)`
      }
      onClick={onRun}
    >
      Declare default
    </Btn>
  );
}
