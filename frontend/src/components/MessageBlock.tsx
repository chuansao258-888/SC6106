"use client";

import type { MessagePair } from "@/lib/errors";

// The TxDialog error styling reused for inline failures (409, validation).
export function MessageBlock({ msg, tone = "error" }: { msg: MessagePair; tone?: "error" | "success" }) {
  const box =
    tone === "success"
      ? "border-gsuccess/40 bg-gsuccess/5"
      : "border-gerror/40 bg-gerror/5";
  const head = tone === "success" ? "text-gsuccess" : "text-gerror";
  return (
    <div className={`rounded-md border px-3 py-2.5 ${box}`}>
      <p className={`text-sm font-medium ${head}`}>{msg.title}</p>
      <p className="mt-0.5 text-sm text-gtext2">{msg.detail}</p>
    </div>
  );
}
