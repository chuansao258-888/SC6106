// Scenario suite TC-S01..TC-S10 (docs/test-report.md §7.1).
// Default: deploy in-process. For a running node, deploy once then run:
//   npx hardhat node
//   npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network localhost
//   npx hardhat run scripts/scenarios.ts --network localhost
// Participants verify with fresh UENs every run, so the suite is repeatable.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { network } from "hardhat";
import InvoiceChainModule from "../ignition/modules/InvoiceChain.js";
import {
  decodeEventLog,
  keccak256,
  sha256,
  toBytes,
  type Account,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";

const contractsDir = path.resolve(import.meta.dirname, "..");

interface Artifact {
  abi: readonly unknown[];
}

function artifact(name: string): Artifact {
  return JSON.parse(
    readFileSync(path.join(contractsDir, "artifacts", "contracts", `${name}.sol`, `${name}.json`), "utf8"),
  ) as Artifact;
}

const ABIS = {
  token: artifact("MockStablecoin").abi,
  participants: artifact("ParticipantRegistry").abi,
  registry: artifact("InvoiceRegistry").abi,
  pool: artifact("FinancingPool").abi,
};

// Port of backend/app/hashing.py and frontend/src/lib/hashing.ts, so
// "inv-0007" and "INV7" produce one hash (TC-S04).
function normalizeInvoiceNo(value: string): string {
  let v = value.replace(/[\s\-/_.]/g, "").toUpperCase();
  const m = /^(.*?)(\d+)$/.exec(v);
  if (m) v = (m[1] ?? "") + ((m[2] ?? "").replace(/^0+/, "") || "0");
  return v;
}
const invoiceNoHash = (value: string): Hex => keccak256(toBytes(normalizeInvoiceNo(value)));
const uenHashOf = (uen: string): Hex => keccak256(toBytes(uen.trim().toUpperCase()));

const ROLE = { Supplier: 1n, Buyer: 2n, Financier: 3n } as const;
const STATUS = {
  None: 0n,
  Registered: 1n,
  Confirmed: 2n,
  Listed: 3n,
  Financed: 4n,
  Repaid: 5n,
  Defaulted: 6n,
} as const;
const DAY = 86_400n;

interface AnyContract {
  address: Address;
  read: Record<string, (args?: unknown[], opts?: Record<string, unknown>) => Promise<unknown>>;
  // viem's write/simulate proxies accept (args, options) or (options) for zero-arg functions.
  write: Record<string, (args?: unknown, opts?: { account?: Account }) => Promise<Hex>>;
  simulate: Record<string, (args?: unknown, opts?: { account?: Account }) => Promise<unknown>>;
}

const connection = await network.connect();
const { viem, networkHelpers, ignition } = connection as unknown as {
  viem: {
    getPublicClient: () => Promise<PublicClient>;
    getWalletClients: () => Promise<WalletClient[]>;
    getContractAt: (artifactName: string, address: Address) => Promise<AnyContract>;
  };
  networkHelpers: { time: { latest: () => Promise<bigint>; increaseTo: (t: bigint) => Promise<unknown> } };
  ignition: {
    deploy: (module: typeof InvoiceChainModule, options: { parameters: { InvoiceChainModule: { gracePeriod: bigint } } }) => Promise<{
      token: { address: Address };
      participantRegistry: { address: Address };
      invoiceRegistry: { address: Address };
      financingPool: { address: Address };
    }>;
  };
};

const publicClient = await viem.getPublicClient();
const wallets = await viem.getWalletClients();
const admin = wallets[0]!;

const chainId = Number(await publicClient.request({ method: "eth_chainId" }));
const deploymentFile = path.join(contractsDir, "ignition", "deployments", `chain-${chainId}`, "deployed_addresses.json");
let deployed: Record<string, string>;
if (connection.networkConfig.type !== "edr-simulated" && existsSync(deploymentFile)) {
  deployed = JSON.parse(readFileSync(deploymentFile, "utf8")) as Record<string, string>;
} else {
  const contracts = await ignition.deploy(InvoiceChainModule, {
    parameters: { InvoiceChainModule: { gracePeriod: 600n } },
  });
  deployed = {
    "InvoiceChainModule#MockStablecoin": contracts.token.address,
    "InvoiceChainModule#ParticipantRegistry": contracts.participantRegistry.address,
    "InvoiceChainModule#InvoiceRegistry": contracts.invoiceRegistry.address,
    "InvoiceChainModule#FinancingPool": contracts.financingPool.address,
  };
}
const addrOf = (name: string): Address => deployed[`InvoiceChainModule#${name}`] as Address;

const token = await viem.getContractAt("MockStablecoin", addrOf("MockStablecoin"));
const participants = await viem.getContractAt("ParticipantRegistry", addrOf("ParticipantRegistry"));
const registry = await viem.getContractAt("InvoiceRegistry", addrOf("InvoiceRegistry"));
const pool = await viem.getContractAt("FinancingPool", addrOf("FinancingPool"));

const now = async (): Promise<bigint> => BigInt(await networkHelpers.time.latest());

function receiptEvents(receipt: TransactionReceipt, contract: AnyContract): string[] {
  const names: string[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contract.address.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: contract.address === registry.address ? (ABIS.registry as never)
          : contract.address === pool.address ? (ABIS.pool as never)
          : contract.address === token.address ? (ABIS.token as never)
          : (ABIS.participants as never),
        data: log.data,
        topics: log.topics as never,
      });
      names.push(String(decoded.eventName));
    } catch {
      // log this ABI cannot decode: not an event we track
    }
  }
  return names;
}

