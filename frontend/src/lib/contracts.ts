import type { Address } from "viem";
import { hardhat, sepolia } from "wagmi/chains";

export const CONTRACT_NAMES = [
  "MockStablecoin",
  "ParticipantRegistry",
  "InvoiceRegistry",
  "FinancingPool",
] as const;

export type ContractName = (typeof CONTRACT_NAMES)[number];
export type Addresses = Record<ContractName, Address>;

// Full member expressions only: Next.js inlines process.env.NEXT_PUBLIC_*
// into the client bundle solely for literal paths.
const RAW_ADDRESSES = process.env.NEXT_PUBLIC_CONTRACT_ADDRESSES;
const RAW_CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID;
const RAW_EXPLORER_URL = process.env.NEXT_PUBLIC_EXPLORER_URL;

function parseAddresses(): Addresses {
  if (!RAW_ADDRESSES) {
    throw new Error(
      "NEXT_PUBLIC_CONTRACT_ADDRESSES is not set. Copy frontend/.env.example to .env.local and fill the four addresses from ignition's deploy output.",
    );
  }
  let obj: unknown;
  try {
    obj = JSON.parse(RAW_ADDRESSES);
  } catch {
    throw new Error(
      `NEXT_PUBLIC_CONTRACT_ADDRESSES is not valid JSON: ${RAW_ADDRESSES.slice(0, 120)}`,
    );
  }
  if (typeof obj !== "object" || obj === null) {
    throw new Error("NEXT_PUBLIC_CONTRACT_ADDRESSES must be a JSON object.");
  }
  const out = {} as Addresses;
  for (const name of CONTRACT_NAMES) {
    const value = (obj as Record<string, unknown>)[name];
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
      throw new Error(
        `NEXT_PUBLIC_CONTRACT_ADDRESSES is missing or has an invalid address for "${name}".`,
      );
    }
    out[name] = value as Address;
  }
  return out;
}

let cached: Addresses | null = null;

function get(): Addresses {
  cached ??= parseAddresses();
  return cached;
}

// Throws the config error at first property access (render/runtime), never at
// import, so `next build` succeeds while .env.local is still absent.
export const addresses: Addresses = new Proxy({} as Addresses, {
  get(_target, prop) {
    if (typeof prop !== "string" || !(CONTRACT_NAMES as readonly string[]).includes(prop)) {
      return undefined;
    }
    return get()[prop as ContractName];
  },
  ownKeys() {
    return Reflect.ownKeys(get());
  },
  getOwnPropertyDescriptor(_target, prop) {
    return Reflect.getOwnPropertyDescriptor(get(), prop);
  },
  has(_target, prop) {
    return prop in get();
  },
});

/** Non-throwing variant for components that must render a "not configured" state. */
export function addressesSafe(): Addresses | null {
  try {
    return get();
  } catch {
    return null;
  }
}

const chainId = RAW_CHAIN_ID ? Number(RAW_CHAIN_ID) : 11155111;

export const targetChain =
  chainId === hardhat.id
    ? hardhat
    : chainId === sepolia.id
      ? sepolia
      : (() => {
          throw new Error(
            `NEXT_PUBLIC_CHAIN_ID=${RAW_CHAIN_ID} is unsupported; use 31337 (Hardhat) or 11155111 (Sepolia).`,
          );
        })();

/** Explorer transaction URL, or null when no explorer is configured (then show the raw hash). */
export function explorerTxUrl(hash: string): string | null {
  const base = RAW_EXPLORER_URL?.trim();
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/tx/${hash}`;
}
