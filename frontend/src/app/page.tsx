import { FaucetCard } from "@/components/FaucetCard";
import { HeroConnect } from "@/components/HeroConnect";
import { HomeOverview } from "@/components/HomeOverview";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-[1280px] px-6 py-12">
      <section className="grid items-start gap-6 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-gneutral">
            SME receivables · Singapore corridor
          </p>
          <h1 className="mt-3 max-w-prose text-[40px] leading-[1.1] tracking-[-0.04em]">
            One invoice. One entry in the registry. The second claim never lands.
          </h1>
          <p className="mt-4 max-w-prose text-[15px] leading-relaxed text-gtext2">
            Financiers today each keep a private ledger, so the same receivable can be financed
            twice. InvoiceChain puts the ledger in common: every invoice is minted once,
            confirmed by the buyer&apos;s own wallet, and financed or repaid atomically on-chain.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <HeroConnect />
          </div>
        </div>
        <FaucetCard />
      </section>
      <HomeOverview />
    </main>
  );
}