const emitted = async (txHash: Hex, contract: AnyContract, eventName: string): Promise<boolean> => {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  return receiptEvents(receipt, contract).includes(eventName);
};

function revertName(error: unknown): string {
  let e = error as {
    errorName?: string;
    itemName?: string;
    error?: { name?: string };
    shortMessage?: string;
    details?: string;
    message?: string;
    cause?: unknown;
  } | null;
  while (e) {
    if (e.errorName) return e.errorName;
    if (e.itemName) return e.itemName;
    if (e.error?.name) return e.error.name;
    // Hardhat EDR reports reverts as prose: "reverted with custom error 'Name(...)'".
    const text = `${e.shortMessage ?? ""} ${typeof e.details === "string" ? e.details : ""} ${e.message ?? ""}`;
    const m = /reverted with custom error '([A-Za-z]+)/.exec(text) ??
      /\b(EnforcedPause|DuplicateInvoice|InvalidStatus|NotActive|InvalidTerms|GracePeriodNotOver|NotTokenHolder|InvoiceOverdue|FaucetCooldown)\b/.exec(text);
    if (m) return m[1]!;
    e = (e.cause ?? null) as typeof e;
  }
  return error instanceof Error ? error.message.slice(0, 80) : String(error);
}

async function expectRevert(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "<no revert>";
  } catch (error) {
    return revertName(error);
  }
}

let failures = 0;
function report(id: string, expected: string, observed: string, pass: boolean, tx: string): void {
  if (!pass) failures++;
  console.log(`${id} ${pass ? "PASS" : "FAIL"} expected=${expected} observed=${observed} tx=${tx}`);
}

// ---- pick this run's cast and let it join ----
// Roles stay on chain, so repeat runs rotate through free wallet sets: the
// number of role grants already on chain selects the set (five per run: three
// wallets, then two extra roles on the supplier wallet in TC-S09/S10).
const ONBOADED_TOPIC = keccak256(toBytes("ParticipantOnboarded(address,uint8,bytes32)"));
const participantsAddr = participants.address;
const onboardLogs = await publicClient.getLogs({
  address: participantsAddr,
  fromBlock: 0n,
  toBlock: "latest",
});
const onboardCount = BigInt(onboardLogs.filter((log) => log.topics[0] === ONBOADED_TOPIC).length);
const SETS = 4; // wallets 1-4, 5-8, 9-12, 13-16; accounts 17-19 stay spare
const ONBOARDS_PER_RUN = 5n;
const setIndex = Number(onboardCount / ONBOARDS_PER_RUN) % SETS;
if (onboardCount % ONBOARDS_PER_RUN !== 0n) throw new Error(`odd onboard count ${onboardCount}: unexpected chain state`);
const base = 1 + setIndex * 4;
const [supplier, buyer, financier, outsider] = [base, base + 1, base + 2, base + 3].map(
  (i) => wallets[i]!,
);
const runTag = `E${(Date.now() % 1_000_000_000).toString(36).toUpperCase()}${setIndex}`;
const uens = {
  supplier: `${runTag}S00001`.slice(0, 9) + "A",
  buyer: `${runTag}B00001`.slice(0, 9) + "A",
  financier: `${runTag}F00001`.slice(0, 9) + "A",
};
// The admin (deployer) is the demo verifier; each wallet adds its own role.
async function join(wallet: WalletClient, role: bigint, uen: string): Promise<Hex> {
  await participants.write.verify([wallet.account!.address, uenHashOf(uen)], { account: admin.account! });
  return (await participants.write.addRole([role], { account: wallet.account! })) as Hex;
}

