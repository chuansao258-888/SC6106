import { network } from "hardhat";
import { decodeEventLog, encodeAbiParameters, keccak256, toBytes, type Address, type Hex, type WalletClient } from "viem";
import type { NetworkHelpers, Time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatViemHelpers } from "@nomicfoundation/hardhat-viem";
import InvoiceChainModule from "../ignition/modules/InvoiceChain.js";

// Shared hashing vector (plan C1b / TC-A02 / TC-C08 / TC-F01). Literals are the
// cross-component contract; changing one here must change it everywhere.
export const SHARED = {
  supplierUenInput: " 201912345a ",
  supplierUen: "201912345A",
  supplierUenHash: "0x1c24c66bdb968f9c551b0fa00c130758fa58d89c49849cb4dde554efa27ace12",
  buyerUenInput: "T09LL0001B",
  buyerUenHash: "0x27d3d24e2f287419aa18f9403613ca5dc29165975a109a087883b25366b30142",
  invoiceNoInput: "inv-0007",
  invoiceNo: "INV7",
  invoiceNoHash: "0xba8a91ec24aee71647c22edb0871f78ff06de6a62b0f2a0ec48c3416dbcbb6d4",
  invoiceKey: "0x5c78df1e963f0f4da11afae980bc37b3f2225c5b6af113aef2a27922e364ceee",
  docHash: "0xd663640088750cf16276d623c2588d7233f2b84b45f4b2e20832f47b16aa5618",
  KEY_DOMAIN: "0xfc017076aa07aead5a19ff63cf1e37ce247a674564cf1f051c1e9131b07fde97",
} as const;

export const ROLE = { None: 0n, Supplier: 1n, Buyer: 2n, Financier: 3n } as const;

export const STATUS = {
  None: 0n,
  Registered: 1n,
  Confirmed: 2n,
  Listed: 3n,
  Financed: 4n,
  Repaid: 5n,
  Defaulted: 6n,
  Rejected: 7n,
  Cancelled: 8n,
} as const;

export const DAY = 86_400n;
export const WEEK = 7n * DAY;

// Default economics: F = 1,000.00 tSGD, 80 % advance, 10 % flat fee.
export const DEFAULTS = {
  amount: 100_000n,
  advanceBps: 8000n,
  feeBps: 1000n,
} as const;

export const uenHashOf = (uen: string): Hex => keccak256(toBytes(uen.trim().toUpperCase()));

// Decoded log addresses come back lowercase; wallet clients use EIP-55 checksums.
export const addr = (a: string): string => a.toLowerCase();

export interface DecodedEvent {
  eventName: string;
  args: Record<string, unknown>;
}

/**
 * Decodes every occurrence of an event emitted by a contract in one transaction.
 * viem's contract.getEvents({ fromBlock }) returns empty on the Hardhat EDR node,
 * so events are read from the receipt and decoded against the artifact ABI.
 */
export async function txEvents(
  publicClient: Kit["publicClient"],
  contract: { address: string; abi: readonly unknown[] },
  eventName: string,
  txHash: Hex,
): Promise<DecodedEvent[]> {
  const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  const found: DecodedEvent[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contract.address.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: contract.abi as never, data: log.data, topics: log.topics as never });
      if (decoded.eventName === eventName) found.push(decoded as DecodedEvent);
    } catch {
      // Log from a topic we cannot decode with this ABI: not our event.
    }
  }
  return found;
}

export async function txEvent(
  publicClient: Kit["publicClient"],
  contract: { address: string; abi: readonly unknown[] },
  eventName: string,
  txHash: Hex,
): Promise<DecodedEvent> {
  const events = await txEvents(publicClient, contract, eventName, txHash);
  if (events.length !== 1) throw new Error(`expected exactly one ${eventName} in ${txHash}, got ${events.length}`);
  return events[0]!;
}

