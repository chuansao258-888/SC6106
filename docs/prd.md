# InvoiceChain — Product Requirements

Status: DONE (2026-12-15). Supersedes [`archive/requirements.md`](archive/requirements.md).

> SC6106 Enterprise Financial DApp. This document owns the goal (`G-`), metric (`M-`), functional (`FR-`),
> non-functional (`NFR-`), security (`SR-`) and usability (`UR-`) IDs. The [Tech Spec](tech-spec.md) says how
> each one is built; the [Test Report](test-report.md) proves it.

---

## 1. Problem Statement

### 1.1 The problem

SMEs that sell on credit usually wait 30–120 days to be paid. To bridge that gap they pledge or sell their
receivables to banks and other financiers. Each financier keeps its own private ledger, so nobody can see
whether an invoice has already been financed elsewhere. This creates two kinds of fraud:

1. **Double financing**: one genuine invoice is pledged to several financiers at once.
2. **Fictitious invoices**: invoices raised for trades that never happened.

Financiers protect themselves with manual verification: phone calls and letters to the buyer, and document
checks. They also charge higher rates or decline small suppliers outright. SMEs end up paying for fraud they
did not commit, and the financing gap widens.

### 1.2 Evidence

| # | Claim | Source to cite | Type | Verified? |
|---|---|---|---|---|
| E1 | The global trade-finance gap is in the trillions of USD, and SMEs get a disproportionate share of rejections | ADB *Trade Finance Gaps, Growth and Jobs Survey* (latest edition) | Industry report | No: fetch the latest figures |
| E2 | Emerging-market MSMEs face a multi-trillion USD finance gap | IFC / SME Finance Forum *MSME Finance Gap* | Industry report | No |
| E3 | The 2020 collapses of Singapore commodity traders (Hin Leong, Agritrade, ZenRock) involved receivables financed more than once and/or false trade documents, with multi-billion USD bank exposure | Judicial-management reports; Reuters, The Business Times, The Straits Times | News and court records | No |
| E4 | Late payment is a widespread problem for Singapore SMEs | SBF National Business Survey; SME Centre statements; government statements on late payment | Survey | No |
| E5 | Singapore law recognises electronic transferable records (MLETR), and the government backs digital trade documents | Electronic Transactions Act (amended 2021); IMDA TradeTrust | Legislation / programme | No |
| E6 | Practitioners' current checks, cost and turnaround | 3–5 stakeholder interviews (template in §10) | Primary | Not planned this release (§2.3) |

Rule: an unverified row may motivate the design, but the report must not quote its number until the row says *Yes*
and names the exact edition and page.

### 1.3 Existing solutions and their limits

| Approach | Limitation |
|---|---|
| Each financier's internal checks | Cannot see other financiers' books, so double financing is invisible by construction |
| Calling or writing to the buyer to verify | Slow (days), costly, does not scale to small invoices |
| Credit-insurance or a central invoice registry run by one party | Competing banks must trust and share data with one operator; the operator can edit records; settlement remains manual |
| E-invoicing networks (for example Peppol) | Standardise invoice exchange but do not record financing status or settle funds |

### 1.4 Why blockchain

- **Shared truth without a dominant operator**: every financier checks one registry that none of them controls.
- **Tamper-evident history**: once an invoice is financed, the record cannot be quietly edited.
- **Atomic settlement**: "check it is not financed → pay the supplier → assign the receivable" happens in one
  transaction, so no window exists for a second financier.
- **Buyer attestation**: the buyer confirms the debt from its own wallet, which removes the verification call.

Counter-argument: a regulated industry utility could run a central registry. Our answer: that works only where
one trusted operator exists and every bank joins. A smart contract gives the same dedupe without such an operator
and adds programmable settlement. A production deployment would likely use a permissioned EVM network (§8).

---

## 2. Goals, Metrics, and Non-Goals

### 2.1 Goals and metrics

