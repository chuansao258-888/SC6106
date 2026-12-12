# InvoiceChain — Requirements & Design Baseline

Status: ARCHIVED (2026-12-12): superseded by [`../prd.md`](../prd.md) and [`../tech-spec.md`](../tech-spec.md).

> SC6106 Group Project · Enterprise Financial DApp
> Theme: blockchain-based supply-chain / invoice finance that prevents **double financing** of SME receivables.
> Status: working baseline. Sections map to the brief (§1 problem, §3 mandatory features, §5 deliverables, §6 rubric).

---

## 1. Problem Statement

SMEs that sell on credit wait 30–120 days to be paid. To bridge the gap they pledge or sell their
invoices (receivables) to banks and other financiers. Each financier keeps its own private ledger,
so nobody can see whether the same invoice has already been financed somewhere else.
That blind spot enables:

1. **Double financing**: one genuine invoice is pledged to several financiers.
2. **Fictitious invoices**: invoices for trades that never happened.

Because they fear both kinds of fraud, financiers add manual checks, raise rates, or turn SMEs away. That widens the financing gap.

### 1.1 Evidence to cite (verify exact figures and sources before the report)

| Claim | Source to cite |
|---|---|
| Global trade-finance gap is in the trillions of USD; SMEs get most of the rejections | ADB *Trade Finance Gaps, Growth and Jobs Survey* (latest edition) |
| MSME finance gap in emerging markets | IFC / SME Finance Forum *MSME Finance Gap* report |
| Singapore commodity-trading collapses in 2020 (Hin Leong, Agritrade, ZenRock) involved receivables pledged more than once or backed by false documents, with multi-billion USD bank exposure | Court filings / judicial-management reports; Reuters, Business Times, Straits Times coverage |
| Late payment is widespread among Singapore SMEs | SBF / SME Centre surveys; Singapore government statements on SME late payment |
| Singapore's legal framework for electronic transferable records and trade digitalisation | Electronic Transactions Act (amended 2021, adopts MLETR); IMDA TradeTrust |

Primary validation to collect (counts toward the 15-mark criterion):
- 3–5 short structured interviews or questionnaires (SME owner / finance staff, banker, accounting student acting as a proxy). Use the template in §8.
- A scenario-based evaluation run against the deployed system (§7).

### 1.2 Why blockchain (and why a central database is not enough)

| Need | Centralised registry | Shared ledger |
|---|---|---|
| Competing banks must agree on one source of truth | Someone has to run it; others must trust that operator and share their data with it | No single operator; every participant can verify the state |
| Records must be tamper-evident once financing happens | The operator can edit or delete rows | Append-only; every change is an auditable event |
| Atomic "check-not-financed + transfer funds + record assignment" | Needs distributed transactions across banks | One smart-contract transaction |
| Neutral audit trail for regulators and courts | Logs owned by one party | Public, timestamped event log |

Counter-argument to address in the report: industry utilities like a central invoice registry already exist in some markets. We argue that a smart contract gives the same dedupe function without one dominant operator, and adds programmable settlement on top.

---

## 2. Stakeholders

| Stakeholder | Role in system | Pain today | What they gain |
|---|---|---|---|
| **Supplier (SME)** | Registers invoices, requests financing | Slow approval, high rates, repeated paperwork | Same-day financing on a buyer-confirmed invoice |
| **Buyer (large corporate)** | Confirms invoices, repays at maturity | Many verification calls from banks | One-click confirmation; clear payment instruction |
| **Financier (bank / fund)** | Funds invoices, receives repayment | Double-financing and fake-invoice risk; manual due diligence | Guaranteed uniqueness check; buyer attestation; on-chain settlement |
| **Platform operator / admin** | Onboards participants (KYC), pauses in emergencies | — | Governance tools, audit trail |
| **Regulator / auditor** | Read-only observer | Fragmented evidence | Complete event history |

---

## 3. Core Design Decision — What Makes an Invoice "Unique"

Hashing the PDF does **not** prevent duplicates: change one byte and you get a new hash.
Including the **amount** or **due date** in the dedupe key is also unsafe: a fraudster changes the amount by 1 cent and
registers the "same" invoice again.

We therefore separate three hashes:

