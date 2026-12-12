# MVP Delivery — contracts, backend, frontend, local end-to-end

Status: IN REVIEW (2026-12-13) — C1a, C1b, B1, B2, F1, F2, D1 merged on
`feat/mvp-delivery`; E1 paused mid-run (§12).

## 1. Goal and scope

Deliver every P0 and P1 requirement of the [PRD](../prd.md) (FR-01–FR-19)
as working code: the three protocol contracts, the FastAPI backend with its
indexer, and the seven frontend pages, verified end to end on a local stack
(Hardhat node + Postgres + API + web). Leave the repository ready for the
Sepolia and Render deployment, which the user runs with their own keys.

Non-goals (user ruling 2026-12-12, §10):

- FR-20 (EIP-712 off-chain confirmation, P2).
- Running the Sepolia deployment, Etherscan verification, Render deploy, CI
  runs on GitHub, user testing (TC-U01), interviews, slides and video. The
  repo gets scripts and a runbook for these; their Test Report rows stay
  `NOT RUN`.

## 2. Requirements and rules (links only)

| Area | Authoritative home | IDs this plan implements |
|---|---|---|
| Product behaviour | [PRD §5–§7](../prd.md) | FR-01–FR-19, SR-01–SR-10, UR-01–UR-05, NFR-01, NFR-03–NFR-07 |
| Contracts | [Tech Spec §2](../tech-spec.md) | ADR-002, ADR-004, ADR-005, TH-01–TH-08, TH-13 |
| Data, indexer, API | [Tech Spec §3–§5](../tech-spec.md) | API-01–API-13, ADR-003, ADR-006, TH-10–TH-12 |
| Frontend look | [frontend UI contract](../architecture/frontend-ui.md) | UI-G01–UI-G05 (unchanged) |
| Evidence | [Test Report](../test-report.md) | TC-C, TC-A, TC-E, TC-S, gas §4.1, Slither §5 |

Standard rules cited: `ARC-01`, `ARC-02`, `LOGIC-01`, `LOGIC-03`, `ERR-01`,
`ERR-02`, `SEC-01`, `SIMP-02`, `CONS-02`, `TEST-01`–`TEST-03`, `DOC-01`,
`DOC-07`.

Every test is named by a `TC-` ID in its title. A rule without a `TC-` test
or a test without a requirement is a review finding. New test IDs added by
this plan are listed in §7 and land in the Test Report with the code.

## 3. Current state (2026-12-12, `master` at `fe23718`)

- Contracts: only `MockStablecoin` (+ TC-C01). No ignition module.
- Backend: `/health`, `config.py`, `hashing.py` (+ TC-A01, TC-A02). No DB
  models, migrations, auth or indexer.
- Frontend: Genesis shell, `ConnectWallet`, 8 presentational components
  (UI-PORT, DONE). No pages beyond `/`.
- No git remote, no `contracts/.env`, Docker daemon not running.
- Spec gaps found while planning, resolved in §10: grace period for the
  demo (PRD Q3), the stale `dataHash` / `InvalidDueDate` wording in PRD
  FR-04/FR-05, how the backend knows the admin, where duplicate checks read
  from, how ABIs and addresses reach the apps, how M-05 is measured live.

## 4. Architecture Contract

- **Owners.** Chain state: the contracts (authoritative for status, key
  uniqueness, roles, money). Off-chain state: Postgres via the backend
  (profiles, PDFs, drafts, projections, metrics). The indexer is the only
  writer of projected tables (`invoices`, `listings`, `chain_events`,
  `participants.active/role/uen_hash`). Frontend owns no state beyond the
  session token and wagmi cache (`LOGIC-01`).
- **Dependency direction.** `FinancingPool → InvoiceRegistry →
  ParticipantRegistry`; `FinancingPool → ParticipantRegistry, tSGD`.
  Backend: `api routes → services → models/db`; `indexer → chain client →
  models`; routes never call the indexer. Frontend: `app/* pages →
  components/* → lib/*`; `components/ui/*` stay leaf modules (UI-G04).
  Forbidden: backend holding or using a private key (SR-06); frontend
  importing from `contracts/` or `backend/` source; app code containing
  test-only branches.
- **New edges.** `contracts/scripts/export-abi.ts → backend/app/abi/*.json`
  and `frontend/src/lib/abi.ts` (generated, committed, header line naming
  the script). Addresses reach apps only through env (§10 R8).
