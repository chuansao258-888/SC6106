import type { ReactNode } from "react";

export function Stamp({ children, tone = "error" }: { children: ReactNode; tone?: "success" | "done" | "error" }) {
  const cls = tone === "success" ? "text-gsuccess" : tone === "done" ? "text-gp" : "text-gerror";
  return <span className={`stamp text-[11px] ${cls}`}>{children}</span>;
}