await join(supplier, ROLE.Supplier, uens.supplier);
await join(buyer, ROLE.Buyer, uens.buyer);
await join(financier, ROLE.Financier, uens.financier);
await token.write.faucet({ account: financier.account! });
await token.write.faucet({ account: buyer.account! });

const amount = 18_450_000n; // S$184,500.00 in cents
const docBytes = (label: string): Hex => sha256(toBytes(`invoicechain-scenario-${label}`));
const noHash7 = invoiceNoHash("INV7");

async function registerInvoice(invoiceNo: string, docLabel: string, dueOffset: bigint): Promise<{
  id: bigint;
  key: Hex;
  txHash: Hex;
  receipt: TransactionReceipt;
}> {
  const ts = await now();
  const txHash = await registry.write.register(
    [buyer.account!.address, invoiceNoHash(invoiceNo), amount, ts, ts + dueOffset, docBytes(docLabel)],
    { account: supplier.account! },
  );
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const registered = receipt.logs
    .filter((log) => log.address.toLowerCase() === registry.address.toLowerCase())
    .map((log) => {
      try {
        return decodeEventLog({ abi: ABIS.registry as never, data: log.data, topics: log.topics as never });
      } catch {
        return null;
      }
    })
    .find((log) => log?.eventName === "InvoiceRegistered");
  const args = registered?.args as unknown as { id: bigint; key: Hex };
  return { id: args.id, key: args.key, txHash, receipt };
}

// ---- TC-S01 happy path: register → confirm → list → fund → repay ----
const s01 = await registerInvoice("inv-0007", "s01", 14n * DAY);
const confirmTx = await registry.write.confirm([s01.id], { account: buyer.account! });
const listTx = await pool.write.list([s01.id, 9000n, 200n], { account: supplier.account! });
const advance = (amount * 9000n) / 10_000n;
await token.write.approve([pool.address, advance], { account: financier.account! });
const balancesBefore = {
  supplier: BigInt(await token.read.balanceOf([supplier.account!.address]) as bigint),
  financier: BigInt(await token.read.balanceOf([financier.account!.address]) as bigint),
  buyer: BigInt(await token.read.balanceOf([buyer.account!.address]) as bigint),
};
const fundTx = await pool.write.fund([s01.id], { account: financier.account! });
await token.write.approve([pool.address, amount], { account: buyer.account! });
const repayTx = await pool.write.repay([s01.id], { account: buyer.account! });
const balancesAfter = {
  supplier: BigInt(await token.read.balanceOf([supplier.account!.address]) as bigint),
  financier: BigInt(await token.read.balanceOf([financier.account!.address]) as bigint),
  buyer: BigInt(await token.read.balanceOf([buyer.account!.address]) as bigint),
};

const [confirmR, listR, fundR, repayR] = await Promise.all(
  [confirmTx, listTx, fundTx, repayTx].map((h) => publicClient.waitForTransactionReceipt({ hash: h })),
);
const finalInvoice = (await registry.read.getInvoice([s01.id])) as { status: number };
const withEvents = (
  await Promise.all([
    emitted(s01.txHash, registry, "InvoiceRegistered"),
    emitted(confirmTx, registry, "InvoiceConfirmed"),
    emitted(listTx, pool, "Listed"),
    emitted(fundTx, pool, "Funded"),
    emitted(repayTx, pool, "Repaid"),
  ])
).filter(Boolean).length;
const registerBlock = await publicClient.getBlock({ blockNumber: s01.receipt.blockNumber });
const fundBlock = await publicClient.getBlock({ blockNumber: fundR.blockNumber });
const m03Seconds = Number(fundBlock.timestamp - registerBlock.timestamp);
const m05 = {
  register: Number(s01.receipt.gasUsed),
  confirm: Number(confirmR.gasUsed),
  list: Number(listR.gasUsed),
  fund: Number(fundR.gasUsed),
  repay: Number(repayR.gasUsed),
};
report(
  "TC-S01",
  `status=Repaid, events=5/5, balanceDelta=supplier:${amount - (amount * 200n) / 10_000n},financier:${(amount * 200n) / 10_000n},buyer:-${amount}`,
  `status=${finalInvoice.status} (Repaid=${STATUS.Repaid}), events=${withEvents}/5, balances=supplier:${balancesBefore.supplier}->${balancesAfter.supplier},financier:${balancesBefore.financier}->${balancesAfter.financier},buyer:${balancesBefore.buyer}->${balancesAfter.buyer}`,
  BigInt(finalInvoice.status) === STATUS.Repaid && withEvents === 5 &&
    balancesAfter.supplier - balancesBefore.supplier === amount - (amount * 200n) / 10_000n &&
    balancesAfter.financier - balancesBefore.financier === (amount * 200n) / 10_000n &&
    balancesBefore.buyer - balancesAfter.buyer === amount,
  repayTx,
);

