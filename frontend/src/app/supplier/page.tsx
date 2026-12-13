"use client";

// FR-16 supplier dashboard: my invoices, prepare → register (FR-04/FR-05),
// cancel / list / delist (FR-08..FR-10). All writes run through useTx.

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddress } from "viem";

import { DueCell } from "@/components/DueCell";
import { InvoiceTable } from "@/components/InvoiceTable";
import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL, RoleGate } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { Field, inputCls } from "@/components/ui/Field";
import { PageHead } from "@/components/ui/PageHead";
import { TxDialog } from "@/components/ui/TxDialog";
import { useNow } from "@/hooks/useNow";
import { useTx } from "@/hooks/useTx";
import { messageFor, type MessagePair } from "@/lib/errors";
import { invoiceReaches, listInvoices, prepareInvoice } from "@/lib/endpoints";
import { fmtDate, shortAddr, sgd, utcLabel } from "@/lib/format";
import { docHash, invoiceNoHash } from "@/lib/hashing";
import { addressesSafe } from "@/lib/contracts";
import type { Invoice, StatusName } from "@/lib/types";
import {
  advanceCents,
  centsFromSgd,
  dueEndUnix,
  feeCents,
  issueUnix,
  termsDateError,
  parseRegisteredTokenId,
  bpsFromPct,
  listTermsError,
  pollUntil,
} from "@/lib/terms";
import { invoiceRegistryAbi, financingPoolAbi } from "@/lib/abi";
import type { Hex } from "viem";

const FILTERS: (StatusName | "All")[] = [
  "All",
  "Registered",
  "Confirmed",
  "Listed",
  "Financed",
  "Repaid",
];

const PDF_MAX_BYTES = 5 * 1024 * 1024;

interface NewForm {
  invoiceNo: string;
  buyer: string;
  amount: string;
  issueDate: string;
  dueDate: string;
  pdf: File | null;
}

function emptyForm(): NewForm {
  const today = new Date().toISOString().slice(0, 10);
  return { invoiceNo: "", buyer: "", amount: "", issueDate: today, dueDate: "", pdf: null };
}

export default function SupplierPage() {
  return (
    <RoleGate role="supplier" label="Supplier dashboard">
      <SupplierWorkspace />
    </RoleGate>
  );
}