| Hash | Formula | Purpose |
|---|---|---|
| `invoiceKey` (identity) | `keccak256(abi.encode("INVOICECHAIN_V1", supplierUEN, buyerUEN, normInvoiceNo))` | **Uniqueness.** The contract refuses a second registration with the same key, permanently. |
| `dataHash` (terms) | `keccak256(abi.encode(invoiceKey, amountCents, currency, issueDate, dueDate))` | Binds the financial terms; the buyer confirms exactly these terms. |
| `docHash` (document) | `sha256(pdfBytes)` | Tamper-evidence of the stored PDF. |

Normalisation rules for `normInvoiceNo` (implemented identically in the backend, the frontend and the tests):
trim, uppercase, remove spaces, `-`, `/`, `_` and `.`, and strip leading zeros of the numeric tail.
Example: `" inv-000123 "` and `"INV/123"` both normalise to `INV123`. UENs are trimmed and uppercased.

Defence layers:
1. **Same invoice, different PDF or amount** → same `invoiceKey` → rejected on-chain.
2. **New invoice number for a fake trade** → the buyer must confirm it on-chain from their own wallet. A real buyer will not confirm a trade that never happened, so the invoice can never be financed.
3. **Collusion between supplier and buyer** → out of scope for technical controls. The buyer becomes the on-chain obligor and its default history is recorded publicly, which hits its risk score. We will discuss this as a limitation.

Privacy trade-off (discuss in the report): `invoiceKey` is deterministic and built from low-entropy fields, so anyone who already knows a (supplier, buyer, invoice no.) triple can confirm whether it is registered. A salt would break cross-financier dedupe. Mitigations: in production, deploy on a permissioned EVM chain; keep everything else (names, line items, PDFs) off-chain behind authenticated APIs.

---

## 4. Requirements

### 4.1 Functional (FR)

| ID | Requirement | Contract / layer |
|---|---|---|
| FR-01 | Users connect with MetaMask; the backend authenticates them with Sign-In with Ethereum (SIWE) | Frontend, Backend |
| FR-02 | Admin onboards a wallet as Supplier, Buyer or Financier with a UEN hash; admin can suspend it | `ParticipantRegistry` |
| FR-03 | Supplier uploads an invoice PDF with its fields; the backend normalises them and returns `invoiceKey`, `dataHash`, `docHash`; the frontend recomputes and checks them | Backend, Frontend |
| FR-04 | Supplier registers the invoice on-chain, which mints an ERC-721 invoice token; a duplicate `invoiceKey` reverts | `InvoiceRegistry` |
| FR-05 | Buyer confirms or rejects a registered invoice from their own wallet | `InvoiceRegistry` |
| FR-06 | Supplier lists a confirmed invoice for financing with an advance rate and a discount (fee) | `FinancingPool` |
| FR-07 | Financier funds a listing: tSGD goes from the financier to the supplier, and the invoice token is assigned (escrowed) to the pool on the financier's behalf, all in one transaction | `FinancingPool` → `InvoiceRegistry`, `ParticipantRegistry` |
| FR-08 | Buyer repays the face amount on or before the due date; the pool pays the financier its share and the supplier the rest | `FinancingPool` |
| FR-09 | After the due date plus a grace period, the financier can declare a default; the default is recorded against the buyer | `FinancingPool` → `InvoiceRegistry` |
| FR-10 | Supplier can cancel an invoice that has not been financed yet | `InvoiceRegistry` |
| FR-11 | Backend indexes contract events into Postgres and serves list, detail and history APIs | Backend |
| FR-12 | Backend computes a rule-based risk score per listing (buyer history, tenor, advance rate, buyer confirmation latency) | Backend |
| FR-13 | Dashboard per role, plus a metrics page (volume, time-to-fund, blocked duplicates, default rate) | Frontend, Backend |
| FR-14 | Testnet faucet for tSGD so evaluators can try every flow | `MockStablecoin` |

On-chain transaction types: `onboard`, `register`, `confirm`, `reject`, `cancel`, `list`, `fund`, `repay`, `declareDefault`, `faucet` (the brief requires at least 2).
Contract interactions: `FinancingPool` calls `InvoiceRegistry` and `ParticipantRegistry`; `InvoiceRegistry` calls `ParticipantRegistry` (the brief requires at least 2 interacting contracts).