| ID | Goal | Metric | Baseline | Target | How measured |
|---|---|---|---|---|---|
| G-1 | Make double financing impossible among participating financiers | **M-01** share of scripted duplicate attempts rejected | Undetectable across institutions | 100 % | Scenario suite TC-S02–S04 on Sepolia |
| G-2 | Stop fictitious invoices from being financed | **M-02** share of unconfirmed invoices that can be funded | Depends on manual checks | 0 % | TC-S05 |
| G-3 | Faster access to cash for SMEs | **M-03** time from invoice registration to funds received | Days to weeks (assumed; not surveyed, §2.3) | < 10 min in the demo | Block timestamps, TC-S01 |
| G-4 | Remove manual buyer verification | **M-04** verification contacts per financed invoice | ≥ 1 call or letter (assumed; not surveyed, §2.3) | 0 | Process comparison; not measured this release (§2.3) |
| G-5 | Keep on-chain cost low | **M-05** gas per invoice lifecycle (register → repay) | n/a | < 610k gas in total | Gas report |
| G-6 | Usable by non-crypto finance staff | **M-06** SUS score | n/a | ≥ 70 with ≥ 5 testers | Questionnaire; not measured this release (§2.3) |
| G-7 | Transparent audit trail | **M-07** share of lifecycle transitions with an on-chain event | Private logs | 100 % | Event coverage check, TC-S01 |

### 2.2 Non-goals (this release)

- No stakeholder interviews and no user-testing study (§2.3).

- No real fiat on/off-ramp and no real stablecoin. A testnet token, tSGD, stands in for money.
- No real KYC/AML provider. An admin onboards participants manually.
- No multi-chain deployment, no mainnet deployment, no upgradeable proxies.
- No partial repayment, no secondary trading of financed invoices, no interest that accrues by tenor (fees are flat).
- No automated credit decisions. The risk score is advisory only.
- No mobile app. The web UI is responsive for desktop and tablet.

### 2.3 Validation scope (2026-12-13, user decision)

The project delivers the minimum the SC6106 brief requires. The brief asks for validation through
"stakeholder feedback, user testing, scenario-based evaluation, or relevant datasets"; this release uses
**scenario-based evaluation** only: the scenario suite in the [Test Report](test-report.md) §7.1, plus the
recorded acceptance passes. As a result:

- E6 (practitioner interviews) is not run. Baselines that would have come from it are marked *assumed* and
  must not be presented as measured.
- M-04 and M-06, and UR-06, are not measured this release. Their rows stay as targets for a later release.
- Desk evidence E1–E5 is still required: the brief asks for credible evidence, so the report cites those
  rows once each is verified.

---

## 3. Users, Roles, and Permissions

### 3.1 Personas

| Role | Example | Needs | Pain today | Gain |
|---|---|---|---|---|
| **Supplier** | 20-person logistics SME | Cash before buyers pay | Slow approval, high rates, repeated paperwork | Funding minutes after the buyer confirms |
| **Buyer** | Large corporate with many suppliers | Keep suppliers healthy; minimal admin | Repeated verification requests from banks | One-click confirmation; clear repayment target |
| **Financier** | Bank trade-finance desk or private credit fund | Safe, verifiable receivables | Fraud risk; manual due diligence | Uniqueness guarantee plus buyer attestation |
| **Admin** | Platform operator | Onboard and govern participants | — | KYC registry, emergency pause |
| **Auditor** | Regulator or external auditor (read-only) | Evidence | Fragmented records | Full event history |

### 3.2 Permission matrix