// ---- TC-S02..S04 duplicate attempts against the still-active key ----
const dupArgs = (noHash: Hex, bumpAmount: bigint, bumpDays: bigint, doc: string): unknown[] => [
  buyer.account!.address,
  noHash,
  amount + bumpAmount,
  registerBlock.timestamp,
  registerBlock.timestamp + (14n + bumpDays) * DAY,
  docBytes(doc),
];

const dup2 = await expectRevert(() =>
  registry.simulate.register(dupArgs(noHash7, 0n, 0n, "re-saved PDF"), { account: supplier.account! }));
report("TC-S02", "DuplicateInvoice", dup2, dup2 === "DuplicateInvoice", s01.txHash);

const dup3 = await expectRevert(() =>
  registry.simulate.register(dupArgs(noHash7, 1n, 1n, "s01"), { account: supplier.account! }));
report("TC-S03", "DuplicateInvoice", dup3, dup3 === "DuplicateInvoice", s01.txHash);

const hashesAgree = invoiceNoHash("inv-0007") === invoiceNoHash("INV7");
const dup4 = await expectRevert(() =>
  registry.simulate.register(dupArgs(invoiceNoHash("inv-0007"), 0n, 0n, "s01"), { account: supplier.account! }));
report(
  "TC-S04",
  "DuplicateInvoice, hash(inv-0007)==hash(INV7)",
  `${dup4}, normalised-equal=${hashesAgree}`,
  dup4 === "DuplicateInvoice" && hashesAgree,
  s01.txHash,
);
const m01Rejected = [dup2, dup3, dup4].filter((r) => r === "DuplicateInvoice").length;

// ---- TC-S05 fund an invoice the buyer never confirmed ----
const s05 = await registerInvoice("INV-S05", "s05", 14n * DAY);
const unconfirmed = await expectRevert(() => pool.simulate.fund([s05.id], { account: financier.account! }));
report("TC-S05", "InvalidStatus", unconfirmed, unconfirmed === "InvalidStatus", s05.txHash);
const m02Fundable = unconfirmed === "<no revert>";

// ---- TC-S06 fund by an address that is not a financier ----
const s06 = await registerInvoice("INV-S06", "s06", 14n * DAY);
await registry.write.confirm([s06.id], { account: buyer.account! });
await pool.write.list([s06.id, 9000n, 200n], { account: supplier.account! });
const notFinancier = await expectRevert(() => pool.simulate.fund([s06.id], { account: outsider.account! }));
report("TC-S06", "NotActive", notFinancier, notFinancier === "NotActive", s06.txHash);

// ---- TC-S07 default after due + grace ----
const grace = (await pool.read.gracePeriod()) as bigint;
const s07 = await registerInvoice("INV-S07", "s07", 2n * DAY);
await registry.write.confirm([s07.id], { account: buyer.account! });
await pool.write.list([s07.id, 9000n, 200n], { account: supplier.account! });
await token.write.approve([pool.address, advance], { account: financier.account! });
await pool.write.fund([s07.id], { account: financier.account! });
const beforeDefaults = Number((await registry.read.defaultCount([buyer.account!.address])) as bigint);
const invoice7 = (await registry.read.getInvoice([s07.id])) as { dueDate: bigint };
await networkHelpers.time.increaseTo(invoice7.dueDate + grace + 120n);
const defaultTx = await pool.write.declareDefault([s07.id], { account: financier.account! });
const s07After = (await registry.read.getInvoice([s07.id])) as { status: number };
const afterDefaults = Number((await registry.read.defaultCount([buyer.account!.address])) as bigint);
report(
  "TC-S07",
  "status=Defaulted, buyer defaultCount +1",
  `status=${s07After.status} (Defaulted=${STATUS.Defaulted}), count=${beforeDefaults}->${afterDefaults}`,
  BigInt(s07After.status) === STATUS.Defaulted && afterDefaults === beforeDefaults + 1,
  defaultTx,
);