function SupplierWorkspace() {
  const queryClient = useQueryClient();
  const addrs = useMemo(() => addressesSafe(), []);
  const tx = useTx();
  const now = useNow();

  const [filter, setFilter] = useState<StatusName | "All">("All");
  const [form, setForm] = useState<NewForm | null>(null);
  const [flow, setFlow] = useState<{ stage: "idle" | "preparing"; error: MessagePair | null }>({
    stage: "idle",
    error: null,
  });
  const [registered, setRegistered] = useState<number | null>(null);
  const [listRow, setListRow] = useState<Invoice | null>(null);

  const invoicesQ = useQuery({
    queryKey: ["invoices", "supplier"],
    queryFn: () => listInvoices({ role: "supplier" }),
  });

  // wait for the refetch so the table shows the new state when the dialog closes
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["invoices"] });
  const rows = (invoicesQ.data?.items ?? []).filter(
    (i) => filter === "All" || i.status === filter,
  );

  const runRegistryAction = async (
    label: string,
    functionName: "cancel",
    args: readonly unknown[],
    expect: StatusName,
  ) => {
    if (!addrs) return;
    const id = BigInt(args[0] as string | number | bigint);
    const ok = await tx.run(
      [
        {
          label,
          to: addrs.InvoiceRegistry,
          abi: invoiceRegistryAbi,
          functionName,
          args,
        },
      ],
      { waitIndexed: invoiceReaches(Number(id), (inv) => inv.status === expect) },
    );
    await refresh();
    return ok;
  };

  const runPoolAction = async (
    label: string,
    functionName: "list" | "delist",
    args: readonly unknown[],
    expect: StatusName,
  ) => {
    if (!addrs) return;
    const id = Number(args[0]);
    const ok = await tx.run(
      [{ label, to: addrs.FinancingPool, abi: financingPoolAbi, functionName, args }],
      { waitIndexed: invoiceReaches(id, (inv) => inv.status === expect) },
    );
    await refresh();
    if (ok) setListRow(null);
  };

  const submitNew = async () => {
    if (!form || !addrs) return;
    const fail = (msg: MessagePair) => setFlow({ stage: "idle", error: msg });
    setFlow({ stage: "preparing", error: null });
    setRegistered(null);

    if (!form.pdf) return fail({ title: "Attach the invoice PDF", detail: "The document anchors the invoice key (SR-09)." });
    if (form.pdf.size > PDF_MAX_BYTES) return fail({ title: "PDF is larger than 5 MB", detail: "Export a smaller scan; the API rejects uploads above 5 MB (SR-09)." });
    if (!isAddress(form.buyer.trim())) return fail({ title: "Buyer is not a wallet address", detail: "Paste the buyer's onboarded 0x address (it comes from the admin register)." });
    const cents = centsFromSgd(form.amount);
    if (cents === null || cents <= 0) return fail({ title: "Amount is not an SGD value", detail: "Enter the face value in dollars with up to 2 cents decimals, e.g. 184500.00." });
    const dateError = termsDateError(form.issueDate, form.dueDate, Date.now());
    if (dateError === "incomplete") return fail({ title: "Dates are incomplete", detail: "Pick both the issue and the due date." });
    if (dateError === "duePast") return fail({ title: "Due date must be in the future", detail: "The chain refuses past terms (InvalidTerms, FR-05)." });
    if (dateError === "issueFuture") return fail({ title: "Issue date is in the future", detail: "Use the date the invoice was raised, not a planned one (FR-05)." });

    const bytes = new Uint8Array(await form.pdf.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return fail({ title: "That file is not a PDF", detail: "The magic bytes do not say %PDF. Export the invoice as PDF and re-upload (SR-09)." });
    }

    const fd = new FormData();
    fd.set("pdf", form.pdf, form.pdf.name);
    fd.set("invoiceNo", form.invoiceNo);
    fd.set("buyer", form.buyer.trim());
    fd.set("amountCents", String(cents));
    fd.set("issueDate", form.issueDate);
    fd.set("dueDate", form.dueDate);

    let prepared;
    try {
      prepared = await prepareInvoice(fd);
    } catch (e) {
      // 409 DUPLICATE_INVOICE surfaces the X1 warning through the code map.
      return setFlow({ stage: "idle", error: messageFor(e) });
    }

    const localNoHash = invoiceNoHash(form.invoiceNo);
    const localDocHash = docHash(bytes);
    if (localNoHash !== prepared.invoiceNoHash || localDocHash !== prepared.docHash) {
      return fail({
        title: "Hash mismatch — nothing was registered",
        detail: "Your browser computed a different invoice-number or document hash than the API. Recheck the invoice number and the file, then prepare again.",
      });
    }

    setFlow({ stage: "idle", error: null });
    let tokenId: number | null = null;
    const ok = await tx.run(
      [
        {
          label: "Register invoice on-chain",
          to: addrs.InvoiceRegistry,
          abi: invoiceRegistryAbi,
          functionName: "register",
          args: [
            form.buyer.trim() as Hex,
            prepared.invoiceNoHash,
            BigInt(cents),
            BigInt(issueUnix(form.issueDate)!),
            BigInt(dueEndUnix(form.dueDate)!),
            prepared.docHash,
          ],
        },
      ],
      {
        onStep: (receipt) => {
          tokenId = parseRegisteredTokenId(receipt.logs);
        },
        waitIndexed: () =>
          pollUntil(async () => {
            if (tokenId === null) return false;
            const page = await listInvoices({ role: "supplier" });
            return page.items.some((i) => i.tokenId === tokenId);
          }),
      },
    );
    await refresh();
    if (ok && tokenId !== null) {
      setRegistered(tokenId);
      setForm(emptyForm());
    }
  };

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="FR-16 · supplier dashboard"
        title="My invoices"
        desc="Every receivable you have registered, with the buyer's confirmation and financing progress."
        right={
          <Btn
            disabled={!addrs || tx.active}
            title={!addrs ? "Contracts are not configured (see .env.example)" : undefined}
            onClick={() => {
              setForm(form === null ? emptyForm() : null);
              setFlow({ stage: "idle", error: null });
              setRegistered(null);
            }}
          >
            {form ? "Close form" : "New invoice"}
          </Btn>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(s)}
            className={`rounded-full px-3 py-1 text-[13px] font-medium transition-colors ${
              filter === s ? "bg-gp text-white" : "bg-galt text-gtext2 hover:bg-gborder/60"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {form && (
        <form
          className="mb-5 rounded-xl border border-gborder bg-gsurface p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submitNew();
          }}
        >
          <h2 className="mb-4 text-base">Prepare invoice · FR-04</h2>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Field label="Invoice number" htmlFor="n-no">
              <input id="n-no" required className={inputCls} placeholder="HS-2026-125" value={form.invoiceNo} onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })} />
            </Field>
            <Field label="Buyer wallet" htmlFor="n-buyer" hint="Onboarded as Buyer">
              <input id="n-buyer" required className={`${inputCls} font-mono`} placeholder="0x…" value={form.buyer} onChange={(e) => setForm({ ...form, buyer: e.target.value })} />
            </Field>
            <Field label="Amount (SGD)" htmlFor="n-amt">
              <input id="n-amt" required inputMode="decimal" className={`${inputCls} font-mono tnum`} placeholder="184500.00" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </Field>
            <Field label="Issue date" htmlFor="n-issue">
              <input id="n-issue" required type="date" className={inputCls} value={form.issueDate} onChange={(e) => setForm({ ...form, issueDate: e.target.value })} />
            </Field>
            <Field label="Due date" htmlFor="n-due" hint="Must be future">
              <input id="n-due" required type="date" className={inputCls} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </Field>
            <Field label="Invoice PDF" htmlFor="n-pdf" hint="≤ 5 MB">
              <input id="n-pdf" required type="file" accept="application/pdf" className="block w-full text-[13px] text-gtext2 file:mr-3 file:h-10 file:rounded-md file:border file:border-gborder file:bg-galt file:px-3 file:text-sm" onChange={(e) => setForm({ ...form, pdf: e.target.files?.[0] ?? null })} />
            </Field>
          </div>
          <p className="mt-3 text-xs text-gtext2">
            The PDF and the invoice number are hashed in your browser and in the API; both must match before the
            register transaction is offered. Invoice-number matching is normalised: HS-2026-119 ≡ hs 2026 119.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-gborder pt-4">
            <span className="min-w-0 text-xs text-gneutral">
              {form.pdf ? `${form.pdf.name} · ${Math.ceil(form.pdf.size / 1024)} KB` : "No file selected"}
            </span>
            <span className="flex gap-2">
              <Btn tone="quiet" onClick={() => { setForm(null); setFlow({ stage: "idle", error: null }); }}>
                Cancel
              </Btn>
              <Btn type="submit" disabled={flow.stage === "preparing" || tx.active || !addrs}>
                {flow.stage === "preparing" ? "Preparing…" : "Prepare & register"}
              </Btn>
            </span>
          </div>
          {flow.error && (
            <div className="mt-4">
              <MessageBlock msg={flow.error} />
            </div>
          )}
        </form>
      )}

      {registered !== null && (
        <div className="mb-5">
          <MessageBlock
            tone="success"
            msg={{
              title: `Invoice #${registered} is registered`,
              detail: "Minted to your wallet and now awaiting the buyer's confirmation (FR-06).",
            }}
          />
        </div>
      )}

      {invoicesQ.isError && (
        <div className="mb-5">
          <MessageBlock msg={messageFor(invoicesQ.error)} />
        </div>
      )}

      {listRow && (
        <ListForm
          invoice={listRow}
          busy={tx.active}
          onClose={() => setListRow(null)}
          onSubmit={(advanceBps, feeBps) =>
            void runPoolAction(`List #${listRow.tokenId}`, "list", [BigInt(listRow.tokenId), advanceBps, feeBps], "Listed")
          }
        />
      )}

      {invoicesQ.isLoading ? (
        <p className="py-8 text-sm text-gtext2">Loading your invoices…</p>
      ) : (
        <InvoiceTable
          rows={rows}
          counterpartyLabel="Buyer"
          counterparty={(i) => (
            <span className="font-mono text-[12px]" title={i.buyer}>
              {shortAddr(i.buyer)}
            </span>
          )}
          due={(i) => <DueCell dueDate={i.dueDate} now={now} financed={i.status === "Financed"} />}
          emptyHint="Register your first receivable with “New invoice”."
          actions={(i) => (
            <RowActions
              invoice={i}
              busy={tx.active || !addrs}
              duePassed={now !== null && (dueEndUnix(i.dueDate) ?? Infinity) * 1000 <= now}
              onCancel={() => void runRegistryAction(`Cancel #${i.tokenId}`, "cancel", [BigInt(i.tokenId)], "Cancelled")}
              onList={() => setListRow(i)}
              onDelist={() => void runPoolAction(`Delist #${i.tokenId}`, "delist", [BigInt(i.tokenId)], "Confirmed")}
            />
          )}
        />
      )}

      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Invoice transaction"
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

