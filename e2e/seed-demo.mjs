// Fills a running local stack (node stack.mjs up) with demo companies and invoices in every
// lifecycle state, through the same API and contract calls the app makes.
// Usage: node seed-demo.mjs   (run once per fresh stack; Hardhat accounts #5-#10 become the demo cast)
import { API, CHAIN, contractAddresses, pdfBytes, rpc, sendTx } from "./tests/helpers.mjs";

const DAY = 86_400;
const SIWE_DOMAIN = "localhost:3100";
const SIWE_ORIGIN = "http://localhost:3100";

// --- small chain helpers (no crypto dependency: keccak comes from the node) -------

const hexOf = (text) => "0x" + Buffer.from(text, "utf8").toString("hex");
const keccak = (hex) => rpc("web3_sha3", [hex]);

async function selector(signature) {
  return (await keccak(hexOf(signature))).slice(0, 10);
}

async function checksum(address) {
  const lower = address.toLowerCase().slice(2);
  const hash = (await keccak(hexOf(lower))).slice(2);
  return "0x" + [...lower].map((c, i) => (parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c)).join("");
}

const word = (value) => {
  if (typeof value === "string" && value.startsWith("0x")) return value.slice(2).toLowerCase().padStart(64, "0");
  return BigInt(value).toString(16).padStart(64, "0");
};

async function call(from, to, signature, ...args) {
  return sendTx(from, to, (await selector(signature)) + args.map(word).join(""));
}

// --- API helpers -------------------------------------------------------------------

async function api(path, { method = "GET", token, body, form } = {}) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  let payload;
  if (form) payload = form;
  else if (body) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}/api/v1${path}`, { method, headers, body: payload });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function signIn(address) {
  const nonce = (await api("/auth/nonce", { method: "POST", body: { address } })).json.nonce;
  const issued = new Date();
  const message = [
    `${SIWE_DOMAIN} wants you to sign in with your Ethereum account:`,
    await checksum(address),
    "",
    "Sign in to InvoiceChain",
    "",
    `URI: ${SIWE_ORIGIN}`,
    "Version: 1",
    "Chain ID: 31337",
    `Nonce: ${nonce}`,
    `Issued At: ${issued.toISOString()}`,
    `Expiration Time: ${new Date(issued.getTime() + 5 * 60_000).toISOString()}`,
  ].join("\n");
  const signature = await rpc("personal_sign", [hexOf(message), address]);
  const res = await api("/auth/verify", { method: "POST", body: { message, signature } });
  if (res.status !== 200) throw new Error(`sign-in failed for ${address}: ${JSON.stringify(res.json)}`);
  return res.json.token;
}

async function waitFor(check, what, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// --- the demo cast -----------------------------------------------------------------

const ROLE = { supplier: 1, buyer: 2, financier: 3 };
const accounts = await rpc("eth_accounts");
const addrs = contractAddresses();
const cast = {
  marina: { acct: accounts[5], kind: "company", name: "Marina Bay Builders Pte Ltd", uen: "201912345K", roles: ["supplier"] },
  jurong: { acct: accounts[6], kind: "company", name: "Jurong Steel Supplies Pte Ltd", uen: "201823456M", roles: ["supplier"] },
  changi: { acct: accounts[7], kind: "company", name: "Changi Logistics Pte Ltd", uen: "201734567N", roles: ["buyer"] },
  orchard: { acct: accounts[8], kind: "company", name: "Orchard Retail Group Pte Ltd", uen: "201645678P", roles: ["buyer", "supplier"] },
  lion: { acct: accounts[9], kind: "company", name: "Lion City Capital Pte Ltd", uen: "201556789R", roles: ["financier"] },
  rachel: { acct: accounts[10], kind: "individual", name: "Rachel Tan", roles: ["financier"] },
};

for (const [key, p] of Object.entries(cast)) {
  const token = await signIn(p.acct);
  const body = p.kind === "company" ? { kind: "company", name: p.name, uen: p.uen } : { kind: "individual", name: p.name };
  const res = await api("/verification", { method: "POST", token, body });
  if (res.status !== 200) throw new Error(`verification failed for ${key}: ${JSON.stringify(res.json)}`);
  for (const role of p.roles) await call(p.acct, addrs.ParticipantRegistry, "addRole(uint8)", ROLE[role]);
  await call(p.acct, addrs.MockStablecoin, "faucet()");
  await waitFor(async () => {
    const roles = (await api("/me", { token: await signIn(p.acct) })).json.roles ?? [];
    return p.roles.every((r) => roles.includes(r));
  }, `${key}'s roles in the index`);
  p.token = await signIn(p.acct);
  console.log(`verified ${p.name} (${p.roles.join(", ")})`);
}

// --- invoices ----------------------------------------------------------------------

const today = new Date();
const ymd = (offsetDays) => new Date(today.getTime() + offsetDays * DAY * 1000).toISOString().slice(0, 10);
const dayStart = (date) => Date.parse(`${date}T00:00:00Z`) / 1000;