- **Public surfaces.** Contract ABIs per Tech Spec §2; REST per Tech Spec §4
  (`/api/v1`, one error shape). Schema per Tech Spec §3.1 plus
  `chain_events.gas_used` (R9).
- **Transactions and idempotency.** Indexer batch = one DB transaction
  (events insert `ON CONFLICT DO NOTHING`, projections upsert, `last_block`
  update). Nonce use = single `UPDATE … WHERE used_at IS NULL AND
  expires_at > now()` (TH-10). Contract effects before transfers (SR-02).
- **Failure semantics.** Contract: custom errors only. API: one error shape,
  4xx with a stable `code`. Indexer: RPC error → backoff to 60 s, never skip
  blocks. Frontend: every revert mapped to a plain-English message (UR-02);
  unknown errors shown verbatim, never swallowed (`ERR-02`).
- **Reuse.** OpenZeppelin 5 (`AccessControl`, `ERC721`, `Pausable`,
  `ReentrancyGuard`, `SafeERC20`); `backend/app/hashing.py`; `components/ui/*`;
  wagmi hooks. **Avoid**: proxies, a separate worker service, an ORM
  repository layer, a frontend state library, a second UI kit, mock data in
  app code.
- **Locality.** `contracts/`, `backend/`, `frontend/`, `e2e/` (new),
  `.github/workflows/ci.yml` (new), `render.yaml`, `docker-compose.yml`,
  `docs/`, `scripts/check_docs.py` only if a new docs folder is added.
- **Verification.** Named `TC-` tests per phase; coverage and gas numbers
  from the run; local E2E screenshots and tx hashes; `check_docs.py`.

## 5. Acceptance IDs

| ID | Condition | Requirement | Proof |
|---|---|---|---|
| AC-201 | Three contracts implement Tech Spec §2 tables plus the error set of R15 (functions, checks, events, errors) | FR-02, FR-03, FR-05–FR-14, SR-01–SR-04, SR-10 | TC-C02–TC-C32 pass |
| AC-202 | Contract coverage ≥ 95 % lines, ≥ 85 % branches | NFR-07 | `npx hardhat test --coverage` summary |
| AC-203 | Gas per tx within NFR-01, lifecycle < 600k | NFR-01, M-05 | gas table §4.1 filled from the run |
| AC-204 | Slither run and every High/Medium triaged, or `NOT RUN` with the reason | SR-07 | §5.1/§5.2 rows |
| AC-205 | Ignition module deploys all four contracts, grants `POOL_ROLE`, and runs on a local node; same module targets Sepolia | NFR-06 | local deploy log; runbook |
| AC-206 | SIWE sign-in issues a 60-min JWT with role; nonce single-use, 5-min expiry, domain + chain bound | FR-01, SR-08, TH-10 | TC-A05–TC-A07 |
| AC-207 | Admin APIs gated; participant profile returns `uenHash` | FR-02, API-04/05 | TC-A08, TC-A15 |
| AC-208 | Prepare validates PDF, hashes, rejects active keys with 409 and logs the attempt | FR-04, SR-09, TH-12 | TC-A03, TC-A04, TC-A16 |
| AC-209 | Indexer stores every event once, projects idempotently, processes up to head − 3 | FR-15, NFR-03 | TC-A09, TC-A17; lag read from `/metrics` during E1 |
| AC-210 | List/detail/document/events/listings/metrics APIs per Tech Spec §4, document party-gated | FR-15–FR-18, TH-11 | TC-A10–TC-A13, TC-A18 |
| AC-211 | Frontend hashing matches backend and contract for a fixed vector | FR-04, TH-03, TH-04 | TC-C08, TC-F01 |
| AC-212 | Sign-in, network guard, role routing, faucet on `/` | FR-01, FR-19, UR-01, UR-04 | TC-E01, TC-F04 |
| AC-213 | Supplier, buyer, financier, admin, invoice and metrics pages do every PRD §7 action with tx progress and plain-English errors | FR-02–FR-18, UR-02, UR-03, UR-05, NFR-05 | TC-E02–TC-E08 (local), TC-F02, TC-F03 |
| AC-214 | Scenario script runs TC-S01–TC-S08 against any network and prints M-01/M-02/M-03/M-05/M-07 | G-1, G-2, G-3, G-5, G-7 | local run log; §7.1/§7.2 rows |
| AC-215 | `render.yaml`, `.env.example` files, CI workflow and a deploy runbook let the user deploy without code changes | NFR-04, NFR-06 | review + `check_docs.py`; CI labelled `PLANNED` until it runs |
| AC-216 | PRD, Tech Spec and Test Report updated in the same phase as the code; all IDs traceable | DOC-01, DOC-07 | `check_docs.py` 0 violations; traceability matrix rows |

