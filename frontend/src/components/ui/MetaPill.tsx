import type { ReactNode } from "react";

// fixed-height pill: centers reliably next to 38px buttons and 40px inputs
export function MetaPill({ children, cls = "" }: { children: ReactNode; cls?: string }) {
  return (
    <span className={`inline-flex h-7 shrink-0 items-center rounded-full px-3 text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}
