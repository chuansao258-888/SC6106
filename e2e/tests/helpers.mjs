// Shared fixtures for the e2e suite: JSON-RPC helpers (raw fetch, no deps),
// wallet setup, and the repeated UI flows (connect, sign-in, tx dialog).
import fs from "node:fs";
import path from "node:path";

export const WEB = "http://localhost:3100";
export const API = "http://localhost:8100";
export const CHAIN = "http://127.0.0.1:8545";
export const ARTIFACTS = path.resolve(import.meta.dirname, "..", "artifacts");

// Hardhat's deterministic accounts (the node unlocks all twenty).
export const ACCT = {
  admin: 0,
  supplier: 1,
  buyer: 2,
  financier: 3,
  outsider: 4,
  e02Supplier: 11,
  e02Buyer: 12,
  e02Financier: 13,
  multiRole: 14,
};

// Precomputed constants (the e2e package has no crypto deps):
// keccak256 of the function signatures and of the fixed UEN literals used to
// verify and add roles for the main cast directly on chain in TC-E01's setup.
export const SEL = {
  verify: "0x0dd5ee1b", // verify(address,bytes32)
  addRole: "0x4f61b30d", // addRole(uint8)
  balanceOf: "0x70a08231", // balanceOf(address)
  faucet: "0xde5f72fd", // faucet()
};
export const UEN_HASH = {
  supplier: "0xaa1b5d471b37efee169efb75a0c954f884d0bfe90bed0e65bcc1295d825e490e", // E1SUP001A
  buyer: "0x76090c7bdff76c1992ec7e33fd99fc010874c1d6b10e41fc53432550e04e504b", // E1BUY001A
  financier: "0x851da47d99719dafbef3006bb27fd8ad2e1b71aadbe5d0d815ec86223c3a8f63", // E1FIN001A
};

export async function rpc(method, params = []) {
  const res = await fetch(CHAIN, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

export const pad32 = (value) => {
  if (typeof value === "number" || typeof value === "bigint") {
    return BigInt(value).toString(16).padStart(64, "0");
  }
  if (typeof value === "string" && value.startsWith("0x")) {
    const bare = value.slice(2).toLowerCase();
    // addresses are right-aligned; full 32-byte words (hashes) pass through
    return bare.length === 40 ? bare.padStart(64, "0") : bare.padStart(64, "0");
  }
  throw new Error(`cannot pad ${value}`);
};

export const calldata = (selector, ...words) => selector + words.map(pad32).join("");

export async function sendTx(from, to, data = "0x") {
  const hash = await rpc("eth_sendTransaction", [{ from, to, data }]);
  // automine: the receipt is available immediately
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc("eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        throw new Error(`tx ${hash} reverted (from ${from}, to ${to})`);
      }
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`tx ${hash} not mined`);
}

export async function accounts() {
  return await rpc("eth_accounts");
}

export async function chainNowSec() {
  const block = await rpc("eth_getBlockByNumber", ["latest", false]);
  return Number(BigInt(block.timestamp));
}

export async function tokenBalance(tokenAddr, who) {
  const hex = await rpc("eth_call", [{ to: tokenAddr, data: calldata(SEL.balanceOf, who) }, "latest"]);
  return BigInt(hex);
}

export async function faucet(tokenAddr, who) {
  await sendTx(who, tokenAddr, SEL.faucet);
}

// The deployer holds the verifier role on a local deployment; the wallet then adds
// its own role, as a participant does from the account page.
export async function onboard(registryAddr, verifierAddr, who, roleNum, uenHashHex) {
  await sendTx(verifierAddr, registryAddr, calldata(SEL.verify, who, uenHashHex));
  await sendTx(who, registryAddr, calldata(SEL.addRole, roleNum));
}

// --- browser-side flows -------------------------------------------------------

export async function openPage(browser, account, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 1000 } });
  const { attachWallet } = await import("../wallet.mjs");
  const page = await context.newPage();
  await attachWallet(page, CHAIN, account);
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.evaluate((a) => window.__e2e.setAccount(a), account).catch(() => {
    // setAccount runs at init-script time; before goto the hook may not exist yet
  });
  return { context, page, errors };
}

