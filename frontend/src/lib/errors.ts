// UR-02: every revert in the four ABIs and every API error code maps to a
// plain-English title + next step. Packages-only imports.

export interface MessagePair {
  title: string;
  detail: string;
}

const STATUS_NAMES = [
  "unknown",
  "Registered",
  "Confirmed",
  "Listed",
  "Financed",
  "Repaid",
  "Defaulted",
  "Rejected",
  "Cancelled",
];

const ROLE_NAMES = ["no role", "Supplier", "Buyer", "Financier"];

const REJECT_REASONS = [
  "",
  "invoice not recognised",
  "wrong amount",
  "wrong dates",
  "other",
];

function duration(ms: number): string {
  if (ms <= 0) return "a minute";
  const min = Math.floor(ms / 60000);
  const days = Math.floor(min / 1440);
  const hours = Math.floor((min % 1440) / 60);
  const mins = min % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins.toString().padStart(2, "0")}m`;
  return `${mins}m`;
}

function num(args: readonly unknown[] | undefined, i: number): bigint {
  const v = args?.[i];
  return typeof v === "bigint" ? v : BigInt(Number(v ?? 0));
}

/**
 * One entry per `type: "error"` name across the four ABIs (TC-F02 checks this).
 * `dynamic` entries fold decoded args into the detail instead of the static one.
 */
export const revertMessages: Record<string, MessagePair & { dynamic?: boolean }> = {
  // MockStablecoin (OZ ERC20 + faucet)
  ERC20InsufficientAllowance: {
    title: "Allowance too low",
    detail: "The token allowance granted to this contract is below the amount needed. Approve a larger tSGD amount, then retry.",
  },
  ERC20InsufficientBalance: {
    title: "Not enough tSGD",
    detail: "The sending wallet holds less tSGD than this transaction needs. Use the faucet on the home page to claim test tokens, then retry.",
  },
  ERC20InvalidApprover: {
    title: "Invalid token approver",
    detail: "The token rejected the approval request. Retry from the wallet that owns the tokens; if it persists, report this as a bug.",
  },
  ERC20InvalidReceiver: {
    title: "Invalid token receiver",
    detail: "The transfer target is not a valid recipient. Check the destination address and retry.",
  },
  ERC20InvalidSender: {
    title: "Invalid token sender",
    detail: "The token rejected the sender of this transfer. Retry from the wallet that owns the tokens.",
  },
  ERC20InvalidSpender: {
    title: "Invalid token spender",
    detail: "The approved spender address is not usable. Retry the approve step against the pool address shown on the page.",
  },
  FaucetCooldown: {
    dynamic: true,
    title: "Faucet on cooldown",
    detail: "The faucet grants once every 24 hours.",
  },
  // ParticipantRegistry (OZ AccessControl + own errors)
  AccessControlBadConfirmation: {
    title: "Wrong account confirming",
    detail: "Only the account itself can renounce its own role. Sign in with that wallet and retry.",
  },
  AccessControlUnauthorizedAccount: {
    title: "Wallet not authorised",
    detail: "This wallet does not hold the role the operation requires. Ask an admin to grant the role from the admin dashboard.",
  },
  RoleAlreadyHeld: {
    title: "Role already assigned",
    detail: "This wallet already has this role. Choose another role or use a different wallet.",
  },
  UenMismatch: {
    title: "UEN does not match",
    detail: "This wallet is already tied to a different UEN. One wallet keeps one company identity; use another wallet for another company.",
  },
  InvalidRole: {
    title: "Unknown role",
    detail: "Pick Supplier, Buyer or Financier when adding a role.",
  },
  NotOnboarded: {
    title: "Wallet not in the register",
    detail: "This address has no verified identity yet, so there is nothing to suspend or reactivate. The wallet verifies itself on the Account page first.",
  },
  NotVerified: {
    title: "Identity not verified",
    detail: "This wallet has no verified identity yet. Open the Account page to verify as a company or an individual, then add roles.",
  },
  CompanyRequired: {
    title: "Company identity needed",
    detail: "Supplier and buyer require a verified company UEN. Verify a company on the Account page first; an individual can still be a financier.",
  },
  UenRoleTaken: {
    title: "UEN + role already registered",
    detail: "Another wallet already holds this UEN for this role. Use a different UEN or role, or add it from the wallet that owns this one.",
  },
  ZeroAddress: {
    title: "Missing address",
    detail: "A required address field was left empty. Fill it in and retry.",
  },
  // InvoiceRegistry (OZ ERC721 + AccessControl + Pause + own errors)
  DuplicateInvoice: {
    dynamic: true,
    title: "Invoice already in the registry",
    detail: "An active invoice with the same supplier UEN, buyer UEN and invoice number already exists. The duplicate attempt is recorded.",
  },
  SameParty: {
    title: "Company already on this invoice",
    detail: "The same company cannot be on two sides of one invoice. Check the supplier, buyer and financier details.",
  },
  ERC721IncorrectOwner: {
    title: "Token already moved",
    detail: "The receivable token is no longer owned by the sender of this transfer. Refresh the invoice page and retry from its current holder.",
  },
  ERC721InsufficientApproval: {
    title: "Token not approved",
    detail: "The operator is not approved to move this receivable token. Have the holder approve it, then retry.",
  },
  ERC721InvalidApprover: {
    title: "Invalid token approver",
    detail: "The approval came from an address that cannot approve this token. Retry from the token holder.",
  },
  ERC721InvalidOperator: {
    title: "Invalid token operator",
    detail: "The approved operator address is not usable. Retry with the correct operator.",
  },
  ERC721InvalidOwner: {
    title: "Invalid token owner",
    detail: "This receivable has no valid owner. Report this as a bug if it persists.",
  },
  ERC721InvalidReceiver: {
    title: "Invalid receivable receiver",
    detail: "The transfer target cannot hold this receivable. Check the destination address and retry.",
  },
  ERC721InvalidSender: {
    title: "Invalid receivable sender",
    detail: "The sender does not hold this receivable token. Refresh the invoice and retry.",
  },
  ERC721NonexistentToken: {
    title: "Invoice not found",
    detail: "No token exists with that id. Refresh the list; it may have been registered after this page loaded.",
  },
  EnforcedPause: {
    title: "System paused",
    detail: "An admin paused this contract, so register, list and fund are stopped; repayment stays open. Wait for the banner to clear.",
  },
  ExpectedPause: {
    title: "System not paused",
    detail: "This operation is only allowed while the contract is paused.",
  },
  InvalidReason: {
    dynamic: true,
    title: "Unknown reject reason",
    detail: "Pick one of the four listed reasons when rejecting an invoice.",
  },
  InvalidStatus: {
    dynamic: true,
    title: "Invoice is in the wrong state",
    detail: "This action is not allowed in the invoice's current lifecycle state. Refresh the invoice and retry.",
  },
  InvalidTerms: {
    title: "Invalid terms",
    detail: "Dates or splits are out of range: due date must follow issue date and percentages must stay within 100%. Fix the fields and retry.",
  },
  NotActive: {
    dynamic: true,
    title: "Participant not active",
    detail: "The account is suspended for its role. An admin can reactivate it from the admin dashboard.",
  },
  NotInvoiceBuyer: {
    title: "Not the buyer of this invoice",
    detail: "Only the buyer wallet recorded on this invoice can take this action. Sign in with that wallet.",
  },
  NotInvoiceSupplier: {
    title: "Not the supplier of this invoice",
    detail: "Only the supplier wallet recorded on this invoice can take this action. Sign in with that wallet.",
  },
  TransferRestricted: {
    title: "Receivable transfer restricted",
    detail: "This receivable can only move through the registry's own flows (confirm, fund, repay). Free transfers are blocked.",
  },
  // FinancingPool (OZ SafeERC20, ReentrancyGuard, Pause + own errors)
  GracePeriodNotOver: {
    dynamic: true,
    title: "Grace period still running",
    detail: "Default can only be declared after the grace period ends.",
  },
  GracePeriodTooLong: {
    dynamic: true,
    title: "Grace period too long",
    detail: "The requested grace period exceeds the configured maximum. Lower it and retry.",
  },
  InvoiceOverdue: {
    dynamic: true,
    title: "Invoice is overdue",
    detail: "The due date has passed, so this invoice can no longer be listed or funded. The buyer can still repay it, or the financier can declare default.",
  },
  NotTokenHolder: {
    title: "Receivable not held",
    detail: "Only the wallet that holds this receivable token can act on the listing. Sign in with that wallet.",
  },
  ReentrancyGuardReentrantCall: {
    title: "Transaction refused",
    detail: "The contract refused a nested call. Retry once; if it persists, report this as a bug.",
  },
  SafeERC20FailedOperation: {
    title: "Token transfer failed",
    detail: "The tSGD transfer did not succeed (balance or allowance too low). Check the wallet's tSGD balance and approval, then retry.",
  },
};

/** API error codes from Tech Spec §4 (the ones the UI must explain). */
export const apiMessages: Record<string, MessagePair> = {
  NO_DOCUMENT: {
    title: "No document attached",
    detail: "The supplier registered this invoice without a PDF.",
  },
  UEN_MISMATCH: {
    title: "UEN does not match",
    detail: "This wallet is already tied to a different UEN. One wallet keeps one company identity; use another wallet for another company.",
  },
  VERIFIER_UNAVAILABLE: {
    title: "Verification service offline",
    detail: "The automatic identity check is not reachable right now. Nothing was saved; try again in a moment.",
  },
  DUPLICATE_INVOICE: {
    title: "Invoice already registered",
    detail: "An active invoice with this UEN and invoice number already exists. Reuse is refused by design; if this is a genuinely new invoice, change the number and retry.",
  },
  INVALID_PDF: {
    title: "PDF rejected",
    detail: "The upload is not a readable PDF invoice. Export the document again and re-upload.",
  },
  INVALID_FIELDS: {
    title: "Some fields are invalid",
    detail: "Fix the highlighted fields. The buyer on an invoice must be an active Buyer wallet, and a company name needs a valid UEN.",
  },
  NONCE_EXPIRED: {
    title: "Sign-in request expired",
    detail: "The sign-in request timed out after 5 minutes. Press Sign in again.",
  },
  WRONG_CHAIN: {
    title: "Signed for the wrong network",
    detail: "The sign-in message was signed on another network. Switch MetaMask to the target network, then sign in again.",
  },
  INVALID_SIGNATURE: {
    title: "Signature rejected",
    detail: "The server could not verify your signature. Press Sign in again and approve in MetaMask.",
  },
  UNAUTHENTICATED: {
    title: "Session expired",
    detail: "Your sign-in is no longer valid. Press Sign in again.",
  },
  FORBIDDEN: {
    title: "Not permitted for your role",
    detail: "Your participant role cannot perform this action. The role dashboard only shows actions you are allowed to take.",
  },
};

const CANCELLED: MessagePair = {
  title: "You cancelled in MetaMask",
  detail: "Nothing was submitted. Start the action again when you are ready.",
};
const WRONG_NETWORK: MessagePair = {
  title: "Wrong network",
  detail: "Use the switch button in the banner above to move MetaMask to the target network, then retry.",
};

interface WalkNode {
  name?: string;
  // viem's ContractFunctionRevertedError decodes to data.errorName (LB-02b); data.name kept for other shapes
  data?: { name?: string; errorName?: string; args?: readonly unknown[] };
  cause?: unknown;
  shortMessage?: string;
  message?: string;
}

export function messageFor(error: unknown): MessagePair {
  if (error == null) {
    return { title: "Unexpected error", detail: "No error details were returned. Retry, and check the browser console if it persists." };
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && apiMessages[code]) return apiMessages[code];

  // Walk the viem/BaseError cause chain; the decoded custom error (if any) is
  // either the node's own name or its `data` (ContractFunctionRevertedError).
  const seen = new Set<unknown>();
  let cur: unknown = error;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as WalkNode;
    if (e.data?.name && revertMessages[e.data.name]) return expand(e.data.name, e.data.args);
    if (e.data?.errorName && revertMessages[e.data.errorName]) return expand(e.data.errorName, e.data.args);
    if (e.name === "UserRejectedRequestError") return CANCELLED;
    if (e.name === "ChainMismatchError") return WRONG_NETWORK;
    if (e.name && revertMessages[e.name]) return expand(e.name, (e as { args?: readonly unknown[] }).args);
    cur = e.cause;
  }

  const msg = extractMessage(error);
  // Some nodes return the revert only as text ("reverted with custom error 'SameParty()'"),
  // with no data viem can decode; the name is still enough for the static message.
  const named = /custom error '(\w+)\(/.exec(msg);
  if (named && revertMessages[named[1]]) return revertMessages[named[1]];
  if (/user rejected|rejected the request|cancelled|declined|4001/i.test(msg)) return CANCELLED;
  if (/chain mismatch|different from the active chain|unrecognized chain|wrong network/i.test(msg)) return WRONG_NETWORK;
  if (!msg) return { title: "Unexpected error", detail: "Retry, and check the browser console if it persists." };
  const firstLine = msg.split("\n")[0].slice(0, 140);
  return {
    title: firstLine,
    detail: msg.length > firstLine.length ? msg.slice(0, 600) : "Retry, and check the browser console if it persists.",
  };
}

function expand(name: string, args: readonly unknown[] | undefined): MessagePair {
  const base = revertMessages[name];
  const staticDetail = base.dynamic ? undefined : base.detail;
  if (staticDetail) return { title: base.title, detail: staticDetail };
  switch (name) {
    case "FaucetCooldown": {
      const availableAt = num(args, 0);
      const leftMs = Number(availableAt) * 1000 - Date.now();
      return {
        title: base.title,
        detail:
          leftMs > 0
            ? `You can claim test tokens again in ${duration(leftMs)}.`
            : "The cooldown has just ended; try the faucet again.",
      };
    }
    case "GracePeriodNotOver": {
      const leftMs = Number(num(args, 0)) * 1000 - Date.now();
      return {
        title: base.title,
        detail:
          leftMs > 0
            ? `Default can be declared in ${duration(leftMs)}. Until then the repayment window stays open.`
            : "The grace period has just ended; try again.",
      };
    }
    case "DuplicateInvoice":
      return {
        title: base.title,
        detail: `Token #${num(args, 1)} is already active for the same supplier UEN, buyer UEN and invoice number. The duplicate attempt is recorded.`,
      };
    case "InvalidStatus": {
      const st = STATUS_NAMES[Number(num(args, 1))] ?? "unknown";
      return {
        title: base.title,
        detail: `Invoice #${num(args, 0)} is ${st}, which does not allow this action. Refresh the invoice and retry.`,
      };
    }
    case "NotActive":
      return {
        title: base.title,
        detail: `The wallet ${shortAddr(String(args?.[0] ?? ""))} is not active as ${ROLE_NAMES[Number(num(args, 1))] ?? "its role"}. An admin can reactivate it from the admin dashboard.`,
      };
    case "InvalidReason":
      return {
        title: base.title,
        detail: `Reason ${String(args?.[0] ?? "?")} is not one of the listed reject reasons (${REJECT_REASONS.slice(1).join(", ")}). Pick a listed reason and retry.`,
      };
    case "GracePeriodTooLong":
      return {
        title: base.title,
        detail: `The maximum grace period is ${duration(Number(num(args, 0)) * 1000)}. Lower the value and retry.`,
      };
    case "InvoiceOverdue": {
      const due = new Date(Number(num(args, 1)) * 1000);
      return {
        title: base.title,
        detail: `Invoice #${num(args, 0)} was due ${isNaN(due.getTime()) ? "earlier" : due.toDateString()}. Overdue invoices can be repaid or declared default, but not listed or funded.`,
      };
    }
    default:
      return { title: base.title, detail: base.detail };
  }
}

function shortAddr(a: string) {
  return a.length > 10 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

function extractMessage(error: unknown): string {
  let cur: unknown = error;
  let deepest = "";
  while (cur && typeof cur === "object") {
    const e = cur as { shortMessage?: string; message?: string; cause?: unknown };
    const m = (e.shortMessage || e.message || "").trim();
    if (m) deepest = m;
    cur = e.cause;
  }
  if (!deepest && typeof error === "string") deepest = error;
  return deepest;
}
