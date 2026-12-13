// API shapes of Tech Spec §4 in one file: any difference between what the
// backend returns and what the pages render is fixed here and nowhere else.
import type { Address, Hex } from "viem";

export type StatusName =
  | "Registered"
  | "Confirmed"
  | "Listed"
  | "Financed"
  | "Repaid"
  | "Defaulted"
  | "Rejected"
  | "Cancelled";

export type ParticipantRole = "supplier" | "buyer" | "financier";

// ParticipantRegistry.Role enum (Tech Spec §2.2): None=0, Supplier=1, Buyer=2, Financier=3.
export const ROLE_ENUM: Record<ParticipantRole, number> = {
  supplier: 1,
  buyer: 2,
  financier: 3,
};

export interface Listing {
  advanceBps: number;
  feeBps: number;
  financier: Address | null;
  advanceCents: number | null;
  fundedAt: string | null;
  repaidAt: string | null;
}

export interface RiskRule {
  id: string;
  label: string;
  adjustment: number;
}

export interface Risk {
  score: number;
  grade: "A" | "B" | "C";
  rules: RiskRule[];
  limitedHistory: boolean;
}

export interface Invoice {
  tokenId: number;
  invoiceKey: Hex;
  supplier: Address;
  buyer: Address;
  invoiceNo: string | null;
  amountCents: number;
  issueDate: string; // "YYYY-MM-DD"
  dueDate: string; // "YYYY-MM-DD"
  docHash: Hex;
  status: StatusName;
  registeredAt: string;
  confirmedAt: string | null;
  updatedAt: string;
  listing: Listing | null;
}

export interface InvoicePage {
  items: Invoice[];
  page: number;
  pageSize: number;
  total: number;
}

// API-08: invoice detail plus the advisory risk score (FR-17).
export interface InvoiceDetail extends Invoice {
  risk: Risk | null;
}

// API-11: marketplace row = invoice + risk + tenor.
export interface MarketListing extends Invoice {
  risk: Risk;
  tenorDays: number;
}

// API-10: decoded chain event (public timeline, FR-15).
export interface ChainEvent {
  name: string;
  contract: string;
  txHash: Hex;
  blockNumber: number;
  blockTime: string;
  args: Record<string, unknown>;
}

// API-06 response.
export interface PrepareResult {
  draftId: string;
  invoiceNoHash: Hex;
  invoiceKey: Hex;
  docHash: Hex;
}

export type IdentityKind = "company" | "individual";

// POST /verification response: the identity plus the verifier's mined tx hash.
export interface VerificationResult {
  address: Address;
  kind: IdentityKind;
  name: string;
  uen: string;
  uenHash: Hex;
  txHash: Hex;
}

// One stored identity profile (individual or company).
export interface IdentityProfile {
  kind: IdentityKind;
  name: string;
  uen: string;
  uenHash: Hex;
}

// GET /me: identity state for the signed-in wallet. roles is validated
// through parseVerifyRoles before use.
export interface MeProfile {
  address: Address;
  roles: unknown;
  verified: boolean;
  profile: IdentityProfile | null;
  profiles: IdentityProfile[];
}

// API-05 participant rows.
export interface Participant {
  address: Address;
  role: ParticipantRole;
  uen: string;
  uenHash: Hex;
  name: string;
  active: boolean;
  createdAt: string;
}

// API-12 metrics; every aggregate is null until its first sample exists.
export interface Metrics {
  m01: { attempts: number; rejected: number; rate: number | null };
  m03: { medianMinutes: number | null; samples: number };
  m05: {
    lifecycleGas: number | null;
    perTx: {
      register: number | null;
      confirm: number | null;
      list: number | null;
      fund: number | null;
      repay: number | null;
    };
  };
  m07: { invoices: number; withEvents: number; rate: number | null };
  volumeCents: number;
  defaultRate: number | null;
  indexer: { lastBlock: number; lastBlockTime: string | null; lagSeconds: number | null };
}