export function filterConsole(errors, allow = []) {
  const benign = [/favicon/i, /Download the React DevTools/i, ...allow.map((r) => new RegExp(r, "i"))];
  return errors.filter((e) => !benign.some((re) => re.test(e)));
}

export async function connect(page, account) {
  await page.goto(WEB, { waitUntil: "domcontentloaded" });
  // the init-script hook exists only after load
  await page.evaluate((a) => window.__e2e.setAccount(a), account);
  const pill = page.locator('button[aria-haspopup="menu"]');
  await pill.waitFor({ state: "visible", timeout: 3_000 }).catch(async () => {
    // no restored connection: click the header button (the hero shows the same label)
    await page.getByRole("navigation").getByRole("button", { name: "Connect & sign in" }).click();
    await pill.waitFor({ state: "visible", timeout: 20_000 });
  });
}

export async function signIn(page, role) {
  await page.locator('button[aria-haspopup="menu"]').click();
  // the connect button already signs in; a restored connection still needs the click
  const button = page.getByRole("menu").getByRole("button", { name: "Sign in", exact: true });
  if (await button.isVisible().catch(() => false)) await button.click();
  if (role) {
    await page.getByRole("menu").getByText(role, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  }
  await page.keyboard.press("Escape");
}

export async function connectAndSignIn(page, account, role) {
  await connect(page, account);
  await signIn(page, role);
}

// Drives the shared TxDialog: signs every prompt, waits for the terminal state.
// Returns the dialog's final text; throws if nothing settles within the timeout.
export async function completeTxDialog(page, timeoutMs = 180_000) {
  const dialog = page.getByRole("dialog", { name: "Wallet transaction" });
  await dialog.waitFor({ state: "visible", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const sign = dialog.getByRole("button", { name: "Sign in Wallet" });
    if (await sign.isVisible().catch(() => false)) {
      await sign.click().catch(() => {});
      await page.waitForTimeout(200);
      continue;
    }
    const done = dialog.getByRole("button", { name: "Done" });
    if (await done.isVisible().catch(() => false)) {
      const text = await dialog.innerText();
      await done.click().catch(() => {});
      await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
      return text;
    }
    const close = dialog.getByRole("button", { name: "Close" });
    if (await close.isVisible().catch(() => false)) {
      const text = await dialog.innerText();
      await close.click().catch(() => {});
      await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
      throw new Error(`tx failed: ${text.replace(/\s+/g, " ").slice(0, 400)}`);
    }
    await page.waitForTimeout(300);
  }
  const text = await dialog.innerText().catch(() => "(dialog gone)");
  throw new Error(`tx dialog did not settle: ${text.replace(/\s+/g, " ").slice(0, 400)}`);
}

export async function dialogTextWhileActive(page, timeoutMs = 180_000) {
  // Same signing loop, but returns whatever the dialog says at the end, including
  // error boxes — for flows where a revert is the expected outcome.
  const dialog = page.getByRole("dialog", { name: "Wallet transaction" });
  await dialog.waitFor({ state: "visible", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const sign = dialog.getByRole("button", { name: "Sign in Wallet" });
    if (await sign.isVisible().catch(() => false)) {
      await sign.click().catch(() => {});
      await page.waitForTimeout(250);
      continue;
    }
    const close = dialog.getByRole("button", { name: /^(Done|Close)$/ }).last();
    if (await close.isVisible().catch(() => false)) {
      const text = await dialog.innerText();
      await close.click().catch(() => {});
      await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
      return text;
    }
    await page.waitForTimeout(300);
  }
  throw new Error(`tx dialog did not settle: ${await dialog.innerText().catch(() => "(gone)")}`);
}

export function isoDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function pdfBytes(label) {
  const body = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj
trailer<</Root 1 0 R>>
%%EOF
${label}`;
  return Buffer.from(body, "utf8");
}

export function contractAddresses() {
  const file = path.resolve(import.meta.dirname, "..", "..", "contracts", "ignition", "deployments", "chain-31337", "deployed_addresses.json");
  const deployed = JSON.parse(fs.readFileSync(file, "utf8"));
  return Object.fromEntries(Object.entries(deployed).map(([k, v]) => [k.split("#")[1], v]));
}
