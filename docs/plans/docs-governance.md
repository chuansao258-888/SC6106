# DOCS — Documentation governance (Full-mode conformance)

Status: DONE (2026-12-12) — accepted by cross review round 1
(`ACCEPT_WITH_NOTES`); phases D0–D3 in `8889430`…HEAD.

## 1. Goal and scope

Bring the whole documentation tree into demonstrable conformance with
`ENGINEERING_STANDARDS.md` `DOC-01`–`DOC-07`, and make conformance mechanically
checkable so it survives later feature work. Treat the docs system itself as a
deliverable: it is acceptance-judged (course grading), so evidence a reviewer
can re-run is part of the goal.

Current findings (verified 2026-12-12 on branch `feat/docs-governance`):

- `docs/prd.md` (322 lines), `docs/tech-spec.md` (525), `docs/test-report.md`
  (279) carry status lines, ID-ownership banners and change logs — compliant
  with `DOC-04`/`DOC-07`; `test-report.md` has no change-log section (`DOC-G07`
  gap).
- `backend/README.md` is empty; `frontend/README.md` is untouched
  create-next-app boilerplate; `contracts/README.md` absent (`DOC-G03` gap).
- `docs/plans/` and `docs/architecture/` did not exist until this plan
  (`DOC-G04` gap).
- `docs/tech-spec.md` §7.3 describes a CI/CD pipeline, but no CI configuration
  exists anywhere in the repo — `DOC-01`/`DOC-G05` drift (planned shown as
  current).
- Root `README.md` "Deployment" already hedges ("will be listed here"), matching
  the absent `contracts/deployments/` — honest, no finding.

In scope: the four module READMEs, docs tree layout and indexes, doc-lint
script, status/change-log/label fixes named above, `AGENTS.md` knowledge-ledger
update, governance commit of the pending `.gitignore` change.

Non-goals: writing CI configs, deploying contracts, filling `NOT RUN` Test
Report cells, translating docs to Chinese, changing any PRD requirement or
Tech Spec decision content.

## 2. Rules (links, never restatements)

- Standard rules: `DOC-01`–`DOC-07`, `CONS-02`, `SIMP-02`, `CHANGE-01`
  (`ENGINEERING_STANDARDS.md`).
- Repository doc rules: `DOC-G01`–`DOC-G07`, home =
  [`../architecture/documentation.md`](../architecture/documentation.md).
- Product IDs touched: none restated; milestone table PRD §9 is referenced by
  link only.

## 3. Architecture Contract

- **Capability / owner**: documentation system; state owner = the tracked
  Markdown tree + `scripts/check_docs.py`. No runtime module changes.
- **Dependency direction**: script is stdlib-only Python, run via `uv run`
  from `backend/` or plain `python` — adds no dependency edge to `app/`.
- **Public surfaces**: none change (no API, schema, contract, or UI edits).
- **Transaction/idempotency**: N/A (static files).
- **Semantics**: the lint script exits non-zero on any `DOC-G` violation; legal
  empty = zero violations. It never edits files.
- **Patterns to reuse**: existing doc tables and ID-banner style
  (`docs/README.md`, `docs/prd.md` header). **Abstractions to avoid**: no
  generic docs framework, no config file for the linter, no pre-commit hook, no
  GitHub Actions runner (`SIMP-02` — no current consumer).
- **Change-locality boundary**: `docs/`, `README.md`, `*/README.md`,
  `scripts/check_docs.py`, `AGENTS.md` ledger rows, `.gitignore` (already
  modified). `ENGINEERING_STANDARDS.md` stays local-only per the 2026-12-12
  ruling (user: 「ENGINEERING_STANDARDS.md 也要进ignore」).
- **Cleanup**: replace boilerplate `frontend/README.md` content wholesale; delete
  no tracked document.
- **Verification evidence**: `python scripts/check_docs.py` output,
  `git diff --check`, link spot-check, recorded `path:line`.

## 4. Acceptance IDs

