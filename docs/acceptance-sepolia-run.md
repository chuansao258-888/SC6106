# InvoiceChain — Live Acceptance Record: Sepolia + Render, Real MetaMask

Status: DONE (2026-12-13) — every value below was measured during one operator session against the
deployed stack; nothing is inferred. Cases this session did not exercise are listed in §6 and stay
`NOT RUN` in the [Test Report](test-report.md).

> Purpose: record the first deployed acceptance pass, driven through the operator's own Chrome and
> MetaMask against the Sepolia contracts and the Render services. Case identifiers belong to the
> [Test Report](test-report.md), requirements and metrics to the [PRD](prd.md), designs to the
> [Tech Spec](tech-spec.md); this file links to them and reports evidence. The earlier local pass is
> in [acceptance-wallet-run.md](acceptance-wallet-run.md).

## 1. Environment

| Item | Value | Measured how |
|---|---|---|
| Web app | <https://invoicechain-web.onrender.com> | page loads in the operator's Chrome |
| API | <https://invoicechain-api.onrender.com> | `GET /health` → `status ok · db up · rpc up`, last block 12,329,073 |
| Build under test | Render's current deploy; the deploy commit was not read from Render. Repository `main` at the time: `861ef12` | `git log origin/main` |
| Chain | Sepolia, chain id `0xaa36a7` | `eth_chainId` through the page provider |
| Contracts | [`contracts/deployments/sepolia.json`](../contracts/deployments/sepolia.json): `ParticipantRegistry 0xEB04…BB7f`, `InvoiceRegistry 0x1598…d153`, `FinancingPool 0x0418…8c8c`, `MockStablecoin 0xe4CB…993c`; grace period 600 s | deployment file + transaction `to` fields |
| Browser | the operator's own Chrome, driven page-side by the Claude in Chrome extension; every signature was approved by the operator in MetaMask | — |
| Gas price | ~1.5 gwei on every receipt | `effectiveGasPrice` |
| Registry before the run | 0 invoices; indexer lag 51 s | `GET /api/v1/metrics` |

Wallets, all in one MetaMask install:

| Name in this record | Address | Identity | Roles after the run |
|---|---|---|---|
| Admin | `0xdbf5cB33BE9aeBBd4b3b2283a2C553AA14595889` | deployment admin | admin |
| Supplier | `0x7ac1c7fb0C77332b2d74688fcA86B9c9A3d5b028` | company "Jurong Precision Pte Ltd", UEN `53912345K` | supplier, buyer, financier (the last two added for TC-E09) |
| Buyer | `0x280d860553cb04d14cefc35b8726fb360df633ff` | company "Changi Logistics Pte Ltd", UEN `53987654L` | buyer |
| Financier | `0x39077d65a1d4b1e02290b7ec94bc528ba9a9e80a` | individual "Lion City Capital Test" | financier |

Names and UENs are test values. Gas money for the Financier (0.03 SepoliaETH) was sent by the operator
from Admin.

## 2. Method

Page actions (open, fill, click) were issued in the operator's Chrome; MetaMask popups were approved or
rejected by the operator, who was told before each one which action and account it belonged to. After
every transaction the receipt was read through the page provider (`eth_getTransactionReceipt`), tSGD
balances were read with `balanceOf` at the block before and the block of the transaction, and the page
was read again once the indexer caught up. Two refusals were additionally checked with a read-only
`simulateContract` against Sepolia, so no reverting transaction was sent.

## 3. Run record

### 3.1 Onboarding (TC-E02)

