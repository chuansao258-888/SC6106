import type { ButtonHTMLAttributes, ReactNode } from "react";

const tones = {
  solid:
    "bg-gp text-white hover:bg-gp-hover hover:-translate-y-px hover:shadow-[0_4px_12px_rgba(99,102,241,0.35)]",
  outline:
    "border border-gborder bg-transparent text-gtext hover:bg-galt hover:-translate-y-px",
  danger:
    "border border-gerror/40 bg-transparent text-gerror hover:bg-gerror/10 hover:-translate-y-px",
  quiet: "text-gtext2 hover:bg-galt hover:text-gtext",
} as const;

export type BtnTone = keyof typeof tones;

export function Btn({
  children,
  tone = "solid",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: BtnTone; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-[38px] items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-all duration-200 disabled:pointer-events-none disabled:opacity-40 ${tones[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
