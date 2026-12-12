import { Btn } from "@/components/ui/Btn";
import { MetaPill } from "@/components/ui/MetaPill";

const STEPS = ["Waiting for signature", "Pending on Sepolia", "Confirmed", "Indexed"];

export type TxPhase = 0 | 1 | 2 | 3;

export function TxDialog({
  title,
  body,
  phase,
  onSign,
  onCancel,
}: {
  title: string;
  body?: string;
  phase: TxPhase;
  onSign?: () => void;
  onCancel?: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Wallet transaction"
    >
      <div className="w-full max-w-md rounded-xl border border-gborder bg-gsurface p-6 shadow-lg">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-lg">{title}</h2>
          <MetaPill cls="bg-gp-soft text-gp-hover">Sepolia</MetaPill>
        </div>
        {body && <p className="text-sm text-gtext2">{body}</p>}
        <ol className="mt-4 space-y-2.5">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-medium ${
                  i < phase
                    ? "border-gsuccess bg-gsuccess/10 text-gsuccess"
                    : i === phase
                      ? "border-gp bg-gp text-white"
                      : "border-gborder text-gneutral"
                }`}
              >
                {i < phase ? "✓" : i + 1}
              </span>
              <span className={i <= phase ? "text-gtext" : "text-gneutral"}>{s}</span>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex justify-end gap-2">
          {phase === 0 ? (
            <>
              <Btn tone="quiet" onClick={onCancel}>
                Cancel
              </Btn>
              <Btn onClick={onSign}>Sign in Wallet</Btn>
            </>
          ) : (
            <span className="text-sm text-gtext2">
              {phase < 3 ? "Completing on testnet…" : "Done — the ledger updated."}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
