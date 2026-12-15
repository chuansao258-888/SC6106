# InvoiceChain — Technical Design

Status: IMPLEMENTED (2026-12-15). Implements [PRD](prd.md); deployed on Sepolia and Render.

> This document owns `ADR-`, `API-` and `TH-` IDs. Requirements are linked by their PRD IDs, never restated.

---

## 1. Architecture Overview

### 1.1 System context

```mermaid
flowchart LR
    S([Supplier]) & B([Buyer]) & F([Financier]) & A([Admin]) -->|browser + MetaMask| IC[InvoiceChain]
    IC -->|JSON-RPC| ETH[(Sepolia testnet)]
    IC -->|verify source| ES[Etherscan]
    AU([Auditor]) -->|read events| ETH
```

### 1.2 Containers

```mermaid
flowchart TB
    subgraph Browser
        UI[Next.js app<br/>wagmi + viem]
        MM[MetaMask]
    end
    subgraph Render
        WEB[invoicechain-web<br/>Next.js server]
        API[invoicechain-api<br/>FastAPI]
        IDX[Indexer task<br/>inside API process]
        DB[(Render Postgres)]
    end
    subgraph Sepolia
        PR[ParticipantRegistry]
        IR[InvoiceRegistry ERC-721]
        FP[FinancingPool]
        T[MockStablecoin tSGD]
    end
    WEB --> UI
    UI -- REST + JWT --> API
    UI -- sign tx --> MM -- send tx --> FP & IR & PR & T
    UI -- read calls --> IR & FP
    API --> DB
    IDX -- eth_getLogs --> PR & IR & FP
    IDX --> DB
    FP --> IR --> PR
    FP --> PR
    FP --> T
```

Writes to the chain always come from the user's MetaMask. The backend only reads the chain (indexer) and
holds off-chain data (profiles, PDFs, projections, metrics).

### 1.3 Technology stack

| Layer | Choice | Version | Why |
|---|---|---|---|
| Contracts | Solidity | 0.8.28 | Custom errors, checked arithmetic |
| Contract libraries | OpenZeppelin Contracts | 5.6 | Audited AccessControl, ERC-721, Pausable, ReentrancyGuard, SafeERC20 |
| Contract tooling | Hardhat 3 + viem toolbox | 3.25 | TypeScript tests sharing viem with the frontend, Solidity fuzz tests, coverage, Etherscan verify; runs on Windows without Foundry |
| Network | Sepolia | chain 11155111 | Long-lived public testnet with faucets and Etherscan |
| Backend | Python + FastAPI | 3.12 / 0.12x | Typed request models, OpenAPI docs for free |
| ORM / migrations | SQLAlchemy 2 + Alembic | 2.x | Explicit schema migrations |
| Chain client | web3.py | 7.x | Event decoding with ABIs |
| Auth | SIWE (EIP-4361) + PyJWT | — | Wallet-native login, no passwords |
| Frontend | Next.js App Router + React | 16.5 / 19 | SSR-capable, simple routing |
| Wallet | wagmi + viem | 3.7 / 2.58 | Typed contract calls, MetaMask connector |
| Styling | Tailwind CSS | 4 | Fast, consistent UI |
| Database | PostgreSQL | 17 (local) / Render managed | JSONB for raw events, strong constraints |
| Hosting | Render Blueprint | — | One `render.yaml` for API, web and DB (user decision) |
| CI | GitHub Actions | — | PLANNED (workflow configured, never run as of 2026-12-12): tests, coverage, builds |

### 1.4 Requirement coverage

| Section | Implements |
|---|---|
| §2.2 ParticipantRegistry | FR-02, FR-03, SR-01, SR-10 |
| §2.3 InvoiceRegistry | FR-05–FR-08, SR-04, SR-05, SR-10, M-01, M-02 |
| §2.4 FinancingPool | FR-09–FR-14, SR-02, SR-03, M-03, M-05 |
| §2.5 MockStablecoin | FR-19 |
| §3 Data model and indexer | FR-15, NFR-03, M-07 |
| §4 API | FR-01, FR-04, FR-16–FR-18, SR-08, SR-09 |
| §5 Sequences | FR-01, FR-04/05, FR-11, UR-03 |
| §6 Threat model | SR-01–SR-10 |
| §7 Deployment | NFR-04, NFR-06, NFR-07 |

---

## 2. Smart Contract Design

### 2.1 Contracts and call graph