| ID | Condition | Proof |
|---|---|---|
| AC-001 | `docs/architecture/documentation.md` exists, owns `DOC-G01`–`DOC-G07` with one test each; `docs/plans/README.md` indexes this plan | file + index rows |
| AC-002 | `check_docs.py` reports 0 violations across the tracked tree | command output, commit-tagged |
| AC-003 | Root, `contracts/`, `backend/`, `frontend` READMEs are non-placeholder module guides (stack, layout, exact commands, link into `docs/`); the four index READMEs + root README carry status lines (`DOC-G01` ruling) | `DOC-G03` check + reading |
| AC-004 | `docs/test-report.md` gains a new final `## 11. Change Log` section (Sign-off §10 stays directly above it, per `DOC-G07` ruling); no result cell altered | diff |
| AC-005 | `docs/tech-spec.md` §7.3 CI table and §1.3 stack row `CI | GitHub Actions` (tech-spec.md:73) labelled `PLANNED (no CI configured as of <date>)` | diff |
| AC-006 | `AGENTS.md` ledger gains PK-006 (no `contracts/deployments/` in this repo) and PK-007 (doc-lint command) | file rows |
| AC-007 | Governance commit lands `.gitignore`, `docs/README.md`, `docs/architecture/`, `docs/plans/`; `git status` clean afterwards | commit hash + status |

## 5. Phases

| Phase | Goal | Allowed | Not allowed | Deliverables / AC | Verify |
|---|---|---|---|---|---|
| D0 | checkpoint baseline | commit `.gitignore` (governance ruling) on this branch | staging any secret or build dir | part of AC-007 | `git show --stat` |
| D1 | contract home + lint | commit the already-written `docs/architecture/` + `docs/plans/` files; add `scripts/check_docs.py` implementing `DOC-G01`–`G04`, `G07` checks + `G05` context report | adding linter config files, hooks, CI | AC-001 | `python scripts/check_docs.py` (expect: fails on today's gaps — proves teeth) |
| D2 | module guides | write `contracts/README.md`, `backend/README.md`, rewrite `frontend/README.md`, extend root `README.md` with docs-map; add status lines to the four index READMEs + root README | inventing commands not in package manifests; touching code | AC-002 (partial), AC-003 | script + `git diff` review |
| D3 | drift + knowledge close-out | `DOC-G07` entry in test-report; `PLANNED` label in tech-spec §7.3; PK-006/PK-007 rows; final full lint + `git diff --check`; checkpoint commit | restating rules in `AGENTS.md` (link only) | AC-004–AC-007 | script output + commit hash |

Manual check: open every `docs/` link from a browser/IDE once after D3.

## 6. Deferred

- CI implementation itself (tech-spec §7.3 target) — separate P1+ plan.
- Chinese pairing of docs — only if the team asks.
- Auto-running the lint in `hardhat test`/`pytest` — no consumer yet
  (`SIMP-02`).
- Milestone-status refresh of doc headers once P1 code lands.

## 7. Risks and rollback

- Risk: READMEs drift from code again → mitigated by `check_docs.py` being part
  of `TEST-03` step 3 in `AGENTS.md` checks (recorded in PK-007).
- Risk: linter too strict mid-project → it reports `DOC-G` IDs, violations are
  review findings, not silent edits.
- Rollback: documentation-only; revert branch commits, nothing runtime.

## 8. Open questions

None blocking. (Non-blocking: whether the grader wants the lint script wired
into CI later — tracked in Deferred.)

## 9. Decision log

- **2026-12-12 (review round 1)**: Plan Review returned REJECT (P1-1 index
  READMEs lacked a status-line path to satisfy AC-002; P1-2 AC-004 cited the
  wrong section of test-report). Revised in place; rulings folded into
  `../architecture/documentation.md` §Rulings. P2-2–P2-5 also absorbed.
- **2026-12-12 (user)**: 「规范文档」ruled a Large feature plan ("新特性完整
  计划"), not a quick fix pass. This plan is that ruling's deliverable.
- **2026-12-12 (user, prior)**: `ENGINEERING_STANDARDS.md` is local-only
  (gitignored); plan conforms to that ruling. Evidence: `.gitignore:6`.
- **2026-12-12 (cross review round 1)**: `ACCEPT_WITH_NOTES`. P1-1
  `check_g04` vacuous on Windows (`str(Path.parent)` backslashes) — fixed to
  `as_posix()`, teeth proven by synthetic-orphan probe; P2-1 `scratch/`
  untracked violated AC-007 clean-status — gitignored. P3 notes: G05 fence
  stripping is per-line (INFO only); `check=True` traceback without git.
  Verification: Deterministic: probe output + `python scripts/check_docs.py`
  → 0 violations.