// Statuses forbid some actions outright (FR-08..FR-10): show the button
// disabled with the reason instead of hiding the possibility.
function RowActions({
  invoice,
  busy,
  duePassed,
  onCancel,
  onList,
  onDelist,
}: {
  invoice: Invoice;
  busy: boolean;
  duePassed: boolean;
  onCancel: () => void;
  onList: () => void;
  onDelist: () => void;
}) {
  switch (invoice.status) {
    case "Registered":
      return (
        <>
          <Btn tone="outline" disabled={busy} onClick={onCancel} title="Cancel before the buyer confirms (FR-08)">
            Cancel
          </Btn>
          <Btn tone="outline" disabled title="List becomes available once the buyer confirms (FR-09)">
            List
          </Btn>
        </>
      );
    case "Confirmed":
      return (
        <>
          <Btn tone="outline" disabled={busy} onClick={onCancel} title="Cancel a confirmed, unlisted invoice (FR-08)">
            Cancel
          </Btn>
          <Btn
            tone="outline"
            disabled={busy || duePassed}
            title={duePassed ? "The due date has passed, so the chain refuses listing (InvoiceOverdue)" : "List for financing with advance and fee (FR-09)"}
            onClick={onList}
          >
            List
          </Btn>
        </>
      );
    case "Listed":
      return (
        <>
          <span className="self-center text-[11px] text-gneutral">Awaiting a financier (FR-11)</span>
          <Btn tone="outline" disabled={busy} onClick={onDelist} title="Withdraw the unfunded listing (FR-10)">
            Delist
          </Btn>
        </>
      );
    case "Financed":
      return (
        <>
          <Btn tone="outline" disabled title="Funded invoices are repaid by the buyer (FR-12)">
            Cancel
          </Btn>
          <Btn tone="outline" disabled title="Only unfunded listings can be withdrawn (FR-10)">
            Delist
          </Btn>
        </>
      );
    default:
      return null;
  }
}