## 6. Phases

Order: C1a first (contracts compile, ABIs exported — interfaces frozen).
Then C1b, B1 and F1 run in parallel on disjoint trees (`contracts/`,
`backend/`, `frontend/`). B2 follows B1; F2 follows F1 and B2's API shapes
(Tech Spec §4); E1 needs all; D1 runs alongside E1 (different files).
Generated files (`backend/app/abi/*.json`, `frontend/src/lib/abi.ts`) are
written only by `export-abi.ts`, run by the orchestrator at C1a and again if
an ABI changes; no lane edits them by hand.

| Phase | Goal | Allowed | Not allowed | AC / tests |
|---|---|---|---|---|
| C1a | Contracts compile, ABIs out | `ParticipantRegistry.sol`, `InvoiceRegistry.sol`, `FinancingPool.sol` per Tech Spec §2 + R14/R15; ignition module `InvoiceChain.ts`; `scripts/export-abi.ts`; a smoke test deploying the module | proxies, signatures beyond Tech Spec §2 + R14/R15, Sepolia deploy | AC-201 (shape), AC-205; build + smoke |
| C1b | Contract tests and evidence | TS tests `test/*.ts`; Solidity fuzz/invariant tests `test/*.t.sol` (forge-std); test-only `ReentrantToken.sol` under `contracts/contracts/test/`; contract fixes the tests expose; gas + coverage run; Slither via `uvx` | ABI changes without an orchestrator ruling | AC-201–AC-204; TC-C02–TC-C32 |
| B1 | Backend core + auth + participants | SQLAlchemy models + Alembic migration for Tech Spec §3.1 (+R9 column); error shape; `/api/v1` router; API-01–API-05, API-13; chain read helper (`hasRole`, `uenHashOf`, `isActive`, `isKeyActive`) over the exported ABIs (R6) | indexer, prepare, keys of any kind | AC-206, AC-207; TC-A01, TC-A05–TC-A08, TC-A13, TC-A14, TC-A15 |
| F1 | Frontend foundations (after C1a) | `lib/api.ts`, `lib/session.ts` (SIWE via `viem/siwe`), `lib/hashing.ts`, `lib/errors.ts` (revert → message), `lib/format.ts`, `lib/contracts.ts` (addresses from env), `useTx` hook driving `TxDialog`, network guard, role menu in header, faucet on `/`; Node `--test` unit tests | pages beyond `/`, mock data | AC-211, AC-212; TC-F01, TC-F02 |
| B2 | Indexer + read APIs + prepare | indexer task + projection; API-06–API-12; risk score §3.3; metrics; ABIs from C1 | writing to chain | AC-208–AC-210; TC-A03, TC-A04, TC-A09–TC-A12, TC-A16–TC-A18 |
| F2 | Pages | `/supplier`, `/buyer`, `/financier`, `/invoice/[id]`, `/admin`, `/metrics` per PRD §7 and the `docs/diagrams/ui/` baseline; components consumed from `components/ui/` | new UI kit, chart library unless a ruling adds one; browser tests (user ruling: all browser testing happens in E1) | AC-213; `tsc`, lint, build |
| E1 | Local end to end (all Playwright browser tests) | `e2e/` package (pinned `playwright-core`, R10) with an EIP-1193 shim over Hardhat accounts (R11); `contracts/scripts/scenarios.ts` (TC-S01–S08); `scripts/` local-stack README steps; fill Test Report | app code changes other than bug fixes found by the run (each gets a `BUG-` row) | AC-213, AC-214 |
| D1 | Deploy-ready | `.github/workflows/ci.yml`; `render.yaml` env vars; `.env.example` files; runbook section in root `README.md`; Tech Spec §7 updates | running deploys, committing `deployments/sepolia.json` (PK-006) | AC-215, AC-216 |

