import type { ReactNode } from "react";

export function PageHead({
  kicker,
  title,
  desc,
  right,
}: {
  kicker: string;
  title: string;
  desc?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-xl">
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-gneutral">{kicker}</p>
        <h1 className="mt-1 text-[32px] leading-[1.15]">{title}</h1>
        {desc && <p className="mt-1.5 text-[15px] leading-relaxed text-gtext2">{desc}</p>}
      </div>
      {right}
    </div>
  );
}