| Contract | Inherits | Responsibility |
|---|---|---|
| `ParticipantRegistry` | `AccessControl` | KYC'd participants: role, UEN hash, active flag |
| `InvoiceRegistry` | `ERC721`, `AccessControl`, `Pausable` | One token per receivable; uniqueness by `invoiceKey`; lifecycle state; buyer default counts |
| `FinancingPool` | `AccessControl`, `Pausable`, `ReentrancyGuard` | Listing terms, funding, repayment split, default |
| `MockStablecoin` | `ERC20` | tSGD, 2 decimals, faucet (testnet only) |

```mermaid
flowchart LR
    FP[FinancingPool] -- isActive --> PR[ParticipantRegistry]
    FP -- getInvoice / setStatus / transferReceivable / recordDefault --> IR[InvoiceRegistry]
    IR -- isActive / uenHashOf --> PR
    FP -- safeTransferFrom --> T[MockStablecoin]
```

Deployment order: `MockStablecoin` → `ParticipantRegistry` → `InvoiceRegistry(registry)` →
`FinancingPool(invoiceRegistry, participantRegistry, token)` → `InvoiceRegistry.grantRole(POOL_ROLE, pool)`.

Roles: `DEFAULT_ADMIN_ROLE` (deployer; a multisig in production), `KYC_ADMIN_ROLE`, `PAUSER_ROLE`, `POOL_ROLE`
(held only by `FinancingPool`).

### 2.2 ParticipantRegistry

```solidity
enum Role { None, Supplier, Buyer, Financier }
struct Participant { uint8 roles; bool active; bool verified; uint64 joinedAt; bytes32 uenHash; } // roles: bit 1 << Role; uenHash 0 = individual
mapping(address => Participant) private _participants;
mapping(bytes32 uenHash => mapping(Role => bool)) private _uenRoleTaken; // one wallet per UEN per role
```

| Function | Caller | Checks | Effect | Event / errors |
|---|---|---|---|---|
| `verify(address account, bytes32 uenHash)` | `VERIFIER_ROLE` (the backend verifier) | account ≠ 0; a wallet bound to a UEN keeps it | verified, active; binds the UEN (0 = individual; an individual may later bind a company) | `ParticipantVerified(account, uenHash)` · `ZeroAddress`, `UenMismatch` |
| `addRole(Role role)` | the wallet itself | verified and active; supplier/buyer need a UEN; role not held; UEN/role pair free | add the role bit | `ParticipantOnboarded(account, role, uenHash)` · `InvalidRole`, `NotVerified`, `NotActive`, `CompanyRequired`, `RoleAlreadyHeld`, `UenRoleTaken` |
| `setActive(address account, bool active)` | `KYC_ADMIN_ROLE` | verified | flag for every role of the wallet | `ParticipantStatusChanged(account, active)` · `NotOnboarded` |
| `isActive(address, Role) view` | any | — | active and holds the role | — |
| `rolesOf(address) view` | any | — | role bitmask | — |
| `sharesUen(address account, address a, address b) view` | any | — | true when `account` has the UEN of `a` or `b` | — |
| `uenHashOf(address) view` | any | — | — | — |

Participants verify once and choose their roles themselves; admins cannot assign roles, only suspend. The
local and demo verifier checks the UEN format only; a production deployment replaces it with a KYB provider or
Myinfo Business. One wallet may hold supplier, buyer and financier at once, always under one UEN; a company may
also keep one wallet per role. An individual financier has no UEN, so the same-party check cannot match it. Either way the invoice contracts refuse the same UEN on two sides of an invoice (`SameParty`),
so a company cannot confirm or fund its own receivable.

### 2.3 InvoiceRegistry

**Hashing** (ADR-002). Normalisation rules are in [PRD §5 FR-04](prd.md) and implemented in `backend/app/hashing.py`:

```text
uenHash       = keccak256(bytes(normUEN))                          // stored in ParticipantRegistry
invoiceNoHash = keccak256(bytes(normInvoiceNo))                    // supplied by supplier
invoiceKey    = keccak256(abi.encode(KEY_DOMAIN, supplierUenHash, buyerUenHash, invoiceNoHash))
KEY_DOMAIN    = keccak256("INVOICECHAIN_INVOICE_KEY_V1")
docHash       = sha256(pdfBytes)
```

The contract computes `invoiceKey` itself, reading both UEN hashes from `ParticipantRegistry`. The supplier
supplies only the invoice-number hash, so it cannot change its identity to get a new key. Amount and dates are
**not** in the key, so editing them cannot create a "new" invoice.

```solidity
enum Status { None, Registered, Confirmed, Listed, Financed, Repaid, Defaulted, Rejected, Cancelled }
struct Invoice {
    address supplier;  uint64 issueDate;  Status status;     // slot 0
    address buyer;     uint64 dueDate;                       // slot 1
    uint128 amount;                                          // slot 2 (cents)
    bytes32 invoiceKey;                                      // slot 3
    bytes32 docHash;                                         // slot 4
}
mapping(uint256 tokenId => Invoice) private _invoices;
mapping(bytes32 invoiceKey => uint256 tokenId) public activeTokenOf; // 0 = free
mapping(address buyer => uint32) public defaultCount;
uint256 private _nextId = 1;
```