export function invoiceKey(supplierUenHash: Hex, buyerUenHash: Hex, invoiceNoHash: Hex): Hex {
  const bytes32s = [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }] as const;
  return keccak256(encodeAbiParameters(bytes32s, [SHARED.KEY_DOMAIN, supplierUenHash, buyerUenHash, invoiceNoHash]));
}

export interface Kit {
  viem: HardhatViemHelpers;
  publicClient: Awaited<ReturnType<HardhatViemHelpers["getPublicClient"]>>;
  time: Time;
  token: Awaited<ReturnType<HardhatViemHelpers["getContractAt"]>>;
  participants: Awaited<ReturnType<HardhatViemHelpers["getContractAt"]>>;
  registry: Awaited<ReturnType<HardhatViemHelpers["getContractAt"]>>;
  pool: Awaited<ReturnType<HardhatViemHelpers["getContractAt"]>>;
  w: Record<"admin" | "supplier" | "buyer" | "financier" | "financier2" | "buyer2" | "outsider", WalletClient>;
  now: bigint;
  startBlock: bigint;
  invoiceNoHash: Hex;
  key: Hex;
  join(account: Address, role: bigint, uenHash: Hex): Promise<Hex>;
  register(opts?: Partial<RegisterOpts>): Promise<{ id: bigint; key: Hex; txHash: Hex }>;
  confirm(id?: bigint, account?: WalletClient): Promise<Hex>;
  reject(id: bigint, reason: number, account?: WalletClient): Promise<Hex>;
  cancel(id: bigint, account?: WalletClient): Promise<Hex>;
  list(id?: bigint, advanceBps?: bigint, feeBps?: bigint, account?: WalletClient): Promise<Hex>;
  delist(id: bigint, account?: WalletClient): Promise<Hex>;
  fund(id?: bigint, account?: WalletClient): Promise<Hex>;
  repay(id?: bigint, account?: WalletClient): Promise<Hex>;
}

interface RegisterOpts {
  supplier: WalletClient;
  buyer: Address;
  invoiceNoHash: Hex;
  amount: bigint;
  issueDate: bigint;
  dueDate: bigint;
  docHash: Hex;
}

/**
 * Binds the four protocol contracts to the default test wallets and exposes
 * one call-wrapper per user entry point, each acting as a chosen wallet.
 */