function ListForm({
  invoice,
  busy,
  onClose,
  onSubmit,
}: {
  invoice: Invoice;
  busy: boolean;
  onClose: () => void;
  onSubmit: (advanceBps: number, feeBps: number) => void;
}) {
  const [advance, setAdvance] = useState("90");
  const [fee, setFee] = useState("2");

  const advancePct = Number(advance);
  const feePct = Number(fee);
  const termsError = advance === "" || fee === "" ? "Fill in both percentages." : listTermsError(advancePct, feePct);
  const advanceBps = bpsFromPct(advancePct);
  const feeBps = bpsFromPct(feePct);
  const usable = termsError === null && advanceBps !== null && feeBps !== null;

  return (
    <div className="mb-5 rounded-xl border border-gborder bg-gsurface p-6">
      <h2 className="text-base">
        List {invoice.invoiceNo ?? `#${invoice.tokenId}`} for financing · FR-09
      </h2>
      <p className="mt-1 text-[13px] text-gtext2">
        Face value {sgd(invoice.amountCents)} · due{" "}
        <span title={utcLabel(invoice.dueDate)}>{fmtDate(invoice.dueDate)}</span>
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Advance (%)" htmlFor="l-adv" hint="Paid to you at funding">
          <input id="l-adv" inputMode="decimal" className={`${inputCls} font-mono tnum`} value={advance} onChange={(e) => setAdvance(e.target.value)} />
        </Field>
        <Field label="Fee (%)" htmlFor="l-fee" hint="Flat, not per day">
          <input id="l-fee" inputMode="decimal" className={`${inputCls} font-mono tnum`} value={fee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        <div className="self-end text-[13px] text-gtext2">
          {usable ? (
            <>
              Advance {sgd(advanceCents(invoice.amountCents, advanceBps))} now · fee{" "}
              {sgd(feeCents(invoice.amountCents, feeBps))} at repayment · you keep{" "}
              {sgd(invoice.amountCents - advanceCents(invoice.amountCents, advanceBps) - feeCents(invoice.amountCents, feeBps))}
            </>
          ) : (
            <span className="text-gerror">{termsError}</span>
          )}
        </div>
        <div className="flex justify-end gap-2 self-end">
          <Btn tone="quiet" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            disabled={!usable || busy}
            title={busy ? "Another transaction is in flight" : undefined}
            onClick={() => usable && onSubmit(advanceBps, feeBps)}
          >
            List now
          </Btn>
        </div>
      </div>
      <p className="mt-3 text-xs text-gneutral">
        Advance + fee must stay within 100% and the advance above 0 (FR-09); the chain reverts InvalidTerms otherwise.
      </p>
    </div>
  );
}