| Action | Supplier | Buyer | Financier | Admin | Anyone |
|---|---|---|---|---|---|
| Onboard / suspend participant | — | — | — | ✔ | — |
| Pause / unpause system | — | — | — | ✔ | — |
| Upload invoice document | ✔ own | — | — | — | — |
| Register invoice | ✔ own | — | — | — | — |
| Confirm / reject invoice | — | ✔ if named buyer | — | — | — |
| Cancel invoice (before funding) | ✔ own | — | — | — | — |
| List / delist for financing | ✔ own, confirmed | — | — | — | — |
| Fund a listing | — | — | ✔ | — | — |
| Repay | — | ✔ | — | — | ✔ (anyone may pay on the buyer's behalf) |
| Declare default | — | — | ✔ holder, after grace | — | — |
| View invoice document | ✔ own | ✔ addressed to them | ✔ listed or held | ✔ | — |
| View public lifecycle and metrics | ✔ | ✔ | ✔ | ✔ | ✔ |
| Use the tSGD faucet | ✔ | ✔ | ✔ | ✔ | ✔ |

---

## 4. User Journeys

### 4.1 Main path

```mermaid
sequenceDiagram
    autonumber
    actor S as Supplier
    actor B as Buyer
    actor F as Financier
    participant App as InvoiceChain
    S->>App: Upload invoice PDF + fields
    App-->>S: Hashes computed, no duplicate found
    S->>App: Register on-chain (MetaMask)
    App-->>B: Invoice awaiting confirmation
    B->>App: Confirm (MetaMask)
    S->>App: List with advance 90 %, fee 2 %
    F->>App: Review listing + risk score
    F->>App: Fund (MetaMask) — tSGD to supplier, invoice assigned to financier
    Note over S,F: … due date …
    B->>App: Repay face value (MetaMask)
    App-->>F: Advance + fee
    App-->>S: Remainder
```

### 4.2 Exception paths

| Path | Trigger | Outcome |
|---|---|---|
| X1 Duplicate | Same supplier, buyer and normalised invoice number already active | Upload warns (409); on-chain register reverts `DuplicateInvoice` |
| X2 Buyer rejects | Buyer does not recognise the trade | Status `Rejected`; the key is released; it can never be financed |
| X3 Supplier cancels | Mistake before funding | Status `Cancelled`; the key is released |
| X4 Delist | Supplier withdraws an unfunded listing | Back to `Confirmed` |
| X5 Default | Not repaid by due date + grace | Financier declares default; the buyer's on-chain default count goes up; recovery happens off-chain |
| X6 Emergency | Admin pauses | Register, list and fund stop; **repay stays open** so buyers are never forced into default |
| X7 Wrong network / no wallet | MetaMask missing or on the wrong chain | Guided install / switch to Sepolia |

### 4.3 Invoice lifecycle

```mermaid
stateDiagram-v2
    [*] --> Registered: register
    Registered --> Confirmed: confirm (buyer)
    Registered --> Rejected: reject (buyer)
    Registered --> Cancelled: cancel (supplier)
    Confirmed --> Listed: list (supplier)
    Confirmed --> Cancelled: cancel (supplier)
    Listed --> Confirmed: delist (supplier)
    Listed --> Financed: fund (financier)
    Financed --> Repaid: repay
    Financed --> Defaulted: declareDefault (after due + grace)
    Repaid --> [*]
    Defaulted --> [*]
    Rejected --> [*]
    Cancelled --> [*]
```

---

## 5. Functional Requirements

Priority: **P0** = MVP, must pass acceptance · **P1** = planned enhancement · **P2** = stretch.

| ID | Pri | Requirement | Preconditions | Steps | Expected result | Errors / edge cases |
|---|---|---|---|---|---|---|
| FR-01 | P0 | Wallet sign-in | MetaMask installed | Connect → sign SIWE message | Session (JWT) bound to the address; role loaded | No wallet → install prompt; wrong chain → switch prompt; expired nonce → re-sign |
| FR-02 | P0 | Verify identity and choose roles | Signed-in wallet | Verify as a company (name, UEN) or an individual (name) → the automatic check records it on chain; then add roles, signing each tx | Supplier and buyer need a company; financier takes a company or an individual; one wallet may hold several roles under one UEN; no admin approval | Invalid UEN → 422; a different UEN for a bound wallet → 409; supplier/buyer without a company → `CompanyRequired`; role already held → revert |
| FR-03 | P0 | Suspend / reactivate participant | Admin | Toggle → sign tx | Suspended address cannot act in any of its roles | — |
| FR-04 | P0 | Prepare invoice | Active supplier; buyer active | Invoice no., amount, currency, issue and due dates, buyer; optionally the PDF | Backend stores the PDF when given and returns `invoiceNoHash`, `docHash` (all zeros without a PDF), `invoiceKey`; frontend recomputes and matches | Uploaded file not a PDF / > 5 MB → 422; key already active → 409 `DUPLICATE_INVOICE` and the attempt is logged |
| FR-05 | P0 | Register invoice on-chain | FR-04 done | Sign `register` | Invoice NFT minted to supplier; status `Registered` | Duplicate key → `DuplicateInvoice`; due date not in future → `InvalidTerms`; inactive buyer → `NotActive`; supplier and buyer share a UEN → `SameParty` |
| FR-06 | P0 | Buyer confirms | Caller is the invoice's buyer; status `Registered` | Review terms and PDF → sign `confirm` | Status `Confirmed` | Wrong caller → `NotInvoiceBuyer` |
| FR-07 | P0 | Buyer rejects | As FR-06 | Choose reason → sign `reject` | Status `Rejected`; key released | — |
| FR-08 | P0 | Supplier cancels | Supplier; status `Registered` or `Confirmed` | Sign `cancel` | Status `Cancelled`; key released | Listed or later → `InvalidStatus` |
| FR-09 | P0 | List for financing | Supplier; `Confirmed`; due date in future | Enter advance % and fee % → sign `list` | Status `Listed`; visible in marketplace | advance + fee > 100 % or advance = 0 → `InvalidTerms` |
| FR-10 | P1 | Delist | Supplier; `Listed` | Sign `delist` | Back to `Confirmed` | — |
| FR-11 | P0 | Fund listing | Active financier; `Listed`; not past due; tSGD approved | Approve tSGD → sign `fund` | Supplier receives the advance; financier holds the invoice NFT; status `Financed` | Financier shares a UEN with the supplier or buyer → `SameParty`; insufficient allowance or balance → revert, shown in plain words |
| FR-12 | P0 | Repay | `Financed`; payer approved face amount | Approve → sign `repay` | Financier gets advance + fee; supplier gets the rest; status `Repaid` | Works while paused (X6) |
| FR-13 | P0 | Declare default | Caller holds the NFT; now > due + grace; `Financed` | Sign `declareDefault` | Status `Defaulted`; buyer default count +1 | Too early → `GracePeriodNotOver` |
| FR-14 | P0 | Emergency pause | Admin | Sign `pause` / `unpause` | Register, list and fund revert while paused | — |
| FR-15 | P0 | Index and query | — | — | All contract events stored within the NFR-03 lag; list, detail and history APIs return them | RPC error → retry with backoff; never double-insert |
| FR-16 | P0 | Role dashboards | Signed in | Open dashboard | Supplier: my invoices; Buyer: to confirm / to repay; Financier: marketplace / portfolio; Admin: participants | — |
| FR-17 | P1 | Risk score | Listing exists | Open listing | Score 0–100, grade A/B/C, and the rules that fired | Missing history → neutral defaults, flagged |
| FR-18 | P1 | Metrics page | — | Open `/metrics` | M-01, M-03, M-05, M-07 live values plus volume and default rate | — |
| FR-19 | P0 | Test-token faucet | Connected | Click faucet → sign tx | 1,000,000 tSGD, once per 24 h | Cooldown → shows time remaining |
| FR-20 | P2 | Off-chain buyer confirmation (EIP-712) | — | Buyer signs typed data; supplier submits | Same as FR-06 in one supplier tx | — |

On-chain transaction types: onboard, setActive, register, confirm, reject, cancel, list, delist, fund, repay,
declareDefault, pause, faucet, approve (the brief requires ≥ 2). Interacting contracts: `FinancingPool` calls
`InvoiceRegistry` and `ParticipantRegistry`; `InvoiceRegistry` calls `ParticipantRegistry` (the brief requires ≥ 2).

---

## 6. Non-Functional, Security, and Usability Requirements

### 6.1 Non-functional

| ID | Requirement | Target |
|---|---|---|
| NFR-01 | Gas per transaction | register ≤ 250k; fund ≤ 200k; repay ≤ 150k |
| NFR-02 | API latency, warm | p95 ≤ 500 ms for list/detail at 1,000 invoices |
| NFR-03 | Indexer lag behind safe head | ≤ 30 s |
| NFR-04 | Availability | Public Render URLs reachable; cold start ≤ 60 s documented |
| NFR-05 | Compatibility | Latest Chrome/Edge/Firefox with MetaMask; layouts from 768 px wide |
| NFR-06 | Reproducibility | Local stack with documented commands; one Render Blueprint for the cloud |
| NFR-07 | Maintainability | CI on every push; contract line coverage ≥ 95 %, branch ≥ 85 % |

### 6.2 Security, privacy, compliance

| ID | Requirement |
|---|---|
| SR-01 | Every state-changing contract function checks the caller's role and active status |
| SR-02 | Reentrancy guard and checks-effects-interactions on every function that moves tokens; `SafeERC20` |
| SR-03 | Admin emergency pause; repayment is never blocked |
| SR-04 | Explicit state machine; invalid transitions revert with custom errors |
| SR-05 | No personal or commercial detail on-chain: only hashes, addresses, amount and due date. PDFs are stored off-chain behind authorisation (PDPA data minimisation) |
| SR-06 | Users sign every transaction in MetaMask; the backend never holds user keys. Deployer key only in local keystore / CI secrets; the API's verifier key (service key for identity checks) only in its secret environment, never logged |
| SR-07 | Static analysis (Slither) with every finding triaged; fuzz and invariant tests on payout arithmetic |
| SR-08 | SIWE with single-use nonce, expiry, domain and chain binding; JWT ≤ 60 min; CORS limited to the frontend origin |
| SR-09 | Upload validation when a document is attached: MIME + `%PDF` magic bytes, ≤ 5 MB; parameterised SQL only |
| SR-10 | Uniqueness uses UEN hashes taken from the on-chain participant registry, so a supplier cannot dodge dedupe by typing a different UEN (Tech Spec ADR-002) |

### 6.3 Usability

| ID | Requirement |
|---|---|
| UR-01 | Each role lands on its own dashboard; every invoice shows a status timeline |
| UR-02 | Every custom revert maps to a plain-English message and next step |
| UR-03 | Transaction progress: waiting for signature → pending (explorer link) → confirmed → indexed |
| UR-04 | Wrong-network detection with a one-click switch to Sepolia |
| UR-05 | Amounts shown in SGD format; dates in local time with the UTC due date on hover |
| UR-06 | SUS ≥ 70 (M-06); not measured this release (§2.3) |

---

## 7. Page Inventory and Wireframes

The Approved Demo baseline (Genesis, 2026-12-12) is archived in
[`docs/diagrams/ui/`](diagrams/ui/README.md); its index maps each page below
to a `shot-*.png`.

| Page | Element | Action | State feedback | FR |
|---|---|---|---|---|
| `/` Landing | Connect button | Connect + SIWE | Connected address, role badge, network warning | FR-01 |
| | Faucet button | `faucet` tx | Cooldown timer | FR-19 |
| `/supplier` | Invoice table | Filter by status | Status chips | FR-16 |
| | "New invoice" form | Upload → prepare → register | Duplicate warning (409); tx progress | FR-04, FR-05 |
| | Row actions | Cancel / List / Delist | Disabled when status forbids; tx progress | FR-08–FR-10 |
| `/buyer` | "To confirm" queue | View PDF → Confirm / Reject | Tx progress; row moves to "Confirmed" | FR-06, FR-07 |
| | "To repay" list | Approve → Repay | Due-date countdown; overdue badge | FR-12 |
| `/financier` | Marketplace | Open listing | Risk grade, advance, fee, tenor | FR-17 |
| | Listing detail | Approve → Fund | Balance check; tx progress | FR-11 |
| | Portfolio | Declare default | Enabled only after due + grace | FR-13 |
| `/invoice/[id]` | Timeline | — | Every event with tx link | FR-15, M-07 |
| `/admin` | Participant table + form | Onboard / Suspend | Tx progress | FR-02, FR-03 |
| | Pause switch | Pause / Unpause | System banner on all pages | FR-14 |
| `/metrics` | KPI tiles + charts | — | Live values | FR-18 |

---

## 8. Constraints, Risks, Ethics, and Regulation

| Area | Issue | Response |
|---|---|---|
| Regulation | Financing receivables and issuing payment tokens can require MAS licences; a real stablecoin falls under the Payment Services Act | Testnet only; production needs licensed financiers and a regulated stablecoin or tokenised deposits |
| Legal | Assignment of receivables needs notice to the buyer | Buyer confirmation doubles as acknowledgement; legal enforceability needs ETA-compliant records (E5) |
| Privacy | `invoiceKey` is deterministic, so anyone who already knows a supplier/buyer/invoice-number triple can test whether it is registered | Accepted: dedupe needs determinism. Production would use a permissioned chain (ADR-002) |
| Collusion | A supplier and buyer can collude to confirm a fake invoice | Out of technical scope; buyer becomes on-chain obligor; defaults hit its public record and risk score |
| Ethics | Public default records affect reputations | Off-chain dispute process; defaults only after grace; no names on-chain |
| Adoption | Dedupe only works if most financiers join (network effect); corporates must manage keys | Consortium model; custodial wallets for corporates; ERP integration as future work |
| Platform | Render free tier sleeps and its free Postgres expires | Documented; upgrade or re-create before the demo |

---

## 9. Release Scope and Milestones

| Milestone | Content | Exit check |
|---|---|---|
| P0 | Repo skeleton, PRD, Tech Spec, test plan | Documents IN REVIEW, CI green |
| P1 | Contracts + tests + Slither + Sepolia deploy | TC-C* pass, coverage targets, verified on Etherscan |
| P2 | Backend: auth, upload/prepare, indexer, APIs, risk, metrics | TC-A* pass |
| P3 | Frontend: all P0 pages | TC-E* pass locally |
| P4 | Render deploy, CI/CD, scenario script on Sepolia | TC-S* pass on the public URL |
| P5 | Evaluation, report, manual, slides, video | Test Report EXECUTED and signed off |

Deadline: **to be confirmed**. The phases will be dated once it is known.

## 10. Open Questions

1. Deadline and demo format (live or video)?
2. ~~Can 3–5 practitioners (SME finance staff, bankers) be interviewed for E6, or only student proxies?~~ —
   answered 2026-12-13 (user): no interviews this release; validation is scenario-based (§2.3).
3. ~~Grace period for the demo~~ — answered 2026-12-12: 7 days by default, a short value on a demo
   deployment (Tech Spec §2.4).

### Interview template (E6)

Kept for a later release; not used in this one (§2.3).

1. How do you finance, or assess, unpaid invoices today? How long does it take?
2. How do you check that an invoice is genuine and not already financed?
3. Have you seen or heard of double financing or fake invoices?
4. Would a shared registry with buyer confirmation change your decision or pricing?
5. What would stop you adopting it (regulation, privacy, integration, cost)?

## 11. Change Log

- **2026-12-13 (user)**: Deliver only the brief's minimum. New §2.3: validation is scenario-based; E6 interviews,
  M-04, M-06 and UR-06 are not measured this release; baselines that relied on E6 are marked assumed; §10 Q2 answered.

- **2026-12-12**: FR-04 no longer lists `dataHash` and FR-05 names `InvalidTerms`, matching the Tech Spec;
  §10 Q3 answered (plan `docs/plans/mvp-delivery.md` R3, R4).
- **2026-12-12**: §7 wireframe sentence replaced — Approved Demo baseline now
  archived in `docs/diagrams/ui/` (plan `docs/plans/ui-port.md` U3).
- **2026-12-12 (user)**: Direction A (invoice finance) chosen; solo developer delivering group-scale scope;
  everything hosted on Render. Supersedes the earlier requirements baseline.
- **2026-12-12**: Uniqueness key no longer includes amount or dates, and UENs come from the on-chain registry (SR-10, ADR-002).
- **2026-12-13 (user)**: One wallet may hold several business roles under one UEN (FR-02/03); supplier, buyer and
  financier of an invoice must be different UENs (FR-05, FR-11). M-05 target raised to < 610k gas to pay for that
  check.
- **2026-12-13 (user)**: The invoice PDF is optional (FR-04, SR-09); without one the `docHash` is zero and the invoice
  page says no document is attached.
- **2026-12-13 (user)**: Participants verify their identity once (automatic check) and choose their own roles
  (FR-02); supplier and buyer need a company identity. Admins no longer assign roles; they suspend and pause (FR-03).
- **2026-12-15**: Status → DONE for final project closeout (implementation deployed on Sepolia + Render, presentation and demo completed).
