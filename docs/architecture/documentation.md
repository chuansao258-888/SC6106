# Documentation Architecture — Contract Home

Status: IMPLEMENTED (2026-12-12, accepted by cross review round 1) —
`scripts/check_docs.py` enforces the mechanical part.

> This module contract owns the documentation rule IDs `DOC-G01`–`DOC-G07`
> (plan: [`../plans/docs-governance.md`](../plans/docs-governance.md)). It
> instantiates `ENGINEERING_STANDARDS.md` `DOC-01`–`DOC-07` for this repository;
> it links to those rules and never restates them. `AGENTS.md` "Documentation
> Rules" keeps linking here once the plan is accepted.

## Scope

| Surface | Home |
|---|---|
| Repository docs tree | `docs/` (index `docs/README.md`) |
| Module guides | `README.md` of each of `contracts/`, `backend/`, `frontend/` + root |
| Product delivery documents | `docs/prd.md`, `docs/tech-spec.md`, `docs/test-report.md` (`DOC-07`) |
| Feature plans | `docs/plans/` (index `docs/plans/README.md`) |
| Superseded documents | `docs/archive/` (index `docs/archive/README.md`) |
| Doc-tree lint | `scripts/check_docs.py` (rule checks below are its test assertions) |

Exempt from status lines and from the module-guide rule: `docs/archive/*`
content files (the archive index carries their status), the assignment brief
`docs/SC6106 Group Project.docx` (binary source), and tool-generated
`frontend/AGENTS.md` (gitignored). Index READMEs and the root `README.md` are
NOT exempt — they carry a one-line status (`DOC-G01`).

## Rules

| Rule ID | MUST | Test |
|---|---|---|
| `DOC-G01` | Every living Markdown document in the repo (non-exempt above) has a status line in the `DOC-04` state vocabulary within the first 5 lines below its title. | `check_docs.py` status-line check |
| `DOC-G02` | Every relative Markdown link target (`[text](rel)`) in tracked Markdown resolves. Backticked paths are not checked. | `check_docs.py` link check (`urllib.parse.unquote` for `%20`) |
| `DOC-G03` | Root, `contracts/`, `backend/`, `frontend/` each have a non-placeholder module README (≥15 non-empty lines — a stated floor against stub files, not a quality target; no create-next-app boilerplate markers). | `check_docs.py` module-guide check |
| `DOC-G04` | Every folder in the docs tree (`docs/`, `docs/plans/`, `docs/archive/`) has exactly one `README.md` index listing its documents with purpose or status. | `check_docs.py` index check |
| `DOC-G05` | Documentation never claims unimplemented capability as current; planned content is labelled `PLANNED` and `ENGINEERING_STANDARDS.md` `DOC-04`/`DOC-07` honesty rules apply verbatim. | review-time grep of planning nouns (`CI`, `deploy`, `not yet`) in non-`docs/plans/` prose — script reports context, human verdict |
| `DOC-G06` | Each ID prefix has exactly one home document (per `docs/README.md` "ID ownership"); `DOC-G0x` lives only in this file; `ENGINEERING_STANDARDS.md` rule IDs are cited, never restated elsewhere. | `check_docs.py` reports heading lines that restate a foreign ID block (mechanical part); full prefix-home audit is a review check |
| `DOC-G07` | Every living document with rules or decisions (PRD, Tech Spec, Test Report, module contract) ends with a dated `Change Log` section as its final section (a Sign-off section may sit directly above it). | `check_docs.py` change-log check |

A rule without a test, or a test without a rule, is a finding.

## Rulings

- **DOC-G01 changed (2026-12-12, review P1-1)**: index READMEs and root
  `README.md` are explicitly non-exempt and gain status lines in phase D2, so
  `AC-002` is satisfiable without a new ruling. Evidence: review finding
  [P1-1]; `docs/README.md`, `docs/plans/README.md`, `docs/architecture/README.md`,
  `docs/archive/README.md` currently lack status lines.
- **DOC-G07 changed (2026-12-12, review P1-2)**: Change Log is the final
  section; Sign-off may sit directly above it (applies to `test-report.md`,
  whose §10 is Sign-off at `docs/test-report.md:277`).
- **DOC-G06 decided (2026-12-12, orchestrator, awaiting plan review)**: ID homes
  stay exactly as `docs/README.md` already states; this contract adds only the
  `DOC-G` prefix owned by this file. Evidence: `docs/README.md:9-11`.

## Change Log

- **2026-12-12**: Contract created with plan `docs/plans/docs-governance.md`;
  P1-1/P1-2 rulings folded in at plan review round 1.
- **2026-12-12**: Status → IMPLEMENTED with plan phases D0–D3 (module guides,
  status lines, `PLANNED` CI labels, test-report Change Log).
- **2026-12-12**: Review round 1 `ACCEPT_WITH_NOTES`; G04 Windows fix and
  `scratch/` ignore landed with this contract's acceptance.
