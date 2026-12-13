# InvoiceChain

Status: VERIFIED-LIVE (2026-12-13): running on the Sepolia testnet with a live web app; a full pass with a
real wallet is recorded in [docs/acceptance-sepolia-run.md](docs/acceptance-sepolia-run.md).

**Turn unpaid invoices into cash, without the risk of the same invoice being financed twice.**

InvoiceChain is a shared invoice-finance platform for small and medium businesses, their customers and the
people who fund them. Every invoice gets exactly one entry in a common registry, the customer confirms it
from its own wallet, and the money moves the moment an invoice is funded or repaid.

**[Open the app →](https://invoicechain-web.onrender.com)** · [User manual](docs/user-manual.md) ·
[Developer guide](docs/developer-guide.md)

---

## The problem

A small supplier delivers S$50,000 of goods and sends an invoice. Its customer will pay in 60 days, but the
supplier needs to pay wages now. So it takes the invoice to a bank or an invoice-finance company and gets
most of the money up front.

That works until someone cheats. Each financier keeps its own private records, so nothing stops the same
invoice from being financed at two places, or an invoice from being made up. To protect themselves,
financiers phone the customer, check paperwork by hand and charge for the risk. Honest small businesses pay
for that through slow approvals and higher fees, or get turned away.

## What InvoiceChain does

| | |
|---|---|
| **One invoice, one entry** | Every invoice is recorded once in a registry that all financiers share. Try to register the same invoice again, even with different spacing or formatting of the number, or a changed amount or date, and it is refused before anything is sent. |
| **The customer vouches for it** | An invoice can only be financed after the customer confirms it from its own wallet. No more phone calls to check it is real. |
| **Money moves instantly and fairly** | When a financier funds an invoice, the supplier gets the advance in the same instant. When the customer pays, the financier and the supplier each get their share automatically. |
| **Everyone sees the same history** | Each invoice has a public timeline of every step, so disputes come down to facts, not paperwork. |

## How it works

```mermaid
flowchart LR
    A["1 · Supplier<br/>registers the invoice"] --> B["2 · Customer<br/>confirms it"]
    B --> C["3 · Supplier<br/>offers it for funding"]
    C --> D["4 · Financier<br/>funds it"]
    D --> E["5 · Customer<br/>pays on the due date"]
```

**Example.** A supplier offers a S$50,000 invoice with a 90 % advance and a 2 % fee.

| When | Supplier | Financier | Customer |
|---|---|---|---|
| Financier funds it | receives **S$45,000** at once | pays S$45,000 | — |
| Customer pays on the due date | receives the remaining **S$4,000** | receives **S$46,000** (advance + S$1,000 fee) | pays S$50,000 |

If the customer does not pay after the due date and a grace period, the financier records a default, and
that customer's record is visible to every financier from then on.

## Who it is for

| You are | You use InvoiceChain to |
|---|---|
| **A supplier** (an SME) | register invoices, offer confirmed ones for funding with your own advance and fee, and get paid the moment a financier steps in |
| **A customer** (the buyer) | confirm or reject invoices raised against you, and repay in one step on the due date |
| **A financier** | browse confirmed invoices with an advisory risk grade, fund the ones you like, and get repaid automatically |
| **The platform operator** | oversee participants, suspend a wallet, or pause new activity in an emergency while repayments keep working |

One company can play several parts: the same account can be a supplier to some and a customer to others.

## Try it

The live demo runs on Sepolia, a free Ethereum test network, with **tSGD**, a test currency that has no
real value.

1. Install [MetaMask](https://metamask.io) and switch it to Sepolia; get a little free SepoliaETH from a
   public faucet.
2. Open **<https://invoicechain-web.onrender.com>**, click **Connect & sign in**, and claim free tSGD on the
   home page.
3. On **Account**, verify a company (or yourself) and pick your roles.
4. Follow the [user manual](docs/user-manual.md) to register, confirm, fund and repay an invoice.

The demo runs on free hosting: the first page load after a quiet spell can take up to a minute.

## Why you can trust it

- **No one can quietly change the rules.** Registration, confirmation, funding and repayment are enforced by
  smart contracts on a public blockchain, not by a company's database.
- **Private details stay private.** Company names, registration numbers and invoice PDFs are kept off-chain;
  only fingerprints of them are recorded publicly.
- **Mistakes are caught before they cost anything.** Every action is checked before your wallet opens, and
  a plain-language reason is shown if it would fail.
- **Tested end to end.** Automated tests cover the contracts, the server and the web app, and a complete
  run on the live testnet with real wallets is on record. Results are in the [Test Report](docs/test-report.md).

## Project status

InvoiceChain is a course project for SC6106 and runs as a **testnet demo**. Identity checks are automatic
format checks rather than real business verification, and money is a test token. A production version
would need real company verification, a regulated settlement currency and a permissioned network; see the
[PRD](docs/prd.md) for scope and non-goals.

## Learn more

| Document | For |
|---|---|
| [User manual](docs/user-manual.md) | Step-by-step use of the app, by role |
| [Developer guide](docs/developer-guide.md) | Architecture, contracts, running it locally, testing and deployment |
| [Product requirements (PRD)](docs/prd.md) | The problem in depth, goals, users and requirements |
| [Technical specification](docs/tech-spec.md) | Detailed design and decisions |
| [Test report](docs/test-report.md) | What was tested and the results |
| [Documentation index](docs/README.md) | Everything else |
