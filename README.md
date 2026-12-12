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

- **Contracts**: Sepolia testnet. Addresses and verification links will be listed here after deployment.
- **App**: Render Blueprint (`render.yaml`). In Render, choose *New → Blueprint*, select the repo, then fill in the
  `sync: false` variables (RPC URL, frontend origin, API URL).
