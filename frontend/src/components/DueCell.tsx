"use client";

// Due date with live countdown and the overdue state (FR-12); local date,
// UTC instant on hover (UR-05).

import { dueEndUnix } from "@/lib/terms";
import { duration, fmtDate, utcLabel } from "@/lib/format";

export function DueCell({
  dueDate,
  now,
  financed = false,
}: {
  dueDate: string;
  now: number | null;
  financed?: boolean;
}) {
  const end = dueEndUnix(dueDate);
  if (end === null) return <span className="text-sm">{fmtDate(dueDate)}</span>;
  const endMs = end * 1000;
  const title = `${utcLabel(dueDate)} · due at end of day, local ${fmtDate(dueDate)}`;

  if (now === null) return <span className="text-sm text-gtext2">…</span>;

  if (endMs <= now) {
    const days = Math.max(1, Math.floor((now - endMs) / 86_400_000));
    return (
      <span className="text-sm font-medium text-gerror" title={title}>
        {days} d overdue
      </span>
    );
  }
  if (financed) {
    return (
      <span className="text-sm font-medium text-gsuccess" title={title}>
        {duration(endMs - now)} left
      </span>
    );
  }
  const days = Math.ceil((endMs - now) / 86_400_000);
  return (
    <span className="text-sm" title={title}>
      {days} d
    </span>
  );
}