| # | Action | Result | Evidence |
|---|---|---|---|
| 1 | Supplier verifies its company with UEN `201912345K` | **refused by the page**: "UEN must be 8 digits + a letter", although the hint shows `201523411K` — see BUG-12 in the [Test Report](test-report.md) | page read |
| 2 | Supplier verifies with `53912345K` | "Company verified" in ~15 s; the backend's verifier sent the transaction | page read |
| 3 | Supplier adds Supplier | role added, indexed ~40–50 s after the receipt | `0x17b4fffa11691ed0a13ef289a46a4ceb4eee0688ec0b9db4e147fb8586021059`, block 12329117, gas 143,561 |
| 4 | Buyer verifies `53987654L`, adds Buyer | role added; indexed 42 s after the receipt | `0x2c8279da702a7940f2a397d66f5883bff41822ce9c21b399cfe084c33c15fb79`, block 12329130, gas 365,970 |
| 5 | Financier verifies as an individual | Supplier and Buyer shown as "Needs a company identity"; only Financier can be added | page read |
| 6 | Financier adds Financier | role added; indexed 37 s after the receipt | `0x1e51bfb975aab8621f81141ca67cab61a8e9bdfda174caf38b834d26b0d6bea1`, block 12329144, gas 32,578 |
| 7 | Financier and Buyer claim the faucet | 1,000,000.00 tSGD each | `0xffba2e4f077d8d778486d055e416fd7c196d2edf443f3626a4f7d80e3d6397df`, `0x802c852d81ec0a32ceb9050d913de1e15074471dac70d2554c928255b4e1ab5a` |

The admin's suspend and reactivate step of TC-E02 was not exercised.

### 3.2 Invoice #1 lifecycle (TC-E03 – TC-E06)

`SEP-2026-0001`, Supplier → Buyer, S$50,000.00, issued 2026-12-13, due 2027-01-12, with a 674-byte test PDF
(SHA-256 `9b3623713e38870366e3413995c15affb09d486f4ab14942750d031ec7cef9f7`).

| # | Action | Signed by | Result | Evidence |
|---|---|---|---|---|
| 1 | Register | Supplier | token **#1**, `Registered`; the PDF hash appears in the calldata and the `InvoiceRegistered` event as `docHash`; indexed 36 s after the receipt | `0x4175af976828e6b0ad9a08cc6e7c6e79357e2474d3ed1b28556a9446bd139193`, block 12329171 (12:54:48 UTC), gas 1,150,653 |
| 2 | Re-submit as ` sep/2026 0001 `, S$48,000.00, due 2027-01-20 | — | **refused before any transaction**: "Invoice already registered … Reuse is refused by design"; Supplier nonce 31 before and after, no MetaMask popup; the API counts 1 attempt, 1 rejected | page read, nonce, `/metrics` |
| 3 | Confirm | Buyer | `Confirmed`; indexed 36 s after the receipt | `0x54b944683e8979f3bc97c9935d4fd3c1ef15438b04c5439507dcc585df58452b`, block 12329184, gas 217,211 |
| 4 | List at 90 % / 2 % | Supplier | `Listed`; the form preview read "Advance S$45,000.00 now · fee S$1,000.00 at repayment · you keep S$4,000.00" | `0xbf78ff7aedbc60b09f770ef3441ad65900a918cd122afb48f58d7b9e0b362d94`, block 12329200, gas 348,267 |
| 5 | Approve 4,500,000 cents to `FinancingPool` | Financier | exact amount, not unlimited | `0x59b58046da95abc1e2e705b354d768424678356b49212360882fe7613c110631`, block 12329211 |
| 6 | Fund | Financier | `Financed`; one transaction carries the status change, the token transfer to the Financier, the tSGD transfer and `Funded`; `ownerOf(1)` = Financier | `0x73471b752353deed6486cf8ab3060d3d58b9b25ee9ba421a432413a53ab4db5c`, block 12329214, gas 844,498 |
| 7 | Approve 5,000,000 cents to `FinancingPool` | Buyer | exact amount | `0x499e3d398bc436fc2ee8f36e51cc0c4eab19bfc427d844d7ef58f83805a122ec`, block 12329224 |
| 8 | Repay | Buyer | `Repaid`; the invoice page shows `REGI · CONF · LIST · FINA · REPA` and five events; `ownerOf(1)` stays with the Financier | `0x33650e12df161365ff1ea819d637e935596c7fe59abf28a146397fca00d374c5`, block 12329226, gas 434,557 |

