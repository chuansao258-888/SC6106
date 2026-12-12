import type { ReactNode } from "react";

export const inputCls =
  "h-10 w-full rounded-md border border-gborder bg-gsurface px-3.5 text-sm text-gtext placeholder:text-gneutral focus:border-gp focus:shadow-[0_0_0_3px_rgba(99,102,241,0.12)] focus:outline-none";

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="block text-sm" htmlFor={htmlFor}>
        <span className="mb-1.5 block font-medium text-gtext">{label}</span>
        {children}
        {hint && <span className="mt-1 block text-xs text-gtext2">{hint}</span>}
        {error && <span className="mt-1 block text-xs text-gerror">{error}</span>}
      </label>
    </div>
  );
}
