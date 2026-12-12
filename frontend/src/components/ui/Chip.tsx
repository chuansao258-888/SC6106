export type InvoiceStatus =
  | "Registered"
  | "Confirmed"
  | "Listed"
  | "Financed"
  | "Repaid"
  | "Rejected"
  | "Cancelled"
  | "Defaulted";

const MAP: Record<InvoiceStatus, [string, string | null]> = {
  Registered: ["warning", "Awaiting buyer"],
  Confirmed: ["success", null],
  Listed: ["info", null],
  Financed: ["info", null],
  Repaid: ["success", null],
  Rejected: ["error", null],
  Cancelled: ["neutral", null],
  Defaulted: ["error", null],
};

const CLS: Record<string, string> = {
  warning: "bg-gwarning/10 text-gwarning",
  success: "bg-gsuccess/10 text-gsuccess",
  info: "bg-gp-soft text-gp-hover",
  error: "bg-gerror/10 text-gerror",
  neutral: "bg-galt text-gtext2",
};

export function Chip({ status }: { status: InvoiceStatus }) {
  const [tone, extra] = MAP[status] ?? ["neutral", null];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${CLS[tone]}`}>
      {status}
      {extra && <span className="text-[11px] font-normal opacity-80">· {extra}</span>}
    </span>
  );
}
