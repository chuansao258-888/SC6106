import { createConfig, http } from "wagmi";
import { hardhat, sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

import { targetChain } from "@/lib/contracts";

// Literal chain ids on both keys keep createConfig's transport typing; the
// chain list itself is pinned to NEXT_PUBLIC_CHAIN_ID.
export const wagmiConfig = createConfig({
  chains: [targetChain],
  connectors: [injected({ target: "metaMask" })],
  // One MetaMask connector only: EIP-6963 discovery would add a second one for
  // the same wallet, and Disconnect would then leave the other connected.
  multiInjectedProviderDiscovery: false,
  transports: {
    [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL),
    [hardhat.id]: http("http://127.0.0.1:8545"),
  },
  ssr: true,
});