Balances in tSGD, read at the block before and the block of each money-moving transaction:

| Wallet | Before fund | After fund (12329214) | After repay (12329226) | Explained by |
|---|---|---|---|---|
| Supplier | 0.00 | 45,000.00 | 49,000.00 | + 45,000.00 advance + 4,000.00 remainder |
| Financier | 1,000,000.00 | 955,000.00 | 1,001,000.00 | − 45,000.00 + 46,000.00 (advance + 1,000.00 fee) |
| Buyer | 1,000,000.00 | 1,000,000.00 | 950,000.00 | − 50,000.00 face value |
| `FinancingPool` | 0.00 | 0.00 | 0.00 | nothing left in the pool |

### 3.3 One wallet, three roles (TC-E09)

| # | Action | Result | Evidence |
|---|---|---|---|
| 1 | Supplier adds Buyer | role added | `0x045b763a132180bbc6646b98c9d556294dcf8227b5edcea8f6274956b97fc48f`, block 12329247 |
| 2 | Supplier adds Financier | role added | `0xd171e3f141548a4d02a4298802097c77a5c4c4d9e28ac6ef4c23c29f39bb7220`, block 12329253 |
| 3 | Open `/supplier`, `/buyer`, `/financier` in three tabs | each renders its own workspace for `0x7ac1…b028` | page read |
| 4 | Register `SEP-SELF-0001` with the wallet itself as buyer | the page did **not** refuse it; MetaMask opened, the operator rejected; "You cancelled in MetaMask. Nothing was submitted"; nonce 34 before and after — see BUG-13 | page read, nonce |
| 5 | Same call simulated read-only on Sepolia | reverts `SameParty` | `simulateContract` |

### 3.4 Pause (TC-E08)

Invoice #2 `SEP-2026-0002`, S$20,000.00, due 2027-01-12, no PDF, was first taken to `Financed`:
register `0xd0513ff694cfdc9d47c98e4f996313bdda7d3d69c5085ad2ac6cb2720c21d8a4`, confirm
`0xbaf35d60aca2c2d55578a9a90cbf522cde1c651932ac5a268800260301194acd`, list at 90 % / 2 % (preview
"Advance S$18,000.00 now · fee S$400.00 at repayment · you keep S$1,600.00")
`0x8046bc17442d859d0520adb52e81509c50dbc757eafb5255d63ec7b2cf520148`, fund after an exact 1,800,000-cent
allowance `0xf005b2538be92a1c3d2545713898311b1d8670fed7357d5080d317893d58381b` (Financier − 18,000.00,
Supplier + 18,000.00, pool 0).

| # | Action | Result | Evidence |
|---|---|---|---|
| 1 | Admin signs in | fresh sign-in message signed; the operator console opens with five participant-role rows, all Active | page read |
| 2 | Pause `InvoiceRegistry`, then `FinancingPool` | `paused()` true on both; every page shows "System paused: register, list and fund are stopped; repayment stays open." | `0xea68d6a3b418c67a56266829548f13f897d4b577576c641ca5cd46a80d5bb64b`, `0xc9faed5ccec17e1e027e37451666956dd37a8d13b5a6d58549ea906e637ed0ca` |
| 3 | Supplier registers `SEP-2026-0003` | the form stays enabled and opens MetaMask; the operator rejected; nonce 36 before and after — see BUG-13. Simulated read-only: reverts `EnforcedPause` | page read, nonce, `simulateContract` |
| 4 | Buyer approves 2,000,000 cents and repays #2 | **succeeds while both contracts read `paused()` true at that block**: Buyer − 20,000.00, Financier + 18,400.00, Supplier + 1,600.00, pool 0 | `0xbc2731e02b8709fa46a11fe87d452147816ca31e289ab40c012747c267a62e9e`, block 12329329 |
| 5 | Unpause both | `paused()` false on both; console shows both live | `0x272d954dbfbd1aa74fbf83935c0a77e16c8a4587f399e87e58f20589215b44e7`, `0x21bda0cbdd18ba90a3902643992f8dc03a35a6b3aaa7db4a1fee0ed14e12cfd1` |

