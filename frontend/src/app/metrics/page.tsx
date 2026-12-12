"use client";

// FR-18: public registry health from API-12. Plain tiles and CSS bars built
// from Genesis tokens — a chart library would need its own decision first.

import { useQuery } from "@tanstack/react-query";

import { MessageBlock } from "@/components/MessageBlock";
import { PAGE_SHELL } from "@/components/RoleGate";
import { Btn } from "@/components/ui/Btn";
import { MetaPill } from "@/components/ui/MetaPill";
import { PageHead } from "@/components/ui/PageHead";
import { messageFor } from "@/lib/errors";
import { getMetrics } from "@/lib/endpoints";
import { fmtDateTime, sgd } from "@/lib/format";

const GAS_CAPS: Record<string, number | null> = {
  register: 250_000,
  confirm: null,
  list: null,
  fund: 200_000,
  repay: 150_000,
};

const NO_DATA = "no data yet";

function pct(v: number | null): string {
  return v === null ? "—" : `${(v * 100).toFixed(1)}%`;
}

export default function MetricsPage() {
  const metricsQ = useQuery({ queryKey: ["metrics"], queryFn: getMetrics, refetchInterval: 30_000 });
  const m = metricsQ.data ?? null;

  const tiles: { value: string; label: string; tag: string }[] = m
    ? [
        {
          value: `${m.m01.rejected} / ${m.m01.attempts}`,
          label: "Duplicate attempts blocked",
          tag: `M-01 · ${m.m01.rate === null ? NO_DATA : pct(m.m01.rate) + " blocked"}`,
        },
        {
          value: m.m03.medianMinutes === null ? "—" : `${Math.round(m.m03.medianMinutes)} min`,
          label: "Median: register → funded",
          tag: m.m03.medianMinutes === null ? `M-03 · ${NO_DATA}` : `M-03 · ${m.m03.samples} sample${m.m03.samples === 1 ? "" : "s"}`,
        },
        {
          value: m.m05.lifecycleGas === null ? "—" : m.m05.lifecycleGas.toLocaleString("en-US"),
          label: "Gas: register → repay",
          tag: m.m05.lifecycleGas === null ? `M-05 · ${NO_DATA}` : "M-05 · gas / lifecycle",
        },
        {
          value: m.m07.rate === null ? "—" : pct(m.m07.rate),
          label: "Transitions with events",
          tag: `M-07 · ${m.m07.withEvents}/${m.m07.invoices} invoices`,
        },
        { value: sgd(m.volumeCents), label: "Financed volume (advances)", tag: "FR-11 · on-chain tSGD" },
        {
          value: m.defaultRate === null ? "—" : pct(m.defaultRate),
          label: "Default rate",
          tag: `X5 · financed → defaulted`,
        },
        {
          value: m.indexer.lagSeconds === null ? "—" : `${Math.round(m.indexer.lagSeconds)} s`,
          label: "Indexer lag behind head",
          tag: m.indexer.lagSeconds === null ? `NFR-03 · ${NO_DATA}` : "NFR-03 · target ≤ 30 s",
        },
      ]
    : [];

  const perTx = m ? Object.entries(m.m05.perTx) : [];
  const maxGas = Math.max(1, ...perTx.map(([, v]) => v ?? 0));

  return (
    <main className={PAGE_SHELL}>
      <PageHead
        kicker="FR-18 · programme metrics"
        title="Registry health"
        desc="Live values from the indexed chain — the same numbers the scenario suite reports (G-1, G-3, G-5, G-7)."
        right={
          <div className="flex items-center gap-3">
            {m && (
              <MetaPill cls={m.indexer.lagSeconds !== null && m.indexer.lagSeconds <= 30 ? "bg-gsuccess/10 text-gsuccess" : "bg-galt text-gtext2"}>
                block {m.indexer.lastBlock.toLocaleString("en-US")}
              </MetaPill>
            )}
            <Btn tone="outline" disabled={metricsQ.isFetching} onClick={() => void metricsQ.refetch()}>
              {metricsQ.isFetching ? "Refreshing…" : "Refresh"}
            </Btn>
          </div>
        }
      />

      {metricsQ.isError && <MessageBlock msg={messageFor(metricsQ.error)} />}
      {metricsQ.isLoading && <p className="text-sm text-gtext2">Loading metrics…</p>}

      {m && (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.label} className="lift rounded-xl border border-gborder bg-gsurface p-5">
                <p className="font-mono text-2xl font-medium tnum text-gtext">{t.value}</p>
                <p className="mt-1.5 text-sm">{t.label}</p>
                <p className="mt-0.5 font-mono text-[11px] text-gneutral">{t.tag}</p>
              </div>
            ))}
          </div>

          <section className="mt-10">
            <h2 className="mb-1 text-base">Gas per transaction (M-05)</h2>
            <p className="mb-4 text-[13px] text-gtext2">
              Median gas per lifecycle write, from indexed receipts (NFR-01 caps: register ≤ 250k · fund ≤ 200k ·
              repay ≤ 150k).
            </p>
            <div className="rounded-xl border border-gborder bg-gsurface p-6">
              {perTx.length === 0 || perTx.every(([, v]) => v === null) ? (
                <p className="text-sm text-gtext2">{NO_DATA} — run a lifecycle and the bars fill in.</p>
              ) : (
                <ul className="space-y-3">
                  {perTx.map(([name, value]) => (
                    <li key={name} className="grid grid-cols-[84px_1fr_96px] items-center gap-3 text-sm">
                      <span className="capitalize">{name}</span>
                      <span className="h-2.5 overflow-hidden rounded-full bg-galt">
                        {value !== null && (
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.round((value / maxGas) * 100))}%`,
                              background:
                                GAS_CAPS[name] !== null && value > (GAS_CAPS[name] as number)
                                  ? "var(--color-gerror)"
                                  : "var(--color-gp)",
                            }}
                          />
                        )}
                      </span>
                      <span className="text-right font-mono text-[13px] tnum text-gtext2">
                        {value === null ? NO_DATA : value.toLocaleString("en-US")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="mt-10 grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-gborder bg-gsurface p-6">
              <h2 className="text-base">Duplicate defence (M-01)</h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <KV k="Attempts" v={String(m.m01.attempts)} />
                <KV k="Rejected" v={String(m.m01.rejected)} />
                <KV k="Rejection rate" v={m.m01.rate === null ? NO_DATA : pct(m.m01.rate)} />
                <KV k="Invoices with events" v={`${m.m07.withEvents} / ${m.m07.invoices}`} />
              </dl>
            </div>
            <div className="rounded-xl border border-gborder bg-gsurface p-6">
              <h2 className="text-base">Indexer</h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <KV k="Last block" v={m.indexer.lastBlock.toLocaleString("en-US")} />
                <KV
                  k="Block time"
                  v={m.indexer.lastBlockTime ? fmtDateTime(m.indexer.lastBlockTime) : "—"}
                />
                <KV
                  k="Lag"
                  v={m.indexer.lagSeconds === null ? NO_DATA : `${Math.round(m.indexer.lagSeconds)} s`}
                />
                <KV k="Default rate" v={m.defaultRate === null ? NO_DATA : pct(m.defaultRate)} />
              </dl>
            </div>
          </section>

          {m.m03.medianMinutes === null && m.m05.lifecycleGas === null && m.m01.attempts === 0 && (
            <p className="mt-8 text-xs text-gneutral">
              The registry is empty — register, confirm and fund an invoice and these tiles fill from real
              transactions (FR-15).
            </p>
          )}
        </>
      )}
    </main>
  );
}

function KV({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-gborder pb-1.5 last:border-0">
      <dt className="text-[13px] text-gtext2">{k}</dt>
      <dd className="font-mono text-[13px] font-medium tnum">{v}</dd>
    </div>
  );
}

