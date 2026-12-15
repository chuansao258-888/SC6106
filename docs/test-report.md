# InvoiceChain — Test and Evaluation Report

Status: IN REVIEW (2026-12-15). Contract, backend, frontend, end-to-end and scenario suites have run
locally (latest at `126d2bb`); a first deployed (Sepolia + Render) end-to-end pass ran on 2026-12-13
([acceptance-sepolia-run.md](acceptance-sepolia-run.md)); the Sepolia scenario run is `NOT RUN`, and user testing is out of scope ([PRD](prd.md) §2.3).

> This document owns `TC-` and `BUG-` IDs. Requirements and metrics come from the [PRD](prd.md); designs and
> threats from the [Tech Spec](tech-spec.md). Results are filled only from real runs, each tagged with commit,
> environment and date.

---

## 1. Overview and Environment

### 1.1 Scope

| In scope | Out of scope |
|---|---|
| Four contracts (unit, integration, fuzz, invariant), static analysis, gas | Mainnet, real fiat or KYC providers |
| Backend API, auth, hashing, indexer | Load beyond prototype volume (> 10k invoices) |
| Frontend P0 flows with MetaMask | Mobile browsers |
| Scenario suite on Sepolia + Render | Formal verification |
| Scenario-based evaluation (the brief's validation route, [PRD](prd.md) §2.3) | User testing (SUS) and interviews ([PRD](prd.md) §2.3) |

### 1.2 Environment

| Item | Value |
|---|---|
| Commit under test | `126d2bb` (local runs); each result names its own commit |
| Local chain | Hardhat 3.25.0 simulated network (EDR), chain 31337 |
| Test network | Sepolia 11155111 · deployed 2026-12-13, start block 12328677 |
| Contract addresses / explorer | [`contracts/deployments/sepolia.json`](../contracts/deployments/sepolia.json) · <https://sepolia.etherscan.io> (sources not verified) |
| Frontend URL | <https://invoicechain-web.onrender.com> |
| API URL | <https://invoicechain-api.onrender.com> |
| Toolchain | solc 0.8.28 · Node 24.13.1 · Python 3.12 (uv) · pytest · Next.js 16.5.1 |
| Static analysis | Slither (see §5.1) |
| Browser | Local: headless Chromium via `playwright-core` 1.66.0, injected EIP-1193 wallet (`e2e/wallet.mjs`). Deployed: the operator's Chrome with MetaMask |

### 1.3 Entry and exit criteria

**Entry**: code for the phase is merged; contracts compile without warnings; the environment table above is filled in.

**Exit (sign-off)** — all must hold:
1. 100 % of P0 test cases pass; P1 failures are documented with a workaround.
2. Contract coverage ≥ 95 % lines and ≥ 85 % branches (NFR-07).
3. No open High or Medium Slither finding without a written verdict.
4. M-01 = 100 % and M-02 = 0 % on Sepolia.
5. No open defect of severity S1/S2.

---

## 2. Summary

| Suite | Cases planned | Run | Passed | Failed | Coverage (line / branch) |
|---|---|---|---|---|---|
| Contracts (TC-C) | 37 | 37 | 37 | 0 | 100 % lines and statements / branch not reported by Hardhat 3 |
| Backend (TC-A) | 29 | 28 (TC-A21 retired) | 28 | 0 | not measured |
| End-to-end (TC-E) | 9 | 9 local; deployed 7 (2 in part) | 9 local; deployed 5 | 0 | — |
| Scenarios (TC-S) | 10 | 10 local, 0 Sepolia | 10 | 0 | — |
| User testing (TC-U) | 0 (out of scope, [PRD](prd.md) §2.3) | — | — | — | — |
| Frontend UI (TC-UI) | 5 | 5 | 5 | 0 | — |
| Frontend logic (TC-F) | 6 | 6 | 6 | 0 | — |

Verdict: every local case passes; on the deployed stack TC-E03–E06, E08 and E09 pass, TC-E01 and TC-E02 ran
in part and TC-E07 is open. Not signed off: exit criterion 4 needs M-02 on Sepolia, and exit criterion 5 waits for
a recorded post-deploy re-check of the BUG-12 (S2) fix on Render. User testing is out of scope ([PRD](prd.md) §2.3).

---

## 3. Unit and Integration Tests — Smart Contracts

Tool: Hardhat 3 node:test + viem (TypeScript) and Solidity tests for fuzz/invariant. Command: `cd contracts && npx hardhat test --coverage`.

| ID | Contract | Case | Req / Threat | Result |
|---|---|---|---|---|
| TC-C01 | MockStablecoin | Faucet mints 1,000,000.00 tSGD; second call within 24 h reverts `FaucetCooldown` | FR-19 | **PASS** (`c85d53c`, local, 2026-12-12) |
| TC-C02 | MockStablecoin | Faucet available again after 24 h (time travel) | FR-19 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C03 | ParticipantRegistry | The verifier verifies a company or an individual; repeating is a no-op; an individual can later bind a company; the wallet then adds its own role; events emitted | FR-02 | **PASS** (`48bbe1d`, local, 2026-12-13) |
| TC-C04 | ParticipantRegistry | Only the verifier can verify; there is no way to add a role for another wallet (no `onboard`; `addRole` acts on the caller) | FR-02, SR-01 | **PASS** (`48bbe1d`, local, 2026-12-13) |
| TC-C05 | ParticipantRegistry | Repeated role (`RoleAlreadyHeld`), a different UEN for a bound wallet (`UenMismatch`), a taken UEN+role pair (`UenRoleTaken`) and an unverified wallet (`NotVerified`) revert | FR-02 | **PASS** (`48bbe1d`, local, 2026-12-13) |
| TC-C06 | ParticipantRegistry | Suspended participant fails `isActive` and cannot add a role | FR-03 | **PASS** (`48bbe1d`, local, 2026-12-13) |
| TC-C07 | InvoiceRegistry | Register mints to supplier with correct stored fields and key | FR-05 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C08 | InvoiceRegistry | Key is computed from registry UEN hashes, and matches `backend/app/hashing.py` for a fixed vector | SR-10, TH-04 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C09 | InvoiceRegistry | Duplicate key reverts `DuplicateInvoice` (different docHash, amount and dates) | FR-05, TH-01, TH-02 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C10 | InvoiceRegistry | Inactive buyer, zero amount, past due date revert | FR-05 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C11 | InvoiceRegistry | Only the named buyer can confirm or reject | FR-06, FR-07 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C12 | InvoiceRegistry | `setStatus` / `recordDefault` without `POOL_ROLE` revert | TH-06 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C13 | InvoiceRegistry | Direct `transferFrom` by the owner reverts (restricted transfers) | TH-06 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C14 | InvoiceRegistry | Cancel / reject frees the key; re-register succeeds | FR-07, FR-08 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C15 | InvoiceRegistry | Cancel after Listed reverts `InvalidStatus` | FR-08 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C16 | InvoiceRegistry | Register reverts while paused | FR-14 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C17 | FinancingPool | List with valid terms; invalid terms (0 advance, sum > 100 %) revert | FR-09 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C18 | FinancingPool | Delist returns to Confirmed | FR-10 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C19 | FinancingPool | Fund transfers advance to supplier and token to financier | FR-11 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C20 | FinancingPool | Fund by non-financier / suspended financier reverts | FR-11, SR-01 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C21 | FinancingPool | Fund after due date reverts | FR-11 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C22 | FinancingPool | Second fund on the same listing reverts | TH-13 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C23 | FinancingPool | Repay splits F into financierShare and supplierRemainder exactly | FR-12 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C24 | FinancingPool | Repay works while paused | FR-12, SR-03 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C25 | FinancingPool | Reentrant malicious token cannot double-pay | TH-07 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C26 | FinancingPool | Default before due + grace reverts; after succeeds; count +1 | FR-13 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C27 | FinancingPool | Only token holder may declare default | FR-13 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C28 | FinancingPool | Grace period setter bounds and access | FR-13 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C29 | FinancingPool | Pause blocks list / fund | FR-14 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C30 | FinancingPool | **Fuzz**: for all F, advanceBps, feeBps within bounds, shares sum to F and none is negative | TH-08 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C31 | System | **Invariant**: a key with a Financed / Repaid / Defaulted token is never free | M-01 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C32 | System | Full lifecycle integration: onboard → register → confirm → list → fund → repay | FR-02–FR-12 | **PASS** (`6133e35`, local, 2026-12-13) |
| TC-C33 | ParticipantRegistry | One wallet adds a second and third role under its UEN; `rolesOf` shows all three; one event per role | FR-02 | **PASS** (`48bbe1d`, local, 2026-12-13) |
| TC-C34 | ParticipantRegistry | `isActive` per role; suspending the wallet stops every role, reactivating restores all | FR-03 | **PASS** (`34b94a7`, local, 2026-12-13) |
| TC-C35 | InvoiceRegistry | `register` with supplier and buyer sharing a UEN reverts `SameParty` | FR-05 | **PASS** (`34b94a7`, local, 2026-12-13) |
| TC-C36 | FinancingPool | `fund` by a financier sharing the supplier's or the buyer's UEN reverts `SameParty` | FR-11 | **PASS** (`34b94a7`, local, 2026-12-13) |
| TC-C37 | ParticipantRegistry | Supplier and buyer need a company identity (`CompanyRequired`); an individual can be a financier; deployment grants `VERIFIER_ROLE` to the deployer and the `verifier` parameter | FR-02 | **PASS** (`48bbe1d`, local, 2026-12-13) |

---

## 4. Performance and Cost

### 4.1 Gas (NFR-01, M-05)

Measured with `npx hardhat test --build-profile production --gas-stats` (optimizer on, 200 runs — the
profile a deployment uses) at `34b94a7` on the local simulated network, 2026-12-13. The averages mix every test
call, so the lifecycle total is taken from one real TC-S01 run with the production build instead (593,217 before
the same-party guard, 601,902 after; the guard reads three UENs in `fund`). USD cost is left for the
Sepolia run, where a real gas price applies. The default profile (optimizer off) gives a lifecycle of 624,616
on averages, above the target; deployments must use the production profile.

| Transaction | Target | Min | Avg | Max | USD @ — gwei, ETH $— (date) |
|---|---|---|---|---|---|
| onboard | — | 57,295 | 93,794 | 94,505 | NOT RUN |
| register | ≤ 250k | 213,410 | 226,301 | 231,410 | NOT RUN |
| confirm | — | 36,257 | 36,257 | 36,257 | NOT RUN |
| list | — | 78,757 | 78,757 | 78,757 | NOT RUN |
| fund | ≤ 200k | 128,922 | 159,867 | 174,322 | NOT RUN |
| repay | ≤ 150k | 93,556 | 102,741 | 125,638 | NOT RUN |
| **Lifecycle total** (TC-S01 path) | < 610k | | 601,946 at `48bbe1d` (PASS, 1.3 % headroom; 601,902 before the verified flag) | | NOT RUN |

### 4.2 Service performance

| Measure | Target | Method | Result |
|---|---|---|---|
| API p95, list endpoints, 1,000 invoices | ≤ 500 ms (NFR-02) | `hey`/`k6` 200 requests against warm Render instance | TBD |
| Indexer lag | ≤ 30 s (NFR-03) | `/metrics` lag sampled every 10 s over 1 h | TBD by this method. Spot readings during the Sepolia pass: 43.6–62.6 s, above target ([record](acceptance-sepolia-run.md) §4) |
| Cold start | ≤ 60 s documented (NFR-04) | First request after 20 min idle, 5 samples | TBD |
| Registration → funds received | < 10 min (M-03) | Block timestamps in TC-S01 | 4 s on the local chain; Sepolia: 7.9 min median over 2 manual invoices, operator-paced ([record](acceptance-sepolia-run.md) §4) |

---

## 5. Security Analysis

### 5.1 Static analysis

| Tool | Version | Command | High | Medium | Low | Info |
|---|---|---|---|---|---|---|
| Slither | `uvx --from slither-analyzer` (latest, 2026-12-13) | `slither .` in `contracts/` | 3 (all in dependencies) | 29 (all in dependencies or test-only files) | 23 | 539 |

In the four protocol contracts: 0 High, 0 Medium, 3 Low (`reentrancy-events`), 10 Informational
(`timestamp`, `pragma`). Run at `6133e35`.

### 5.2 Triage

| Finding | Severity | Verdict (fixed / false positive / accepted) | Reason | Commit |
|---|---|---|---|---|
| `incorrect-exp` in OpenZeppelin `Math.mulDiv` | High | false positive | `^` is the intended XOR in the library's Newton–Raphson step | — |
| `incorrect-shift`, `shadowing-state` in forge-std | High | accepted | test library only, never deployed | — |
| Medium findings (OpenZeppelin `divide-before-multiply`, forge-std internals, `incorrect-equality` / `unused-return` in `*.t.sol`) | Medium | accepted | dependencies or test-only code, never deployed | — |
| `reentrancy-events` in `FinancingPool.list/delist/declareDefault` | Low | accepted | the event follows a call to the immutable registry set at deployment, not an attacker-controlled address | — |
| `timestamp` (due date and grace checks) | Info | accepted | day-level granularity, Tech Spec §2.6 | — |

### 5.3 Manual checklist against the threat model

| Threat | Control verified by | Result |
|---|---|---|
| TH-01 – TH-05 | TC-C08, TC-C09, TC-S02 – TC-S05 | **PASS** (TC-C08, TC-C09 at `6133e35`; TC-S02–S05 local, 2026-12-13) |
| TH-06 | TC-C12, TC-C13 | **PASS** (`6133e35`) |
| TH-07 | TC-C25 | **PASS** (`6133e35`) |
| TH-08 | TC-C30 (1,000 fuzz runs) | **PASS** (`6133e35`) |
| TH-09 | Review: admin cannot move funds or edit invoices | NOT RUN |
| TH-10 – TH-12 | TC-A05 – TC-A10, TC-A03 | **PASS** (`ca1a703`) |
| TH-13 | TC-C22 | **PASS** (`6133e35`) |

---

## 6. API and End-to-End Tests

### 6.1 Backend (pytest)

| ID | Case | Req / Threat | Result |
|---|---|---|---|
| TC-A01 | `/health` reports db, rpc and last block; 503 only when the database is down | API-13 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A02 | Invoice-number variants (`" inv-000123 "`, `INV/123`, `inv_123`, `INV 0123`, `Inv.123`) normalise to `INV123`; same key across UEN case/spacing; different buyer → different key; any PDF byte changes `docHash`; empty number rejected | FR-04, TH-03 | **PASS**: 9 tests (`c85d53c`, local, 2026-12-12) |
| TC-A03 | Non-PDF, fake `%PDF` MIME, > 5 MB rejected 422 | SR-09, TH-12 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A04 | Prepare with an active key → 409 and a `duplicate_attempts` row | FR-04, M-01 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A05 | SIWE happy path returns JWT with role | FR-01 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A06 | Reused / expired nonce rejected | SR-08, TH-10 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A07 | Wrong domain or chain in SIWE message rejected | SR-08, TH-10 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A08 | Admin-only endpoints return 403 for other roles | API-04/05 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A09 | Indexer: replaying the same block range twice gives identical state | FR-15 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A10 | Document endpoint denies non-parties | TH-11 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A11 | Risk score rules fire as specified | FR-17 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A12 | Metrics endpoint values match DB fixtures | FR-18 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A13 | Error body follows the `{error:{code,message,details}}` shape | API | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A14 | Render-style `postgres://` URL is rewritten to the psycopg dialect | NFR-06 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A15 | Participant profile returns `uenHash`; duplicate address or UEN+role → 409 | FR-02, API-04 | **PASS** (`70e1ce1`, local, 2026-12-13) |
| TC-A16 | Prepare returns hashes equal to `hashing.py` (shared vector); one draft per (supplier, key); inactive buyer → 422 | FR-04, SR-10 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A17 | Indexer against a Hardhat node: register → confirm → list → fund → repay projected with receipt gas; a new indexer resumes from `last_block` without duplicates | FR-15, M-05 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A18 | Risk score: each rule alone moves the score by its amount; grades at 80/79/60/59; limited-history flag | FR-17 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A19 | List, detail and marketplace endpoints scope rows by role; role `none` → 403 | FR-16, API-07/11 | **PASS** (`ca1a703`, local, 2026-12-13) |
| TC-A20 | Sign-in returns the role list: business roles in a fixed order, `admin` alone, `none` for nobody; a token without `roles` → 401 | FR-01, API-02 | **PASS** (`df2fed3`, local, 2026-12-13) |
| TC-A21 | `POST /participants` adds a second role with the same UEN | FR-02, API-04 | Retired 2026-12-13: endpoint removed (self-serve roles); PASS at `df2fed3` |
| TC-A22 | A wallet with two roles lists invoices as each; a role it does not hold → 403 | FR-16, API-07 | **PASS** (`df2fed3`, local, 2026-12-13) |
| TC-A23 | Indexer: two `ParticipantOnboarded` for one address → two rows; `ParticipantStatusChanged` updates both | FR-15 | **PASS** (`df2fed3`, local, 2026-12-13) |
| TC-A24 | Migration `0003_multi_role` upgrades, downgrades and upgrades again | — | **PASS** (`df2fed3`, local, 2026-12-13) |
| TC-A25 | `prepare` without a PDF returns a zero `docHash` and stores no document; the document endpoint answers 404 `NO_DOCUMENT` | FR-04, API-06/09 | **PASS** (`3e465f1`, local, 2026-12-13) |
| TC-A26 | `POST /verification`: a company stores its profile and is verified with its UEN hash, an individual with a zero hash; bad UEN 422; another UEN for a bound wallet 409 `UEN_MISMATCH`; repeat is idempotent; no JWT 401 | FR-02, API-13 | **PASS** (`8b7f108`, local, 2026-12-13) |
| TC-A27 | Without `VERIFIER_PRIVATE_KEY` verification answers 503 `VERIFIER_UNAVAILABLE`; the key never appears in logs or responses | SR-06, API-13 | **PASS** (`8b7f108`, local, 2026-12-13) |
| TC-A28 | `/me` reports verification and the profile; `POST /auth/refresh` returns roles added after sign-in; a bad token 401 | FR-01, API-03/14 | **PASS** (`8b7f108`, local, 2026-12-13) |
| TC-A29 | Indexer projects `ParticipantVerified` then two `ParticipantOnboarded` with the profile's name and UEN; migration `0004` up/down/up; against a Hardhat node `verify` then `addRole` index end to end | FR-15 | **PASS** (`8b7f108`, local, 2026-12-13) |

Backend suite: `uv run pytest -q` → `107 passed` with a Hardhat node running (`8b7f108`, local Postgres 17, 2026-12-13; 87 at `df2fed3`).

### 6.2 End-to-end (deployed: Render + Sepolia + MetaMask)

Local run: `npm test` in `e2e/` against a fresh Hardhat node, API and production web build, 600 s grace
period, headless Chromium with the injected wallet. 13 tests (TC-E01–E09, TC-F03 ×3, TC-F04), `13 pass, 0 fail`
at `3419ecc`; before TC-E09 existed, 12 tests passed
207 s, twice in a row on 2026-12-13. Screenshots land in `e2e/artifacts/` (gitignored). The deployed run was
done by hand on 2026-12-13 with the operator's MetaMask against the Render services and the Sepolia contracts;
transactions, balances and screens are in [acceptance-sepolia-run.md](acceptance-sepolia-run.md) (deploy
commit not read from Render; repository `main` was `861ef12`).

| ID | Journey | Evidence to record | Result |
|---|---|---|---|
| TC-E01 | Sign in per role; wrong-network prompt | Screenshot | local **PASS** (`126d2bb`, local, 2026-12-13); deployed PARTIAL (Sepolia, 2026-12-13): admin signed in fresh and opened the console; the other roles reused stored sessions; wrong-network prompt not run (operator decision) |
| TC-E02 | Two companies and one individual verify themselves on `/account` and add their roles (the individual is refused supplier and buyer); the admin suspends and reactivates one | Screenshots, tx hashes | local **PASS** (`fd5ef88`, local, 2026-12-13); deployed PARTIAL (Sepolia, 2026-12-13): two companies and one individual verified and added their roles, the individual was refused supplier and buyer; the 9-digit UEN form was refused (BUG-12); suspend/reactivate not run |
| TC-E03 | Supplier uploads and registers | Tx hash, indexed within lag | local **PASS** (`126d2bb`, local, 2026-12-13); deployed **PASS** (Sepolia, 2026-12-13): `0x4175…9193`, PDF hash on chain, indexed 36 s after the receipt; a re-typed duplicate refused with no transaction |
| TC-E04 | Buyer confirms; supplier lists | Tx hashes | local **PASS** (`126d2bb`, local, 2026-12-13); deployed **PASS** (Sepolia, 2026-12-13): confirm `0x54b9…452b`, list `0xbf78…2d94` |
| TC-E05 | Financier funds; balances change | Tx hash, balances before/after | local **PASS** (`126d2bb`, local, 2026-12-13): supplier +16,605,000 cents; deployed **PASS** (Sepolia, 2026-12-13): `0x7347…db5c`; supplier +4,500,000, financier −4,500,000 cents, pool 0 |
| TC-E06 | Buyer repays; split received | Tx hash, balances | local **PASS** (`126d2bb`, local, 2026-12-13): financier +16,974,000, supplier +1,476,000 cents; deployed **PASS** (Sepolia, 2026-12-13): `0x3365…74c5`; financier +4,600,000, supplier +400,000, buyer −5,000,000 cents |
| TC-E07 | Default after grace (short-grace deployment) | Tx hash | local **PASS** (`126d2bb`, local, 2026-12-13); deployed NOT RUN (needs due date + 600 s; earliest due date is the next day) |
| TC-E08 | Admin pause; register blocked, repay works | Tx hashes | local **PASS** (`126d2bb`, local, 2026-12-13); deployed **PASS** (Sepolia, 2026-12-13): pause both, register reverts `EnforcedPause` (simulated; the page did not block it, BUG-13), repay `0xbc27…2e9e` succeeded while paused, unpause |
| TC-E09 | One wallet verifies its company and adds supplier, buyer and financier on `/account`; three open tabs; an invoice to itself is refused (`SameParty`) | Screenshots | local **PASS** (`fd5ef88`, local, 2026-12-13); deployed **PASS** (Sepolia, 2026-12-13): one wallet held all three roles in three tabs; an invoice to itself reverts `SameParty` (simulated; the page did not block it, BUG-13) |

A manual pass on the same local stack, using the operator's own MetaMask install instead of
the injected EIP-1193 wallet, re-walked the paths of TC-E01 and TC-E03–TC-E06 by hand and
added a refused duplicate and a refused buyer workspace. Its transactions, balances and gas
are recorded in [acceptance-wallet-run.md](acceptance-wallet-run.md).

Deployed gas is not comparable with §4.1: MetaMask routed the deployed transactions through its
smart-account contract, so each receipt includes the wallet's own routing (record §5).

### 6.3 Frontend UI baseline

Rules come from the [frontend UI contract](architecture/frontend-ui.md). Runs
against the production build (`next build` + `next start`), headless Chromium
at 1440×1000.

| ID | Case | Rule | Result |
|---|---|---|---|
| TC-UI01 | Each of the 14 Genesis hexes occurs once in `globals.css`; no `prefers-color-scheme` | UI-G01 | **PASS** (`3025e62`, local, 2026-12-12) |
| TC-UI02 | `grep` for `next/font/google`, `googleapis`, `gstatic` in `frontend/src` and `next.config.ts` is empty | UI-G02 | **PASS** (`3025e62`, local, 2026-12-12) |
| TC-UI03 | Body font resolves to General Sans (400/500/700 loaded); page makes 0 requests outside localhost | UI-G03 | **PASS** (`3025e62`, local, 2026-12-12) |
| TC-UI04 | Header wordmark and connect button centred on the header row (difference 0.00 px, limit 1.5 px); `tsc`, `eslint`, `next build` clean | UI-G04 | **PASS** (`3025e62`, local, 2026-12-12) |
| TC-UI05 | `python scripts/check_docs.py` reports 0 violations with `docs/diagrams/ui/` indexed | UI-G05 | **PASS** (docs as of the commit adding this row, local, 2026-12-12) |

### 6.4 Frontend logic (`node --test`)

| ID | Case | Req | Result |
|---|---|---|---|
| TC-F01 | TypeScript hashing equals the shared vector of TC-A02 / TC-C08, and the five invoice-number variants normalise to `INV123` | FR-04, TH-03 | **PASS** (`0dde52a`, local, 2026-12-13) |
| TC-F02 | Every custom error in the four ABIs has a plain-English message; unknown errors still produce text | UR-02 | **PASS** (`0dde52a`, local, 2026-12-13) |
| TC-F03 | Pages render empty and populated states at 1440 px and 768 px (headless); unit part: term, date and receipt helpers | FR-16, NFR-05 | **PASS**: unit part (`0dde52a`), browser part at 1440 and 768 px, empty and populated (`126d2bb`, local, 2026-12-13) |
| TC-F04 | `/`: connect → sign in → role in the menu → faucet → cooldown on the second click | FR-01, FR-19 | **PASS** (`126d2bb`, local, 2026-12-13) |
| TC-F05 | Role lists: parsing keeps admin alone and orders business roles; which dashboards each role set opens; new error messages, including a revert reported only as text | FR-01, FR-16, UR-02 | **PASS** (`a44ea13`, local, 2026-12-13) |
| TC-F06 | Account page role states for every identity kind and held-role set (held / available / needs a company); identity and role error messages | FR-02, UR-02 | **PASS** (`b24f85d`, local, 2026-12-13) |

Frontend unit suite: `npm test` → 49 passed (`eee087e`, local, 2026-12-13; 37 at `b24f85d`). The BUG-12–BUG-15 fixes add the `LB-` cases of [live-bug-fixes.md](plans/live-bug-fixes.md).

---

## 7. Scenario and Impact Evaluation

### 7.1 Scenarios (scripted, repeatable on Sepolia)

`npx hardhat run scripts/scenarios.ts` in `contracts/`, Hardhat's in-process chain, 600 s grace period. TC-S01–S08
ran twice on 2026-12-13 with identical results; with TC-S09/S10 the suite ran twice more at `3419ecc` (10/10 PASS). The same script runs against a node with `--network localhost`; the Sepolia
run is NOT RUN. The script's default-profile gas for the TC-S01 lifecycle is 619,828; M-05 uses the production
build in §4.1.

| ID | Scenario | Expected | Observed | Result |
|---|---|---|---|---|
| TC-S01 | Happy path end to end | Repaid; every transition has an event | Repaid; 5/5 events; supplier +F − fee, financier +fee, buyer −F | **PASS** |
| TC-S02 | Re-register same invoice with a re-saved PDF | `DuplicateInvoice` | `DuplicateInvoice` | **PASS** |
| TC-S03 | Re-register with amount + 0.01 and a new due date | `DuplicateInvoice` | `DuplicateInvoice` | **PASS** |
| TC-S04 | Re-register with invoice number `inv-0007` vs `INV7` | `DuplicateInvoice` | `DuplicateInvoice`; both numbers hash alike | **PASS** |
| TC-S05 | Fund an invoice the buyer never confirmed | Revert `InvalidStatus` | `InvalidStatus` | **PASS** |
| TC-S06 | Fund by an address that is not a financier | Revert `NotActive` | `NotActive` | **PASS** |
| TC-S07 | Default after due + grace | Defaulted; buyer count +1 | Defaulted; count 0 → 1 | **PASS** |
| TC-S08 | System paused | Register/list/fund revert; repay succeeds | `EnforcedPause` ×3; repay succeeded; unpause resumes | **PASS** |
| TC-S09 | The supplier's wallet also becomes a buyer (same UEN) and registers an invoice to itself | `SameParty` | `SameParty` | **PASS** |
| TC-S10 | The same wallet also becomes a financier (three roles) and funds its own listing | roles = all three; `SameParty` | `0b1110`; `SameParty` | **PASS** |

### 7.2 Metrics (PRD §2.1)

| Metric | Baseline | Target | Measured | Verdict |
|---|---|---|---|---|
| M-01 duplicates rejected | undetectable | 100 % | 3 / 3 rejected (TC-S02–S04); Sepolia: 1 / 1 (TC-E03 deployed) | **PASS** |
| M-02 unconfirmed invoices fundable | — | 0 % | 0 % (TC-S05) | **PASS** |
| M-03 registration → funds | days–weeks (assumed) | < 10 min | 4 s between the register and fund blocks (TC-S01, local chain); Sepolia: 7.9 min median, 2 manual samples | **PASS** (local and Sepolia) |
| M-04 verification contacts | ≥ 1 (assumed) | 0 | not measured | out of scope ([PRD](prd.md) §2.3) |
| M-05 lifecycle gas | — | < 610k | 601,946 (production build, TC-S01 path, §4.1); Sepolia: 2,875,559 reported, not judgeable (smart-account routing, record §5) | **PASS** (local) |
| M-06 SUS | — | ≥ 70 | not measured | out of scope ([PRD](prd.md) §2.3) |
| M-07 transitions with events | — | 100 % | 5 / 5 (TC-S01); Sepolia: 2 / 2 invoices with events | **PASS** |

### 7.3 User testing (TC-U01)

Retired 2026-12-13: user testing is out of scope for this release ([PRD](prd.md) §2.3). The brief's
validation requirement is met by the scenario suite (§7.1) and the recorded acceptance passes
([local](acceptance-wallet-run.md), [deployed](acceptance-sepolia-run.md)). M-06 is therefore not measured.

---

## 8. Traceability Matrix

| Requirement | Design | Tests | Result |
|---|---|---|---|
| FR-01 wallet sign-in | Tech Spec §4 API-01/02, §5.1 | TC-A05–A07, TC-E01 | **PASS** (local) |
| FR-02/03 identity, roles, suspension | §2.2 | TC-C03–C06, TC-C33, TC-C34, TC-C37, TC-A26–A29, TC-F06, TC-E02, TC-E09 | **PASS** (local); Sepolia in part, BUG-12 deployed, re-check not recorded |
| FR-04 prepare | §3, API-06, §5.2 | TC-A02, TC-A03, TC-A04 | **PASS** (local) |
| FR-05 register | §2.3 | TC-C07–C10, TC-C35, TC-S09, TC-E03, TC-E09 | **PASS** (local and Sepolia; BUG-13 deployed, re-check not recorded) |
| FR-06/07 confirm / reject | §2.3 | TC-C11, TC-C14, TC-E04 | **PASS** (local; confirm also Sepolia) |
| FR-08 cancel | §2.3 | TC-C14, TC-C15 | **PASS** (local) |
| FR-09/10 list / delist | §2.4 | TC-C17, TC-C18 | **PASS** (local) |
| FR-11 fund | §2.4, §5.3 | TC-C19–C22, TC-C36, TC-S10, TC-E05 | **PASS** (local and Sepolia) |
| FR-12 repay | §2.4 | TC-C23, TC-C24, TC-E06 | **PASS** (local and Sepolia) |
| FR-13 default | §2.4 | TC-C26–C28, TC-E07 | **PASS** (local) |
| FR-14 pause | §2.4, §2.6 | TC-C16, TC-C29, TC-E08 | **PASS** (local and Sepolia; BUG-13 deployed, re-check not recorded) |
| FR-15 indexer | §3.2 | TC-A09 | **PASS** (local) |
| FR-17 risk | §3.3 | TC-A11 | **PASS** (local) |
| FR-18 metrics | API-12 | TC-A12 | **PASS** (local) |
| FR-19 faucet | §2.5 | TC-C01, TC-C02, TC-F04 | **PASS** (local) |
| SR-10 registry UENs | §2.3, ADR-002 | TC-C08 | **PASS** (local) |
| M-01 / M-02 | §2.3, §2.6 | TC-S02–S05, TC-C31 | **PASS** (local; Sepolia NOT RUN) |

---

## 9. Defects and Known Limitations

### 9.1 Defects

| ID | Severity (S1–S4) | Found in | Description | Status | Fix commit |
|---|---|---|---|---|---|
| BUG-01 | S3 | UI port review | `LedgerStrip` placed a Financed invoice's head node on Listed (progress measured over five statuses, four drawn); inherited from the demo | Fixed | `3025e62` |
| BUG-02 | S1 | TC-E03 | Supplier form compared the due date in unix seconds with `Date.now()` in milliseconds, so every registration was refused as "due date in the past" | Fixed | `f6ae47b` |
| BUG-03 | S2 | TC-E03 | Drafts stored the normalised invoice number as the label; tables showed `E30001` for `E03-0001` | Fixed | `4c3dc6d` |
| BUG-04 | S2 | TC-E04 | After a tx the pages read the index once, before the indexer's next poll, and kept the stale list until a reload | Fixed | `f6ae47b` |
| BUG-05 | S3 | TC-E02 | Admin status badge kept showing Active after a suspend: its on-chain read never refetched | Fixed | `f6ae47b` |
| BUG-06 | S3 | TC-E01 | Faucet card rendered wallet state during hydration (React #418) when the wallet reconnected early | Fixed | `f6ae47b` |
| BUG-07 | S4 | TC-E01 | Session expiry timer fired at once for a JWT TTL beyond 24.8 days (`setTimeout` int32 overflow); the default TTL is 60 min | Fixed | `f6ae47b` |
| BUG-08 | S4 | TC-E06 review | Invoice timeline listed the NFT `Transfer` and generic status-change events next to the lifecycle steps | Fixed | `f6ae47b` |
| BUG-09 | S3 | Manual run | After an account switch two MetaMask connectors were connected (EIP-6963 discovery), so Disconnect left the wallet connected | Fixed | `ee87f08` |
| BUG-10 | S2 | TC-F03 / TC-E02 | After a reload a dashboard's first query could go out before the session token was set (401) | Fixed | `a44ea13` |
| BUG-11 | S3 | TC-E09 | A revert the node reported only as text showed the raw message instead of the plain one | Fixed | `a44ea13` |
| BUG-12 | S2 | TC-E02 (deployed) | `/account` accepts only an 8-digit UEN (`frontend/src/app/account/page.tsx:31`), so a company with a 9-digit UEN such as `201912345K` cannot verify; the page's own example and the backend accept 9 digits | Fixed (deployed; re-check not recorded) | `d614822`, `eee087e` |
| BUG-13 | S3 | TC-E08, TC-E09 (deployed) | Registering an invoice to oneself, or while paused, is not checked before the wallet opens: the transaction reaches MetaMask, and confirming it would send a reverting transaction and spend gas. The contracts refuse both (`SameParty`, `EnforcedPause`) | Fixed (deployed; re-check not recorded) | `d614822`, `eee087e` |
| BUG-14 | S4 | TC-E08 (deployed) | Navigation tooltip reads "Sign in as a admin to open this" | Fixed (deployed; re-check not recorded) | `d614822`, `eee087e` |
| BUG-15 | S3 | BUG-13 fix review | `messageFor` read a decoded revert's name from `data.name`, but viem puts it in `data.errorName`, so real reverts showed "execution reverted" instead of the plain message; found by running the preflight against Sepolia | Fixed (deployed; re-check not recorded) | `eee087e` |

### 9.2 Known limitations (design-level, from PRD §8 and Tech Spec §8)

- Deterministic invoice key allows membership tests by someone who already knows the supplier/buyer/invoice-number triple (ADR-002).
- Supplier–buyer collusion is not technically preventable.
- Reorgs deeper than 3 blocks are not handled by the indexer (§3.2).
- The indexer pauses while the free Render instance sleeps (ADR-003).
- The flat fee does not reflect tenor (ADR-004).

---

## 10. Sign-off

Not signed off. To be completed after P4 against the exit criteria in §1.3, with the commit hash, date and verdict.

## 11. Change Log

- **2026-12-15**: BUG-12–BUG-15 deployment status updated to reflect the completed Render deploy; no measured result cell or Sign-off status was altered because post-deploy re-checks and the Sepolia scenario suite remain unrecorded.

- **2026-12-13**: User testing (TC-U01) retired and M-04/M-06 marked out of scope, following the scope decision in
  PRD §2.3; §1.1 scope, §2 summary and verdict aligned. No measured result changed.

- **2026-12-13**: BUG-12–BUG-14 fixed and BUG-15 found and fixed on `feat/fix-live-bugs` (`d614822`, `eee087e`);
  frontend unit suite 49 passed. Deployed cells unchanged until the fix is deployed and re-run.

- **2026-12-13**: First deployed end-to-end pass (Sepolia + Render, operator's MetaMask), recorded in
  `acceptance-sepolia-run.md`: deployed cells of TC-E01–E09, §1.2 URLs, §4.2 M-03 and spot lag readings,
  M-01/03/05/07 Sepolia values, traceability, BUG-12–BUG-14. Local results unchanged.
- **2026-12-13**: Linked the manual real-MetaMask acceptance record (`acceptance-wallet-run.md`) from the end-to-end results, which stays `NOT RUN` for deployed environments. No result cell was altered.
- **2026-12-12**: Added this Change Log as the final section per `DOC-G07`
  (Sign-off stays directly above). No result cell was altered.
- **2026-12-12**: Added §6.3 Frontend UI baseline (`TC-UI01`–`TC-UI05`, all
  measured at `3025e62`) and `BUG-01`.
- **2026-12-13**: Contract suite (TC-C02–TC-C32), coverage, gas and Slither results from `6133e35`; backend
  suite (TC-A01, TC-A03–TC-A19) from `70e1ce1` / `ca1a703`; TC-A15–TC-A19 added; §6.4 frontend logic
  (TC-F01–TC-F04) added with TC-F01/F02 measured at `0dde52a`.
- **2026-12-13**: Scenario suite TC-S01–S08 and metrics M-01/02/03/05/07 from local runs; local end-to-end
  results (TC-E01–E08) and the browser part of TC-F03 plus TC-F04 at `126d2bb`; BUG-02–BUG-08 found and fixed
  during those runs; traceability matrix updated. Deployed and Sepolia cells stay `NOT RUN`.
- **2026-12-13**: After the UI copy cleanup at `bfe97fa` the local end-to-end suite was re-run: `12 pass, 0 fail`;
  frontend unit suite 26 passed. No result cell changed.
- **2026-12-13**: Multi-role wallets and the same-party guard: TC-C05 reworded, TC-C33–C36, TC-A20–A24, TC-E09,
  TC-F05, TC-S09/S10 added and run; gas re-measured (M-05 target < 610k, user decision); BUG-09–BUG-11.
- **2026-12-13**: Self-serve roles: TC-C03–C06 and TC-C33 reworded for `verify`/`addRole`, TC-C37 and TC-A25–A29,
  TC-F06 added, TC-A21 retired with its endpoint, TC-E02 and TC-E09 rewritten for `/account`; e2e 13/13 and
  scenarios 10/10 at `fd5ef88`; lifecycle gas 601,946.
- **2026-12-13**: §1.2 environment records the Sepolia contract deployment; deployed-run cells stay `NOT RUN`.
