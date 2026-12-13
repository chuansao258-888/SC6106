// E1 browser journeys against the local stack (TC-E01..E08, TC-F03, TC-F04).
// One file on purpose: node --test gives every file its own process, and the
// suite needs a single shared stack (fresh chain + DB + one next build).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after, before, describe } from "node:test";
import { chromium } from "playwright-core";

import { startStack, stopStack } from "../stack.mjs";
import {
  ACCT, API, ARTIFACTS, CHAIN, WEB,
  chainNowSec, completeTxDialog, connect, connectAndSignIn, contractAddresses,
  dialogTextWhileActive, filterConsole, faucet, isoDate, onboard, openPage,
  pdfBytes, rpc, sendTx, signIn, tokenBalance, UEN_HASH,
} from "./helpers.mjs";

// `npx playwright-core install chromium` puts the browser where
// executablePath() looks; CHROMIUM_PATH points at any other Chromium build.
const CHROMIUM = process.env.CHROMIUM_PATH ?? chromium.executablePath();

let browser;
let accounts;
let addrs;

async function shot(page, id, width) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `${id}-${width}.png`), fullPage: true });
}

async function fillRegisterForm(page, { invoiceNo, buyer, amount, dueOffsetDays, label }) {
  await page.getByRole("button", { name: "New invoice" }).click();
  await page.locator("#n-no").fill(invoiceNo);
  await page.locator("#n-buyer").fill(buyer);
  await page.locator("#n-amt").fill(amount);
  await page.locator("#n-issue").fill(isoDate(0));
  await page.locator("#n-due").fill(isoDate(dueOffsetDays));
  // label null registers without a document (the PDF is optional)
  if (label !== null) {
    await page.locator("#n-pdf").setInputFiles({
      name: `invoice-${label}.pdf`,
      mimeType: "application/pdf",
      buffer: pdfBytes(label),
    });
  }
  await page.getByRole("button", { name: "Prepare & register" }).click();
}

// A participant onboards itself on /account: verify the identity, then add each role.
async function selfServe(browser, account, { kind, name, uen = null, roles }) {
  const { context, page, errors } = await openPage(browser, account);
  try {
    await connectAndSignIn(page, account, "none");
    await page.goto(`${WEB}/account`, { waitUntil: "domcontentloaded" });
    if (kind === "individual") await page.getByRole("button", { name: "Individual", exact: true }).click();
    await page.locator("#v-name").fill(name);
    if (uen) await page.locator("#v-uen").fill(uen);
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.getByText(kind === "company" ? "Company verified" : "Identity verified").waitFor({ timeout: 60_000 });
    if (kind === "individual") {
      assert.equal(await page.getByText("Needs a company identity").count(), 2, "supplier and buyer need a company");
    }
    for (const role of roles) {
      await page.getByTitle(`Adds ${role} to this wallet`).click();
      assert.match(await completeTxDialog(page), /Done/);
    }
    await page.getByText("Added", { exact: true }).nth(roles.length - 1).waitFor({ timeout: 60_000 });
    await shot(page, `account-${name.replace(/\W+/g, "-")}`, 1440);
    assert.deepEqual(filterConsole(errors), []);
  } finally {
    await context.close();
  }
}

async function registerInvoiceViaUi(browser, invoiceNo, buyerAddr, amount, dueOffsetDays, label) {
  const { context, page } = await openPage(browser, accounts[ACCT.supplier]);
  try {
    await connectAndSignIn(page, accounts[ACCT.supplier], "supplier");
    await page.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
    await fillRegisterForm(page, { invoiceNo, buyer: buyerAddr, amount, dueOffsetDays, label });
    const text = await completeTxDialog(page);
    assert.match(text, /Done/, `register dialog: ${text}`);
    await page.getByRole("link", { name: invoiceNo }).waitFor({ timeout: 60_000 });
  } finally {
    await context.close();
  }
}

