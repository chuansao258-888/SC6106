// Prints the env lines that wire an ignition deployment into the backend and
// the frontend, so the addresses never have to be copied by hand:
//   node scripts/local-env.ts [chainId]   (default 31337)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const contractsDir = path.resolve(import.meta.dirname, "..");
const chainId = process.argv[2] ?? "31337";
const deploymentDir = path.join(contractsDir, "ignition", "deployments", `chain-${chainId}`);
const addressesPath = path.join(deploymentDir, "deployed_addresses.json");

if (!existsSync(addressesPath)) {
  console.error(`No deployment found at ${path.relative(process.cwd(), addressesPath)}.`);
  console.error(`Run: npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network localhost`);
  process.exit(1);
}

const deployed = JSON.parse(readFileSync(addressesPath, "utf8")) as Record<string, string>;
const CONTRACTS = ["MockStablecoin", "ParticipantRegistry", "InvoiceRegistry", "FinancingPool"];
const addresses: Record<string, string> = {};
for (const name of CONTRACTS) {
  const address = deployed[`InvoiceChainModule#${name}`];
  if (!address) {
    console.error(`deployed_addresses.json has no "InvoiceChainModule#${name}" entry.`);
    process.exit(1);
  }
  addresses[name] = address;
}
const addressesJson = JSON.stringify(addresses);

async function startBlock(): Promise<bigint> {
  // ignition writes a journal next to the addresses; its transaction records carry the block.
  const journalDir = path.join(deploymentDir, "journal");
  const journalPath = existsSync(path.join(deploymentDir, "journal.jsonl"))
    ? path.join(deploymentDir, "journal.jsonl")
    : existsSync(journalDir)
      ? readdirSync(journalDir).map((f) => path.join(journalDir, f)).sort()[0]
      : undefined;
  if (journalPath) {
    let earliest: bigint | undefined;
    for (const line of readFileSync(journalPath, "utf8").split(/\r?\n/)) {
      for (const match of line.matchAll(/"blockNumber":\s*"?(\d+)"?/g)) {
        const block = BigInt(match[1]!);
        if (earliest === undefined || block < earliest) earliest = block;
      }
    }
    if (earliest !== undefined) return earliest;
  }
  // Otherwise find the block that created the first contract by scanning receipts.
  const rpc = process.env["RPC_URL"] ?? "http://127.0.0.1:8545";
  const call = async (method: string, params: unknown[]) => {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const json = (await res.json()) as { result?: unknown; error?: { message: string } };
    if (json.error) throw new Error(`${method}: ${json.error.message}`);
    return json.result;
  };
  const head = BigInt((await call("eth_blockNumber", [])) as string);
  const target = addresses["MockStablecoin"];
  const deployedAt = async (block: bigint) => {
    const code = (await call("eth_getCode", [target, `0x${block.toString(16)}`])) as string;
    return code !== "0x" && code !== "0x0";
  };
  if (!(await deployedAt(head))) throw new Error(`${target} has no code on ${rpc}.`);
  // Binary search the first block whose state already contains the contract.
  let lo = 0n;
  let hi = head;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (await deployedAt(mid)) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}

const block = await startBlock();
console.log(`CONTRACT_ADDRESSES=${addressesJson}`);
console.log(`START_BLOCK=${block.toString()}`);
console.log(`NEXT_PUBLIC_CONTRACT_ADDRESSES=${addressesJson}`);
console.log(`NEXT_PUBLIC_CHAIN_ID=${chainId}`);