| Function | Caller | Checks | Effect | Event / errors |
|---|---|---|---|---|
| `register(address buyer, bytes32 invoiceNoHash, uint128 amount, uint64 issueDate, uint64 dueDate, bytes32 docHash) returns (uint256)` | active Supplier; not paused | buyer active Buyer; supplier UEN ≠ buyer UEN; amount > 0; issueDate ≤ now < dueDate; key free | mint to supplier; status Registered; `activeTokenOf[key] = id` | `InvoiceRegistered(id, key, supplier, buyer, amount, issueDate, dueDate, docHash)` · `DuplicateInvoice(key, existingId)`, `InvalidTerms`, `NotActive`, `SameParty` |
| `confirm(uint256 id)` | invoice buyer, active | status Registered | Confirmed | `InvoiceConfirmed(id)` · `NotInvoiceBuyer`, `InvalidStatus`, `NotActive` |
| `reject(uint256 id, uint8 reason)` | invoice buyer (active or not, so a bad invoice can always be refused) | status Registered; reason 1 not recognised, 2 wrong amount, 3 wrong dates, 4 other | Rejected; free key | `InvoiceRejected(id, reason)` · `NotInvoiceBuyer`, `InvalidStatus`, `InvalidReason` |
| `cancel(uint256 id)` | invoice supplier, active | status Registered or Confirmed | Cancelled; free key | `InvoiceCancelled(id)` · `NotInvoiceSupplier`, `InvalidStatus`, `NotActive` |
| `setStatus(uint256 id, Status next)` | `POOL_ROLE` | transition allowed by table below | status | `InvoiceStatusChanged(id, prev, next)` |
| `transferReceivable(uint256 id, address to)` | `POOL_ROLE` | status Listed → used inside `fund` | ERC-721 transfer to financier | `Transfer` |
| `recordDefault(uint256 id)` | `POOL_ROLE` | status Financed | Defaulted; `defaultCount[buyer]++` | `InvoiceDefaulted(id, buyer)` |
| `getInvoice(uint256 id) view` | any | — | — | — |
| `isKeyActive(bytes32) view` | any | — | — | — |
| `pause()` / `unpause()` | `PAUSER_ROLE` | — | — | `Paused` / `Unpaused` |

Allowed pool transitions: Confirmed→Listed, Listed→Confirmed, Listed→Financed, Financed→Repaid.
Any other transition reverts `InvalidStatus(id, current)`; an unknown id reverts `InvalidStatus(id, 0)`. A
direct token transfer reverts `TransferRestricted()`.

**Transfers are restricted**: `_update` reverts unless it is a mint or the caller holds `POOL_ROLE`. The token
cannot be traded outside the protocol (secondary trading is a non-goal), and the current owner of a financed
token is always the party entitled to repayment.

**Key release**: rejecting or cancelling frees the key, so a corrected invoice can be registered. This is safe
because those states are only reachable before funding. A key that reached Financed is never freed.

### 2.4 FinancingPool

```solidity
struct Listing { uint16 advanceBps; uint16 feeBps; address financier; uint64 fundedAt; uint128 advance; }
mapping(uint256 tokenId => Listing) public listings;
uint64 public gracePeriod = 7 days;   // admin-settable, any value ≤ 90 days (a demo deployment may use minutes)
```

Economics (flat fee, ADR-004), for face value `F`:

```text
advance          = F * advanceBps / 10_000           (paid financier → supplier at funding)
financierShare   = advance + F * feeBps / 10_000     (paid at repayment)
supplierRemainder = F − financierShare               (≥ 0 because advanceBps + feeBps ≤ 10_000)
```

Rounding is down at each multiplication. The invariant `financierShare + supplierRemainder == F` holds by
construction; fuzz tests check it (TC-C30).

