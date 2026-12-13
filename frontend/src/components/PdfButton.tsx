"use client";

// API-09 is JWT + party-gated: the PDF is fetched with the session token and
// opened from a blob URL, never a plain link.

import { useState } from "react";

import { Btn } from "@/components/ui/Btn";
import type { BtnTone } from "@/components/ui/Btn";
import { messageFor } from "@/lib/errors";
import { fetchInvoiceDocumentPdf } from "@/lib/endpoints";

export function PdfButton({
  tokenId,
  label = "View PDF",
  tone = "outline",
  className = "",
}: {
  tokenId: number;
  label?: string;
  tone?: BtnTone;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const url = await fetchInvoiceDocumentPdf(tokenId);
      window.open(url, "_blank", "noopener");
      // the opened tab keeps its own copy once loaded
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(messageFor(e).title);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Btn
        tone={tone}
        className={className}
        disabled={busy}
        title={busy ? "Loading the document…" : "Open the invoice PDF (available to the parties and their financier)"}
        onClick={() => void open()}
      >
        {busy ? "Opening…" : label}
      </Btn>
      {error && <span className="text-[11px] text-gerror">{error}</span>}
    </span>
  );
}
