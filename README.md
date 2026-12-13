# InvoiceChain

Status: IMPLEMENTED (2026-12-13) — verified locally end to end; contracts deployed to Sepolia
(`contracts/deployments/sepolia.json`); Render not yet deployed.

Enterprise invoice-finance DApp (SC6106 group project). A shared on-chain registry gives each SME receivable
one canonical identity, so it **cannot be financed twice**. The buyer confirms each invoice from its own wallet,
and financing and repayment settle atomically in smart contracts.

Documentation: [PRD](docs/prd.md) (what and why) · [Tech Spec](docs/tech-spec.md) (how) · [Test Report](docs/test-report.md) (evidence). Index: [`docs/`](docs/README.md).

## Repository layout

| Path | Stack |
|---|---|
| `contracts/` | Solidity 0.8.28, OpenZeppelin 5, Hardhat 3 (viem) |
| `backend/` | Python 3.12, FastAPI, SQLAlchemy, web3.py, managed with `uv` |
| `frontend/` | Next.js (App Router), wagmi, viem, Tailwind |
| `e2e/` | Browser end-to-end suite (headless Chromium, `playwright-core`) |
| `render.yaml` | Render Blueprint: API + web + Postgres |
| `docs/` | Documentation tree (index below) |
| `scripts/` | Repository tooling (`check_docs.py` doc lint) |

## Local development

Prerequisites: Node 22+, Python 3.12 + [uv](https://docs.astral.sh/uv/), Docker, MetaMask.

```bash
# 1. database
docker compose up -d db

# 2. contracts
cd contracts && npm ci && npx hardhat test

# 3. backend  (http://localhost:8000/docs)
cd backend && cp .env.example .env && uv sync && uv run uvicorn app.main:app --reload

# 4. frontend (http://localhost:3000)
cd frontend && cp .env.example .env.local && npm ci && npm run dev
```

## Documentation map

| Document | Owns |
|---|---|
| [`docs/README.md`](docs/README.md) | Index and ID ownership table |
| [`docs/prd.md`](docs/prd.md) | `G-` `M-` `FR-` `NFR-` `SR-` `UR-` |
| [`docs/tech-spec.md`](docs/tech-spec.md) | `ADR-` `API-` `TH-` |
| [`docs/test-report.md`](docs/test-report.md) | `TC-` `BUG-` |
| [`docs/architecture/`](docs/architecture/README.md) | Module contracts; `DOC-G01`–`DOC-G07` |
| [`docs/plans/`](docs/plans/README.md) | Feature plans (temporary) |
| [`docs/archive/`](docs/archive/README.md) | Superseded documents |

Check the tree: `python scripts/check_docs.py` (exits non-zero on any `DOC-G` violation).

## Deployment

These steps have not been run yet: as of 2026-12-12 there is no live Sepolia or Render deployment, and
the deployed-environment rows in the Test Report read `NOT RUN`.

### Local stack

```bash
docker compose up -d db                       # Postgres 17

cd contracts && npm ci
npx hardhat node                              # keep running in its own terminal
npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network localhost
```

Open a second terminal. `npm run local-env` (in `contracts/`, optionally with a chain id) prints the four
env lines for this deployment — `CONTRACT_ADDRESSES`, `START_BLOCK`, `NEXT_PUBLIC_CONTRACT_ADDRESSES`,
`NEXT_PUBLIC_CHAIN_ID` — read from `ignition/deployments/chain-<id>/`. Paste them into `backend/.env` and
`frontend/.env.local`. The deployments folder is gitignored — local artifacts never get committed.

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

### End-to-end tests

`e2e/` drives the built app in headless Chromium with an injected EIP-1193 wallet backed by the
Hardhat node's unlocked accounts. `e2e/stack.mjs` brings up the whole stack on ports 8545 / 8100 /
3100 with its own database, `invoicechain_e2e`. It writes `backend/.env` and `frontend/.env.local`
for that stack, so back up your own copies first.

```bash
docker compose up -d db
cd e2e && npm ci
npx playwright-core install chromium          # or set CHROMIUM_PATH
npm test                                      # starts and stops the stack itself
node stack.mjs up | status | down             # manual control
node seed-demo.mjs                            # demo companies and invoices in every state (after up)
```

The scenario suite (TC-S01–TC-S08) runs against any deployed chain:
`npx hardhat run scripts/scenarios.ts --network localhost` from `contracts/`.

### Sepolia contracts

The live deployment is recorded in `contracts/deployments/sepolia.json` (addresses, start block, roles)
and `contracts/ignition/deployments/chain-11155111/` (the ignition journal). To redeploy, put the
secrets in the Hardhat keystore (`npx hardhat keystore set <NAME>`) or the untracked `contracts/.env`
(load it into the shell); the config reads them with `configVariable`. From `contracts/`:

```bash
npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network sepolia \
  --build-profile production --parameters ignition/parameters/sepolia.json
node scripts/sepolia-handover.ts <adminAddress> <verifierAddress>
```

`ignition/parameters/sepolia.json` sets `gracePeriod: 600` (seconds), so a default can be declared live
in a demo, and gives the verifier role to a separate wallet (the deployer always gets it); that wallet's
key becomes the API's `VERIFIER_PRIVATE_KEY` on Render. The hand-over script funds the verifier with gas
and grants the admin and pauser roles to the operator's MetaMask address, so the throwaway deployer key is
never needed in the UI. Public RPCs lag on the pending nonce: when ignition stops with `HHE10412`, rerun the
same command and it resumes. Add `--verify` (with `ETHERSCAN_API_KEY`) to publish sources to Etherscan.

### Render

Render dashboard → *New → Blueprint* → select this repo (`render.yaml`). The Blueprint creates the API,
the web service and the Postgres DB on free plans; fill the `sync: false` values in the dashboard
(`RPC_URL`, `FRONTEND_ORIGIN`, `CONTRACT_ADDRESSES`, `START_BLOCK`, `NEXT_PUBLIC_API_URL`,
`NEXT_PUBLIC_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_CONTRACT_ADDRESSES`). `DATABASE_URL` and `JWT_SECRET` are
filled automatically. Migrations run at service start (`alembic upgrade head`). Free web services sleep when idle, so the
first request after a pause takes 30–60 s (cold start, NFR-04); the free Postgres expires after 30 days.
