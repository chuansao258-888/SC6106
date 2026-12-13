# InvoiceChain — Live Acceptance Record: Real Browser Wallet, Local Stack

Status: DONE (2026-12-13) — every number below was measured during one operator session on
the local stack; nothing is inferred. Deployed-environment cases remain `NOT RUN` in the
[Test Report](test-report.md).

> Purpose: record one acceptance pass performed with a **real MetaMask installation in the
> operator's own browser**, instead of the injected EIP-1193 wallet the automated suite uses.
> Case identifiers belong to the [Test Report](test-report.md), requirements to the
> [PRD](prd.md), designs to the [Tech Spec](tech-spec.md); this file only links to them and
> reports evidence.

## 1. Environment

| Item | Value | Measured how |
|---|---|---|
| Contracts | `InvoiceRegistry`, `ParticipantRegistry`, `FinancingPool`, `MockStablecoin` from `contracts/ignition/deployments/chain-31337/` | ignition artefact |
| Chain | Hardhat node, chain id `31337`, `http://127.0.0.1:8545` | `eth_chainId` through the page provider |
| API | `http://localhost:8100` (uvicorn, local `backend/.env`) | `GET /health` → `{"status":"ok","db":"up","rpc":"up","lastBlock":79}` |
| Web app | `http://localhost:3100`, production build served by `next start` | HTTP 200 |
| Build under test | `45eec9e`; repository fixes made during the session: `37393a2`, `8463895` | `git log` |
| Browser | Chrome `159.0.8154.58`, the operator's own default profile | CDP `/json/version` |
| Wallet | MetaMask `13.60.0.0`, the operator's own install | profile `Extensions` directory |
| Demo wallet | `0x7ac1c7fb0C77332b2d74688fcA86B9c9A3d5b028` | `eth_accounts` through the page provider |
| Counterparties | Hardhat #6 Jurong (supplier), #7 Changi (buyer), #9 Lion City (financier) | `eth_accounts` |

## 2. Method, and who signed what

The dapp was used through the real Chrome UI. Page actions (open, fill, click) were issued
by a local-only MV3 extension bridge: it holds no `debugger` permission, is confined by
`host_permissions` to `localhost:3100`, and executes nothing received from the wire — the
actions live in the worker and the driver only sends parameters.

| Signature | Signer | Wallet popup |
|---|---|---|
| SIWE sign-in message | the real MetaMask vault of the demo wallet | yes, operator clicked |
| approve + fund on `INV-2026-0103` | same vault | yes |
| register `DEMO-MY-0001` | same vault | yes |
| list `#12` at 90 % / 2 % | same vault | yes, see OBS-3 |
| confirm and repay on `#12`, fund on `#12` | node-side `eth_sendTransaction` using unlocked Hardhat accounts #7 and #9 | no, those accounts are not in the wallet |

Every wallet-originated transaction was checked afterwards with `eth_getTransactionByHash`:
its `from` is the demo wallet address, so the signature can only have come from that vault.

## 3. Baseline, read before the run

| Item | Value |
|---|---|
| ETH for gas | 104.99975820 (5 ETH was sent from the deployer at the start of the session: `0xdc9e4bcd88b93fab76605d9c134826c9a5098a66bdc43fdf63bc15f4fbe7e350`) |
| `MockStablecoin.balanceOf` | 100,000,000 cents = S$1,000,000.00 |
| `ParticipantRegistry.rolesOf` | 10 → bit 1 (Supplier) + bit 3 (Financier), per `enum Role { None, Supplier, Buyer, Financier }` |
| `uenHashOf` | `0xe57de11e662a2f9c6022992c964a5ab5ec22c7209bf65918bc1fd50d94b8cc39` (identity verified in an earlier pass) |
| Invoices registered before the run | 11 (10 from `e2e/seed-demo.mjs`, 1 from `e2e/demo-headed.mjs`) |
| Indexer height at start | block 79 |

## 4. Run record

