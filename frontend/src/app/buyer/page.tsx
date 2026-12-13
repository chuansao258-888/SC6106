"use client";

// FR-16 buyer dashboard: confirm/reject queue (FR-06, FR-07) and financed
// payables with the two-step approve → repay sequence (FR-12).

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useReadContract } from "wagmi";

import { DueCell } from "@/components/DueCell";
import { InvoiceTable } from "@/components/InvoiceTable";
import { MessageBlock } from "@/components/MessageBlock";
import { PdfButton } from "@/components/PdfButton";
import { hasDocument } from "@/lib/hashing";
import { PAGE_SHELL, RoleGate } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { Chip } from "@/components/ui/Chip";
import { MetaPill } from "@/components/ui/MetaPill";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { inputCls } from "@/components/ui/Field";
import { useNow } from "@/hooks/useNow";
import { useTx } from "@/hooks/useTx";
import { messageFor } from "@/lib/errors";
import { invoiceReaches, listInvoices } from "@/lib/endpoints";
import { fmtDate, sgd, shortAddr, utcLabel } from "@/lib/format";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { invoiceRegistryAbi, financingPoolAbi, mockStablecoinAbi } from "@/lib/abi";
import { useSession } from "@/lib/session";
import type { Invoice } from "@/lib/types";
import { isOverdue } from "@/lib/terms";

// Tech Spec §2.3: reject reasons 1..4.
const REJECT_REASONS: [number, string][] = [
  [1, "Invoice not recognised"],
  [2, "Wrong amount"],
  [3, "Wrong dates"],
  [4, "Other"],
];

export default function BuyerPage() {
  return (
    <RoleGate role="buyer" label="Buyer dashboard">
      <BuyerWorkspace />
    </RoleGate>
  );
}