| Function | Caller | Checks | Effect | Event / errors |
|---|---|---|---|---|
| `list(uint256 id, uint16 advanceBps, uint16 feeBps)` | invoice supplier, active; not paused | status Confirmed; now < dueDate; 0 < advanceBps; advanceBps + feeBps ≤ 10_000 | store terms; registry → Listed | `Listed(id, advanceBps, feeBps)` · `NotInvoiceSupplier`, `NotActive`, `InvalidStatus`, `InvoiceOverdue`, `InvalidTerms` |
| `delist(uint256 id)` | invoice supplier, active | status Listed | delete terms; → Confirmed | `Delisted(id)` · `NotInvoiceSupplier`, `NotActive`, `InvalidStatus` |
| `fund(uint256 id)` | active Financier; not paused; `nonReentrant` | status Listed; now < dueDate; financier UEN ≠ supplier and buyer UEN | **effects first**: store financier, advance, fundedAt; registry → Financed, transfer token to financier; **then** `safeTransferFrom(financier → supplier, advance)` | `Funded(id, financier, advance)` · `NotActive`, `InvalidStatus`, `InvoiceOverdue`, `SameParty` |
| `repay(uint256 id)` | anyone; **allowed while paused**; `nonReentrant` | status Financed | registry → Repaid; pull `F` from caller; pay holder `financierShare`, supplier remainder | `Repaid(id, payer, financierShare, supplierRemainder)` · `InvalidStatus` |
| `declareDefault(uint256 id)` | current token holder, active Financier | status Financed; now > dueDate + gracePeriod | registry.recordDefault | `DefaultDeclared(id)` · `NotTokenHolder`, `InvalidStatus`, `GracePeriodNotOver(availableAt)` |
| `setGracePeriod(uint64)` | `DEFAULT_ADMIN_ROLE` | ≤ 90 days | — | `GracePeriodSet(old, new)` · `GracePeriodTooLong(maxPeriod)` |
| `pause()` / `unpause()` | `PAUSER_ROLE` | — | — | `Paused` / `Unpaused` |

### 2.5 MockStablecoin

Already implemented (`contracts/contracts/MockStablecoin.sol`): `decimals() = 2`, `faucet()` mints
1,000,000.00 tSGD once per 24 h per address (`FaucetCooldown(availableAt)`).

### 2.6 On-chain security design

| Concern | Control |
|---|---|
| Access control | OpenZeppelin `AccessControl`; participant role + active check on every user entry point |
| Reentrancy | `nonReentrant` on `fund` / `repay`; state written before token transfers; `SafeERC20` |
| Double financing | `activeTokenOf[invoiceKey]` checked in `register`; key derived on-chain from registry UEN hashes |
| Fake invoices | Funding requires Confirmed, which only the named buyer can set |
| Replay | No off-chain signatures in MVP. FR-20 (P2) would use EIP-712 with nonce + deadline + chainId |
| Pause | Blocks register / list / fund; `repay` intentionally exempt, and `cancel`, `reject`, `delist`, `declareDefault` stay open so nobody is locked into a position |
| Arithmetic | Solidity 0.8 checked math; `uint128` amounts; bps bounded; fuzzed split invariant |
| Time | `block.timestamp` used only at day-level granularity (due dates, 7-day grace); miner drift is irrelevant |
| Upgradability | None (immutable); redeploy and migrate if required (ADR-005) |
| Admin power | Admin can suspend participants and pause, but cannot move funds or edit invoices |

---

## 3. Data Model and Synchronisation

### 3.1 ERD

```mermaid
erDiagram
    participants ||--o{ invoices : "supplies / owes"
    invoices ||--|| invoice_documents : "doc_hash"
    invoices ||--o| listings : "token_id"
    invoices ||--o{ chain_events : "token_id"
    participants {
        text address PK
        text role
        text uen
        text uen_hash
        text name
        bool active
        timestamptz created_at
    }
    invoices {
        numeric token_id PK
        text invoice_key UK
        text supplier FK
        text buyer FK
        text invoice_no
        numeric amount_cents
        date issue_date
        date due_date
        text doc_hash FK
        text status
        timestamptz registered_at
        timestamptz confirmed_at
        timestamptz updated_at
    }
    invoice_documents {
        text doc_hash PK
        bytea pdf
        int size_bytes
        text uploaded_by
        timestamptz uploaded_at
    }
    listings {
        numeric token_id PK
        int advance_bps
        int fee_bps
        text financier
        numeric advance_cents
        timestamptz funded_at
        timestamptz repaid_at
    }
    chain_events {
        text tx_hash PK
        int log_index PK
        bigint block_number
        timestamptz block_time
        text contract
        text name
        numeric token_id
        jsonb args
    }
```

Additional tables: `invoice_drafts(id, invoice_key, doc_hash, fields jsonb, supplier, created_at)` holds
prepared-but-unregistered invoices. `duplicate_attempts(id, invoice_key, supplier, source, at)` feeds M-01.
`auth_nonces(nonce PK, address, expires_at, used_at)` and `indexer_state(id PK, last_block)` support auth and
the indexer.

Indexes: `invoices(supplier, status)`, `invoices(buyer, status)`, `listings(financier)`,
`invoices(status, due_date)` for the marketplace and overdue scans, and `chain_events(token_id, block_number)`
for timelines.

