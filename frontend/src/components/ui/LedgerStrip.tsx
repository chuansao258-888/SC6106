import type { InvoiceStatus } from "@/components/ui/Chip";

const MAIN: InvoiceStatus[] = ["Registered", "Confirmed", "Listed", "Financed", "Repaid"];
const DEAD_END = new Set<InvoiceStatus>(["Cancelled", "Rejected", "Defaulted"]);

function stripStatuses(status: InvoiceStatus): InvoiceStatus[] {
  return MAIN.filter((s) => s !== "Repaid" || status === "Repaid").concat(
    DEAD_END.has(status) ? [status] : [],
  );
}

function stripProgress(status: InvoiceStatus): number {
  if (DEAD_END.has(status)) return 1;
  const nodes = stripStatuses(status);
  const i = nodes.indexOf(status);
  return i < 0 ? 0 : i / (nodes.length - 1);
}

export function LedgerStrip({ status, compact = false }: { status: InvoiceStatus; compact?: boolean }) {
  const nodes = stripStatuses(status);
  const dead = DEAD_END.has(status);
  const progress = stripProgress(status);
  return (
    <div className={compact ? "w-40" : "w-full"} aria-label={`Lifecycle: ${status}`}>
      <div className="strip-track">
        <div className="strip-fill" style={{ width: `${progress * 100}%` }} />
        {nodes.map((n, i) => {
          const pos = (i / (nodes.length - 1 || 1)) * 100;
          const head = dead ? i === nodes.length - 1 : Math.round(progress * (nodes.length - 1)) === i;
          const done = dead ? i < nodes.length - 1 : i / (nodes.length - 1) <= progress + 0.001;
          return (
            <span
              key={n}
              className="strip-node"
              data-done={done}
              data-head={head}
              style={{
                left: `${pos}%`,
                ...(head && dead
                  ? { background: "var(--color-gerror)", borderColor: "var(--color-gerror)", boxShadow: "0 0 0 4px rgba(239,68,68,0.15)" }
                  : {}),
              }}
              title={n}
            />
          );
        })}
      </div>
      {!compact && (
        <div className="mt-1.5 flex justify-between text-[11px] uppercase tracking-[0.04em] text-gneutral">
          {nodes.map((n) => (
            <span key={n} className={n === status ? "font-medium text-gtext" : undefined}>
              {n.slice(0, 4)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
