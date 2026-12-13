# InvoiceChain — User Manual

Status: DONE (2026-12-13)

> Purpose: step-by-step instructions for each role in the deployed web app. What the system must do is
> owned by the [PRD](prd.md); how it works by the [Tech Spec](tech-spec.md). This manual only describes
> the screens and what to click.

Web app: <https://invoicechain-web.onrender.com> (Sepolia testnet). The service sleeps when idle, so the
first page load after a pause can take up to a minute.

## Contents

1. [Before you start](#1-before-you-start)
2. [Connect, sign in and get test money](#2-connect-sign-in-and-get-test-money)
3. [Verify your identity and add roles](#3-verify-your-identity-and-add-roles)
4. [Supplier](#4-supplier)
5. [Buyer](#5-buyer)
6. [Financier](#6-financier)
7. [Admin](#7-admin)
8. [Invoice detail and metrics pages](#8-invoice-detail-and-metrics-pages)
9. [Every transaction: what the dialog shows](#9-every-transaction-what-the-dialog-shows)
10. [Troubleshooting](#10-troubleshooting)

## 1. Before you start

| You need | Why |
|---|---|
| Chrome or another desktop browser with the **MetaMask** extension | every action is signed by your own wallet |
| MetaMask set to the **Sepolia** test network | the contracts live there; the app offers a *Switch to Sepolia* button if you are elsewhere |
| A little **SepoliaETH** in each wallet (0.01–0.03 is plenty) | pays gas; get it from any public Sepolia faucet |
| One wallet per company you want to play, or one wallet with several roles | a wallet can hold supplier, buyer and financier at once (§3) |

Money inside the app is **tSGD**, a test stablecoin with two decimals; 1 tSGD stands for S$1. It has no
real value.

The four roles at a glance:

| Role | Who | Main page | What they do |
|---|---|---|---|
| Supplier | an SME that issued an invoice | `/supplier` | registers the invoice, lists it for financing |
| Buyer | the company that owes the invoice | `/buyer` | confirms or rejects it, repays it |
| Financier | a bank, fund or individual investor | `/financier` | funds listed invoices, declares default if unpaid |
| Admin | the platform operator | `/admin` | suspends wallets, pauses the system in an emergency |

How one invoice moves through them:

```mermaid
flowchart LR
    A["Supplier<br/>registers"] --> B["Buyer<br/>confirms"] --> C["Supplier<br/>lists"] --> D["Financier<br/>funds"] --> E["Buyer<br/>repays"]
    D -. "unpaid after due date + grace" .-> F["Financier<br/>declares default"]
```

## 2. Connect, sign in and get test money

1. Open the web app and click **Connect & sign in** in the header (or on the home page).
2. MetaMask asks to connect: pick the wallet and approve.
3. MetaMask then asks you to **sign a message**. This is a free sign-in, not a transaction: it proves the
   wallet is yours. Approve it.
4. The header now shows your address, network and roles. If MetaMask is on the wrong network, a bar
   appears with **Switch to Sepolia**; click it and approve in MetaMask.
5. On the home page, the **Test tokens** card has **Claim tSGD**: one click gives the wallet
   1,000,000 tSGD, once every 24 hours. Buyers and financiers need tSGD; suppliers do not.

To act as a different company, switch the account in MetaMask; the app notices and asks you to sign in
again for that wallet.

## 3. Verify your identity and add roles

Everyone does this once, on the **Account** page (`/account`).

**Step 1 · Verify your identity**

1. Choose **Company** or **Individual**.
2. Company: enter the company name and its **UEN**. Accepted formats are 8 digits + a letter
   (`53123456K`), 9 digits + a letter (`201523411K`), or `T`/`S`/`R` + 2 digits + 2 letters + 4 digits + a
   letter (`T09LL0001B`). Individual: enter your full name.
3. Click **Verify**. An automatic check records the identity on chain within about 15 seconds; you do not
   sign anything here. Only a hash of the UEN goes on chain; the name and UEN stay private.

**Step 2 · Choose your roles**

| Role | Needs | Button |
|---|---|---|
| Supplier | a company identity | **Add role** |
| Buyer | a company identity | **Add role** |
| Financier | any verified identity | **Add role** |

Each **Add role** is one MetaMask transaction. After it is mined, the page waits until the role shows up
(usually under a minute) and marks it **Added**. No operator approval is needed.

An individual who later wants to supply or buy can click **Verify a company** on the same page.

> One company cannot sit on both sides of the same invoice: a supplier cannot bill its own UEN.

## 4. Supplier

Page: **Supplier dashboard** (`/supplier`), titled *My invoices*. The status chips above the table filter
the list.

### 4.1 Register an invoice

1. Click **New invoice**.
2. Fill in the **Prepare invoice** form:

   | Field | What to enter |
   |---|---|
   | Invoice number | your own number, e.g. `HS-2026-125` |
   | Buyer wallet | the buyer's `0x…` address; it must already hold the Buyer role |
   | Amount (SGD) | face value, up to two decimals, e.g. `184500.00` |
   | Issue date | the date the invoice was raised (not in the future) |
   | Due date | must be in the future |
   | Invoice PDF | optional, at most 5 MB; only its fingerprint goes on chain |

3. Click **Prepare & register**. The app first checks the invoice against the registry:
   - If the same invoice number between the same two companies is already registered, you see
     **Invoice already registered** and nothing is sent. Changing spaces, case, leading zeros, the amount or
     the dates does not make it a new invoice.
   - Otherwise MetaMask opens with **Register invoice on-chain**; approve it.
4. When it is recorded you see **Invoice #n is registered**, status `Registered`, awaiting the buyer.

### 4.2 Actions by status

| Status | What you can do |
|---|---|
| Registered | **Cancel** (before the buyer confirms). **List** is greyed out until the buyer confirms. |
| Confirmed | **List** for financing, or **Cancel** while it is unlisted. |
| Listed | *Awaiting a financier*. **Delist** withdraws the offer and returns it to `Confirmed`. |
| Financed | Nothing: the buyer now repays the financier. |
| Repaid, Rejected, Cancelled, Defaulted | Final; no actions. |

A rejected or cancelled invoice frees its number, so you can register a corrected version.

### 4.3 List for financing

1. On a `Confirmed` invoice click **List**.
2. Enter **Advance (%)**, the share of face value paid to you at funding, and **Fee (%)**, a flat fee the
   financier earns at repayment (not per day). Advance must be above 0, and advance + fee at most 100.
3. The form previews the result, for example for S$50,000 at 90 % / 2 %:
   *Advance S$45,000.00 now · fee S$1,000.00 at repayment · you keep S$4,000.00*.
4. Confirm in MetaMask. The invoice becomes `Listed` and appears in every financier's marketplace.

An invoice past its due date can no longer be listed.

### 4.4 What you receive

| When | You receive |
|---|---|
| A financier funds the listing | the advance, immediately, in the same transaction |
| The buyer repays | the remainder: face value − advance − fee |

## 5. Buyer

Page: **Buyer dashboard** (`/buyer`), titled *Your payables*. You need tSGD to repay (§2, step 5).

### 5.1 Confirm or reject new invoices

New invoices from your suppliers appear in the first table.

- Open the PDF (if attached) with its button and check the number, amount and dates.
- **Confirm**: one MetaMask transaction. Your confirmation is what makes the invoice financeable.
- **Reject**: choose a reason (*Invoice not recognised*, *Wrong amount*, *Wrong dates* or *Other*), then
  **Confirm reject**, or **Keep** to go back. A rejected invoice can never be financed.

### 5.2 Repay

Financed invoices appear in the second table, with an **OVERDUE** tag once the due date passes.

1. Click **Repay S$…** on the row (it shows the face value). The dialog runs two steps in MetaMask:
   **Approve tSGD** (exactly the face value, not an unlimited allowance), then **Repay face value**.
2. One transaction splits the payment: the financier gets advance + fee, the supplier gets the rest.

If your tSGD balance is short, the button says by how much. Repayment stays open even while the admin has
paused the system, so a pause can never push you into default.

## 6. Financier

Page: **Financier dashboard** (`/financier`), titled *Marketplace*. You need tSGD to fund (§2, step 5).

### 6.1 Choose a listing

Each card shows the face value, the advance you would pay, the due date and the buyer's **risk grade**
(A, B or C). **Risk detail** explains the grade: which rules lowered the score, such as past buyer
defaults, a buyer with no repaid invoice yet, a tenor over 90 days, an advance over 90 %, a buyer slow to
confirm, or a supplier onboarded less than 7 days ago. The grade is advisory; the decision is yours.

### 6.2 Fund

1. Click **Fund (S$…)** on the card (it shows the advance). MetaMask asks twice: **Approve tSGD** (exactly the advance), then
   **Fund the listing**.
2. In one transaction the advance goes to the supplier and the invoice token comes to your wallet.
   The invoice moves to your **portfolio** table below the marketplace.

Listings past their due date cannot be funded.

### 6.3 Get repaid, or declare default

- When the buyer repays, advance + fee arrive in your wallet automatically; nothing to click.
- If the buyer has not repaid by the due date plus the grace period, the **Declare default** button
  becomes active (its tooltip counts down the remaining grace). Clicking it records the default on chain
  against the buyer, which lowers that buyer's risk grade for everyone. On the Sepolia demo the grace
  period is 600 seconds.

## 7. Admin

Page: **Admin dashboard** (`/admin`), titled *Participants* under *Operator console*. Only wallets that
hold the admin role on chain can open it; participants verify themselves, so the admin approves no one.

### 7.1 Suspend or reactivate a participant

The table lists every participant with role, since-date and status. **Suspend** blocks that wallet from
new actions; **Reactivate** restores it. Each is one MetaMask transaction; the table can take up to 30
seconds to show the change.

### 7.2 Emergency pause

The **Emergency pause** panel shows whether `InvoiceRegistry` and `FinancingPool` are live or paused.

- **Pause registry** pauses whichever of the two is still live (up to two transactions). Every page then
  shows *System paused: register, list and fund are stopped; repayment stays open.*
- **Unpause registry** resumes both.

## 8. Invoice detail and metrics pages

**Invoice detail** (`/invoice/<id>`, reached from any table row):

- the status trail (Registered → Confirmed → Listed → Financed → Repaid), parties, amount, dates,
  advance / fee and the invoice key;
- **Open document**: the PDF, for the supplier, the buyer and the funding financier only;
- **Events**: every on-chain event for this invoice, with links to the block explorer. New activity can
  take up to 30 seconds to appear.

Anyone can see the public event trail; terms and the document need sign-in.

**Metrics** (`/metrics`, titled *Registry health*): duplicate attempts blocked, median time from register
to funded, gas per lifecycle, financed volume, default rate and the indexer's last block. **Refresh**
reloads them.

## 9. Every transaction: what the dialog shows

Every write opens the same dialog, which walks through:

1. **Pre-flight**: the app simulates the call first. If it would fail (wrong role, paused, past due,
   duplicate, same company on both sides…) you get a plain-language reason and MetaMask never opens, so
   no gas is spent.
2. **Sign**: approve the request in MetaMask. Multi-step actions (approve, then fund or repay) show which
   step you are on.
3. **Mined**: the transaction is in a block; a link opens it on the block explorer.
4. **Indexed**: the page waits until the change shows in the lists, usually 30–60 seconds on Sepolia.

If you reject in MetaMask the dialog says *You cancelled in MetaMask* and nothing is submitted.

## 10. Troubleshooting

| You see | Do this |
|---|---|
| The page loads slowly or shows a network error at first | the free Render service was asleep; wait up to a minute and reload |
| *Switch to Sepolia* bar | click it and approve in MetaMask |
| *This wallet has no … role yet* | go to **Account**, verify, and add the role (§3) |
| *Needs a company identity* next to Supplier or Buyer | click **Verify a company** and enter a UEN |
| *UEN format not recognised* | use one of the formats in §3 |
| *Buyer is not a wallet address* | paste the buyer's full `0x…` address |
| *Invoice already registered* | it is a duplicate by design; it cannot be registered or financed again |
| *Your tSGD balance is … short* | claim tSGD on the home page (once per 24 h) |
| MetaMask error *Internal Server Error* when sending | the wallet's network provider failed; nothing was sent, retry |
| A change does not show yet | the indexer lags the chain by up to about a minute; wait and refresh |
| *System paused* banner | only repayment works until the admin unpauses |

## Change Log

| Date | Change |
|---|---|
| 2026-12-13 | First version: setup, account and roles, supplier, buyer, financier and admin guides, detail and metrics pages, transaction dialog, troubleshooting. |
