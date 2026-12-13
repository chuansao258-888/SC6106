# Multi-role participants and the same-party guard

Status: DONE (2026-12-13)

One wallet may hold several business roles (supplier, buyer, financier), and no
invoice may have the same company on two of its sides. Admin stays a separate
operator role.

## 1. Decisions

| Date | Decision | Source |
|---|---|---|
| 2026-12-13 | A wallet can be onboarded as supplier, buyer and financier at once. This replaces Tech Spec §2.2 "a company that is both supplier and buyer uses two wallets". | User: option A ("a") after the trade-off table |
| 2026-12-13 | Admin (`KYC_ADMIN_ROLE`) stays exclusive: a session that holds it reports only `admin`, as today. | User: "除了admin" |
| 2026-12-13 | Same-party guard: supplier, buyer and financier of one invoice must be three different UENs, checked on chain. | Gap found while answering the question: `register` and `fund` compare no UENs today |
| 2026-12-13 | A wallet keeps one UEN for all its roles; one wallet per UEN per role stays. Suspension stays per wallet (all roles). | Orchestrator, smallest change that keeps FR-03 and SR-10 |
| 2026-12-13 | M-05 target raised from < 600k to < 610k gas. The guard adds about 7.8k to `fund` (three UEN reads); the measured lifecycle is 601,902 against 593,217 before (production build, TC-S01 path). | User: "保留完整检查，目标改为 < 610k" |

## 2. Current state

- `ParticipantRegistry` stores one `Role` per address; a second `onboard` reverts `AlreadyOnboarded`.
- `register` checks the caller is an active supplier and the buyer an active buyer, but not that their UENs differ;
  `fund` checks only that the caller is an active financier.
- Backend: `participants` has `address` as primary key and one `role`; the JWT carries one `role`;
  `require_role` compares it.
- Frontend: `session.role` is a single value used by the header tabs, the account menu, `RoleGate`, the
  hero button and the invoice page.

## 3. Rules

Contracts (`contracts/contracts/`)

| ID | Rule | Test |
|---|---|---|
| MR-C01 | `Participant` stores a role set (bitmask over Supplier, Buyer, Financier). `onboard(account, role, uenHash)` adds `role` to the set. | `ParticipantRegistry.ts` "adds a second and third role to one wallet" |
| MR-C02 | Adding a role to an existing wallet requires the same `uenHash`, else `UenMismatch(account)`; adding a role it already holds reverts `RoleAlreadyHeld(account, role)`. `AlreadyOnboarded` is removed. | "rejects a different UEN" / "rejects a repeated role" |
| MR-C03 | `UenRoleTaken` stays: one wallet per UEN per role. | existing test kept |
| MR-C04 | `isActive(account, role)` is true when the wallet is active and holds `role`; `rolesOf(account)` returns the set; `setActive` applies to every role of the wallet. | "isActive per role", "suspend covers every role" |
| MR-C05 | `register` reverts `SameParty()` when supplier and buyer UENs are equal. | `InvoiceRegistry.ts` "same company on both sides" |
| MR-C06 | `fund` reverts `SameParty()` when the financier's UEN equals the supplier's or the buyer's. | `FinancingPool.ts` "financier is a party" |
| MR-C07 | Every existing test keeps passing; per-function NFR-01 caps hold and the lifecycle stays under the revised M-05 target of < 610k (production profile). | `npx hardhat test`, gas table, TC-S01 gas |

Backend (`backend/app/`)

| ID | Rule | Test |
|---|---|---|
| MR-B01 | `participants` primary key becomes `(address, role)`; `uq_participants_uen_role` stays. Migration `0003` keeps existing rows. | migration up/down on the test DB |
| MR-B02 | `POST /participants` accepts another role for an existing address only with the same UEN (else 409 `UEN_MISMATCH`); a repeated (address, role) is 409 `PARTICIPANT_EXISTS`. | `test_participants.py` |
| MR-B03 | `/auth/verify` returns `roles: [...]` (sorted: supplier, buyer, financier) and keeps `role` as the first entry for older clients; `admin` alone when the wallet holds `KYC_ADMIN_ROLE`; `["none"]` when it holds nothing. The JWT carries `roles`. | `test_auth.py` |
| MR-B04 | `require_role(...)` passes when any of the caller's roles is allowed; `?role=` on list endpoints must be one of the caller's roles. | `test_auth.py`, `test_invoices.py` |
| MR-B05 | The indexer inserts one row per `ParticipantOnboarded` (address, role) and applies `ParticipantStatusChanged` to every row of the address. | `test_indexer.py` |
| MR-B06 | API errors map `SameParty`, `UenMismatch`, `RoleAlreadyHeld` like the other custom errors. | `test_errors` / TC-F02 |

Frontend (`frontend/src/`)

| ID | Rule | Test |
|---|---|---|
| MR-F01 | The session holds `roles: Role[]`; a stored session without `roles` is dropped and signed in again. | `tests/session.test.ts` (pure helpers) |
| MR-F02 | Header tabs: a tab is open when the session roles include its role, or the session is admin. | e2e TC-E09 |
| MR-F03 | `RoleGate` admits any held role; the account menu lists every held role and its dashboard. | e2e TC-E09 |
| MR-F04 | Admin page: onboarding an existing address with a new role works; the participants table shows one row per (address, role). | e2e TC-E09 |
| MR-F05 | Error messages for `SameParty`, `UenMismatch`, `RoleAlreadyHeld` in `errors.ts`. | TC-F02 |

End to end

| ID | Rule | Test |
|---|---|---|
| MR-E01 | One wallet onboarded as supplier + buyer + financier sees three open tabs and can register as supplier; confirming its own invoice as buyer is impossible (same UEN). | new TC-E09 |
| MR-E02 | Scenario TC-S09: supplier and buyer wallets with one UEN → `register` reverts `SameParty`; TC-S10: financier sharing the supplier's UEN → `fund` reverts `SameParty`. | `scripts/scenarios.ts` |

## 4. Phases

| Phase | Scope | Files | Verification |
|---|---|---|---|
| P1 | MR-C01–C07, ABI export | `contracts/contracts/*.sol`, `contracts/test/**`, `backend/app/abi/*.json`, `frontend/src/lib/abi.ts` (generated) | `npx hardhat test`, gas with `--build-profile production`, `npm run export-abi` |
| P2 | MR-B01–B06 | `backend/app/**`, `backend/alembic/versions/0003_*`, `backend/tests/**` | `uv run pytest -q`, `uv run ruff check` |
| P3 | MR-F01–F05 | `frontend/src/**`, `frontend/tests/**` | `npm test`, `tsc`, lint, build |
| P4 | MR-E01–E02, docs | `e2e/**`, `contracts/scripts/scenarios.ts`, PRD FR-02, Tech Spec §2.2–2.4 and API-02/03/04, Test Report | full e2e, scenarios, `check_docs` |

P2 and P3 start after P1 (they need the ABI). One executor at a time because of memory.

## 5. Out of scope

Per-role suspension; a role switcher; letting admin hold business roles; Sepolia redeploy (the owner does it).

## 6. Change Log

- **2026-12-13**: Plan created.
- **2026-12-13**: All phases merged on `feat/multi-role` (`34b94a7` contracts, `df2fed3` backend, `a44ea13`
  frontend, `3419ecc` tests). Contracts 46 passing, coverage 100 %; backend 87 passed; frontend 31 passed;
  e2e 13/13; scenarios 10/10; lifecycle gas 601,902 (< 610k). Found and fixed on the way: BUG-10 (token
  set after a page's first query) and BUG-11 (text-only reverts).