Addresses are stored lowercase hex. Amounts are `numeric` cents (never floats).

The indexer must be able to project anything that happens on chain, including invoices registered by a script
(no uploaded PDF) and participants onboarded without an API profile. So `participants.uen` / `name` are
nullable and `participants.onboarded_at` holds the onboarding block time; `invoices.doc_hash` has no foreign
key to `invoice_documents`; `invoices.invoice_no` is filled from the supplier's draft with the same key, or left
`NULL`; `invoice_drafts` is unique per (supplier, invoice_key); `chain_events.gas_used` holds the receipt gas of
the transaction (M-05); `indexer_state.last_block_time` feeds the lag metric.

### 3.2 Indexer

- Runs as an asyncio background task in the API process. A separate worker would cost a second Render service (ADR-003).
- Every 10 s: `head = latest − CONFIRMATIONS(3)`; fetch logs for the three contracts from
  `last_block + 1` to `min(head, last_block + 2000)`. A local Hardhat node mines only on transactions, so the
  local stack sets `CONFIRMATIONS=0` (`backend/.env.example`).
- Each log is inserted into `chain_events` with `ON CONFLICT (tx_hash, log_index) DO NOTHING`. It is then
  projected into `invoices` / `listings` with upserts keyed by `token_id`. Projection is idempotent, so a crash and
  re-run gives the same state.
- `indexer_state.last_block` is updated in the same DB transaction as the batch.
- Reorgs: processing stops 3 blocks behind head. Deeper reorgs are a documented limitation on Sepolia.
- Lag is measured as `now − block_time(last_block)` and exposed in `/metrics` (NFR-03).
- On an RPC error: exponential backoff up to 60 s; never skip blocks.

### 3.3 Risk score (FR-17)

Start at 100 and apply the rules; grade A ≥ 80, B ≥ 60, C < 60. Each rule that fires is returned with the score.

| Rule | Adjustment |
|---|---|
| Each recorded buyer default | −25 |
| Buyer has no repaid invoice yet | −10 |
| Tenor (due − now) > 90 days | −10 |
| Advance > 90 % | −10 |
| Buyer took > 72 h to confirm | −5 |
| Supplier account younger than 7 days | −5 |

---

## 4. Interface Contracts

Base URL `/api/v1`. JSON throughout; errors use one shape:

```json
{ "error": { "code": "DUPLICATE_INVOICE", "message": "Human-readable text", "details": {} } }
```

| ID | Method + path | Auth | Request | Response | Errors |
|---|---|---|---|---|---|
| API-01 | `POST /auth/nonce` | — | `{address}` | `{nonce, expiresAt}` | 422 |
| API-02 | `POST /auth/verify` | — | `{message, signature}` | `{token, address, roles, role}`; `roles` ordered supplier, buyer, financier, or `["admin"]` / `["none"]`; `role` = `roles[0]` | 401 `INVALID_SIGNATURE`, `NONCE_EXPIRED`, `WRONG_CHAIN` |
| API-03 | `GET /me` | JWT | — | `{address, roles, verified, profile, profiles[]}` | 401 |
| API-04 | — | — | — | removed 2026-12-13: participants verify themselves (API-13) | — |
| API-05 | `GET /participants` | JWT admin | — | list | 403 |
| API-06 | `POST /invoices/prepare` | JWT supplier | multipart: `pdf` (optional), `invoiceNo`, `buyer`, `amountCents`, `issueDate`, `dueDate` | `{draftId, invoiceNoHash, invoiceKey, docHash}`; `docHash` is 32 zero bytes without a PDF | 409 `DUPLICATE_INVOICE`, 422 `INVALID_PDF`, `INVALID_FIELDS` |
| API-07 | `GET /invoices?role=&status=&page=` | JWT | — | paged list; `role` must be one of the caller's roles and is required when it holds several | 403, 422 |
| API-08 | `GET /invoices/{tokenId}` | JWT | — | invoice + listing + risk | 404 |
| API-09 | `GET /invoices/{tokenId}/document` | JWT party | — | `application/pdf` | 403, 404 (`NO_DOCUMENT` when registered without one) |
| API-10 | `GET /invoices/{tokenId}/events` | public | — | timeline | 404 |
| API-11 | `GET /listings?status=open` | JWT financier | — | marketplace with risk grade | — |
| API-12 | `GET /metrics` | public | — | M-01, M-03, M-05, M-07, volume, default rate, indexer lag | — |
| API-13 | `POST /verification` | JWT (any role) | `{kind: company \| individual, name, uen?}` | profile + `txHash` of `verify` (signed by the verifier key, returned when mined) | 409 `UEN_MISMATCH`, 422 `INVALID_FIELDS`, 503 `VERIFIER_UNAVAILABLE`, 502 `VERIFY_FAILED`, 504 `CHAIN_TIMEOUT` |
| API-14 | `POST /auth/refresh` | JWT | — | same as API-02, roles resolved now | 401 |
| API-13 | `GET /health` | public | — | `{status, db, rpc, lastBlock}` | 503 only when the database is down; an RPC failure reports `rpc: "down"` with 200 so a flaky RPC does not restart the service |

