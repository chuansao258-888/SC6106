"use client";

import { useQuery } from "@tanstack/react-query";

import { getMetrics } from "@/lib/endpoints";
import { sgd } from "@/lib/format";

const STEPS = [
  { title: "Register", who: "Supplier", text: "Records the invoice once. The same invoice number cannot be registered again." },
  { title: "Confirm", who: "Buyer", text: "Confirms the debt from its own wallet, which makes the invoice financeable." },
  { title: "Fund", who: "Financier", text: "Pays the advance to the supplier and takes the invoice in the same transaction." },
  { title: "Repay", who: "Buyer", text: "Pays the face value; the financier gets advance plus fee, the supplier the rest." },
];

export function HomeOverview() {
  const metricsQ = useQuery({ queryKey: ["metrics"], queryFn: getMetrics, refetchInterval: 30_000 });
  const m = metricsQ.data;
  const stats = [
    { label: "Invoices registered", value: m ? m.m07.invoices.toLocaleString("en-US") : "—" },
    { label: "Duplicate claims blocked", value: m ? m.m01.rejected.toLocaleString("en-US") : "—" },
    { label: "Advances financed", value: m ? sgd(m.volumeCents) : "—" },
  ];

  return (
    <>
      <section className="mt-14">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-gneutral">How it works</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-xl border border-gborder bg-gsurface p-5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-xs text-gneutral">{String(i + 1).padStart(2, "0")}</span>
                <span className="text-[11px] uppercase tracking-[0.08em] text-gneutral">{s.who}</span>
              </div>
              <p className="mt-3 text-base font-medium">{s.title}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-gtext2">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-10">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-gneutral">On this registry</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-gborder bg-gsurface p-5">
              <dt className="text-sm text-gtext2">{s.label}</dt>
              <dd className="tnum mt-2 text-[28px] font-semibold tracking-[-0.03em]">{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