async function confirmViaUi(browser, invoiceNo) {
  const { context, page } = await openPage(browser, accounts[ACCT.buyer]);
  try {
    await connectAndSignIn(page, accounts[ACCT.buyer], "buyer");
    await page.goto(`${WEB}/buyer`, { waitUntil: "domcontentloaded" });
    const row = page.locator("tr").filter({ has: page.getByRole("link", { name: invoiceNo }) }).first();
    await row.getByRole("button", { name: "Confirm" }).waitFor({ timeout: 60_000 });
    await row.getByRole("button", { name: "Confirm" }).click();
    const text = await completeTxDialog(page);
    assert.match(text, /Done/);
    const awaiting = page.locator("section").filter({
      has: page.getByRole("heading", { name: /Confirmed, awaiting financing/ }),
    });
    await awaiting.getByRole("link", { name: invoiceNo }).waitFor({ timeout: 60_000 });
  } finally {
    await context.close();
  }
}

async function listViaUi(browser, invoiceNo) {
  const { context, page } = await openPage(browser, accounts[ACCT.supplier]);
  try {
    await connectAndSignIn(page, accounts[ACCT.supplier], "supplier");
    await page.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
    const row = page.locator("tr").filter({ has: page.getByRole("link", { name: invoiceNo }) }).first();
    await row.getByRole("button", { name: "List" }).click();
    await page.locator("#l-adv").fill("90");
    await page.locator("#l-fee").fill("2");
    await page.getByRole("button", { name: "List now" }).click();
    const text = await completeTxDialog(page);
    assert.match(text, /Done/);
    await row.getByText("Listed").first().waitFor({ timeout: 60_000 });
  } finally {
    await context.close();
  }
}

async function fundViaUi(browser, invoiceNo) {
  const { context, page } = await openPage(browser, accounts[ACCT.financier]);
  try {
    await connectAndSignIn(page, accounts[ACCT.financier], "financier");
    await page.goto(`${WEB}/financier`, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: invoiceNo }).waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Fund \(/ }).first().click({ timeout: 30_000 });
    const text = await completeTxDialog(page);
    assert.match(text, /Done/);
  } finally {
    await context.close();
  }
}