SIWE: the message must carry the frontend domain, chain 11155111 and the server nonce. A nonce is single-use
and lives 5 minutes. The JWT carries `sub` = address and `roles`, signed HS256 with `JWT_SECRET`, TTL 60 min.

Roles at sign-in: `["admin"]` when the address holds `KYC_ADMIN_ROLE` on `ParticipantRegistry` (read on chain
at `/auth/verify`; admin never mixes with business roles); otherwise the roles of its active, indexed
`participants` rows (one row per address and role); otherwise `["none"]`, which can use the public pages and
the faucet. A token issued before roles became a list is refused, so the client signs in again. `POST /participants` stores the profile inactive; the indexer activates it
when `ParticipantOnboarded` arrives.

Versioning: breaking changes go to `/api/v2`. The frontend pins its version.

---

## 5. Key Sequences

### 5.1 Sign in (FR-01)

```mermaid
sequenceDiagram
    participant UI
    participant MM as MetaMask
    participant API
    participant DB
    UI->>API: POST /auth/nonce {address}
    API->>DB: insert nonce (5 min)
    API-->>UI: nonce
    UI->>MM: personal_sign(SIWE message)
    MM-->>UI: signature
    UI->>API: POST /auth/verify
    API->>API: verify signature, domain, chain, expiry
    API->>DB: mark nonce used; load participant
    API->>API: KYC_ADMIN_ROLE on chain → admin
    API-->>UI: JWT + roles
```

### 5.2 Prepare and register an invoice (FR-04, FR-05)

```mermaid
sequenceDiagram
    participant UI
    participant API
    participant DB
    participant MM as MetaMask
    participant IR as InvoiceRegistry
    participant PR as ParticipantRegistry
    participant IDX as Indexer
    UI->>API: POST /invoices/prepare (PDF + fields)
    API->>API: validate PDF, normalise, hash
    API->>API: uenHashOf(supplier, buyer) on chain
    API->>API: isKeyActive(key) on chain
    alt duplicate
        API->>DB: insert duplicate_attempts
        API-->>UI: 409 DUPLICATE_INVOICE
    else new
        API->>DB: store PDF + draft
        API-->>UI: invoiceNoHash, invoiceKey, docHash
        UI->>UI: recompute hashes locally, compare
        UI->>MM: register(...)
        MM->>IR: tx
        IR->>PR: isActive / uenHashOf (supplier, buyer)
        IR->>IR: compute key, check activeTokenOf, mint
        IR-->>UI: receipt (tokenId)
        IDX->>IR: getLogs (3 confirmations)
        IDX->>DB: insert event, upsert invoice
        UI->>API: poll GET /invoices/{id} until indexed
    end
```

### 5.3 Fund (FR-11)

```mermaid
sequenceDiagram
    participant UI as Financier UI
    participant MM as MetaMask
    participant T as tSGD
    participant FP as FinancingPool
    participant IR as InvoiceRegistry
    participant PR as ParticipantRegistry
    UI->>MM: approve(FP, advance)
    MM->>T: tx
    UI->>MM: fund(id)
    MM->>FP: tx
    FP->>PR: isActive(financier, Financier)
    FP->>IR: getInvoice(id) → Listed, not overdue
    FP->>FP: store listing.financier, advance
    FP->>IR: setStatus(Financed), transferReceivable(financier)
    FP->>T: safeTransferFrom(financier → supplier, advance)
    FP-->>UI: Funded event
```

---

## 6. Security and Threat Model

