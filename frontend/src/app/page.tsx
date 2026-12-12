import { ConnectWallet } from "@/components/ConnectWallet";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-8">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">InvoiceChain</h1>
        <ConnectWallet />
      </header>
      <p className="text-neutral-600">
        Shared invoice registry that blocks double financing of SME receivables.
      </p>
    </main>
  );
}