### 4.2 Non-functional (NFR)

| ID | Requirement | Target |
|---|---|---|
| NFR-01 | Gas per core transaction on Sepolia | register < 250k, fund < 200k |
| NFR-02 | API latency for list endpoints | p95 < 500 ms (Render free tier, warm) |
| NFR-03 | Indexer lag behind chain head | < 30 s |
| NFR-04 | Availability | Publicly reachable via Render URLs; cold start documented |
| NFR-05 | Reproducibility | One-command local stack; `render.yaml` blueprint for cloud |
| NFR-06 | Maintainability | CI runs lint + tests on every push; contract coverage ≥ 95 % lines |

### 4.3 Security (SR)

| ID | Requirement |
|---|---|
| SR-01 | Role-based access via OpenZeppelin `AccessControl`; every state-changing function checks the caller's role and the registry status |
| SR-02 | `ReentrancyGuard` and checks-effects-interactions on every function that moves tokens; `SafeERC20` |
| SR-03 | `Pausable` emergency stop held by the admin |
| SR-04 | Explicit state machine; invalid transitions revert with custom errors |
| SR-05 | No PII on-chain; only hashes and amounts. PDFs stored off-chain with access control (PDPA alignment) |
| SR-06 | Private keys never reach the backend; all user transactions are signed in MetaMask. The deployer key lives only in CI/Render secrets |
| SR-07 | Static analysis (Slither) and fuzz/invariant tests; findings documented in the testing report |
| SR-08 | SIWE nonce, expiry and domain binding; JWT short-lived; CORS restricted to the frontend origin |
| SR-09 | Backend validates uploads (PDF MIME type and magic bytes, size ≤ 5 MB) |

### 4.4 Usability (UR)

| ID | Requirement |
|---|---|
| UR-01 | Role-specific dashboards; each invoice shows a status timeline |
| UR-02 | Human-readable revert messages mapped from custom errors |
| UR-03 | Transaction progress shown (signing → pending → confirmed) with explorer links |
| UR-04 | Wrong-network detection with a one-click switch to Sepolia |
| UR-05 | SUS (System Usability Scale) questionnaire at evaluation; target ≥ 70 |

---

## 5. Success Indicators (measured in §7)

| Indicator | Baseline (literature / interviews) | Target in prototype |
|---|---|---|
| Duplicate-financing attempts blocked | Undetected across banks | 100 % of scripted duplicate scenarios rejected on-chain |
| Time from invoice issue to funds received | Days to weeks (interviews) | < 10 min end-to-end in the demo |
| Verification touch-points for a financier | Calls and emails to the buyer | 0: the buyer attests on-chain |
| Cost per financed invoice (on-chain) | Manual processing cost | Gas cost reported in USD at Sepolia gas usage × mainnet/L2 prices |
| Transparency | Private ledgers | 100 % of lifecycle events publicly verifiable |
| Usability | — | SUS ≥ 70 with ≥ 5 testers |

---

## 6. Architecture

```
            ┌──────────────── Render ────────────────┐
 MetaMask ◄─┤ Frontend (Next.js, wagmi/viem)        │
    │       │        │  REST + JWT (SIWE)            │
    │       │ Backend (FastAPI) ── Indexer worker ──┼──► Sepolia RPC (events)
    │       │        │                               │
    │       │ Render Postgres (participants, invoices, PDFs, events, metrics)
    │       └────────────────────────────────────────┘
    ▼
 Sepolia: ParticipantRegistry ◄── InvoiceRegistry (ERC-721) ◄── FinancingPool ──► MockStablecoin (tSGD)
```

- **Contracts**: Solidity 0.8.28, OpenZeppelin 5, Hardhat 3 (TypeScript and Solidity tests, fuzzing), deployed and verified on Sepolia.
- **Backend**: Python 3.12 + FastAPI, SQLAlchemy + Alembic, web3.py event indexer, SIWE auth.
- **Frontend**: Next.js (App Router) + wagmi + viem.
- **Hosting**: Render Blueprint (`render.yaml`) with three services: frontend web service, backend web service (it runs the indexer as a background task), and Render Postgres.
- **CI**: GitHub Actions runs contract tests, coverage, Slither, backend tests and the frontend build. Render auto-deploys from `main`.