Each phase also updates the documents in §8 that it owns, in the same
commit series (`DOC-01`).

## 7. Test strategy and new test IDs

- Contracts: Hardhat 3 `node:test` + viem for TC-C02–TC-C29, TC-C32;
  Solidity tests for TC-C30 (fuzz, ≥ 1,000 runs) and TC-C31 (invariant).
- Backend: pytest against Postgres (`docker compose up -d db`, database
  `invoicechain_test`, schema created by Alembic at session start). Chain
  reads are faked at the client boundary in unit tests; TC-A17 runs the
  indexer against a Hardhat node.
- Frontend: Node 24 `node --test` on pure `lib/*.ts` modules (no new test
  runner, `SIMP-02`); `tsc`, `eslint`, `next build`.
- End to end: headless Chromium against the local stack.

New IDs (added to the Test Report by the phase that writes them):

| ID | Case | Phase |
|---|---|---|
| TC-A15 | Participant profile create returns `uenHash`; duplicate UEN+role → 409 | B1 |
| TC-A16 | Prepare: hashes equal `hashing.py`; draft upserted per (supplier, key) | B2 |
| TC-A17 | Indexer on a Hardhat node: register → confirm → list → fund → repay projected; restart resumes from `last_block` | B2 |
| TC-A18 | Risk score: each §3.3 rule fires alone and grades A/B/C at the bounds | B2 |
| TC-F01 | TS hashing equals the shared vector used by TC-A02 and TC-C08 | F1 |
| TC-F02 | Every custom error in the ABIs has a plain-English message (UR-02) | F1 |
| TC-F03 | Each page renders its empty and populated states at 1440 px and 768 px (headless) | E1 |
| TC-F04 | `/`: connect → sign in → role shown in the account menu → faucet tx → cooldown message on the second click | E1 |

TC-A11 and TC-A12 move from planned to implemented in B2 (their rows
already exist).

## 8. Documentation Contract

| Document | Action | Owned IDs | Phase |
|---|---|---|---|
| `docs/plans/mvp-delivery.md` | CREATE | — | plan |
| `docs/plans/README.md` | UPDATE | — | plan, close |
| `docs/prd.md` | UPDATE | — | C1: FR-04 `dataHash` and FR-05 error names aligned to Tech Spec; §10 Q3 answered (R3) |
| `docs/tech-spec.md` | UPDATE | `API-`, `ADR-` unchanged unless a ruling adds one | C1a (§2: R3 grace bounds, R14 event, R15 error set, IR pause row), B1 (§4 + §5.1 auth per R6), B2 (§3.1 `gas_used` R9, §5.2 duplicate check R5/R16, projection sources R14), D1 (§7.2 env names R8, §7.3 status) |
| `docs/test-report.md` | UPDATE AFTER TEST | TC-A15–A18, TC-F01–F03, `BUG-` | every phase, measured rows only |
| `contracts/README.md`, `backend/README.md`, `frontend/README.md`, `README.md` | UPDATE | — | the phase that changes each module; D1 runbook |

## 9. Risks and rollback

- Executor model is a flash model: phases are sliced to one module each and
  every report is checked against raw logs and the code.
- Coverage branch target (85 %) may need extra negative tests; they are
  added, the target is not lowered.
- Docker daemon must be running for backend tests; if it cannot start, B1
  stops and reports `BLOCKED` rather than switching to SQLite (the schema
  uses JSONB, `bytea` and `ON CONFLICT`).
- Headless MetaMask is not possible; the EIP-1193 shim exercises the same
  injected-connector path. Real MetaMask runs belong to the user's deployed
  test (TC-E rows on Sepolia stay `NOT RUN`).
- Rollback: everything is on `feat/mvp-delivery`; phases are separate
  commits.

## 10. Decision log

- **2026-12-12 (user)**: build and verify everything locally; deployment to
  Sepolia/Render waits for the user's keys and accounts (R1).
- **2026-12-12 (user)**: scope P0 + P1 (FR-01–FR-19); FR-20 out; P5 work
  that needs people (SUS study, interviews, slides, video) is the user's
  (R2).
- **R3 (planner)**: grace period defaults to 7 days; `setGracePeriod`
  accepts any value ≤ 90 days, so a demo deployment can set minutes and
  show FR-13 live. Answers PRD §10 Q3 and the Tech Spec §9 question.
