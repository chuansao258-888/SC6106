# Self-serve roles with automatic company verification

Status: DONE (2026-12-13)

Participants choose their own roles. A wallet proves its company once through an automatic check; after that
it adds supplier, buyer or financier by signing the transaction itself. The admin can no longer assign roles; it
keeps suspension and the emergency pause.

## 1. Decisions

| Date | Decision | Source |
|---|---|---|
| 2026-12-13 | Roles are chosen by the participant and need no approval. | User: "supplier, buyer, financier 的活动都受制于 admin，他们不能自由成为任何一个角色" |
| 2026-12-13 | The wallet-to-UEN binding is checked once, automatically, by a backend verifier; the demo verifier is simulated (UEN format and uniqueness), a real deployment swaps in a KYB provider or Myinfo Business. | User chose "自动核验一次，角色自由加" over an unchecked self-declared UEN |
| 2026-12-13 | The admin keeps `setActive` (suspend / reactivate) and pause; `onboard` is removed. | Follows from the first decision |
| 2026-12-13 | Kept: one UEN per wallet, one wallet per UEN per role, the same-party guard. | multi-role plan §1 |
| 2026-12-13 | Supplier and buyer need a verified company (UEN); financier needs a verified identity, company or individual. An individual financier has no UEN, so the same-party guard cannot match it (known limitation). | User: "没有公司身份就不能成为某些角色" |

Research behind the design: comparable platforms verify identity automatically and do not have an operator
approve each user (Centrifuge via Shufti Pro, Aria/Kriya background KYB, Singapore Myinfo Business).

## 2. Rules

Contracts

| ID | Rule | Test |
|---|---|---|
| SS-C01 | `VERIFIER_ROLE` holder calls `verify(account, uenHash)`: uenHash ≠ 0 verifies a company and binds the UEN; uenHash = 0 verifies an individual. Marks the wallet verified and active, emits `ParticipantVerified(account, uenHash)`. An individual may later verify a company; a wallet bound to a UEN cannot change it (`UenMismatch`); repeating the same verification is a no-op. | `ParticipantRegistry.ts` |
| SS-C02 | `addRole(role)` is called by the wallet itself: needs a verified, active wallet (`NotVerified` / `NotActive`); Supplier and Buyer need a company UEN (`CompanyRequired`); a role it does not hold (`RoleAlreadyHeld`); for a company, a free UEN+role pair (`UenRoleTaken`); emits `ParticipantOnboarded(account, role, uenHash)`. | `ParticipantRegistry.ts` |
| SS-C03 | `onboard` is removed; `KYC_ADMIN_ROLE` keeps `setActive`; nobody but the wallet can add its roles. | `ParticipantRegistry.ts` (admin cannot add a role) |
| SS-C04 | Deployment grants `VERIFIER_ROLE` to the `verifier` ignition parameter (default: deployer). | `Deploy.ts` |
| SS-C05 | Existing behaviour and gas targets (< 610k lifecycle) unchanged. | full suite, scenarios gas |

Backend

| ID | Rule | Test |
|---|---|---|
| SS-B01 | `POST /verification {kind: "company" | "individual", name, uen?}` for any signed-in wallet: a company needs a valid UEN; a wallet already bound to another UEN → 409 `UEN_MISMATCH`; stores the profile, sends `verify` with the verifier key (uenHash 0 for an individual), returns when mined. | `test_verification.py` |
| SS-B02 | The verifier key comes from `VERIFIER_PRIVATE_KEY` (secret, never logged); without it the endpoint answers 503 `VERIFIER_UNAVAILABLE`. | `test_verification.py` |
| SS-B03 | `GET /me` reports `verified`, the company profile and the roles. | `test_auth.py` |
| SS-B04 | `POST /auth/refresh` reissues the token with the current roles (no new signature), so a new role shows up without signing in again. | `test_auth.py` |
| SS-B05 | Indexer projects `ParticipantVerified` (profile active) and `ParticipantOnboarded` (role row, name and UEN from the profile). `POST /participants` is removed. | `test_indexer.py` |

Frontend

| ID | Rule | Test |
|---|---|---|
| SS-F01 | Account page (`/account`): verify as a company (name, UEN) or an individual (name), then add roles with one wallet transaction each; supplier and buyer are offered only to companies; refresh the session afterwards. | e2e TC-E02 |
| SS-F02 | Signed-in wallets without a role are pointed to `/account` (hero, role gate, menu). | e2e TC-E01 |
| SS-F03 | Admin page: participants list, suspend / reactivate, pause; no onboarding form. | e2e TC-E02 |

End to end and docs

| ID | Rule | Test |
|---|---|---|
| SS-E01 | A fresh wallet verifies and becomes supplier, buyer and financier from the UI with no admin step. | TC-E02 (rewritten), TC-E09 |
| SS-E02 | Admin suspends a participant; its role actions fail; reactivation restores them. | TC-E02 |
| SS-D01 | PRD FR-02/FR-03, Tech Spec §2.2, §4, §7.2 (`VERIFIER_PRIVATE_KEY`), Test Report, README updated. | `check_docs` |

## 3. Phases

| Phase | Scope |
|---|---|
| P1 | Contracts, ignition, tests, ABI export, scenarios |
| P2 | Backend verifier, endpoints, indexer, tests |
| P3 | Frontend account page, admin page, gates |
| P4 | e2e harness and tests, docs, full verification |

## 4. Change Log

- **2026-12-13**: Plan created.
- **2026-12-13**: Merged (`48bbe1d` contracts, `8b7f108` backend, `b24f85d` frontend, `fd5ef88` tests,
  `b4df896`/`07ed251` docs). Contracts 41 passing, coverage 100 %; backend 107 passed with a node; frontend 37;
  e2e 13/13; scenarios 10/10; lifecycle gas 601,946. Known limit: an individual who already holds the financier
  role and later binds a company is not checked against another financier wallet of that company.