// ---- TC-S08 pause: register/list/fund revert EnforcedPause, repay works, unpause ----
// INV-S06 stays Listed for the paused fund check; INV-S08 is funded before the pause
// so the paused repay has a Financed invoice.
const s08 = await registerInvoice("INV-S08", "s08", 14n * DAY);
await registry.write.confirm([s08.id], { account: buyer.account! });
await pool.write.list([s08.id, 9000n, 200n], { account: supplier.account! });
await token.write.approve([pool.address, advance], { account: financier.account! });
await pool.write.fund([s08.id], { account: financier.account! });
await registry.write.pause([], { account: admin.account! });
await pool.write.pause([], { account: admin.account! });
const tsPaused = await now();
const pausedRegister = await expectRevert(() =>
  registry.simulate.register(
    [buyer.account!.address, invoiceNoHash("INV-S08P"), amount, tsPaused, tsPaused + 14n * DAY, docBytes("s08p")],
    { account: supplier.account! },
  ));
const pausedList = await expectRevert(() =>
  pool.simulate.list([s05.id, 9000n, 200n], { account: supplier.account! }));
const pausedFund = await expectRevert(() => pool.simulate.fund([s06.id], { account: financier.account! }));
await token.write.approve([pool.address, amount], { account: buyer.account! });
const pausedRepayTx = await pool.write.repay([s08.id], { account: buyer.account! });
const pausedRepayR = await publicClient.waitForTransactionReceipt({ hash: pausedRepayTx });
await registry.write.unpause([], { account: admin.account! });
await pool.write.unpause([], { account: admin.account! });
const resumed =
  !((await registry.read.paused()) as boolean) && !((await pool.read.paused()) as boolean);
report(
  "TC-S08",
  "register/list/fund=EnforcedPause, repay ok, unpaused",
  `register=${pausedRegister}, list=${pausedList}, fund=${pausedFund}, repay status=${pausedRepayR.status}, resumed=${resumed}`,
  pausedRegister === "EnforcedPause" &&
    pausedList === "EnforcedPause" &&
    pausedFund === "EnforcedPause" &&
    String(pausedRepayR.status) === "success" &&
    resumed,
  pausedRepayTx,
);

// ---- TC-S09 one company on both sides: the supplier wallet also becomes a buyer ----
const addBuyerTx = (await participants.write.addRole([ROLE.Buyer], { account: supplier.account! })) as Hex;
const tsS09 = await now();
const sameSides = await expectRevert(() =>
  registry.simulate.register(
    [supplier.account!.address, invoiceNoHash("INV-S09"), amount, tsS09, tsS09 + 14n * DAY, docBytes("s09")],
    { account: supplier.account! },
  ));
report("TC-S09", "SameParty", sameSides, sameSides === "SameParty", addBuyerTx);

// ---- TC-S10 the supplier's company funds its own listing ----
const addFinancierTx = (await participants.write.addRole([ROLE.Financier], { account: supplier.account! })) as Hex;
const supplierRoles = Number((await participants.read.rolesOf([supplier.account!.address])) as number);
const selfFund = await expectRevert(() => pool.simulate.fund([s06.id], { account: supplier.account! }));
report(
  "TC-S10",
  "roles=supplier+buyer+financier, fund=SameParty",
  `roles=0b${supplierRoles.toString(2)}, fund=${selfFund}`,
  supplierRoles === 0b1110 && selfFund === "SameParty",
  addFinancierTx,
);

console.log(
  JSON.stringify(
    {
      "M-01": {
        note: "duplicate attempts rejected / attempted (TC-S02..TC-S04)",
        attempted: 3,
        rejected: m01Rejected,
        rate: m01Rejected / 3,
      },
      "M-02": {
        note: "unconfirmed invoices fundable (TC-S05), target 0 %",
        fundable: m02Fundable,
        rate: m02Fundable ? 1 : 0,
      },
      "M-03": { note: "seconds from register block to fund block (TC-S01)", seconds: m03Seconds },
      "M-05": {
        note: "gasUsed of the lifecycle transactions (TC-S01)",
        ...m05,
        total: Object.values(m05).reduce((a, b) => a + b, 0),
      },
      "M-07": {
        note: "lifecycle transitions that emitted their event (TC-S01)",
        withEvents,
        total: 5,
        rate: withEvents / 5,
      },
    },
    null,
    2,
  ),
);

console.log(`TOTAL ${10 - failures}/10 PASS, ${failures} FAIL`);
if (failures > 0) process.exitCode = 1;