- **R4 (planner)**: Tech Spec wins on contract details: no `dataHash`
  (Tech Spec change log), date errors are `InvalidTerms`. PRD FR-04/FR-05
  text is aligned (`CONS-02`).
- **R5 (planner)**: prepare checks duplicates against the chain
  (`isKeyActive`), the authoritative owner, not against projections; a
  draft is upserted per (supplier, key); every 409 writes a
  `duplicate_attempts` row (source `prepare`).
- **R6 (planner)**: the admin is whoever holds `KYC_ADMIN_ROLE` on
  `ParticipantRegistry`, read at `/auth/verify`; other roles come from the
  indexed `participants` row (active only). An unknown address signs in
  with role `none` and sees public pages and the faucet.
- **R7 (planner)**: `InvoiceRegistry` and `FinancingPool` stay separately
  pausable (Tech Spec §2.1); the admin pause switch sends both transactions
  and the banner shows if either is paused.
- **R8 (planner)**: ABIs are exported from build artifacts by
  `contracts/scripts/export-abi.ts`; addresses reach the apps through env
  (`CONTRACT_ADDRESSES` + `START_BLOCK` for the API,
  `NEXT_PUBLIC_CONTRACT_ADDRESSES` + `NEXT_PUBLIC_CHAIN_ID` for the web),
  filled from ignition's deployed-addresses file. Nothing is committed for
  Sepolia until a real deploy (PK-006).
- **R9 (planner)**: the indexer reads each new transaction's receipt once
  and stores `gas_used`, so `/metrics` can report M-05 live.
- **R10 (planner)**: `e2e/` is its own small package with `playwright-core`
  pinned to an exact version — the only way to drive a real browser through
  the flows; app packages gain no test dependency.
- **R11 (planner)**: local E2E injects an EIP-1193 provider that forwards to
  the Hardhat node's unlocked accounts and reports `isMetaMask`; app code
  has no test switch.
- **R12 (planner)**: TC-E and TC-S results from this plan are tagged
  `local`; the Sepolia/Render runs remain `NOT RUN` until the user deploys.
- **R13 (planner)**: Slither runs through `uvx slither-analyzer`; if it
  cannot be installed here, §5.1 records `NOT RUN` with the reason.
- **R14 (plan review F-02)**: `InvoiceRegistered` also carries `issueDate`
  (`InvoiceRegistered(id, key, supplier, buyer, amount, issueDate, dueDate,
  docHash)`), so the indexer projects every on-chain column from events.
  `invoice_no` never goes on chain (SR-05): the projection fills it from the
  supplier's draft with the same key and leaves it `NULL` when there is no
  draft (scripted registrations); the UI then shows `#<tokenId>`.
- **R15 (plan review F-03)**: the full custom-error set, so ABIs, UR-02
  messages and tests agree from C1a on:
  `ParticipantRegistry` — `ZeroAddress()`, `InvalidRole()`,
  `AlreadyOnboarded(account)`, `UenRoleTaken(uenHash, role)`,
  `NotOnboarded(account)`.
  `InvoiceRegistry` — `NotActive(account, role)`, `DuplicateInvoice(key,
  existingId)`, `InvalidTerms()`, `NotInvoiceBuyer(id)`,
  `NotInvoiceSupplier(id)`, `InvalidStatus(id, current)`,
  `InvalidReason(reason)`, `TransferRestricted()`; `pause`/`unpause` by
  `PAUSER_ROLE`, OpenZeppelin `EnforcedPause()` when paused.
  `FinancingPool` — `NotActive(account, role)`, `NotInvoiceSupplier(id)`,
  `InvalidStatus(id, current)`, `InvalidTerms()`, `InvoiceOverdue(id,
  dueDate)` (list or fund at or after the due date), `NotTokenHolder(id)`,
  `GracePeriodNotOver(availableAt)`, `GracePeriodTooLong(maxPeriod)`, plus
  OpenZeppelin `EnforcedPause()` and `SafeERC20` errors.
  Every state-changing user entry point except `repay` and `reject` checks
  the caller's role and active flag (SR-01); `reject` stays open to a
  suspended buyer so a bad invoice can always be refused. Reject reasons:
  1 not recognised, 2 wrong amount, 3 wrong dates, 4 other; anything else
  reverts `InvalidReason`. Unknown token ids revert `InvalidStatus(id, 0)`.
