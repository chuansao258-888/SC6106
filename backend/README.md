# Backend

Status: IN REVIEW (2026-12-12)

FastAPI service for InvoiceChain: auth (SIWE), invoice hashing, event indexer
and the API the front end consumes. Python 3.12, dependencies managed with
[uv](https://docs.astral.sh/uv/).

## Current state

Only the P0 skeleton exists: `GET /health` and the hashing module. The `API-`
endpoints described in [Tech Spec §4](../docs/tech-spec.md) are specification,
not code — check that document's status before wiring the front end to an
endpoint.

## Layout

| Path | Contents |
|---|---|
| `app/main.py` | FastAPI app and `/health`. |
| `app/hashing.py` | UEN / invoice-number normalisation and the `invoice_key` derivation (ADR-002). |
| `app/config.py` | Settings via `pydantic-settings`. |
| `tests/` | pytest suites (`test_health.py`, `test_hashing.py`). |

## Commands

```bash
uv sync
uv run pytest
uv run ruff check
uv run uvicorn app.main:app --reload   # http://localhost:8000/docs
```

A local Postgres for development comes from the repository root:
`docker compose up -d db`.

## Traceability

Endpoints are specified under `API-` IDs in
[`docs/tech-spec.md`](../docs/tech-spec.md); test evidence lives in
[`docs/test-report.md`](../docs/test-report.md).
