// Pure helpers for the role pages: money and term arithmetic (FR-09, ADR-004),
// due-date windows (FR-12, FR-13), receipt log decoding (FR-05) and index
// polling (UR-03). Packages-only imports so `node --test` loads this directly.

import { decodeEventLog } from "viem";
import type { Hex } from "viem";

import { invoiceRegistryAbi } from "./abi.ts";

// ---------- amounts and percents ----------

const SGD_INPUT = /^\d{1,12}(?:\.\d{1,2})?$/;

/** "1,234.56" -> 123456 cents; null when the input is not an SGD amount. */
export function centsFromSgd(input: string): number | null {
  const s = input.replace(/,/g, "").trim();
  if (!SGD_INPUT.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

/** percent -> basis points, rounded to whole bps; null when unusable. */
export function bpsFromPct(pct: number): number | null {
  if (!Number.isFinite(pct)) return null;
  const bps = Math.round(pct * 100);
  if (bps < 0 || bps > 10_000) return null;
  return bps;
}

export function pctFromBps(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2);
}

/** FR-09 preconditions enforced in the UI so `list` cannot revert InvalidTerms. */
export function listTermsError(advancePct: number, feePct: number): string | null {
  if (!Number.isFinite(advancePct) || advancePct <= 0) return "Advance must be more than 0%.";
  if (!Number.isFinite(feePct) || feePct < 0) return "Fee cannot be negative.";
  if (advancePct + feePct > 100) return "Advance + fee must stay within 100%.";
  return null;
}

// Rounding is down at each multiplication (Tech Spec §2.4).
export function advanceCents(amountCents: number, advanceBps: number): number {
  return Math.floor((amountCents * advanceBps) / 10_000);
}

export function feeCents(amountCents: number, feeBps: number): number {
  return Math.floor((amountCents * feeBps) / 10_000);
}

/** What repayment pays the financier: advance + flat fee. */
export function financierShareCents(amountCents: number, advanceBps: number, feeBps: number): number {
  return advanceCents(amountCents, advanceBps) + feeCents(amountCents, feeBps);
}

// ---------- dates ----------

// Dates on chain are UTC days: the API validates and the indexer projects them in
// UTC, so local midnight east of Greenwich would land on the previous day.
function utcDayStart(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(ms) ? null : Math.floor(ms / 1000);
}

/** Registration args: issue = 00:00:00 UTC of its day, due = 23:59:59 UTC of its day. */
export function issueUnix(dateStr: string): number | null {
  return utcDayStart(dateStr);
}

export function dueEndUnix(dateStr: string): number | null {
  const start = utcDayStart(dateStr);
  return start === null ? null : start + 86_399;
}

/** FR-05 date checks before register; which check failed, or null when both pass. */
export function termsDateError(issueDate: string, dueDate: string, nowMs: number): "incomplete" | "duePast" | "issueFuture" | null {
  const issue = issueUnix(issueDate);
  const due = dueEndUnix(dueDate);
  if (issue === null || due === null) return "incomplete";
  const nowS = Math.floor(nowMs / 1000);
  if (due <= nowS) return "duePast";
  if (issue > nowS) return "issueFuture";
  return null;
}

/** Past the end of the due day the invoice is overdue (FR-12 badge). */
export function isOverdue(dueDate: string, nowMs: number): boolean {
  const end = dueEndUnix(dueDate);
  return end !== null && nowMs > end * 1000;
}

/** Epoch ms from which declareDefault becomes valid: due + grace (FR-13). */
export function defaultAvailableAt(dueDate: string, graceSeconds: bigint | number): number | null {
  const end = dueEndUnix(dueDate);
  return end === null ? null : (end + Number(graceSeconds)) * 1000;
}

/** Whole calendar days from now to the due date (negative when past). */
export function daysToDue(dueDate: string, nowMs: number): number | null {
  const end = dueEndUnix(dueDate);
  if (end === null) return null;
  return Math.ceil((end * 1000 - nowMs) / 86_400_000);
}

// ---------- register receipt ----------

interface ReceiptLogLike {
  address?: string;
  data: Hex;
  topics: readonly Hex[];
}

/**
 * The invoice id from the InvoiceRegistered log of the register receipt
 * (Tech Spec §5.2); null when the receipt carries none (reverted or foreign tx).
 */
export function parseRegisteredTokenId(logs: readonly ReceiptLogLike[]): number | null {
  for (const log of logs) {
    try {
      const ev = decodeEventLog({
        abi: invoiceRegistryAbi,
        data: log.data,
        topics: [...log.topics] as [Hex, ...Hex[]],
      });
      if (ev.eventName === "InvoiceRegistered") {
        const id = (ev.args as { id?: unknown }).id;
        return typeof id === "bigint" ? Number(id) : null;
      }
    } catch {
      // Logs from other contracts or events do not decode against this ABI.
    }
  }
  return null;
}

// ---------- indexing poll (UR-03) ----------

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Poll `check` until it returns true or the timeout runs out; true = the write
 * is visible in the API. Transient check failures are retried until the window
 * ends (the indexer may not have caught up while the API briefly errors).
 */
export async function pollUntil(
  check: () => Promise<boolean>,
  opts: { intervalMs?: number; timeoutMs?: number } = {},
): Promise<boolean> {
  const intervalMs = opts.intervalMs ?? 3_000;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await check()) return true;
    } catch {
      // keep polling: an unindexed invoice may 404 until the indexer arrives
    }
    if (Date.now() + intervalMs > deadline) return false;
    await sleep(intervalMs);
  }
}

/** A check for useTx's waitIndexed: polls `read` until `is` holds or the window closes. */
export function pollState<T>(
  read: () => Promise<T>,
  is: (value: T) => boolean,
  opts?: { intervalMs?: number; timeoutMs?: number },
): () => Promise<boolean> {
  return () => pollUntil(async () => is(await read()), opts);
}