| ID | Threat | Asset | Control | Test |
|---|---|---|---|---|
| TH-01 | Supplier finances the same invoice twice with a re-made PDF | Financier funds | Key excludes the PDF; uniqueness on-chain | TC-S02 |
| TH-02 | Supplier changes amount or due date to get a new key | Financier funds | Key excludes terms | TC-S03 |
| TH-03 | Supplier reformats the invoice number | Financier funds | Normalisation rules | TC-S04, TC-A02 |
| TH-04 | Supplier claims a different UEN | Financier funds | UEN hashes read from on-chain registry | TC-C08 |
| TH-05 | Fictitious invoice funded | Financier funds | Fund requires Confirmed by the named buyer | TC-S05 |
| TH-06 | Unauthorised status change or token move | Invoice state | `POOL_ROLE` gate; restricted `_update` | TC-C12, TC-C13 |
| TH-07 | Reentrancy through the token during fund / repay | Pool funds | `nonReentrant`, CEI | TC-C25 (malicious token) |
| TH-08 | Payout rounding drains or locks value | Funds | Split invariant | TC-C30 (fuzz) |
| TH-09 | Admin key compromise | System | Admin cannot move funds; pause only; multisig in production | Review |
| TH-10 | SIWE replay or phishing domain | Sessions | Single-use nonce, domain + chain binding, expiry | TC-A05–A07 |
| TH-11 | Unauthorised PDF access | Commercial data | JWT + party check on document endpoint | TC-A10 |
| TH-12 | Malicious upload | Server | MIME + magic bytes, 5 MB cap, stored as bytes, never executed | TC-A03 |
| TH-13 | Front-running two financiers on one listing | Fairness | First mined wins; second reverts `InvalidStatus` | TC-C22 |

---

## 7. Deployment and DevOps

### 7.1 Environments

| Env | Chain | Frontend | API | DB |
|---|---|---|---|---|
| Local | Hardhat node (31337) | `localhost:3000` | `localhost:8000` | Docker Postgres |
| Cloud | Sepolia (11155111) | `invoicechain-web.onrender.com` | `invoicechain-api.onrender.com` | Render Postgres |

### 7.2 Environment variables

| Name | Used by | Example | Secret |
|---|---|---|---|
| `DATABASE_URL` | API | from Render DB | yes |
| `RPC_URL` | API | `https://sepolia.infura.io/v3/…` | yes (key) |
| `CHAIN_ID` | API | `11155111` | no |
| `CONTRACT_ADDRESSES` | API | JSON map `{"MockStablecoin": "0x…", "ParticipantRegistry": …, "InvoiceRegistry": …, "FinancingPool": …}` | no |
| `START_BLOCK` | API (indexer) | deployment block | no |
| `FRONTEND_ORIGIN` | API (CORS, SIWE domain) | `https://invoicechain-web.onrender.com` | no |
| `JWT_SECRET` | API | generated by Render | yes |
| `VERIFIER_PRIVATE_KEY` | API (signs `verify`) | key of the wallet granted `VERIFIER_ROLE` at deploy (ignition `verifier`) | yes, never committed |
| `NEXT_PUBLIC_API_URL` | web | `https://invoicechain-api.onrender.com` (the client appends `/api/v1`) | no |
| `NEXT_PUBLIC_CHAIN_ID` | web | `11155111` (`31337` locally) | no |
| `NEXT_PUBLIC_CONTRACT_ADDRESSES` | web | same JSON map as `CONTRACT_ADDRESSES` | no |
| `NEXT_PUBLIC_EXPLORER_URL` | web | `https://sepolia.etherscan.io` (empty locally) | no |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | web | public RPC | no (public key only) |
| `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY` | contract deploy (Hardhat keystore) | — | yes, never committed |

Deployed addresses and start block are written to `contracts/deployments/sepolia.json` (committed after the
real deploy). After the ignition deploy, `contracts/scripts/sepolia-handover.ts` grants `DEFAULT_ADMIN_ROLE`,
`KYC_ADMIN_ROLE` and `PAUSER_ROLE` to the operator's own wallet, so the deployer key never enters the UI;
the deployer keeps its roles. The ABIs for the backend (`backend/app/abi/`) and frontend (`frontend/src/lib/abi.ts`) are
generated from the build artifacts by `contracts/scripts/export-abi.ts`; addresses reach both apps through the
environment variables above.

### 7.3 CI/CD

**PLANNED (configured, never run as of 2026-12-12)** — `.github/workflows/ci.yml` holds the contracts,
backend and frontend jobs below, but the repository has no remote yet, so no run exists (`DOC-G05`).
Slither and the deploy/smoke stages are not in the workflow.

| Stage | Trigger | Steps |
|---|---|---|
| contracts | push / PR | `npm ci` → `hardhat build` → `hardhat test --coverage` → Slither (report uploaded as an artifact) |
| backend | push / PR | `uv sync` → `ruff check` → `pytest` (Postgres service container) |
| frontend | push / PR | `npm ci` → `eslint` → `next build` |
| deploy | merge to `main` | Render auto-deploys both services from the Blueprint. Contracts are deployed manually with Hardhat Ignition, and the addresses are committed |
| smoke | after deploy | `GET /health` and the scenario script against Sepolia (manual trigger) |

Render limits: free web services sleep when idle (cold start 30–60 s), and free Postgres expires. Both are
recorded in NFR-04 and in the Test Report environment section.