function BuyerWorkspace() {
  const queryClient = useQueryClient();
  const addrs = useMemo(() => addressesSafe(), []);
  const tx = useTx();
  const now = useNow(60_000);
  const { address, chainId } = useAccount();
  const session = useSession();

  const invoicesQ = useQuery({
    queryKey: ["invoices", "buyer"],
    queryFn: () => listInvoices({ role: "buyer" }),
  });
  const items = invoicesQ.data?.items ?? [];
  const toConfirm = items.filter((i) => i.status === "Registered");
  const toRepay = items.filter((i) => i.status === "Financed");
  const awaiting = items.filter((i) => i.status === "Confirmed" || i.status === "Listed");

  const onTarget = chainId === targetChain.id;
  const balanceQ = useReadContract({
    address: addrs?.MockStablecoin,
    abi: mockStablecoinAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!addrs && !!address && onTarget && toRepay.length > 0 },
  });

  const [rejectRow, setRejectRow] = useState<Invoice | null>(null);
  const [rejectReason, setRejectReason] = useState(1);

  // wait for the refetch so the table shows the new state when the dialog closes
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["invoices"] });

  const act = async (fn: () => Promise<boolean>) => {
    await fn();
    await refresh();
  };

  const confirm = (i: Invoice) =>
    act(async () => {
      if (!addrs) return false;
      return tx.run(
        [
          {
            label: "Confirm the trade",
            to: addrs.InvoiceRegistry,
            abi: invoiceRegistryAbi,
            functionName: "confirm",
            args: [BigInt(i.tokenId)],
          },
        ],
        { waitIndexed: invoiceReaches(i.tokenId, (inv) => inv.status === "Confirmed") },
      );
    });

  const reject = (i: Invoice, reason: number) =>
    act(async () => {
      if (!addrs) return false;
      const ok = await tx.run(
        [
          {
            label: "Reject the invoice",
            to: addrs.InvoiceRegistry,
            abi: invoiceRegistryAbi,
            functionName: "reject",
            args: [BigInt(i.tokenId), reason],
          },
        ],
        { waitIndexed: invoiceReaches(i.tokenId, (inv) => inv.status === "Rejected") },
      );
      if (ok) setRejectRow(null);
      return ok;
    });

  const repay = (i: Invoice) =>
    act(async () => {
      if (!addrs) return false;
      return tx.run(
        [
          {
            label: "Approve tSGD",
            to: addrs.MockStablecoin,
            abi: mockStablecoinAbi,
            functionName: "approve",
            args: [addrs.FinancingPool, BigInt(i.amountCents)],
          },
          {
            label: "Repay face value",
            to: addrs.FinancingPool,
            abi: financingPoolAbi,
            functionName: "repay",
            args: [BigInt(i.tokenId)],
          },
        ],
        { waitIndexed: invoiceReaches(i.tokenId, (inv) => inv.status === "Repaid") },
      );
    });

  const busy = tx.active || !addrs;
  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="Buyer dashboard"
        title="Your payables"
        desc="Confirm trades you recognise — your signature is what makes an invoice financeable. Repay the face value once it is financed."
      />

      {invoicesQ.isError && (
        <div className="mb-8">
          <MessageBlock msg={messageFor(invoicesQ.error)} />
        </div>
      )}

      <section className="mb-10">
        <h2 className="mb-3 text-base">To confirm · awaits your signature ({toConfirm.length})</h2>
        {invoicesQ.isLoading ? (
          <p className="py-6 text-sm text-gtext2">Loading…</p>
        ) : (
          <InvoiceTable
            rows={toConfirm}
            counterpartyLabel="Supplier"
            counterparty={(i) => (
              <span className="font-mono text-[12px]" title={i.supplier}>
                {shortAddr(i.supplier)}
              </span>
            )}
            emptyHint="New invoices from your suppliers appear here for review."
            due={(i) => <DueCell dueDate={i.dueDate} now={now} />}
            actions={(i) =>
              rejectRow?.tokenId === i.tokenId ? (
                <span className="flex items-center gap-2">
                  <select
                    aria-label="Reject reason"
                    className={`${inputCls} h-9 w-52`}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(Number(e.target.value))}
                  >
                    {REJECT_REASONS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <Btn tone="danger" disabled={busy} onClick={() => void reject(i, rejectReason)}>
                    Confirm reject
                  </Btn>
                  <Btn tone="quiet" onClick={() => setRejectRow(null)}>
                    Keep
                  </Btn>
                </span>
              ) : (
                <>
                  {hasDocument(i.docHash) && <PdfButton tokenId={i.tokenId} />}
                  <Btn
                    tone="outline"
                    disabled={busy}
                    onClick={() => setRejectRow(i)}
                    title="Rejecting this invoice prevents it from being financed."
                  >
                    Reject
                  </Btn>
                  <Btn disabled={busy} onClick={() => void confirm(i)} title="Confirm this invoice with your wallet">
                    Confirm
                  </Btn>
                </>
              )
            }
          />
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-base">To repay · financed against your name ({toRepay.length})</h2>
        <InvoiceTable
          rows={toRepay}
          counterpartyLabel="Supplier"
          counterparty={(i) => (
            <span className="font-mono text-[12px]" title={i.supplier}>
              {shortAddr(i.supplier)}
            </span>
          )}
          dueLabel="Due date"
          emptyHint="Nothing financed against your name right now."
          statusExtra={(i) =>
            now !== null && isOverdue(i.dueDate, now) ? (
              <div className="mt-1">
                <MetaPill cls="bg-gwarning/10 text-gwarning">OVERDUE</MetaPill>
              </div>
            ) : null
          }
          due={(i) => <DueCell dueDate={i.dueDate} now={now} financed />}
          actions={(i) => {
            const balance = balanceQ.data as bigint | undefined;
            const short = balance !== undefined && balance < BigInt(i.amountCents)
              ? Number(BigInt(i.amountCents) - balance)
              : 0;
            return (
              <>
                {short > 0 && (
                  <span className="self-center text-right text-[11px] text-gwarning">
                    Short {sgd(short)} —{" "}
                    <Link href="/" className="text-gp underline underline-offset-2 no-underline">
                      get tSGD on the faucet
                    </Link>
                  </span>
                )}
                <Btn
                  disabled={busy || short > 0}
                  title={
                    short > 0
                      ? `Your tSGD balance is ${sgd(short)} short of the face value`
                      : "Approve, then repay the financier's advance and fee; the supplier receives the rest"
                  }
                  onClick={() => void repay(i)}
                >
                  Repay {sgd(i.amountCents)}
                </Btn>
              </>
            );
          }}
        />
      </section>

      {awaiting.length > 0 && (
        <section>
          <h2 className="mb-3 text-base text-gtext2">Confirmed, awaiting financing ({awaiting.length})</h2>
          <ul className="divide-y divide-gborder rounded-xl border border-gborder bg-gsurface">
            {awaiting.map((i) => (
              <li key={i.tokenId} className="flex items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-galt/60">
                <span className="flex min-w-0 items-center gap-4">
                  <Link className="font-medium text-gp no-underline hover:underline" href={`/invoice/${i.tokenId}`}>
                    {i.invoiceNo ?? `#${i.tokenId}`}
                  </Link>
                  <span className="truncate font-mono text-[12px] text-gtext2" title={`Supplier ${i.supplier}`}>
                    {shortAddr(i.supplier)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-4">
                  <span className="font-mono text-[13px] tnum">{sgd(i.amountCents)}</span>
                  <span className="hidden text-[12px] text-gneutral sm:inline" title={utcLabel(i.dueDate)}>
                    due {fmtDate(i.dueDate)}
                  </span>
                  <Chip status={i.status} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-8 text-xs text-gneutral">
        Signed in as {shortAddr(session.address)} — repayments pull the full face value from your wallet.
      </p>

      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Buyer transaction"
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
