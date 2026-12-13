"use client";

// FR-15 / M-07: the whole lifecycle comes from /events, which is public, so
// the timeline renders signed out. The header prefers API-08 (JWT); without a
// session its basics are read back from the InvoiceRegistered args.

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { GradePill } from "@/components/GradePill";
import { MessageBlock } from "@/components/MessageBlock";
import { PdfButton } from "@/components/PdfButton";
import { hasDocument } from "@/lib/hashing";
import { PAGE_SHELL } from "@/components/RoleGate";
import { Chip } from "@/components/ui/Chip";
import { LedgerStrip } from "@/components/ui/LedgerStrip";
import { PageHead } from "@/components/ui/PageHead";
import { Stamp } from "@/components/ui/Stamp";
import { messageFor } from "@/lib/errors";
import { getInvoice, listEvents } from "@/lib/endpoints";
import { explorerTxUrl } from "@/lib/contracts";
import { fmtDate, fmtDateTime, shortAddr, sgd, utcLabel } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { ChainEvent, StatusName } from "@/lib/types";
import { pctFromBps } from "@/lib/terms";

// The last lifecycle event names the state the ledger is in (Tech Spec §2.3).
const EVENT_STATUS: Record<string, StatusName> = {
  InvoiceRegistered: "Registered",
  InvoiceConfirmed: "Confirmed",
  Listed: "Listed",
  Delisted: "Confirmed",
  Funded: "Financed",
  Repaid: "Repaid",
  DefaultDeclared: "Defaulted",
  InvoiceRejected: "Rejected",
  InvoiceCancelled: "Cancelled",
};

function statusFromEvents(events: ChainEvent[]): StatusName | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const s = EVENT_STATUS[events[i].name];
    if (s) return s;
  }
  return null;
}

// InvoiceConfirmed -> "Invoice confirmed": sentence case like the rest of the UI
function prettyName(event: string): string {
  const words = event.replace(/([a-z])([A-Z])/g, "$1 $2").split(" ");
  return [words[0], ...words.slice(1).map((w) => w.toLowerCase())].join(" ");
}

interface Header {
  invoiceNo: string | null;
  supplier: string | null;
  buyer: string | null;
  amountCents: number | null;
  issueDate: string | null;
  dueDate: string | null;
  invoiceKey: string | null;
  docHash: string | null;
}

