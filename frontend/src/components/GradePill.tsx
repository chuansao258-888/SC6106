"use client";

// Advisory risk grade (FR-17): A/B/C colour, score, and the fired rules on hover.

import type { Risk } from "@/lib/types";

const CLS = {
  A: "bg-gsuccess/10 text-gsuccess",
  B: "bg-gwarning/10 text-gwarning",
  C: "bg-gerror/10 text-gerror",
} as const;

export function GradePill({ risk }: { risk: Risk }) {
  const rules =
    risk.rules.length > 0
      ? risk.rules.map((r) => `${r.label} ${r.adjustment}`).join(" · ")
      : "no rules fired";
  return (
    <span
      className={`inline-flex h-7 shrink-0 items-center rounded-full px-3 font-mono text-xs font-medium ${CLS[risk.grade]}`}
      title={`${rules}${risk.limitedHistory ? " · limited history" : ""}`}
    >
      {risk.grade} · {risk.score}
    </span>
  );
}
