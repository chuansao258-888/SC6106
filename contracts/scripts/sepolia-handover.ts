// One-time Sepolia hand-over after the ignition deploy: funds the verifier
// wallet with gas and grants the admin roles to the operator's MetaMask
// address, so the UI admin is not the throwaway deployer key. Idempotent.
// Usage (from contracts/, env loaded from .env):
//   node scripts/sepolia-handover.ts <adminAddress> <verifierAddress>
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  keccak256,
  parseAbi,
  parseEther,
  toBytes,
  zeroHash,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const [adminArg, verifierArg] = process.argv.slice(2);
if (!adminArg || !verifierArg) throw new Error("usage: sepolia-handover.ts <admin> <verifier>");
const admin = getAddress(adminArg);
const verifier = getAddress(verifierArg);

const rpc = process.env.SEPOLIA_RPC_URL;
const key = process.env.SEPOLIA_PRIVATE_KEY as Hex | undefined;
if (!rpc || !key) throw new Error("SEPOLIA_RPC_URL and SEPOLIA_PRIVATE_KEY must be set");

const deployed = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dirname, "../ignition/deployments/chain-11155111/deployed_addresses.json"),
    "utf8",
  ),
) as Record<string, Hex>;
const addr = (name: string) => getAddress(deployed[`InvoiceChainModule#${name}`]);

const role = (name: string) => keccak256(toBytes(name));
const GRANTS: Array<[string, string, Hex]> = [
  ["ParticipantRegistry", "KYC_ADMIN_ROLE", role("KYC_ADMIN_ROLE")],
  ["ParticipantRegistry", "DEFAULT_ADMIN_ROLE", zeroHash],
  ["InvoiceRegistry", "PAUSER_ROLE", role("PAUSER_ROLE")],
  ["InvoiceRegistry", "DEFAULT_ADMIN_ROLE", zeroHash],
  ["FinancingPool", "PAUSER_ROLE", role("PAUSER_ROLE")],
  ["FinancingPool", "DEFAULT_ADMIN_ROLE", zeroHash],
];
const accessAbi = parseAbi([
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "function grantRole(bytes32 role, address account)",
]);

const account = privateKeyToAccount(key);
const pub = createPublicClient({ chain: sepolia, transport: http(rpc) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc) });

// Public RPCs lag on the pending nonce, so each transaction waits for its
// receipt and carries an explicit, locally tracked nonce.
let nonce = await pub.getTransactionCount({ address: account.address, blockTag: "latest" });
async function confirm(label: string, send: (n: number) => Promise<Hex>) {
  const hash = await send(nonce);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  nonce += 1;
  console.log(`${label}: ${hash}`);
}

const MIN_VERIFIER_GAS = parseEther("0.005");
if ((await pub.getBalance({ address: verifier })) < MIN_VERIFIER_GAS) {
  await confirm("fund verifier 0.01 ETH", (n) =>
    wallet.sendTransaction({ to: verifier, value: parseEther("0.01"), nonce: n }),
  );
}

for (const [contract, roleName, roleId] of GRANTS) {
  const target = addr(contract);
  if (await pub.readContract({ address: target, abi: accessAbi, functionName: "hasRole", args: [roleId, admin] })) {
    continue;
  }
  await confirm(`${contract}.grantRole(${roleName})`, (n) =>
    wallet.writeContract({ address: target, abi: accessAbi, functionName: "grantRole", args: [roleId, admin], nonce: n }),
  );
}

for (const [contract, roleName, roleId] of GRANTS) {
  const ok = await pub.readContract({ address: addr(contract), abi: accessAbi, functionName: "hasRole", args: [roleId, admin] });
  console.log(`check ${contract} ${roleName} -> ${admin}: ${ok}`);
}
const verifierOk = await pub.readContract({
  address: addr("ParticipantRegistry"),
  abi: accessAbi,
  functionName: "hasRole",
  args: [role("VERIFIER_ROLE"), verifier],
});
console.log(`check ParticipantRegistry VERIFIER_ROLE -> ${verifier}: ${verifierOk}`);
console.log(`verifier balance: ${await pub.getBalance({ address: verifier })} wei`);