const num = (v: unknown): number | null =>
  typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function InvoiceDetail({ id }: { id: string }) {
  const tokenId = Number(id);
  const valid = Number.isInteger(tokenId) && tokenId > 0;
  const session = useSession();

  const eventsQ = useQuery({
    queryKey: ["events", tokenId],
    queryFn: () => listEvents(tokenId),
    enabled: valid,
  });
  const signedIn = session.status === "signedIn";
  const invoiceQ = useQuery({
    queryKey: ["invoice", tokenId],
    queryFn: () => getInvoice(tokenId),
    enabled: valid && signedIn,
  });

  const events = eventsQ.data ?? [];
  const invoice = invoiceQ.data ?? null;
  const registered =
    [...events].reverse().find((e) => e.name === "InvoiceRegistered") ?? null;

  const header: Header = {
    invoiceNo: invoice?.invoiceNo ?? null,
    supplier: invoice?.supplier ?? str(registered?.args.supplier),
    buyer: invoice?.buyer ?? str(registered?.args.buyer),
    amountCents: invoice?.amountCents ?? num(registered?.args.amount),
    issueDate: invoice?.issueDate ?? null,
    dueDate: invoice?.dueDate ?? null,
    invoiceKey: invoice?.invoiceKey ?? str(registered?.args.key),
    docHash: invoice?.docHash ?? str(registered?.args.docHash),
  };
  // register args are chain seconds; render local with the UTC hover (UR-05)
  const issueMs = num(registered?.args.issueDate);
  const dueMs = num(registered?.args.dueDate);
  const issueLabel = invoice?.issueDate ?? (issueMs !== null ? fmtDate(issueMs) : null);
  const dueLabel = invoice?.dueDate ?? (dueMs !== null ? fmtDate(dueMs) : null);
  const issueUtc = invoice?.issueDate ?? (issueMs !== null ? utcLabel(issueMs) : null);
  const dueUtc = invoice?.dueDate ?? (dueMs !== null ? utcLabel(dueMs) : null);

  const status = invoice?.status ?? statusFromEvents(events);
  const listing = invoice?.listing ?? null;

  const me = session.address?.toLowerCase();
  const isParty =
    invoice !== null &&
    (session.roles.includes("admin") ||
      (!!me &&
        (me === invoice.supplier.toLowerCase() ||
          me === invoice.buyer.toLowerCase() ||
          invoice.listing?.financier?.toLowerCase() === me)));

  if (!valid) {
    return (
      <main className={PAGE_SHELL}>
        <PageHead kicker="Invoice" title="Unknown invoice id" desc="The address does not name a token id." />
        <Link href="/" className="text-sm text-gp hover:underline">Back to the landing page</Link>
      </main>
    );
  }

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker={
          header.supplier && header.buyer
            ? `${shortAddr(header.supplier)} → ${shortAddr(header.buyer)}`
            : "shared receivables registry"
        }
        title={header.invoiceNo ?? `#${tokenId}`}
        desc={signedIn ? undefined : "Sign in to see terms beyond the public event trail."}
        right={status ? <Chip status={status} /> : undefined}
      />

      {eventsQ.isError && (
        <div className="mb-6">
          <MessageBlock
            msg={{
              title: "Invoice not found",
              detail: `${messageFor(eventsQ.error).title} New activity can take up to 30 seconds to appear.`,
            }}
          />
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
        <div>
          {status && (
            <div className="rounded-xl border border-gborder bg-gsurface p-5">
              <LedgerStrip status={status} />
              {(status === "Rejected" || status === "Defaulted" || status === "Cancelled") && (
                <p className="mt-3">
                  <Stamp tone={status === "Cancelled" ? "done" : "error"}>{status}</Stamp>
                </p>
              )}
            </div>
          )}

          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-gborder bg-gsurface p-5 text-sm sm:grid-cols-4">
            <Meta label="Amount" value={header.amountCents !== null ? sgd(header.amountCents) : "—"} />
            <Meta label="Issued" value={issueLabel} utc={issueUtc} />
            <Meta label="Due" value={dueLabel} utc={dueUtc} />
            <Meta label="Supplier" value={header.supplier} mono address={header.supplier} />
            <Meta label="Buyer" value={header.buyer} mono address={header.buyer} />
            <Meta label="Financier" value={listing?.financier} mono address={listing?.financier} />
            <Meta
              label="Advance / fee"
              value={listing ? `${pctFromBps(listing.advanceBps)}% / ${pctFromBps(listing.feeBps)}%` : "—"}
            />
            <Meta
              label="Advance paid"
              value={listing?.advanceCents != null ? sgd(listing.advanceCents) : "—"}
            />
            <Meta label="Invoice key" value={header.invoiceKey} mono />
            <Meta label="Doc hash" value={hasDocument(header.docHash) ? header.docHash : "—"} mono />
          </dl>

          {invoice?.risk && (
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-gborder bg-gsurface p-5 text-sm">
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-gneutral">
                Risk · advisory
              </span>
              <GradePill risk={invoice.risk} />
              {invoice.risk.limitedHistory && (
                <span className="text-[12px] text-gwarning">limited history</span>
              )}
            </div>
          )}

          <h2 className="mb-3 mt-8 text-base">Invoice document</h2>
          {!hasDocument(header.docHash) ? (
            <div className="rounded-xl border border-gborder bg-gsurface p-5 text-sm text-gtext2">
              No document attached. The supplier registered this invoice without a PDF.
            </div>
          ) : (
          <div className="flex items-center gap-4 rounded-xl border border-gborder bg-gsurface p-5">
            <span aria-hidden className="flex h-12 w-9 items-center justify-center rounded border border-gborder bg-gbg font-mono text-[9px] font-bold text-gerror">
              PDF
            </span>
            <div className="text-sm">
              <p className="font-medium">{header.invoiceNo ?? `#${tokenId}`}.pdf</p>
              <p className="text-[13px] text-gtext2">
                Only the parties and their financier can open this document.
              </p>
            </div>
            <span className="ml-auto">
              {isParty ? (
                <PdfButton tokenId={tokenId} label="Open document" />
              ) : (
                <span className="text-[12px] text-gneutral">
                  {signedIn ? "Only the parties and their financier can open this." : "Sign in to open this document."}
                </span>
              )}
            </span>
          </div>
          )}
        </div>

        <aside>
          <h2 className="mb-3 text-base">Events</h2>
          {events.length === 0 && !eventsQ.isLoading && !eventsQ.isError && (
            <p className="text-sm text-gtext2">No events yet. New activity can take up to 30 seconds to appear.</p>
          )}
          <ol className="space-y-4 border-l border-gborder pl-5">
            {/* lifecycle steps only; the NFT Transfer and the generic status-change event repeat them */}
            {events.filter((e) => e.name in EVENT_STATUS).map((e) => (
              <li key={`${e.txHash}-${e.name}-${e.blockNumber}`} className="relative text-sm">
                <span
                  aria-hidden
                  className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full border-2 border-gsurface bg-gp"
                />
                <p className="font-medium">{prettyName(e.name)}</p>
                <p className="font-mono text-[11px] text-gneutral">
                  <span title={utcLabel(e.blockTime)}>{fmtDateTime(e.blockTime)}</span> · block{" "}
                  {e.blockNumber} · {e.contract}
                </p>
                <TxLink hash={e.txHash} />
              </li>
            ))}
          </ol>
          {!signedIn && (
            <p className="mt-6 text-[12px] text-gneutral">
              The event trail is public — every transition is anchored on chain (M-07).
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}

function Meta({
  label,
  value,
  utc,
  mono = false,
  address,
}: {
  label: string;
  value: string | null | undefined;
  utc?: string | null;
  mono?: boolean;
  address?: string | null;
}) {
  const shown = value
    ? mono
      ? address
        ? shortAddr(value)
        : value.slice(0, 12) + "…"
      : value
    : "—";
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-[0.06em] text-gneutral">{label}</dt>
      <dd
        className={`mt-0.5 text-[13px] font-medium tnum ${mono ? "font-mono" : ""}`}
        title={utc ?? (address && value ? value : undefined)}
      >
        {shown}
      </dd>
    </div>
  );
}

function TxLink({ hash }: { hash: string }) {
  const url = explorerTxUrl(hash);
  if (url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="font-mono text-[11px] text-gp underline-offset-2 hover:underline"
      >
        {hash.slice(0, 10)}…{hash.slice(-8)} · explorer
      </a>
    );
  }
  return (
    <span className="block break-all font-mono text-[11px] text-gneutral" title={hash}>
      {hash}
    </span>
  );
}