## 4. Metrics after the run

From `GET /api/v1/metrics` after the unpause:

| Item | Value |
|---|---|
| Invoices / with events | 2 / 2 |
| Duplicate attempts | 1 attempt, 1 rejected (the two refusals in §3.3 and §3.4 never reach the API, so they are not counted) |
| Register → funded, median | 7.9 min over 2 samples (8.8 min for #1); includes the operator's time to switch accounts and approve |
| Financed volume | S$63,000.00 |
| Default rate | 0 |
| Indexer lag | spot readings 43.6 s – 62.6 s during the run |
| Lifecycle gas as reported | 2,875,559 (register 1,096,501 · confirm 217,211 · list 348,261 · fund 779,029 · repay 434,557) — see §5 |

## 5. Why the deployed gas figures are not comparable

During the run MetaMask turned the wallets into smart accounts: the Buyer's first role transaction is
type `0x4` (EIP-7702), the Financier's first fund is type `0x4`, and afterwards the wallets' code reads
`0xef0100…` (a delegation). From then on each lifecycle call was sent `to` a contract outside this
deployment (`0xdb9b1e94b5b69df7e401ddbede43491141047db3`, selector `0xcef6d209`), with one call to our
contracts inside: the register receipt holds exactly one mint and one `InvoiceRegistered`. The receipt's
`gasUsed` therefore includes the wallet's routing, and the API's M-05 projection takes that outer figure.
The public RPC offers no trace, so the split between our call and the routing was not measured. The only
plain-account figures are the Financier's role (32,578) and approve (128,250), neither a lifecycle step.
M-05 in the [PRD](prd.md) is therefore recorded as not judgeable on Sepolia from this run.

## 6. Not shown by this run

- TC-E01: sign-in was freshly exercised only for Admin; Supplier, Buyer and Financier reused stored
  sessions. The wrong-network prompt was left out at the operator's decision (Sepolia only).
- TC-E02: the admin's suspend and reactivate.
- TC-E07: an invoice can default only after its due date (at least tomorrow) plus 600 s.
- M-02 on Sepolia: no attempt to fund an unconfirmed invoice was made.
- NFR-02/03/04 by their stated methods (§4.2 of the Test Report); the lag above is spot readings only.
- The scenario suite (TC-S) against Sepolia, and the SUS study.

## 7. Friction observed

| ID | Severity | Observation | Disposition |
|---|---|---|---|
| OBS-1 | S3 | One approved confirm failed to broadcast: MetaMask's network provider answered `eth_sendRawTransaction: Internal Server Error`; nonce unchanged; the page showed the error and a retry hint; the retry succeeded | external; no change |
| OBS-2 | S3 | MetaMask's smart-account routing inflates every receipt's gas (§5) | open; affects how M-05 can be measured live |
| OBS-3 | S3 | Indexing took 36 s to over 60 s per transaction, above the 30 s target | open; measure by the NFR-03 method |
| OBS-4 | S4 | Navigation tooltip reads "Sign in as a admin to open this" | BUG-14 |

## 8. Traceability

| Area | Owned by |
|---|---|
| Goals, requirements, metrics | [PRD](prd.md) |
| Architecture decisions and API contracts | [Tech Spec](tech-spec.md) |
| Test cases, results, defects, sign-off | [Test Report](test-report.md) |
| This session's environment and evidence | this file |

## Change Log

| Date | Change |
|---|---|
| 2026-12-13 | First record: deployed pass on Sepolia + Render with the operator's MetaMask — onboarding, invoice #1 through repayment with a refused duplicate, one wallet with three roles and a refused self-invoice, pause with repayment while paused, and unpause. |