- **R16 (plan review F-04)**: prepare reads `uenHashOf` for supplier and
  buyer on chain (same helper as R6) and returns 422 `INVALID_FIELDS` when
  the buyer is not an active Buyer, so a key is never computed against a
  zero hash.
- **R17 (2026-12-13, B1 review)**: the indexer projects anything on chain,
  including scripted registrations with no PDF and participants without an
  API profile: `participants.uen/name` nullable plus `onboarded_at`, no
  foreign key from `invoices.doc_hash`, `indexer_state.last_block_time`,
  drafts unique per (supplier, key). Local stack runs `CONFIRMATIONS=0`.
- **R18 (2026-12-13, B2 review)**: `/listings` returns the full risk object
  (rules and `limitedHistory`), since the marketplace shows which rules
  fired.
- **R19 (2026-12-13, F2 review)**: dates on chain are UTC days. The frontend
  registers issue = 00:00:00 UTC and due = 23:59:59 UTC of the chosen dates,
  matching the API's validation and the indexer's projection; local midnight
  east of Greenwich would have stored the previous day.
- **R20 (2026-12-13, F2 review)**: `/listings` items use the same invoice
  serializer as `/invoices` (listing nested under `listing`) plus `risk` and
  `tenorDays`, so the frontend has one invoice type.

## 11. Open questions

None blocking. Non-blocking: whether `/metrics` needs a chart library — the
default is plain SVG bars built from `components/ui` tokens; a library would
need its own ruling (F2).

## 12. Progress and handoff (2026-12-13)

| Phase | State | Commit |
|---|---|---|
| C1a | merged | `b54883a` |
| C1b | merged; results in the Test Report | `6133e35` |
| B1 | merged | `70e1ce1` |
| D1 | merged | `084cc68` |
| F1 | merged | `6740c2a` |
| B2 | merged | `ca1a703` |
| F2 | merged (with R19, R20) | `0dde52a` |
| E1 | paused by the user mid-run; work kept on branch `wip/e1` in worktree `../sc6106-wt/e1`, not reviewed | `96b0674` |

E1 state when paused:

- Written: `contracts/scripts/local-env.ts`, `contracts/scripts/scenarios.ts`
  (TC-S01–TC-S08), `e2e/` (stack script, injected wallet, 12 browser tests
  covering TC-E01–TC-E08, TC-F03, TC-F04), README paragraph using
  `local-env`, a `backend/tests/conftest.py` pin so a local `.env` cannot
  change the SIWE domain the tests expect.
- Run so far: the stack starts (chain, API on 8100, web on 3100, indexer
  synced). TC-E01 fails: after sign-in as the admin account the role label
  does not appear in the account menu within 10 s. Cause not yet found; the
  executor had started changing `frontend/src/lib/session.tsx`,
  `ConnectWallet.tsx` and `HeroConnect.tsx` — unreviewed.
- Not run: TC-E02–TC-E08, TC-F03 browser part, TC-F04, the scenario script.
- Lesson recorded for the next run: `node e2e/stack.mjs up` does not exit, so
  it must run on its own and the tests run in the foreground; every browser
  wait and every test carries a timeout.
- Stopped: executor, local stack (ports 3100/8100/8545 free), headless
  Chromium, the Postgres container (`docker compose up -d db` restarts it).

To resume: review `96b0674` (especially the frontend edits), restart the
database, then continue E1 from the TC-E01 failure.

## 13. Change Log

- **2026-12-12**: Plan created on `feat/mvp-delivery`.
- **2026-12-12 (plan review round 1)**: P1 F-01 C1 split into C1a/C1b so
  ABIs exist before F1/B2, generated files single-writer; P1 F-02 R14; P2
  F-03 R15; P2 F-04 R16; P2 F-05 TC-F04 for AC-212; P3 F-06 NFR list and
  AC-201 range; P3 F-07 §5.1/§5.2 doc sync in the Documentation Contract;
  P3 F-08 AC-209 lag proof, 768 px in TC-F03. User ruling the same day: all
  browser testing runs once in E1. Verdict after revision: ACCEPT.
- **2026-12-13**: Phases C1a–F2 and D1 merged (§12); rulings R17–R20 added;
  E1 paused by the user, progress recorded in §12.
