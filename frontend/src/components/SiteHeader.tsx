import Link from "next/link";

import { ConnectWallet } from "@/components/ConnectWallet";
import { HeaderNav } from "@/components/HeaderNav";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-gborder bg-gsurface/80 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center gap-4 px-6">
        <Link href="/" className="flex items-baseline gap-2.5 no-underline">
          <span className="font-display text-lg font-bold tracking-[-0.03em] text-gtext">
            Invoice<span className="text-ggreen">Chain</span>
          </span>
          <span className="hidden text-[11px] uppercase tracking-[0.08em] text-gneutral lg:inline">
            shared receivables registry
          </span>
        </Link>
        <nav className="ml-auto flex items-center gap-1">
          <HeaderNav />
          <ConnectWallet />
        </nav>
      </div>
    </header>
  );
}
