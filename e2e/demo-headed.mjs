// Watch-in-person walkthrough: one invoice through the whole lifecycle in a visible
// Chromium window, driven by the same e2e helpers the test suite uses.
// Usage: node demo-headed.mjs   (stack must be up: node stack.mjs up)
//   DEMO_PAUSE=4000  slower steps     DEMO_SHOTS=0  skip screenshots
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import {
  ARTIFACTS, WEB, completeTxDialog, connectAndSignIn, isoDate, openPage, pdfBytes, rpc,
} from "./tests/helpers.mjs";

// the pinned browser may not be downloaded here; fall back to the newest installed build
const CHROMIUM = process.env.CHROMIUM_PATH ?? (() => {
  try {
    const want = chromium.executablePath();
    if (fs.existsSync(want)) return want;
  } catch {
    // no registered browser at all
  }
  const root = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, "ms-playwright")
    : path.join(process.env.HOME ?? "", ".cache/ms-playwright");
  const builds = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort();
  for (const dir of builds.reverse()) {
    for (const win of ["chrome-win64", "chrome-win"]) {
      const exe = path.join(root, dir, win, process.platform === "win32" ? "chrome.exe" : "chrome");
      if (fs.existsSync(exe)) return exe;
    }
  }
  throw new Error("no Chromium build found; run npx playwright-core install chromium or set CHROMIUM_PATH");
})();
const PAUSE = Number(process.env.DEMO_PAUSE ?? 2600);
const SHOTS = process.env.DEMO_SHOTS !== "0";
const accounts = await rpc("eth_accounts");

// the seeded demo cast: Marina (supplier) -> Changi (buyer) -> Lion City (financier)
const MARINA = accounts[5];
const CHANGI = accounts[7];
const LION = accounts[9];
const ADMIN = accounts[0];
const NO = `DEMO-${String(Date.now()).slice(-6)}`;

const browser = await chromium.launch({ executablePath: CHROMIUM, headless: false, slowMo: 45 });
const started = Date.now();
const stamp = () => String(Math.round((Date.now() - started) / 1000)).padStart(3);

async function caption(page, text) {
  await page.evaluate((t) => {
    let el = document.getElementById("__demo_cap");
    if (!el) {
      el = document.createElement("div");
      el.id = "__demo_cap";
      el.style.cssText = [
        "position:fixed", "left:16px", "right:16px", "bottom:16px", "z-index:2147483647",
        "background:#101418", "color:#f7f8f8", "padding:14px 20px", "border-radius:12px",
        "border:2px solid #ffd23f", "font:600 17px/1.45 system-ui,sans-serif",
        "box-shadow:0 10px 32px rgba(0,0,0,.45)", "pointer-events:none",
      ].join(";");
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
  console.log(`[${stamp()}s] ${text}`);
}

async function shoot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `demo-${name}.png`), fullPage: true });
}

// one actor = one browser context: a fresh window with its own wallet session,
// exactly how the test suite isolates identities
async function withActor(account, run, { signIn = true } = {}) {
  const { context, page } = await openPage(browser, account);
  if (signIn && account !== null) await connectAndSignIn(page, account, null);
  try {
    await run(page);
  } finally {
    await context.close();
  }
}

async function goto(page, url, text, wait = PAUSE) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await caption(page, text);
  await page.waitForTimeout(wait);
}

// --- 1. public landing, no wallet --------------------------------------------------
await withActor(null, async (page) => {
  await goto(page, WEB, "① 首页:未连接钱包的落地页(左说明 / 右实时指标)");
  await shoot(page, "01-landing");
});

// --- 2. supplier: identity card, then register an invoice --------------------------
await withActor(MARINA, async (page) => {
  await goto(page, `${WEB}/account`, "② Marina Bay Builders(供应商):链上已验证的公司身份 + 自选角色");
  await goto(page, `${WEB}/supplier`, "② 供应商台:登记一张新发票", 1200);
  await caption(page, "② 填写发票:号码、买方钱包、金额、到期日、上传 PDF");
  await page.getByRole("button", { name: "New invoice" }).click();
  await page.locator("#n-no").fill(NO);
  await page.locator("#n-buyer").fill(CHANGI);
  await page.locator("#n-amt").fill("60000.00");
  await page.locator("#n-issue").fill(isoDate(0));
  await page.locator("#n-due").fill(isoDate(30));
  await page.locator("#n-pdf").setInputFiles({
    name: `${NO}.pdf`, mimeType: "application/pdf", buffer: pdfBytes(NO),
  });
  await page.waitForTimeout(900);
  await shoot(page, "02-register-form");
  await caption(page, `② 提交 ${NO}:API 先哈希发票号(防重号),再由钱包上链 register()`);
  await page.getByRole("button", { name: "Prepare & register" }).click();
  await completeTxDialog(page);
  const row = page.locator("tr").filter({ has: page.getByRole("link", { name: NO }) }).first();
  await row.getByText(/Registered/).waitFor({ timeout: 60_000 });
  await caption(page, `✓ ${NO} 状态 Registered —— 同一发票号换个写法再交,只会出现一次`);
  await shoot(page, "03-registered");
  await page.waitForTimeout(PAUSE);
});

