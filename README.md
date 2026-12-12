# InvoiceChain

Status: IN REVIEW (2026-12-12)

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

Open a second terminal. Copy the four addresses from
`contracts/ignition/deployments/chain-31337/deployed_addresses.json` into `CONTRACT_ADDRESSES`
(`backend/.env`) and `NEXT_PUBLIC_CONTRACT_ADDRESSES` (`frontend/.env.local`), and set `START_BLOCK`
to the deployment block. That folder is gitignored — local artifacts never get committed.

```bash
cd backend && cp .env.example .env && uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload          # http://localhost:8000/docs

cd frontend && cp .env.example .env.local && npm ci
npm run dev                                   # http://localhost:3000
```

### Sepolia contracts

Secrets go into the Hardhat keystore (the config reads them with `configVariable`); never put them in
a committed file. From `contracts/`:

```bash
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
npx hardhat keystore set ETHERSCAN_API_KEY

npx hardhat ignition deploy ignition/modules/InvoiceChain.ts --network sepolia \
  --parameters '{"InvoiceChainModule":{"gracePeriod":600}}'
```

`gracePeriod: 600` (seconds) lets a default be declared live in a demo; drop the `--parameters` flag
to keep the 7-day default. Add `--verify` to publish sources to Etherscan. After the deploy succeeds,
write the four addresses and the deployment block to `contracts/deployments/sepolia.json` and commit
it. Do this only after a real deploy.

### Render

Render dashboard → *New → Blueprint* → select this repo (`render.yaml`). The Blueprint creates the API,
the web service and the Postgres DB on free plans; fill the `sync: false` values in the dashboard
(`RPC_URL`, `FRONTEND_ORIGIN`, `CONTRACT_ADDRESSES`, `START_BLOCK`, `NEXT_PUBLIC_API_URL`,
`NEXT_PUBLIC_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_CONTRACT_ADDRESSES`). `DATABASE_URL` and `JWT_SECRET` are
filled automatically. Migrations run at service start (`alembic upgrade head`). Free web services sleep when idle, so the
first request after a pause takes 30–60 s (cold start, NFR-04); the free Postgres expires after 30 days.
