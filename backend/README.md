# Backend

Status: IMPLEMENTED (2026-12-13) — tested locally against Postgres and a Hardhat node.

FastAPI service for InvoiceChain: wallet sign-in (SIWE), invoice preparation
and hashing, the chain indexer and the read API the front end uses. Python
3.12 with [uv](https://docs.astral.sh/uv/), SQLAlchemy 2, Alembic, web3.py.
The API is specified in [Tech Spec §4](../docs/tech-spec.md).

## Layout

| Path | Contents |
|---|---|
| `app/main.py` | App, routers, error handlers; starts the indexer when contract addresses are set. |
| `app/auth.py` | `/auth/nonce`, `/auth/verify`, `/me`; JWT and role dependencies. |
| `app/participants.py` | Admin participant profiles (`/participants`). |
| `app/invoices.py` | Prepare (PDF + hashes + duplicate check), list, detail, document, timeline. |
| `app/listings.py`, `app/risk.py` | Marketplace and the advisory risk score (Tech Spec §3.3). |
| `app/metrics.py`, `app/health.py` | `/metrics` (M-01, M-03, M-05, M-07, volume, defaults, lag) and `/health`. |
| `app/indexer.py` | Reads contract logs in batches and projects them into the tables. |
| `app/chain.py` | Read-only contract calls (roles, UEN hashes, key status). |
| `app/hashing.py` | UEN / invoice-number normalisation and the invoice key (ADR-002). |
| `app/models.py`, `alembic/` | Schema and migrations. |
| `app/abi/` | Generated ABIs (see `contracts/scripts/export-abi.ts`). |
| `tests/` | pytest suites; `test_chain_integration.py` starts its own Hardhat node. |

## Commands

```bash
docker compose up -d db              # from the repository root
uv sync
uv run alembic upgrade head
uv run pytest
uv run ruff check
uv run uvicorn app.main:app --reload   # http://localhost:8000/docs
```

Copy `.env.example` to `.env` for local settings. Against a local Hardhat node
set `CONFIRMATIONS=0`: the node mines only when a transaction arrives, so the
last blocks would otherwise never be indexed.

## Traceability

Endpoints are specified under `API-` IDs in
[`docs/tech-spec.md`](../docs/tech-spec.md); test evidence lives in
[`docs/test-report.md`](../docs/test-report.md) (`TC-A`).