// --- 3. buyer: view the PDF, then confirm on chain --------------------------------
await withActor(CHANGI, async (page) => {
  await goto(page, `${WEB}/buyer`, "③ Changi Logistics(买方):待确认列表");
  const row = page.locator("tr").filter({ has: page.getByRole("link", { name: NO }) }).first();
  await row.waitFor({ timeout: 60_000 });
  await caption(page, "③ 先打开随发票上传的 PDF 原件核对");
  const popupPromise = page.context().waitForEvent("page", { timeout: 30_000 }).catch(() => null);
  await row.getByRole("button", { name: "View PDF" }).click();
  const popup = await popupPromise;
  if (popup) await popup.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(2000);
  if (popup) await popup.close().catch(() => {});
  await shoot(page, "04-buyer-pending");
  await caption(page, "③ Confirm:确认来自买方自己的钱包,写进合约,不是数据库字段");
  await row.getByRole("button", { name: "Confirm" }).click();
  await completeTxDialog(page);
  await page.getByRole("heading", { name: /Confirmed, awaiting financing/ }).waitFor({ timeout: 60_000 });
  await caption(page, "✓ Confirmed, awaiting financing");
  await shoot(page, "05-confirmed");
  await page.waitForTimeout(PAUSE);
});

// --- 4. supplier lists it at 90 % advance / 2 % fee ---------------------------------
await withActor(MARINA, async (page) => {
  await goto(page, `${WEB}/supplier`, "④ 供应商台:把已确认的发票挂进融资池", 1200);
  const row = page.locator("tr").filter({ has: page.getByRole("link", { name: NO }) }).first();
  await caption(page, "④ 预付比例 90 %、融资费 2 %");
  await row.getByRole("button", { name: "List" }).click();
  await page.locator("#l-adv").fill("90");
  await page.locator("#l-fee").fill("2");
  await page.waitForTimeout(900);
  await page.getByRole("button", { name: "List now" }).click();
  await completeTxDialog(page);
  await row.getByText("Listed").first().waitFor({ timeout: 60_000 });
  await caption(page, "✓ Listed:现在对资方可见");
  await shoot(page, "06-listed");
  await page.waitForTimeout(PAUSE);
});

// --- 5. financier: grade, risk rules, fund -----------------------------------------
await withActor(LION, async (page) => {
  await goto(page, `${WEB}/financier`, "⑤ Lion City Capital(资方):市场里的挂牌发票");
  await page.getByRole("link", { name: NO }).first().waitFor({ timeout: 60_000 });
  await caption(page, "⑤ 每张挂牌发票带评级 + 风险分,可展开规则明细");
  await page.getByRole("button", { name: "Risk detail" }).first().click().catch(() => {});
  await page.waitForTimeout(2000);
  await shoot(page, "07-risk");
  await caption(page, "⑤ Fund:approve 与放款在同一交易序列里完成,供应商即时到账 90 %");
  await page.getByRole("button", { name: /^Fund \(/ }).first().click({ timeout: 30_000 });
  await completeTxDialog(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await caption(page, `✓ Financed:${NO} 从资方市场消失(同一发票不可能再被第二家资方抢)`);
  await shoot(page, "08-funded");
  await page.waitForTimeout(PAUSE);
});

// --- 6. buyer repays; the pool splits principal + fee ------------------------------
let invoiceHref = null;
await withActor(CHANGI, async (page) => {
  await goto(page, `${WEB}/buyer`, "⑥ 买方到期还款", 1200);
  const row = page.locator("tr").filter({ has: page.getByRole("link", { name: NO }) }).first();
  // after Repaid the invoice leaves the buyer's active list, so grab the detail link now
  invoiceHref = await page.getByRole("link", { name: NO }).first().getAttribute("href");
  await caption(page, "⑥ Repay:本金 + 2 % 费由合约一次分账给资方与供应商");
  await row.getByRole("button", { name: /^Repay S\$/ }).waitFor({ timeout: 60_000 });
  await row.getByRole("button", { name: /^Repay S\$/ }).click();
  await completeTxDialog(page);
  await shoot(page, "09-repaid");
  await caption(page, "✓ Repaid");
  await page.waitForTimeout(PAUSE);
});

// --- 7. the invoice page is the shared audit trail ----------------------------------
await withActor(CHANGI, async (page) => {
  await goto(page, `${WEB}${invoiceHref}`, "⑦ 同一个 token id 的链上时间线:登记 → 确认 → 挂牌 → 融资 → 还款");
  await page.getByText("Invoice registered").waitFor({ timeout: 30_000 });
  await shoot(page, "10-timeline");
  await page.waitForTimeout(PAUSE * 1.5);
});

// --- 8. metrics ---------------------------------------------------------------------
await withActor(null, async (page) => {
  await goto(page, `${WEB}/metrics`, "⑧ 指标页:重复融资拦截率、确认时延、生命周期 gas、索引器滞后");
  await shoot(page, "11-metrics");
});

// --- 9. admin console ----------------------------------------------------------------
await withActor(ADMIN, async (page) => {
  await goto(page, `${WEB}/admin`, "⑨ 管理台:挂起 / 恢复钱包、全局冻结(还款仍然开放)");
  await shoot(page, "12-admin");
});

console.log(`\ndone: ${NO} register -> confirm -> list -> fund -> repay in ${Math.round((Date.now() - started) / 1000)}s`);
if (SHOTS) console.log(`screenshots: ${path.join(ARTIFACTS, "demo-*.png")}`);
await browser.close();
