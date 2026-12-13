"use client";

// The demo's invoice table shell, reused by all three role dashboards:
// invoice link, counterparty, amount, status (chip + compact strip), due, actions.

import Link from "next/link";
import type { ReactNode } from "react";

import { Chip } from "@/components/ui/Chip";
import { LedgerStrip } from "@/components/ui/LedgerStrip";
import { fmtDate, sgd, utcLabel } from "@/lib/format";
import type { Invoice } from "@/lib/types";

export function InvoiceTable({
  rows,
  counterpartyLabel,
  counterparty,
  dueLabel = "Due",
  due,
  statusExtra,
  actions,
  emptyHint,
}: {
  rows: Invoice[];
  counterpartyLabel: string;
  counterparty: (inv: Invoice) => ReactNode;
  dueLabel?: string;
  due?: (inv: Invoice) => ReactNode;
  statusExtra?: (inv: Invoice) => ReactNode;
  actions: (inv: Invoice) => ReactNode;
  emptyHint: string;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gborder bg-gsurface">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-gborder text-left text-[13px] text-gtext2">
            <th className="px-4 py-3 font-medium">Invoice</th>
            <th className="px-4 py-3 font-medium">{counterpartyLabel}</th>
            <th className="px-4 py-3 text-right font-medium">Amount</th>
            {/* inset by the Chip's px-3 and the Btn's px-4 so header and cell text line up */}
            <th className="py-3 pl-7 pr-4 font-medium">Status</th>
            <th className="px-4 py-3 font-medium">{dueLabel}</th>
            <th className="py-3 pl-4 pr-8 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.tokenId} className="border-b border-gborder align-top last:border-0 hover:bg-galt/60">
              <td className="px-4 py-3">
                <Link
                  href={`/invoice/${i.tokenId}`}
                  className="font-medium text-gp no-underline hover:underline"
                >
                  {i.invoiceNo ?? `#${i.tokenId}`}
                </Link>
                <p className="font-mono text-[11px] text-gneutral">
                  <span title={utcLabel(i.issueDate)}>{fmtDate(i.issueDate)}</span>
                  {" → "}
                  <span title={utcLabel(i.dueDate)}>{fmtDate(i.dueDate)}</span>
                </p>
              </td>
              <td className="px-4 py-3 text-[13px]">{counterparty(i)}</td>
              <td className="px-4 py-3 text-right font-mono text-[13px] tnum">{sgd(i.amountCents)}</td>
              <td className="px-4 py-3">
                <Chip status={i.status} />
                {statusExtra?.(i)}
                <div className="mt-1.5 w-36">
                  <LedgerStrip status={i.status} compact />
                </div>
              </td>
              <td className="px-4 py-3">{due?.(i) ?? "—"}</td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-end gap-2">{actions(i)}</div>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="px-4 py-12 text-center text-sm text-gtext2">
                Nothing here right now. {emptyHint}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