Render caveats to record in the deployment section: free web services spin down when idle (cold start ≈ 30–60 s); free Postgres instances expire after a fixed period. Check the current Render policy and upgrade or re-create the instance before the demo date.

### 6.1 Invoice state machine

```
Registered ──confirm──► Confirmed ──list──► Listed ──fund──► Financed ──repay──► Repaid
    │                      │                   │                  │
    ├─reject─► Rejected    ├─cancel─► Cancelled└─delist─► Confirmed└─(due+grace) declareDefault─► Defaulted
    └─cancel─► Cancelled
```

### 6.2 Data model (Postgres, draft)

- `participants(address PK, role, uen, name, kyc_status, created_at)`
- `invoices(token_id PK, invoice_key UNIQUE, supplier, buyer, invoice_no, amount_cents, currency, issue_date, due_date, data_hash, doc_hash, status, created_tx, updated_at)`
- `invoice_documents(doc_hash PK, pdf BYTEA, mime, size, uploaded_by, uploaded_at)`
- `listings(token_id PK FK, advance_bps, discount_bps, financier, funded_amount, funded_at, repaid_at)`
- `chain_events(tx_hash, log_index, block_number, contract, name, args JSONB, PK(tx_hash, log_index))`
- `duplicate_attempts(id, invoice_key, attempted_by, source {api|chain}, at)`. This feeds the "blocked duplicates" metric.
- `auth_nonces(address, nonce, expires_at)`

---

## 7. Evaluation Plan

1. **Contract tests**: unit tests for every function and revert path; fuzz tests for the payout arithmetic; an invariant that pool balance equals the sum of outstanding obligations; coverage report.
2. **Security**: Slither report, manual checklist (SWC registry / reentrancy / access control / integer rounding), with each finding triaged.
3. **Scenario evaluation** (scripted against Sepolia and repeatable):
   S1 happy path · S2 re-register with a different PDF · S3 same invoice with the amount changed · S4 same invoice with the number formatted differently · S5 fabricated invoice never confirmed by the buyer · S6 funding by a non-financier · S7 default after grace · S8 paused system.
4. **Performance**: gas table per function; API latency; indexer lag.
5. **User testing**: ≥ 5 testers complete the supplier, buyer and financier tasks, then fill in SUS plus open feedback.

## 8. Stakeholder Interview Template (short)

1. How do you currently finance or assess unpaid invoices? How long does it take?
2. What checks do you do to make sure an invoice is genuine and not already financed?
3. Have you seen or heard of double-financing or fake-invoice cases?
4. Would a shared registry with buyer confirmation change your decision or your pricing?
5. What would stop you from adopting it (regulation, privacy, integration, cost)?

## 9. Constraints, Ethics, Regulation (for the report)

- **Regulatory**: MAS licensing (financing activity, Payment Services Act for any real stablecoin), Electronic Transactions Act on transferable records, PDPA on personal and business data, AML/KYC obligations of financiers.
- **Ethical**: public default records affect buyers' reputations, so we need a dispute process and data-retention rules.
- **Adoption barriers**: network effect (dedupe only works if most financiers join), ERP integration, buyer willingness to attest, gas cost and key management for corporates.
- **Prototype limits**: testnet mock stablecoin, admin-run KYC, single grace period, no partial repayments.

## 10. Scope (MVP vs. stretch)

**MVP**: FR-01 to FR-14, with Render deployment, CI, testing report and demo.
**Stretch** (only if time allows): EIP-712 off-chain buyer confirmation relayed by the supplier, partial repayment, secondary transfer of financed invoices, multisig admin.

## 11. Delivery Plan (solo, group-scale scope)

| Phase | Output | Commit style |
|---|---|---|
| P0 | Repo skeleton, requirements (this doc) | `chore:` / `docs:` |
| P1 | Contracts + full tests + Slither + Sepolia deploy | `feat(contracts):` |
| P2 | Backend: models, SIWE, upload, hashing, indexer, risk, metrics | `feat(backend):` |
| P3 | Frontend: connect, role dashboards, flows, metrics page | `feat(frontend):` |
| P4 | Render Blueprint, CI, end-to-end scenario script | `ci:` / `chore(deploy):` |
| P5 | Evaluation (scenarios, gas, SUS), diagrams, report, user manual, slides, video | `docs:` |