---

## 8. Architecture Decisions

| ID | Decision | Options considered | Choice | Why | Trade-off accepted |
|---|---|---|---|---|---|
| ADR-001 | Network | Ethereum mainnet; L2 (Base/Arbitrum); permissioned (Besu/Quorum); Sepolia | Sepolia for the prototype; permissioned EVM recommended for production | Free, public and verifiable for assessors; same EVM code runs on a permissioned chain | Public testnet exposes hashes (see ADR-002) |
| ADR-002 | Uniqueness key | Hash of PDF; hash of all fields incl. amount; salted commitment; **identity fields with UENs from the registry** | `keccak(domain, supplierUenHash, buyerUenHash, invoiceNoHash)`, computed on-chain | Robust to PDF edits, term edits, formatting and fake UENs | Deterministic key allows membership tests by someone who already knows the triple |
| ADR-003 | Indexer placement | Separate worker; The Graph; **task inside the API** | Background task in API | One Render service, simpler ops | Indexer pauses when the free instance sleeps; catches up on wake |
| ADR-004 | Fee model | Annualised discount by tenor; **flat fee bps** | Flat | Simple, transparent, easy to verify | Less realistic pricing; documented as a limitation |
| ADR-005 | Upgradability | UUPS proxy; **immutable** | Immutable | Smaller attack surface, simpler audit | Fixes need redeploy + data migration |
| ADR-006 | File storage | S3; IPFS; Supabase; **Postgres `bytea`** | Postgres | All on Render (user decision); PDFs ≤ 5 MB | DB size grows; fine for prototype volume |
| ADR-007 | Contract tooling | Foundry; **Hardhat 3** | Hardhat 3 | Works on Windows without extra installs; viem shared with frontend; supports Solidity fuzz tests | Slower test runs than Foundry |

## 9. Open Technical Questions and Change Log

- ~~Will the demo deployment use a shorter grace period?~~ Answered 2026-12-12: yes — the ignition module
  takes an optional `gracePeriod` parameter; the contract default stays 7 days (PRD §10 Q3).
- **2026-12-12**: Removed the separate `dataHash` from the earlier baseline. The terms (amount, issue and due
  dates) are stored on-chain and confirmed by the buyer directly, so the extra hash added nothing.
- **2026-12-12**: Labelled the CI rows (§1.3, §7.3) as `PLANNED (DOC-G05)`; no design content changed.
- **2026-12-12**: §2 completed for implementation (plan `docs/plans/mvp-delivery.md` R3, R14, R15):
  `issueDate` added to `InvoiceRegistered`, error names filled in every row, reject reasons, active checks,
  `InvoiceRegistry` pause row, grace-period bounds.
- **2026-12-13**: §2.4 `declareDefault` also requires an active Financier; §2.6 lists the calls that stay open
  while paused (both as implemented and pinned by TC-C27, TC-C29).
- **2026-12-13**: §3.1 records the projection rules (nullable profile columns, no PDF foreign key, `gas_used`,
  `last_block_time`); §3.2 the local `CONFIRMATIONS=0`; §5.2 the duplicate check now reads the chain.
- **2026-12-12**: §7.2 lists the contract-address and chain variables; §7.3 notes the workflow file exists but
  has never run (plan R8).
- **2026-12-12**: §4 records how the role is resolved at sign-in and when `/health` returns 503 (plan R6).
- **2026-12-13**: §2.2 one wallet may hold several business roles under one UEN (`rolesOf`, `sharesUen`,
  `UenMismatch`, `RoleAlreadyHeld`; `AlreadyOnboarded` removed); §2.3/§2.4 `register` and `fund` refuse the same
  UEN on two sides (`SameParty`); §4 API-02/03/04/07 and sign-in carry a role list. Replaces the one-wallet-per-role
  rule of §2.2 (user decision, [plan](plans/multi-role.md)).
- **2026-12-13**: API-06 takes the PDF as optional (zero `docHash` without one); API-09 answers 404 `NO_DOCUMENT`
  for such invoices. The contract never checked `docHash`, so it is unchanged.
- **2026-12-13**: §2.2 self-serve roles: `verify` (verifier) and `addRole` (the wallet) replace `onboard`;
  supplier/buyer need a company identity. §4 API-04 removed, API-03 extended, API-13 and API-14 added; §7.2
  `VERIFIER_PRIVATE_KEY` ([plan](plans/self-serve-roles.md)).
- **2026-12-13**: §7.2 records the Sepolia deployment and the admin hand-over to the operator wallet.
- **2026-12-15**: Status → IMPLEMENTED for final project closeout (contracts on Sepolia, web and API deployed on Render).