async function register(supplier, buyer, invoiceNo, amountSgd, issueOffset, dueOffset) {
  const issueDate = ymd(issueOffset);
  const dueDate = ymd(dueOffset);
  const cents = Math.round(amountSgd * 100);
  const form = new FormData();
  form.set("pdf", new Blob([pdfBytes(invoiceNo)], { type: "application/pdf" }), `${invoiceNo}.pdf`);
  form.set("invoiceNo", invoiceNo);
  form.set("buyer", buyer.acct);
  form.set("amountCents", String(cents));
  form.set("issueDate", issueDate);
  form.set("dueDate", dueDate);
  const prepared = await api("/invoices/prepare", { method: "POST", token: supplier.token, form });
  if (prepared.status !== 200) throw new Error(`prepare ${invoiceNo}: ${JSON.stringify(prepared.json)}`);
  const receipt = await call(
    supplier.acct, addrs.InvoiceRegistry,
    "register(address,bytes32,uint128,uint64,uint64,bytes32)",
    buyer.acct, prepared.json.invoiceNoHash, cents, dayStart(issueDate), dayStart(dueDate) + DAY - 1, prepared.json.docHash,
  );
  // InvoiceRegistered(uint256 indexed id, ...): the id is the first indexed topic
  const topic = await keccak(hexOf("InvoiceRegistered(uint256,bytes32,address,address,uint128,uint64,uint64,bytes32)"));
  const log = receipt.logs.find((l) => l.topics[0] === topic);
  return { id: BigInt(log.topics[1]), cents: BigInt(cents) };
}

const confirm = (buyer, inv) => call(buyer.acct, addrs.InvoiceRegistry, "confirm(uint256)", inv.id);
const list = (supplier, inv, advanceBps, feeBps) =>
  call(supplier.acct, addrs.FinancingPool, "list(uint256,uint16,uint16)", inv.id, advanceBps, feeBps);
async function fund(financier, inv, advanceBps) {
  await call(financier.acct, addrs.MockStablecoin, "approve(address,uint256)", addrs.FinancingPool, (inv.cents * BigInt(advanceBps)) / 10_000n);
  await call(financier.acct, addrs.FinancingPool, "fund(uint256)", inv.id);
}
async function repay(buyer, inv) {
  await call(buyer.acct, addrs.MockStablecoin, "approve(address,uint256)", addrs.FinancingPool, inv.cents);
  await call(buyer.acct, addrs.FinancingPool, "repay(uint256)", inv.id);
}

const { marina, jurong, changi, orchard, lion, rachel } = cast;

await register(marina, changi, "INV-2026-0101", 48_500, -3, 45);                       // Registered

const i102 = await register(marina, orchard, "INV-2026-0102", 126_000, -10, 60);
await confirm(orchard, i102);                                                          // Confirmed

const i103 = await register(jurong, changi, "INV-2026-0103", 92_300, -12, 75);
await confirm(changi, i103);
await list(jurong, i103, 9000, 200);                                                   // Listed

const i104 = await register(jurong, orchard, "INV-2026-0104", 215_000, -8, 90);
await confirm(orchard, i104);
await list(jurong, i104, 8500, 300);                                                   // Listed

const i105 = await register(marina, changi, "INV-2026-0105", 74_800, -20, 40);
await confirm(changi, i105);
await list(marina, i105, 9000, 250);
await fund(lion, i105, 9000);                                                          // Financed

const i106 = await register(orchard, changi, "INV-2026-0106", 33_200, -15, 30);
await confirm(changi, i106);
await list(orchard, i106, 8000, 200);
await fund(rachel, i106, 8000);                                                        // Financed (individual)

const i107 = await register(jurong, changi, "INV-2026-0107", 58_000, -30, 20);
await confirm(changi, i107);
await list(jurong, i107, 9000, 200);
await fund(lion, i107, 9000);
await repay(changi, i107);                                                             // Repaid

const i108 = await register(marina, orchard, "INV-2026-0108", 41_000, -25, 25);
await confirm(orchard, i108);
await list(marina, i108, 8500, 200);
await fund(rachel, i108, 8500);
await repay(orchard, i108);                                                            // Repaid

const i109 = await register(jurong, orchard, "INV-2026-0109", 19_900, -5, 30);
await call(orchard.acct, addrs.InvoiceRegistry, "reject(uint256,uint8)", i109.id, 1);  // Rejected

const i110 = await register(marina, changi, "INV-2026-0110", 27_500, -2, 35);
await call(marina.acct, addrs.InvoiceRegistry, "cancel(uint256)", i110.id);            // Cancelled

// two blocked duplicate claims for the metrics page: the same number, typed differently
for (const variant of ["inv 2026 0103", "INV/2026/0103"]) {
  const form = new FormData();
  form.set("pdf", new Blob([pdfBytes(`dup-${variant}`)], { type: "application/pdf" }), "copy.pdf");
  form.set("invoiceNo", variant);
  form.set("buyer", changi.acct);
  form.set("amountCents", "9230000");
  form.set("issueDate", ymd(-1));
  form.set("dueDate", ymd(60));
  const res = await api("/invoices/prepare", { method: "POST", token: jurong.token, form });
  console.log(`duplicate "${variant}" -> ${res.status} ${res.json?.error?.code ?? ""}`);
}

console.log(`seeded 10 invoices on ${CHAIN}; demo wallets are Hardhat accounts #5-#10`);