export async function makeKit(deps: {
  viem: HardhatViemHelpers;
  networkHelpers: NetworkHelpers;
  token: Kit["token"];
  participants: Kit["participants"];
  registry: Kit["registry"];
  pool: Kit["pool"];
}): Promise<Kit> {
  const { viem, networkHelpers, token, participants, registry, pool } = deps;
  const publicClient = await viem.getPublicClient();
  const walletList = await viem.getWalletClients();
  const w: Kit["w"] = {
    admin: walletList[0],
    supplier: walletList[1],
    buyer: walletList[2],
    financier: walletList[3],
    financier2: walletList[4],
    buyer2: walletList[5],
    outsider: walletList[6],
  };
  const now = BigInt(await networkHelpers.time.latest());
  const startBlock = await publicClient.getBlockNumber();

  const join = async (account: Address, role: bigint, uenHash: Hex): Promise<Hex> => {
    await participants.write.verify([account, uenHash], { account: w.admin.account });
    const wallet = walletList.find((candidate) => candidate.account.address.toLowerCase() === account.toLowerCase());
    if (!wallet) throw new Error(`no test wallet for ${account}`);
    return (await participants.write.addRole([role], { account: wallet.account })) as Hex;
  };

  async function idFromRegistered(txHash: Hex): Promise<{ id: bigint; key: Hex }> {
    const ev = await txEvent(publicClient, registry as never, "InvoiceRegistered", txHash);
    return { id: ev.args.id as bigint, key: ev.args.key as Hex };
  }

  const kit: Kit = {
    viem,
    publicClient,
    time: networkHelpers.time,
    token,
    participants,
    registry,
    pool,
    w,
    now,
    startBlock,
    invoiceNoHash: SHARED.invoiceNoHash,
    key: SHARED.invoiceKey,
    join,
    async register(opts = {}) {
      const o: RegisterOpts = {
        supplier: opts.supplier ?? w.supplier,
        buyer: opts.buyer ?? w.buyer.account.address,
        invoiceNoHash: opts.invoiceNoHash ?? SHARED.invoiceNoHash,
        amount: opts.amount ?? DEFAULTS.amount,
        issueDate: opts.issueDate ?? now - DAY,
        dueDate: opts.dueDate ?? now + WEEK,
        docHash: opts.docHash ?? SHARED.docHash,
      };
      const txHash = (await registry.write.register(
        [o.buyer, o.invoiceNoHash, o.amount, o.issueDate, o.dueDate, o.docHash],
        { account: o.supplier.account },
      )) as Hex;
      const { id, key } = await idFromRegistered(txHash);
      return { id, key, txHash };
    },
    async confirm(id = 1n, account = w.buyer) {
      return (await registry.write.confirm([id], { account: account.account })) as Hex;
    },
    async reject(id: bigint, reason: number, account = w.buyer) {
      return (await registry.write.reject([id, reason], { account: account.account })) as Hex;
    },
    async cancel(id: bigint, account = w.supplier) {
      return (await registry.write.cancel([id], { account: account.account })) as Hex;
    },
    async list(id = 1n, advanceBps = DEFAULTS.advanceBps, feeBps = DEFAULTS.feeBps, account = w.supplier) {
      return (await pool.write.list([id, advanceBps, feeBps], { account: account.account })) as Hex;
    },
    async delist(id: bigint, account = w.supplier) {
      return (await pool.write.delist([id], { account: account.account })) as Hex;
    },
    async fund(id = 1n, account = w.financier) {
      return (await pool.write.fund([id], { account: account.account })) as Hex;
    },
    async repay(id = 1n, account = w.outsider) {
      return (await pool.write.repay([id], { account: account.account })) as Hex;
    },
  };
  return kit;
}

/**
 * Each test starts from the snapshotted stack: loadFixture restores the chain
 * instead of re-running the deployment, so tests never leak state into
 * each other. Relies on network.create() returning the cached connection.
 */
export async function fixture(): Promise<Kit> {
  const { networkHelpers } = await network.create();
  return networkHelpers.loadFixture(invoiceFixture);
}

/** Standard stack every functional test starts from; used with loadFixture. */
export async function invoiceFixture(): Promise<Kit> {
  const { viem, networkHelpers, ignition } = await network.create();
  const deployed = await ignition.deploy(InvoiceChainModule);
  const kit = await makeKit({
    viem,
    networkHelpers,
    token: deployed.token as Kit["token"],
    participants: deployed.participantRegistry as Kit["participants"],
    registry: deployed.invoiceRegistry as Kit["registry"],
    pool: deployed.financingPool as Kit["pool"],
  });
  // Verify the cast with the shared vector's UEN hashes so TC-C08 keys hold.
  await kit.join(kit.w.supplier.account.address, ROLE.Supplier, SHARED.supplierUenHash);
  await kit.join(kit.w.buyer.account.address, ROLE.Buyer, SHARED.buyerUenHash);
  await kit.join(kit.w.financier.account.address, ROLE.Financier, keccak256(toBytes("UEN-FIN-1")));
  await kit.join(kit.w.financier2.account.address, ROLE.Financier, keccak256(toBytes("UEN-FIN-2")));
  await kit.join(kit.w.buyer2.account.address, ROLE.Buyer, keccak256(toBytes("UEN-BUY-2")));
  // fund wallets that must pay: financiers advance, anyone-payer repays, buyer2 tests
  await kit.token.write.faucet({ account: kit.w.financier.account });
  await kit.token.write.faucet({ account: kit.w.financier2.account });
  await kit.token.write.faucet({ account: kit.w.outsider.account });
  return kit;
}