describe("E1 local end to end", () => {
  before(async () => {
    await startStack();
    accounts = await rpc("eth_accounts");
    addrs = contractAddresses();
    browser = await chromium.launch({ executablePath: CHROMIUM, headless: true });
  });

  after(async () => {
    await browser?.close();
    if (process.env.E2E_KEEP_STACK !== "1") stopStack();
  });

  test("TC-E01 sign in per role, wrong-network banner and switch", { timeout: 180_000 }, async () => {
    // The cast for the journeys is onboarded straight on chain here; TC-E02
    // covers the same thing through the /admin UI with its own accounts.
    for (const [who, role, hash] of [
      [accounts[ACCT.supplier], 1, UEN_HASH.supplier],
      [accounts[ACCT.buyer], 2, UEN_HASH.buyer],
      [accounts[ACCT.financier], 3, UEN_HASH.financier],
    ]) {
      try {
        await onboard(addrs.ParticipantRegistry, accounts[ACCT.admin], who, role, hash);
      } catch (e) {
        if (!String(e).includes("reverted")) throw e; // RoleAlreadyHeld on a reused stack
      }
    }
    await faucet(addrs.MockStablecoin, accounts[ACCT.buyer]).catch(() => {});
    await faucet(addrs.MockStablecoin, accounts[ACCT.financier]).catch(() => {});

    const cases = [
      [ACCT.admin, "admin", "Admin dashboard"],
      [ACCT.supplier, "supplier", "Supplier dashboard"],
      [ACCT.buyer, "buyer", "Buyer dashboard"],
      [ACCT.financier, "financier", "Financier dashboard"],
      [ACCT.outsider, "none", null],
    ];
    for (const [idx, role, dashboard] of cases) {
      const { context, page, errors } = await openPage(browser, accounts[idx]);
      try {
        await connectAndSignIn(page, accounts[idx], role);
        await page.locator('button[aria-haspopup="menu"]').click();
        const menu = page.getByRole("menu");
        await menu.getByText(role, { exact: true }).waitFor({ timeout: 10_000 });
        if (dashboard) {
          await menu.getByRole("menuitem", { name: dashboard }).waitFor({ timeout: 5_000 });
        } else {
          assert.equal(await menu.getByRole("menuitem", { name: /dashboard$/i }).count(), 0);
          await page.getByText("Signed in — no role yet").waitFor({ timeout: 5_000 });
        }
        assert.deepEqual(filterConsole(errors), [], `console errors for ${role}`);
      } finally {
        await context.close();
      }
    }

    // wrong network banner, cleared by the switch button
    const { context, page } = await openPage(browser, accounts[ACCT.admin]);
    try {
      await connect(page, accounts[ACCT.admin]);
      await page.evaluate(() => window.__e2e.setChainOverride("0x1"));
      await page.getByText("Your wallet is not on").waitFor({ timeout: 10_000 });
      await page.getByRole("button", { name: "Switch to Hardhat" }).click();
      await page.getByText("Your wallet is not on").waitFor({ state: "hidden", timeout: 15_000 });
      await shot(page, "TC-E01", 1440);
    } finally {
      await context.close();
    }
  });

  test("TC-F03 every page renders its empty state", { timeout: 300_000 }, async () => {
    await emptyAndPopulatedPasses("empty");
  });

  test("TC-E02 participants verify and pick their roles; admin suspends and reactivates", { timeout: 300_000 }, async () => {
    await selfServe(browser, accounts[ACCT.e02Supplier], { kind: "company", name: "E02 Supply Pte", uen: "88000001A", roles: ["Supplier"] });
    await selfServe(browser, accounts[ACCT.e02Buyer], { kind: "company", name: "E02 Buy Pte", uen: "88000002A", roles: ["Buyer"] });
    await selfServe(browser, accounts[ACCT.e02Financier], { kind: "individual", name: "E02 Lim", roles: ["Financier"] });

    const { context, page, errors } = await openPage(browser, accounts[ACCT.admin]);
    try {
      await connectAndSignIn(page, accounts[ACCT.admin], "admin");
      await page.goto(`${WEB}/admin`, { waitUntil: "domcontentloaded" });
      for (const text of ["88000001A", "88000002A", "E02 Lim"]) {
        await page.locator("tr").filter({ hasText: text }).getByText("Active").first().waitFor({ timeout: 60_000 });
      }
      const row = page.locator("tr").filter({ hasText: "88000001A" }).first();
      await row.getByRole("button", { name: "Suspend" }).click();
      await completeTxDialog(page);
      await row.getByText("Suspended").first().waitFor({ timeout: 60_000 });
      await row.getByRole("button", { name: "Reactivate" }).click();
      await completeTxDialog(page);
      await row.getByText("Active").first().waitFor({ timeout: 60_000 });
      await shot(page, "TC-E02", 1440);
      assert.deepEqual(filterConsole(errors), []);
    } finally {
      await context.close();
    }
  });

  test("TC-E03 supplier registers an invoice; the same number again shows the duplicate warning", { timeout: 180_000 }, async () => {
    const { context, page, errors } = await openPage(browser, accounts[ACCT.supplier]);
    try {
      await connectAndSignIn(page, accounts[ACCT.supplier], "supplier");
      await page.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
      await fillRegisterForm(page, {
        invoiceNo: "E03-0001", buyer: accounts[ACCT.buyer],
        amount: "184500.00", dueOffsetDays: 14, label: "e03-first",
      });
      const dialogText = await completeTxDialog(page);
      assert.match(dialogText, /Done/);
      const row = page.locator("tr").filter({ has: page.getByRole("link", { name: "E03-0001" }) }).first();
      await row.waitFor({ timeout: 60_000 });
      await row.getByText(/Registered/).waitFor({ timeout: 60_000 });
      await shot(page, "TC-E03", 1440);

      // X1: same UEN + number, re-saved PDF
      // Successful registration clears the form but leaves it open for another entry.
      await page.locator("#n-no").fill(" e03/0001 ");
      await page.locator("#n-buyer").fill(accounts[ACCT.buyer]);
      await page.locator("#n-amt").fill("184500.00");
      await page.locator("#n-issue").fill(isoDate(0));
      await page.locator("#n-due").fill(isoDate(14));
      await page.locator("#n-pdf").setInputFiles({
        name: "invoice-e03-again.pdf", mimeType: "application/pdf", buffer: pdfBytes("e03-again"),
      });
      await page.getByRole("button", { name: "Prepare & register" }).click();
      await page.getByText("Invoice already registered").waitFor({ timeout: 20_000 });
      await shot(page, "TC-E03-X1", 1440);
      assert.deepEqual(filterConsole(errors, ["409 \\(Conflict\\)"]), []);
    } finally {
      await context.close();
    }
  });

  test("TC-E04 buyer confirms (and views the PDF); supplier lists at 90 % / 2 %", { timeout: 180_000 }, async () => {
    {
      const { context, page } = await openPage(browser, accounts[ACCT.buyer]);
      try {
        await connectAndSignIn(page, accounts[ACCT.buyer], "buyer");
        await page.goto(`${WEB}/buyer`, { waitUntil: "domcontentloaded" });
        const row = page.locator("tr").filter({ has: page.getByRole("link", { name: "E03-0001" }) }).first();
        await row.waitFor({ timeout: 60_000 });
        const popupPromise = page.context().waitForEvent("page", { timeout: 30_000 });
        await row.getByRole("button", { name: "View PDF" }).click();
        const popup = await popupPromise;
        await popup.waitForLoadState("domcontentloaded").catch(() => {});
        assert.match(popup.url(), /^blob:/, `pdf popup url ${popup.url()}`);
        await popup.close().catch(() => {});
        await shot(page, "TC-E04-pdf", 1440);
        await row.getByRole("button", { name: "Confirm" }).click();
        assert.match(await completeTxDialog(page), /Done/);
        await page.getByRole("heading", { name: /Confirmed, awaiting financing/ })
          .waitFor({ timeout: 60_000 });
      } finally {
        await context.close();
      }
    }
    await listViaUi(browser, "E03-0001");
  });

  test("TC-E05 financier sees grade + risk rules, funds the listing; supplier receives the advance", { timeout: 180_000 }, async () => {
    const before = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.supplier]);
    const { context, page } = await openPage(browser, accounts[ACCT.financier]);
    try {
      await connectAndSignIn(page, accounts[ACCT.financier], "financier");
      await page.goto(`${WEB}/financier`, { waitUntil: "domcontentloaded" });
      await page.getByRole("link", { name: "E03-0001" }).waitFor({ timeout: 60_000 });
      await page.getByText(/[ABC] · \d+/).first().waitFor({ timeout: 10_000 });
      await page.getByRole("button", { name: "Risk detail" }).click();
      await page.getByText("Risk score").waitFor({ timeout: 10_000 });
      await shot(page, "TC-E05", 1440);
      await page.getByRole("button", { name: /^Fund \(/ }).first().click();
      assert.match(await completeTxDialog(page), /Done/);
    } finally {
      await context.close();
    }
    const after = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.supplier]);
    // S$184,500.00 × 90 % advance = S$166,050.00 (cents: 16_605_000)
    assert.equal(after - before, 16_605_000n, `supplier received ${after - before} cents`);
  });

  test("TC-E06 buyer repays; split lands; status Repaid; timeline shows every event", { timeout: 180_000 }, async () => {
    const finBefore = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.financier]);
    const supBefore = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.supplier]);
    {
      const { context, page } = await openPage(browser, accounts[ACCT.buyer]);
      try {
        await connectAndSignIn(page, accounts[ACCT.buyer], "buyer");
        await page.goto(`${WEB}/buyer`, { waitUntil: "domcontentloaded" });
        const row = page.locator("tr").filter({ has: page.getByRole("link", { name: "E03-0001" }) }).first();
        await row.getByRole("button", { name: /^Repay S\$/ }).waitFor({ timeout: 60_000 });
        await row.getByRole("button", { name: /^Repay S\$/ }).click();
        assert.match(await completeTxDialog(page), /Done/);
        await shot(page, "TC-E06", 1440);
      } finally {
        await context.close();
      }
    }
    const finAfter = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.financier]);
    const supAfter = await tokenBalance(addrs.MockStablecoin, accounts[ACCT.supplier]);
    // in cents: financierShare = advance + 2 % fee = 166,050.00 + 3,690.00;
    // supplierRemainder = 184,500.00 - 169,740.00 = 14,760.00
    assert.equal(finAfter - finBefore, 16_974_000n, `financier share ${finAfter - finBefore}`);
    assert.equal(supAfter - supBefore, 1_476_000n, `supplier remainder ${supAfter - supBefore}`);

    const { context, page } = await openPage(browser, accounts[ACCT.buyer]);
    try {
      await connectAndSignIn(page, accounts[ACCT.buyer], "buyer");
      await page.goto(`${WEB}/invoice/1`, { waitUntil: "domcontentloaded" });
      await page.getByText("Invoice registered").waitFor({ timeout: 30_000 });
      for (const name of ["Invoice confirmed", "Listed", "Funded", "Repaid"]) {
        await page.getByText(name, { exact: true }).first().waitFor({ timeout: 15_000 });
      }
      await page.getByText(/Repaid/).first().waitFor({ timeout: 15_000 });
      await shot(page, "TC-E06-timeline", 1440);
    } finally {
      await context.close();
    }
  });

  test("TC-F03 every page renders its populated state", { timeout: 300_000 }, async () => {
    await emptyAndPopulatedPasses("populated");
  });

  test("TC-E07 a second invoice goes default after due + 600 s grace", { timeout: 240_000 }, async () => {
    // registered without a PDF: the document is optional
    await registerInvoiceViaUi(browser, "E07-1001", accounts[ACCT.buyer], "184500.00", 1, null);
    {
      const { context, page } = await openPage(browser, accounts[ACCT.supplier]);
      try {
        await connectAndSignIn(page, accounts[ACCT.supplier], "supplier");
        await page.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
        await page.getByRole("link", { name: "E07-1001" }).click();
        await page.getByText("No document attached.", { exact: false }).waitFor({ timeout: 30_000 });
      } finally {
        await context.close();
      }
    }
    await confirmViaUi(browser, "E07-1001");
    await listViaUi(browser, "E07-1001");
    await fundViaUi(browser, "E07-1001");

    // the due day is 23:59:59 UTC; grace comes from the demo deployment (600 s)
    const grace = 600n;
    const dueDay = isoDate(1);
    const availableAt = BigInt(Date.parse(`${dueDay}T23:59:59Z`) / 1000) + grace;
    const delta = availableAt + 60n - BigInt(await chainNowSec());
    assert.ok(delta > 0n, "expected to advance the chain clock");
    await rpc("evm_increaseTime", ["0x" + delta.toString(16)]);
    await rpc("evm_mine", []);

    const { context, page } = await openPage(browser, accounts[ACCT.financier]);
    try {
      // pin the page clock with the chain so the UI's grace gate unlocks
      await page.clock.setFixedTime(new Date(Number(availableAt + 120n) * 1000));
      await connectAndSignIn(page, accounts[ACCT.financier], "financier");
      await page.goto(`${WEB}/financier`, { waitUntil: "domcontentloaded" });
      const row = page.locator("tr").filter({ has: page.getByRole("link", { name: "E07-1001" }) }).first();
      const button = row.getByRole("button", { name: "Declare default" });
      await button.waitFor({ state: "visible", timeout: 60_000 });
      await page.waitForFunction(
        () => {
          const btn = [...document.querySelectorAll("button")].find(
            (b) => b.textContent?.includes("Declare default"),
          );
          return btn !== undefined && !btn.disabled;
        },
        undefined,
        { timeout: 90_000 },
      );
      await button.click();
      assert.match(await completeTxDialog(page), /Done/);
      await page.getByText("Defaulted").first().waitFor({ timeout: 60_000 });
      await shot(page, "TC-E07", 1440);
    } finally {
      await context.close();
    }
  });

  test("TC-E08 pause blocks register but repay works; unpause restores", { timeout: 240_000 }, async () => {
    await registerInvoiceViaUi(browser, "E08-1001", accounts[ACCT.buyer], "184500.00", 7, "e08");
    await confirmViaUi(browser, "E08-1001");
    await listViaUi(browser, "E08-1001");
    await fundViaUi(browser, "E08-1001");

    const pause = async (name) => {
      const { context, page } = await openPage(browser, accounts[ACCT.admin]);
      try {
        await connectAndSignIn(page, accounts[ACCT.admin], "admin");
        await page.goto(`${WEB}/admin`, { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name }).click();
        assert.match(await completeTxDialog(page), /Done|Confirmed/);
        return { context, page };
      } catch (e) {
        await context.close();
        throw e;
      }
    };

    const { context: pauseCtx, page: pausePage } = await pause("Pause registry");
    await pausePage.getByText(/InvoiceRegistry · paused/).waitFor({ timeout: 30_000 });
    await pausePage.getByText(/FinancingPool · paused/).waitFor({ timeout: 15_000 });
    await shot(pausePage, "TC-E08", 1440);

    const { context: supCtx, page: supPage } = await openPage(browser, accounts[ACCT.supplier]);
    try {
      await connectAndSignIn(supPage, accounts[ACCT.supplier], "supplier");
      await supPage.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
      await supPage.getByText("System paused: register, list and fund are stopped").waitFor({ timeout: 20_000 });
      await fillRegisterForm(supPage, {
        invoiceNo: "E08-9999", buyer: accounts[ACCT.buyer],
        amount: "1000.00", dueOffsetDays: 7, label: "e08-blocked",
      });
      const dialogText = await dialogTextWhileActive(supPage);
      assert.match(
        dialogText,
        /paused|EnforcedPause|revert/i,
        `paused dialog said: ${dialogText}`,
      );
    } finally {
      await supCtx.close();
    }

    const { context: buyCtx, page: buyPage } = await openPage(browser, accounts[ACCT.buyer]);
    try {
      await connectAndSignIn(buyPage, accounts[ACCT.buyer], "buyer");
      await buyPage.goto(`${WEB}/buyer`, { waitUntil: "domcontentloaded" });
      const row = buyPage.locator("tr").filter({ has: buyPage.getByRole("link", { name: "E08-1001" }) }).first();
      await row.getByRole("button", { name: /^Repay S\$/ }).click();
      assert.match(await completeTxDialog(buyPage), /Done/);
    } finally {
      await buyCtx.close();
    }

    await pausePage.getByRole("button", { name: "Unpause registry" }).click();
    assert.match(await completeTxDialog(pausePage), /Done|Confirmed/);
    await pausePage.getByText(/InvoiceRegistry · live/).waitFor({ timeout: 30_000 });
    await pausePage.getByText(/FinancingPool · live/).waitFor({ timeout: 15_000 });
    await pauseCtx.close();
  });

  test("TC-E09 one wallet as supplier, buyer and financier; its own invoice is refused", { timeout: 240_000 }, async () => {
    const wallet = accounts[ACCT.multiRole];
    await selfServe(browser, wallet, {
      kind: "company", name: "E09 Trading Pte", uen: "88000009M", roles: ["Supplier", "Buyer", "Financier"],
    });

    const { context, page, errors } = await openPage(browser, wallet);
    try {
      await connectAndSignIn(page, wallet, "supplier");
      await page.locator('button[aria-haspopup="menu"]').click();
      const menu = page.getByRole("menu");
      for (const role of ["supplier", "buyer", "financier"]) {
        await menu.getByText(role, { exact: true }).waitFor({ timeout: 10_000 });
      }
      await page.keyboard.press("Escape");
      const nav = page.getByRole("navigation");
      for (const tab of ["Supplier", "Buyer", "Financier"]) {
        await nav.getByRole("link", { name: tab }).waitFor({ timeout: 10_000 });
      }
      assert.equal(await nav.getByRole("link", { name: "Admin" }).count(), 0);
      await shot(page, "TC-E09-tabs", 1440);

      // its own company on both sides: the chain refuses the register
      await page.goto(`${WEB}/supplier`, { waitUntil: "domcontentloaded" });
      await fillRegisterForm(page, {
        invoiceNo: "E09-0001", buyer: wallet,
        amount: "1000.00", dueOffsetDays: 14, label: "e09",
      });
      const text = await dialogTextWhileActive(page);
      assert.match(text, /Company already on this invoice/);
      await shot(page, "TC-E09-same-party", 1440);
      assert.deepEqual(filterConsole(errors), []);
    } finally {
      await context.close();
    }
  });

  test("TC-F04 landing page: connect, sign in, faucet tx, balance, cooldown", { timeout: 180_000 }, async () => {
    const { context, page, errors } = await openPage(browser, accounts[ACCT.outsider]);
    try {
      // one click on the landing page connects and signs in
      await connect(page, accounts[ACCT.outsider]);
      await page.locator('button[aria-haspopup="menu"]').click();
      await page.getByRole("menu").getByText("none", { exact: true }).waitFor({ timeout: 20_000 });
      await page.keyboard.press("Escape");
      await shot(page, "TC-F04-menu", 1440);

      await page.getByRole("button", { name: "Get 1,000,000 tSGD" }).click();
      assert.match(await completeTxDialog(page), /Done/);
      await page.getByText("S$1,000,000.00").waitFor({ timeout: 30_000 });
      await page.getByText(/Next claim in/).waitFor({ timeout: 60_000 });
      await shot(page, "TC-F04", 1440);

      // switching accounts in the wallet signs the new account in without a click
      await page.evaluate((a) => window.__e2e.setAccount(a), accounts[ACCT.supplier]);
      await page.getByRole("navigation").getByRole("link", { name: "Supplier" }).waitFor({ timeout: 20_000 });
      assert.deepEqual(filterConsole(errors), []);
    } finally {
      await context.close();
    }
  });

  test("TC-F03 /metrics values after the run", { timeout: 180_000 }, async () => {
    const res = await fetch(`${API}/api/v1/metrics`);
    assert.equal(res.status, 200);
    const metrics = await res.json();
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    fs.writeFileSync(path.join(ARTIFACTS, "metrics.json"), JSON.stringify(metrics, null, 2));
    console.log("metrics after run:", JSON.stringify(metrics));

    const { context, page } = await openPage(browser, accounts[ACCT.admin]);
    try {
      await connectAndSignIn(page, accounts[ACCT.admin], "admin");
      await page.goto(`${WEB}/metrics`, { waitUntil: "domcontentloaded" });
      await page.getByText("Duplicate attempts blocked").waitFor({ timeout: 20_000 });
      await shot(page, "TC-F03-metrics", 1440);
    } finally {
      await context.close();
    }
  });
});