| # | Action | Signed by | Result | Evidence |
|---|---|---|---|---|
| 1 | Connect and sign in | demo wallet | session issued; nav shows `0x7ac1…b028`, chain `0x7a69` | page read |
| 2 | Fund `INV-2026-0103` at S$83,070.00 | demo wallet | approve then fund; invoice → `Financed`; listing now reports the buyer expects S$84,916.00 | fund tx `0xb9b79d0fa14a25a95e0b7532b3f87e592140cd40c4f64e20faa08a7ebb35dda2` |
| 3 | Balance after funding | — | wallet tSGD 100,000,000 → **91,693,000** cents: delta exactly S$83,070.00 = 90 % of S$92,300.00 | `balanceOf` |
| 4 | Counterparty reconciliation (Jurong #6) | — | 113,991,000 cents = 1,139,910.00, equal to the seeded ledger (faucet 1,000,000 + advance on 0107 52,200 + repaid remainder 4,640 = 1,056,840) **plus 83,070** | `balanceOf` against `e2e/seed-demo.mjs` |
| 5 | Register `DEMO-MY-0001`, buyer Changi, S$60,000.00, issue 2026-12-13, due 2027-01-12, no PDF | demo wallet | mints token **#12**, status `Registered` | register tx `0xb0cca96538f5867bddf71552ad99c7427f4ec98b56cb36b768ad489671af7695` |
| 6 | Re-submit the same number as ` demo/my 0001 ` | demo wallet | **refused before any transaction**: UI returns "Invoice already registered … Reuse is refused by design"; no gas spent, no new transaction from the wallet | page read + transaction count |
| 7 | Buyer confirms `#12` | Hardhat #7 (Changi) | `#12` → `Confirmed` | confirm tx `0xed1787b032e5f1ac63e2f309730ae9847cc7b6551ba9abfc708b9efb402bcd38`, gas **36,257** |
| 8 | List `#12` at 90 % / 2 % | demo wallet | `#12` → `Listed`; row reads "Awaiting a financier"; form preview stated "Advance S$54,000.00 now · fee S$1,200.00 at repayment · you keep S$4,800.00" | list tx `0x42a1ff7cf79a05e5a2ba890e5264c739c264320ba33a2aa2520bc4da0b9c4dd4`, gas **78,745** |
| 9 | Financier funds `#12` | Hardhat #9 (Lion City) | approve `0x97c9d4a6b1daaeeb53b36cfdb079d2b0fff19306c059d360935b6037b8f83579`, fund `0x72f1b43bf70d42cdeee6b845c0a5d9b2c62896b4851cc71a6b918c4d1faced80`; `#12` → `Financed`; wallet tSGD 916,930.00 → **970,930.00** (+ 54,000 advance) | receipts + `balanceOf` |
| 10 | Buyer repays `#12` | Hardhat #7 (Changi) | approve `0xeb793535c76e7a0b49b46f412365e5922aefcd718ca9469acdecec7f1805a42e`, repay `0x149f4769740734acc7d8379a3889e6fcfb16cba0209be12d27ecc4fb0d0ddb61`; `#12` → `Repaid`; wallet 970,930.00 → **975,730.00** (+ 4,800 remainder) | receipts + `balanceOf` |
| 11 | Open the buyer workspace with the same session | — | refused: "Signed in with supplier, financier, not buyer — use a dashboard for your roles, add buyer from the Account page, or sign in with another wallet" | page read at `/buyer` |

### 4.1 Token 12 as read back from the contract

```text
getInvoice(12)  status 5 (Repaid)
                supplier 0x7ac1c7fb0C77332b2d74688fcA86B9c9A3d5b028
                buyer    0x14dc79964da2c08b23698b3d3cc7ca32193d9955
                amount   60000.00  (6000000 cents)
                issue    2026-12-13      due 2027-01-12
                invoiceKey 0x02ccad336dd42e225db448b6a30992cbb55996f1d356feece9fe6a6b8ad2aaab
                docHash    0x0000000000000000000000000000000000000000000000000000000000000000
ownerOf(12)     0x7ac1c7fb0C77332b2d74688fcA86B9c9A3d5b028
```

Correction (2026-12-13): this record first annotated the `ownerOf(12)` line as "the NFT moved to the
financier at funding and back on settlement". `FinancingPool.repay` does not move the token, at the
build under test (`45eec9e`) or later: funding transfers it to the financier and it stays there after
repayment, which the Sepolia pass confirmed ([acceptance-sepolia-run.md](acceptance-sepolia-run.md)
§3.2). The value above therefore conflicts with the contract and cannot be re-read, because this chain
was disposable; treat it as unverified.

The invoice page renders the full trail `REGI · CONF · LIST · FINA · REPA` with the status
`Repaid`, which is the same token identity from registration to settlement.

### 4.2 Money reconciled to the cent

| Wallet | Start | End | Explained by |
|---|---|---|---|
| demo wallet (supplier + financier) | 1,000,000.00 | **975,730.00** | − 83,070.00 funded on `0103` + 54,000.00 advance on `#12` + 4,800.00 remainder on `#12` = − 24,270.00 |
| Jurong #6 (supplier of `0103`) | — | **1,139,910.00** | seeded 1,056,840.00 + 83,070.00 advance |
| Lion City #9 (financier of `#12`) | — | **936,240.00** | seeded 1,000,000 − 67,320 (advance on 0105) − 52,200 (advance on 0107) + 53,360 (0107 repaid) = 933,840, then two identical funding-and-settlement cycles this session — the scripted `DEMO-351574` and `#12` — each − 54,000 at funding and + 55,200 at repayment |

The S$1,200.00 difference on `#12` (60,000 face − 58,800 received by the supplier) is the 2 %
fee, and it is what the financier earns: Lion City's share on repayment was 54,000 + 1,200.

### 4.3 Gas and metrics after the run

| Item | Measured |
|---|---|
| ETH spent by the demo wallet | 0.00046877 across four transactions (104.99975820 → 104.99928943) |
| Per-step gas on this chain | register 216,951.67 · confirm 36,257 · list 78,746.5 · fund 137,898 · repay 93,556 |
| Mean lifecycle gas | 563,409.17 |
| Duplicate-attempt metric | 3 attempts, 3 rejected, rate 1.00 (this session added one blocked attempt) |
| Index coverage | 12 invoices, 12 with events, rate 1.00 |
| Median register-to-confirm time | 0.0667 minutes over 7 samples |
| Indexed volume | S$372,000.00; default rate 0.00 |
| Indexer | block 90, `lagSeconds` negative because the local node mines on demand |

## 5. What this run shows, and what it does not

Shown, with a wallet the automated suite does not use:

- A real browser wallet can carry every role-gated action of the product: sign-in, register,
  list, fund. The dapp needed no change to accept a genuine MetaMask instead of the injected
  shim, which is the point of [ADR-002](tech-spec.md) being an injected-provider design.
- Funding settles atomically: the advance left the financier and reached the supplier within
  one confirmed transaction, and all three wallets reconcile to the cent (§4.2).
- Duplicate protection is enforced before any transaction is built: the re-submission cost no
  gas and produced no transaction from the wallet.
- On-chain role bits alone gate the dashboards: `rolesOf` = 10 opened supplier and financier, and the buyer workspace refused the same session (step 11).
- A financier that shares a UEN with either party is refused by `FinancingPool.fund`
  (`SameParty`), so the operator's own listing had to be funded by a different participant;
  this was read from the contract and then exercised by using account #9, not by triggering a
  revert.

Not shown here, unchanged by this run:

- Sepolia and Render behaviour: InvoiceChain has no live deployment, so the deployed rows in
  the [Test Report](test-report.md) remain `NOT RUN`.
- Durability: this chain is recreated by `e2e/stack.mjs`, so the state above is disposable.
- Mobile browsers, load beyond prototype volume, and the SUS study.

## 6. Friction observed while running

| ID | Severity | Observation | Disposition |
|---|---|---|---|
| OBS-1 | S3 | `node stack.mjs status` reports "stack not running" while 8545/8100/3100 are listening: the pid file under `e2e/artifacts/` is written per session, so `stack.mjs down` cannot stop the processes. | open; candidate is to probe the ports instead of the pid file |
| OBS-2 | S3 | Once an invoice is `Repaid` it leaves the buyer's active list, so a walkthrough that looks for its row afterwards hangs. | fixed in `8463895` by capturing the detail link before repayment |
| OBS-3 | S3 | A MetaMask approval window can open behind the focused window, so an approval may be completed without the operator registering which action it belonged to. | open; mitigated here by naming the pending action in the terminal and verifying `from` on every transaction afterwards |
| OBS-4 | S3 | `e2e/` runs against `playwright-core` 1.66 but only Chromium builds 1194/1255 are installed on this machine, so `chromium.executablePath()` fails until `CHROMIUM_PATH` is set. | `e2e/demo-headed.mjs` falls back to the newest installed build |

## 7. Traceability

| Area | Owned by |
|---|---|
| Goals, requirements, pages | [PRD](prd.md) |
| Architecture decisions and API contracts | [Tech Spec](tech-spec.md) |
| Test cases, results, defects, sign-off | [Test Report](test-report.md) |
| This session's environment and evidence | this file |

## Change Log

| Date | Change |
|---|---|
| 2026-12-13 | Correction to §4.1: the `ownerOf(12)` annotation contradicted `FinancingPool.repay`; the value is marked unverified. |
| 2026-12-13 | First record: live acceptance pass with the operator's own MetaMask wallet on the local stack — funding `INV-2026-0103`, registering token `#12`, the refused duplicate, buyer confirmation, listing, financing by a separate participant, repayment, the refused buyer workspace, and the three-way balance reconciliation. |
