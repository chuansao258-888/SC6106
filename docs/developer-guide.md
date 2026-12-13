# InvoiceChain — Developer Guide

Status: DONE (2026-12-13)

> Purpose: the technical tour moved out of the root README — architecture, contracts, key flows,
> backend, frontend, repository layout, local setup, testing and deployment. Requirements belong to the
> [PRD](prd.md), designs and decisions to the [Tech Spec](tech-spec.md), results to the
> [Test Report](test-report.md); for using the app see the [user manual](user-manual.md).

## Contents

1. [Invoice lifecycle](#1-invoice-lifecycle)
2. [System architecture](#2-system-architecture)
3. [Smart contracts](#3-smart-contracts)
4. [Key flows](#4-key-flows)
5. [Backend and indexer](#5-backend-and-indexer)
6. [Frontend](#6-frontend)
7. [Repository structure](#7-repository-structure)
8. [Running it locally](#8-running-it-locally)
9. [Testing and quality](#9-testing-and-quality)
10. [Deployment](#10-deployment)
11. [Documentation map](#11-documentation-map)

---

## 1. Invoice lifecycle

The invoice is an ERC-721 token whose status changes only through the contracts:

```mermaid
stateDiagram-v2
    [*] --> Registered: register (supplier)
    Registered --> Confirmed: confirm (buyer)
    Registered --> Rejected: reject (buyer)
    Registered --> Cancelled: cancel (supplier)
    Confirmed --> Cancelled: cancel (supplier)
    Confirmed --> Listed: list (supplier)
    Listed --> Confirmed: delist (supplier)
    Listed --> Financed: fund (financier)
    Financed --> Repaid: repay (buyer)
    Financed --> Defaulted: declareDefault (holder, after due + grace)
    Rejected --> [*]
    Cancelled --> [*]
    Repaid --> [*]
    Defaulted --> [*]
```

Rejecting or cancelling frees the invoice key so a corrected invoice can be registered; a key that reached
`Financed` is never freed. The token cannot be transferred by its owner, so whoever holds a financed token is
always the party the repayment goes to.

## 2. System architecture

```mermaid
flowchart TB
    subgraph Browser["User's browser"]
        UI["Next.js app<br/>wagmi + viem"]
        MM["MetaMask"]
    end
    subgraph Render
        WEB["invoicechain-web<br/>Next.js server"]
        API["invoicechain-api<br/>FastAPI"]
        IDX["Indexer task<br/>(inside the API process)"]
        DB[("Postgres")]
    end
    subgraph Sepolia
        PR["ParticipantRegistry"]
        IR["InvoiceRegistry<br/>ERC-721"]
        FP["FinancingPool"]
        T["MockStablecoin<br/>tSGD"]
    end

    WEB -- "serves" --> UI
    UI -- "REST + JWT" --> API
    UI -- "read calls, pre-flight simulation" --> IR & FP & T
    UI -- "ask to sign" --> MM
    MM -- "transactions" --> IR & FP & PR & T
    API -- "verify(wallet, UEN hash)<br/>verifier key" --> PR
    API --> DB
    IDX -- "eth_getLogs" --> PR & IR & FP
    IDX --> DB
```

Who writes what:

| Writer | Writes | Why there |
|---|---|---|
| The user's MetaMask | every business action: add a role, register, confirm, list, fund, repay, default, admin pause | the wallet owner is the only one who can act for that company |
| The API's verifier key | `ParticipantRegistry.verify` after the identity check on `/account` | binds a wallet to a company ID; the only on-chain write the backend makes |
| The indexer | Postgres only | projections of chain events for fast lists, risk scores and metrics |

Off-chain data (company names and IDs, invoice PDFs, drafts, duplicate attempts, metrics) stays in Postgres;
only hashes go on chain. Design rationale is in the [Tech Spec](tech-spec.md) §1 and §8.

## 3. Smart contracts

Solidity 0.8.28 with OpenZeppelin 5, in [`contracts/contracts/`](../contracts/contracts):

| Contract | Role |
|---|---|
| `ParticipantRegistry` | Verified wallets, their company-ID hash, role bits (supplier, buyer, financier) and active flag |
| `InvoiceRegistry` | One ERC-721 per receivable, the uniqueness key, the lifecycle status, buyer default counts; pausable |
| `FinancingPool` | Listing terms, funding, repayment split and default; pausable, reentrancy-guarded |
| `MockStablecoin` | `tSGD` (2 decimals) with a 24-hour faucet for the testnet |

```mermaid
flowchart LR
    FP["FinancingPool"] -- "isActive, sharesUen" --> PR["ParticipantRegistry"]
    FP -- "getInvoice, setStatus,<br/>transferReceivable, recordDefault" --> IR["InvoiceRegistry"]
    IR -- "isActive, uenHashOf" --> PR
    FP -- "safeTransferFrom / safeTransfer" --> T["MockStablecoin"]
```

Only `FinancingPool` holds `POOL_ROLE` on the invoice registry, so statuses after `Confirmed` can only change
through funding, repayment and default. How the duplicate key is built:

```mermaid
flowchart LR
    U1["supplier UEN"] --> H1["keccak256"] --> R1["uenHash<br/>(ParticipantRegistry)"]
    U2["buyer UEN"] --> H2["keccak256"] --> R2["uenHash<br/>(ParticipantRegistry)"]
    N["invoice number<br/>normalised: INV-0007 = inv 7"] --> H3["keccak256"] --> NH["invoiceNoHash<br/>(sent by supplier)"]
    R1 & R2 & NH --> K["invoiceKey =<br/>keccak256(domain, supplierUen, buyerUen, invoiceNo)"]
    K --> C{"key active?"}
    C -- yes --> X["revert DuplicateInvoice"]
    C -- no --> M["mint token"]
```

The contract reads both company hashes itself, so a supplier cannot dodge the check by changing its
identity, and amount or dates are not in the key, so editing them does not make a "new" invoice. The same
company cannot sit on two sides of one invoice (`SameParty`). Contract-level rules and errors:
[Tech Spec](tech-spec.md) §2.

## 4. Key flows

### Sign in with a wallet

```mermaid
sequenceDiagram
    actor U as User
    participant W as Web app
    participant M as MetaMask
    participant A as API
    W->>A: POST /api/v1/auth/nonce (address)
    A-->>W: nonce
    W->>W: build the sign-in message (EIP-4361) with the nonce
    W->>M: personal_sign(message)
    U->>M: Sign
    M-->>W: signature
    W->>A: POST /api/v1/auth/verify (message, signature)
    A->>A: check signature, nonce, domain, chain
    A-->>W: JWT with the wallet's roles
```

The admin role is read from the chain (`KYC_ADMIN_ROLE`); business roles come from the indexed participant
register. `POST /api/v1/auth/refresh` reissues the token after a role is added.

### Verify an identity and add roles

```mermaid
sequenceDiagram
    actor U as User
    participant W as /account
    participant A as API
    participant PR as ParticipantRegistry
    participant M as MetaMask
    U->>W: company name + UEN (or individual)
    W->>A: POST /api/v1/verification
    A->>PR: verify(wallet, uenHash) signed by the verifier key
    PR-->>A: ParticipantVerified
    A-->>W: verified
    U->>W: Add role (supplier / buyer / financier)
    W->>M: addRole(role)
    M->>PR: transaction from the user's wallet
```

### Register an invoice

```mermaid
sequenceDiagram
    actor S as Supplier
    participant W as Web app
    participant A as API
    participant IR as InvoiceRegistry
    participant M as MetaMask
    participant I as Indexer
    S->>W: invoice number, buyer, amount, dates, PDF
    W->>A: POST /api/v1/invoices/prepare
    A->>A: normalise number, hash PDF, compute key
    alt key already active
        A-->>W: 409 duplicate (counted for metrics), no transaction
    else key free
        A-->>W: invoiceNoHash, docHash
        W->>IR: simulate register (read-only)
        alt would revert (same party, paused, ...)
            W-->>S: plain-language error, wallet never opens
        else ok
            W->>M: register(...)
            M->>IR: transaction
            IR-->>W: InvoiceRegistered (token minted)
            I->>IR: eth_getLogs
            I->>A: projection stored
            W-->>S: "Invoice #n is registered" once indexed
        end
    end
```

Every write goes through the same pre-flight: the web app simulates the call first, so a transaction that
would revert is explained on the page instead of costing gas.

### Fund and repay

```mermaid
sequenceDiagram
    actor F as Financier
    actor B as Buyer
    participant FP as FinancingPool
    participant IR as InvoiceRegistry
    participant T as tSGD
    F->>T: approve(FinancingPool, advance)
    F->>FP: fund(id)
    FP->>IR: setStatus(Financed), transferReceivable(financier)
    FP->>T: advance: financier to supplier
    Note over FP,T: one transaction, reverts as a whole
    B->>T: approve(FinancingPool, face value)
    B->>FP: repay(id)
    FP->>IR: setStatus(Repaid)
    FP->>T: face value: buyer to pool
    FP->>T: advance + fee: pool to token holder
    FP->>T: remainder: pool to supplier
```

Repayment stays open while the system is paused, so an admin pause can never push a buyer into default.

## 5. Backend and indexer

Python 3.12, FastAPI, SQLAlchemy and Alembic, web3.py; in [`backend/app/`](../backend/app):

| Module | Responsibility |
|---|---|
| `auth.py` | Sign-in with a wallet (nonce, verify, refresh), JWT, `/me` |
| `verification.py` | Identity check and the verifier's on-chain `verify` |
| `invoices.py` | Prepare (normalise, hash, duplicate check), lists, detail, PDF download, event timeline |
| `listings.py` | Financier marketplace |
| `participants.py` | Participant register for the admin |
| `risk.py` | Advisory buyer risk grade |
| `metrics.py` | Programme metrics (duplicates blocked, time to funding, gas, events, volume, default rate, sync lag) |
| `indexer.py` | Background task: reads contract logs into Postgres |
| `hashing.py` | Invoice-number and company-ID normalisation, the key derivation shared with the contract |
| `chain.py`, `models.py`, `db.py`, `config.py`, `errors.py`, `health.py` | Chain client, tables, sessions, settings, error shape, `/health` |

```mermaid
flowchart LR
    L["Sepolia logs<br/>3 contracts"] -->|"every 10 s,<br/>head - 3 confirmations"| IX["indexer.py"]
    IX --> CE[("chain_events<br/>raw, unique per log")]
    IX --> P[("invoices / listings /<br/>participants projections")]
    IX --> S[("indexer_state<br/>last_block")]
    P --> API["REST endpoints"]
    CE --> API
```

Each batch and its `last_block` commit together, and projections are idempotent upserts, so a restart
resumes without gaps or duplicates. Endpoint contracts: [Tech Spec](tech-spec.md) §4.

## 6. Frontend

Next.js (App Router), wagmi + viem, Tailwind; in [`frontend/src/`](../frontend/src):

| Route | Who | What |
|---|---|---|
| `/` | everyone | Overview, wallet connection, tSGD faucet, registry totals |
| `/account` | signed-in wallet | Verify a company or an individual, add roles |
| `/supplier` | supplier | Register, cancel, list and delist invoices |
| `/buyer` | buyer | Confirm or reject, repay |
| `/financier` | financier | Marketplace with risk grade, fund, portfolio, declare default |
| `/admin` | admin | Participant register, suspend and reactivate, pause and resume |
| `/invoice/[id]` | parties and financier | Detail, status trail, events, PDF |
| `/metrics` | everyone | Programme and registry health |

Supporting code: `hooks/useTx.ts` drives every multi-step write (pre-flight, sign, mined, indexed) behind one
dialog; `lib/` holds the contract ABIs and addresses, API client, hashing, error messages and formatting;
`components/` holds the shared tables, header and UI kit. UI rules: [frontend UI contract](architecture/frontend-ui.md).

## 7. Repository structure

```text
.
├── contracts/                 Solidity contracts (Hardhat 3, viem toolbox)
│   ├── contracts/             ParticipantRegistry, InvoiceRegistry, FinancingPool, MockStablecoin (+ test helpers)
│   ├── test/                  TypeScript unit and system tests
│   ├── ignition/              Deployment module and parameters (Hardhat Ignition)
│   ├── scripts/               scenarios, ABI export, local env, Sepolia hand-over
│   └── deployments/           sepolia.json: live addresses and start block
├── backend/                   FastAPI service and indexer (uv)
│   ├── app/                   modules listed in §6; abi/ holds the exported ABIs
│   ├── alembic/               database migrations
│   └── tests/                 pytest suite
├── frontend/                  Next.js web app
│   ├── src/app/               routes listed in §7
│   ├── src/components/        shared components and UI kit
│   ├── src/hooks/, src/lib/   transaction hook, ABIs, API client, helpers
│   ├── public/fonts/          self-hosted fonts
│   └── tests/                 node --test unit tests
├── e2e/                       browser end-to-end suite and local stack runner
├── docs/                      PRD, Tech Spec, Test Report, acceptance records, plans, archive
├── scripts/check_docs.py      documentation lint
├── .github/workflows/ci.yml   CI: contracts, backend, frontend
├── docker-compose.yml         local Postgres
└── render.yaml                Render Blueprint: API, web, Postgres
```

## 8. Running it locally

Prerequisites: Node 22+, Python 3.12 + [uv](https://docs.astral.sh/uv/), Docker, MetaMask.

```mermaid
flowchart LR
    A["docker compose up -d db"] --> B["npx hardhat node"]
    B --> C["ignition deploy<br/>--network localhost"]
    C --> D["npm run local-env<br/>env lines for backend and frontend"]
    D --> E["backend: alembic upgrade,<br/>uvicorn :8000"]
    D --> F["frontend: npm run dev :3000"]
```

```bash
docker compose up -d db                       # Postgres 17

cd contracts && npm ci
npx hardhat node                              # keep running in its own terminal
npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network localhost
```

In a second terminal, `npm run local-env` (in `contracts/`, optionally with a chain id) prints the four env
lines for this deployment — `CONTRACT_ADDRESSES`, `START_BLOCK`, `NEXT_PUBLIC_CONTRACT_ADDRESSES`,
`NEXT_PUBLIC_CHAIN_ID` — read from `ignition/deployments/chain-<id>/`. Paste them into `backend/.env` and
`frontend/.env.local`. The deployments folder is gitignored, so local artifacts never get committed.

Participants verify themselves on `/account`; the API signs that on-chain check with `VERIFIER_PRIVATE_KEY`.
Locally the deployer holds the verifier role, so put account #0's key from the `npx hardhat node` output into
`backend/.env` with an editor (it is a public Hardhat test key; never use a real key here).

```bash
cd backend && cp .env.example .env && uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload          # http://localhost:8000/docs

cd frontend && cp .env.example .env.local && npm ci
npm run dev                                   # http://localhost:3000
```

## 9. Testing and quality

| Layer | Command | What it covers |
|---|---|---|
| Contracts | `cd contracts && npx hardhat test` (add `--coverage`) | unit, integration, fuzz and invariant tests; gas with `--gas-stats` |
| Scenarios | `npx hardhat run scripts/scenarios.ts --network localhost` | scripted happy path, duplicate attempts, unconfirmed funding, default, pause, same party |
| Backend | `cd backend && uv run pytest` (with a Hardhat node running) | auth, hashing, verification, indexer, risk, metrics, API shape |
| Frontend | `cd frontend && npm test && npm run lint && npm run build` | hashing parity, error messages, role logic, pre-flight, formatting |
| End to end | `cd e2e && npm test` | the built app in headless Chromium with an injected wallet, every role |
| Docs | `python scripts/check_docs.py` | documentation rules `DOC-G01`–`DOC-G07` |

CI runs the contract, backend and frontend jobs on every push. Results, gas, static analysis and defects are
in the [Test Report](test-report.md); the real-wallet passes are in
[acceptance-wallet-run.md](acceptance-wallet-run.md) (local) and
[acceptance-sepolia-run.md](acceptance-sepolia-run.md) (deployed).

The end-to-end suite brings up its own stack on ports 8545 / 8100 / 3100 with a separate database,
`invoicechain_e2e`. It writes `backend/.env` and `frontend/.env.local` for that stack, so back up your own
copies first.

```bash
docker compose up -d db
cd e2e && npm ci
npx playwright-core install chromium          # or set CHROMIUM_PATH
npm test                                      # starts and stops the stack itself
node stack.mjs up | status | down             # manual control
node seed-demo.mjs                            # demo companies and invoices in every state (after up)
```

## 10. Deployment

```mermaid
flowchart LR
    subgraph Contracts
        D1["ignition deploy<br/>--network sepolia"] --> D2["sepolia-handover.ts<br/>admin + verifier roles"]
        D2 --> D3["deployments/sepolia.json"]
    end
    subgraph Render["Render Blueprint (render.yaml)"]
        R1["invoicechain-db"] --> R2["invoicechain-api<br/>migrations at start"]
        R2 --> R3["invoicechain-web"]
    end
    D3 -- "addresses, start block" --> R2
    D3 -- "addresses" --> R3
```

### Sepolia contracts

The live deployment is recorded in `contracts/deployments/sepolia.json` (addresses, start block, roles) and
`contracts/ignition/deployments/chain-11155111/` (the ignition journal). To redeploy, put the secrets in the
Hardhat keystore (`npx hardhat keystore set <NAME>`) or the untracked `contracts/.env` (load it into the
shell); the config reads them with `configVariable`. From `contracts/`:

```bash
npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network sepolia \
  --build-profile production --parameters ignition/parameters/sepolia.json
node scripts/sepolia-handover.ts <adminAddress> <verifierAddress>
```

`ignition/parameters/sepolia.json` sets `gracePeriod: 600` (seconds), so a default can be declared live in a
demo, and gives the verifier role to a separate wallet (the deployer always gets it); that wallet's key becomes
the API's `VERIFIER_PRIVATE_KEY` on Render. The hand-over script funds the verifier with gas and grants the
admin and pauser roles to the operator's MetaMask address, so the throwaway deployer key is never needed in the
UI. Public RPCs lag on the pending nonce: when ignition stops with `HHE10412`, rerun the same command and it
resumes. Add `--verify` (with `ETHERSCAN_API_KEY`) to publish sources to Etherscan.

### Render

Render dashboard → *New → Blueprint* → select this repo (`render.yaml`). The Blueprint creates the API, the
web service and the Postgres database on free plans; fill the `sync: false` values in the dashboard
(`RPC_URL`, `FRONTEND_ORIGIN`, `CONTRACT_ADDRESSES`, `START_BLOCK`, `NEXT_PUBLIC_API_URL`,
`NEXT_PUBLIC_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_CONTRACT_ADDRESSES`) and the verifier key. `DATABASE_URL` and
`JWT_SECRET` are filled automatically. Migrations run at service start (`alembic upgrade head`). Free web
services sleep when idle, so the first request after a pause takes 30–60 s; the free Postgres expires after
30 days.

## 11. Documentation map

| Document | Owns |
|---|---|
| [`docs/README.md`](README.md) | Index and ID ownership table |
| [`docs/prd.md`](prd.md) | Goals, metrics, requirements, pages (`G-` `M-` `FR-` `NFR-` `SR-` `UR-`) |
| [`docs/tech-spec.md`](tech-spec.md) | Architecture, contracts, data model, API, threats, decisions (`ADR-` `API-` `TH-`) |
| [`docs/test-report.md`](test-report.md) | Test cases, results, defects, sign-off (`TC-` `BUG-`) |
| [`docs/user-manual.md`](user-manual.md) | How to use the app, by role |
| [`docs/acceptance-sepolia-run.md`](acceptance-sepolia-run.md) | Deployed acceptance pass with a real wallet |
| [`docs/architecture/`](architecture/README.md) | Module contracts: documentation rules, frontend UI rules |
| [`docs/plans/`](plans/README.md) | Feature plans (temporary) |
| [`docs/archive/`](archive/README.md) | Superseded documents |

Check the tree with `python scripts/check_docs.py`; it exits non-zero on any `DOC-G` violation.

## Change Log

| Date | Change |
|---|---|
| 2026-12-13 | First version: the technical sections of the root README moved here unchanged, with links adjusted, so the README can introduce the product. |
