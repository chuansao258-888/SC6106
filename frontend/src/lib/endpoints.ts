// Typed API calls (Tech Spec §4). Every path and query the pages use lives
// here so a shape change touches one file. Auth follows the API table:
// events and metrics are public, everything else sends the JWT.

import { apiGet, apiRequest } from "./api";
import { pollState } from "./terms";
import type {
  ChainEvent,
  Invoice,
  InvoiceDetail,
  InvoicePage,
  MarketListing,
  Metrics,
  Participant,
  PrepareResult,
} from "./types";

export function listInvoices(params: { role?: string; status?: string } = {}): Promise<InvoicePage> {
  const qs = new URLSearchParams();
  if (params.role) qs.set("role", params.role);
  if (params.status) qs.set("status", params.status);
  const query = qs.toString();
  const suffix = query ? `?${query}` : "";
  return apiGet<InvoicePage>(`/invoices${suffix}`);
}

export function getInvoice(tokenId: number): Promise<InvoiceDetail> {
  return apiGet<InvoiceDetail>(`/invoices/${tokenId}`);
}

export function listEvents(tokenId: number): Promise<ChainEvent[]> {
  return apiGet<ChainEvent[]>(`/invoices/${tokenId}/events`, { auth: false });
}

/** API-11 — financier marketplace. */
export function listOpenListings(): Promise<MarketListing[]> {
  return apiGet<MarketListing[]>("/listings?status=open");
}

/** API-06 — multipart upload; 409 DUPLICATE_INVOICE / 422 INVALID_PDF / INVALID_FIELDS. */
export function prepareInvoice(form: FormData): Promise<PrepareResult> {
  return apiRequest<PrepareResult>("/invoices/prepare", { method: "POST", form });
}

/** API-04 — admin only; returns the profile plus the uenHash for the onboard tx. */
export function createParticipant(body: {
  address: string;
  role: "supplier" | "buyer" | "financier";
  uen: string;
  name: string;
}): Promise<Participant> {
  return apiRequest<Participant>("/participants", { method: "POST", body });
}

/** API-05 — admin only. */
export function listParticipants(): Promise<Participant[]> {
  return apiGet<Participant[]>("/participants");
}

/** API-12 — public. */
export function getMetrics(): Promise<Metrics> {
  return apiGet<Metrics>("/metrics", { auth: false });
}

/** API-09 — party-gated PDF; returns a blob URL the caller must revoke. */
export async function fetchInvoiceDocumentPdf(tokenId: number): Promise<string> {
  const blob = await apiRequest<Blob>(`/invoices/${tokenId}/document`, { binary: true });
  return URL.createObjectURL(blob);
}

/**
 * Waits until the indexed projection shows this invoice in the wanted state.
 * The receipt arrives before the indexer's next poll, so one read is not enough.
 */
export function invoiceReaches(tokenId: number, is: (inv: Invoice) => boolean): () => Promise<boolean> {
  return pollState(() => getInvoice(tokenId), is);
}
