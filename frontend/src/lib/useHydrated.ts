"use client";

import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

/** false on the server and during hydration, true after mount; no effect + setState needed. */
export function useHydrated(): boolean {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}