// TC-F03 shared body: every page at 1440 and 768 px, empty or populated.
async function emptyAndPopulatedPasses(phase) {
  const pages = [
    { path: "/", acct: ACCT.supplier, role: "supplier" },
    { path: "/supplier", acct: ACCT.supplier, role: "supplier" },
    { path: "/buyer", acct: ACCT.buyer, role: "buyer" },
    { path: "/financier", acct: ACCT.financier, role: "financier" },
    { path: phase === "empty" ? "/invoice/999999" : "/invoice/1", acct: ACCT.buyer, role: "buyer" },
    { path: "/admin", acct: ACCT.admin, role: "admin" },
    { path: "/metrics", acct: ACCT.outsider, role: "none" },
  ];
  for (const width of [1440, 768]) {
    for (const target of pages) {
      const { context, page, errors } = await openPage(browser, accounts[target.acct], width);
      try {
        await connectAndSignIn(page, accounts[target.acct], target.role);
        await page.goto(WEB + target.path, { waitUntil: "networkidle" });
        // the empty invoice page asks the API for an id that does not exist; the
        // browser logs that 404 even though the page handles it
        const missing = target.path === "/invoice/999999";
        if (missing) await page.getByText("Invoice not found", { exact: true }).waitFor({ timeout: 10_000 });
        const bad = filterConsole(errors, missing ? ["status of 404"] : []);
        assert.deepEqual(bad, [], `${target.path} @${width} ${phase}: console errors`);
        if (width === 768) {
          const scroll = await page.evaluate(() => ({
            doc: document.documentElement.scrollWidth,
            win: window.innerWidth,
          }));
          assert.ok(scroll.doc <= scroll.win + 1, `horizontal scroll at 768 px on ${target.path}: ${scroll.doc} > ${scroll.win}`);
        }
        await page.screenshot({
          path: path.join(ARTIFACTS, `TC-F03-${phase}-${width}${target.path.replace(/\//g, "-")}.png`),
          fullPage: true,
        });
      } finally {
        await context.close();
      }
    }
  }
  if (phase === "empty") return;
  // also keep the plain "<id>-<width>.png" pair the dispatch asks for
  const { context, page } = await openPage(browser, accounts[ACCT.supplier], 1440);
  try {
    await connectAndSignIn(page, accounts[ACCT.supplier], "supplier");
    await page.goto(WEB + "/supplier", { waitUntil: "networkidle" });
    await shot(page, "TC-F03", 1440);
  } finally {
    await context.close();
  }
  const { context: ctx768, page: p768 } = await openPage(browser, accounts[ACCT.supplier], 768);
  try {
    await connectAndSignIn(p768, accounts[ACCT.supplier], "supplier");
    await p768.goto(WEB + "/supplier", { waitUntil: "networkidle" });
    await shot(p768, "TC-F03", 768);
  } finally {
    await ctx768.close();
  }
}
