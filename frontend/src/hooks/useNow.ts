"use client";

// Wall-clock ticks for countdowns and overdue flags. null until the timer
// fires: render stays pure and the prerender deterministic (the FaucetCard
// countdown follows the same pattern).

import { useEffect, useState } from "react";

export function useNow(intervalMs = 30_000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 100);
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [intervalMs]);
  return now;
}
