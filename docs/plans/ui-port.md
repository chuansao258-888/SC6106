# UI-PORT — Genesis design system into frontend/

Status: DONE (2026-12-12) — U1–U4 landed (`7c1916e`, `8cb4106`,
`7fe00be`, `e23dd60`); review fixes in `3025e62`; accepted.

## 1. Goal and scope

Port the Approved Demo (`scratch/ui-demo/`, 拍板 「过了」 2026-12-12) design
system into `frontend/`: Genesis tokens, self-hosted General Sans, the shell
(header/account pill/landing hero), and the typed presentation components.
Archive the 7 demo screenshots as the `docs/diagrams/ui/` baseline (PRD §7).

Non-goals: product pages with live data, API wiring (Tech Spec §4 not yet
implemented — PK-004), business-gating components (`ActionButton`, `DueCell`),
SIWE, backend changes, contract changes.

## 2. Rules (links, never restatements)

- Module contract: [`../architecture/frontend-ui.md`](../architecture/frontend-ui.md)
  owns `UI-G01`–`UI-G05` (each with its test).
- Standard rules cited: `DOC-01`–`DOC-07`, `SIMP-02`, `CONS-02`.
- Product IDs referenced: PRD §7 page inventory, FR-01 (connect), UR-03
  (tx progress) — link only.

## 3. Reference parity

The adaptation matrix lives in the contract
([`../architecture/frontend-ui.md`](../architecture/frontend-ui.md) §Reference
adaptation matrix). Every reference-derived rule traces to a matrix row.

## 4. Architecture Contract

- **Capability / owner**: frontend design system; state owner =
  `frontend/src/app/globals.css` + `frontend/src/components/ui/`.
- **Dependency direction**: `components/ui/*` are leaf presentational modules;
  pages consume them; no component imports backend/API or `scratch/`.
  Allowed new edges: `app/layout.tsx → components/`; `app/page.tsx → components/ui`.
  Forbidden: any import from `scratch/`, any Google Fonts surface, any mock
  ledger data shipped into `frontend/`.
- **Public surfaces**: no API/schema change; new internal component props are
  the surface for later pages.
- **Transaction/idempotency**: N/A (static UI; `TxDialog` is a phase shell).
- **Semantics**: build must succeed with no network font fetch; empty state =
  components exist and `/` renders the shell.
- **Patterns to reuse**: demo `styles.css` token block verbatim; demo
  alignment rulings (MetaPill h-7, 38px Btn, `scrollbar-gutter: stable`).
  **Abstractions to avoid**: no theme provider, no CSS-in-JS, no Storybook, no
  second lint script (`SIMP-02` — checks are greps + the existing doc lint).
- **Change-locality boundary**: `frontend/src/app/{globals.css,layout.tsx,page.tsx}`,
  `frontend/src/components/`, `frontend/src/components/ui/`,
  `frontend/public/fonts/`, `docs/diagrams/ui/`, `docs/prd.md` §7 links,
  `docs/README.md`, `docs/architecture/`, `docs/plans/`,
  `scripts/check_docs.py` (DOCS_DIRS row only), `AGENTS.md` ledger.
- **Cleanup**: delete `Geist`/`Geist_Mono` imports and the dark-mode block in
  `globals.css`; no other removals.
- **Verification evidence**: greps (`UI-G01/G02`), offline font check
  (`UI-G03`), headless screenshot + centre audit (`UI-G04`),
  `python scripts/check_docs.py` (`UI-G05`), `npm run build`.

## 5. Acceptance IDs

| ID | Condition | Proof |
|---|---|---|
| AC-101 | tokens in `globals.css` equal the reference hexes, light-only | grep output (`UI-G01`) |
| AC-102 | zero Google Fonts references in `frontend/` | grep empty (`UI-G02`) |
| AC-103 | General Sans self-hosted; `npm run build` passes; computed family is General Sans | file list + build + headless check |
| AC-104 | `/` renders Genesis shell (wordmark, nav-free header, account pill, hero + connect CTA). Compared region = header + hero + CTA only, judged against the demo at 1440px (tokens, type, spacing, alignment); the demo's mock ledger/faucet region is explicitly ABSENT from the ported page and is not a mismatch | headless screenshot of the compared region |
| AC-105 | the 8 components exist as typed TSX under `components/ui/`; centre audit ≤1.5px on what `/` renders (header, pill, hero, `Btn`); components not yet on a page get their visual audit in the page phase that first renders them | `UI-G04` audit |
| AC-106 | `docs/diagrams/ui/` holds 7 PNGs + status-lined index; PRD §7 links resolve; doc lint 0 violations | `UI-G05` command |
| AC-107 | `AGENTS.md` gains PK-008 (next/font/google offline-build pitfall); worktree clean; focused commits | file rows + status |

## 6. Phases

| Phase | Goal | Allowed | Not allowed | AC / verify |
|---|---|---|---|---|
| U1 | tokens + fonts + shell | rewrite `globals.css`, remove Geist from `layout.tsx`, download woff2 into `public/fonts/`, restyle `ConnectWallet` as account pill, hero in `page.tsx` | pages beyond `/`, mock data, new deps | AC-101–104; grep + `npm run build` + screenshot |
| U2 | components | `components/ui/*.tsx` (typed, props-driven); `LedgerStrip` ports its pure status→progress mapping as a local helper (statuses per Tech Spec §2 lifecycle, no `mock.js` import) | business gates, API calls | AC-105; centre audit + screenshot |
| U3 | baseline archival | copy 7 `shot-*.png` → `docs/diagrams/ui/`, index README, PRD §7 link rows + refresh the §7 intro sentence (baseline now in place), `docs/README.md` ownership line (+`UI-`), `check_docs.py` DOCS_DIRS += `docs/diagrams` | touching demo source | AC-106; `python scripts/check_docs.py` |
| U4 | close-out | PK-008 ledger row, full verification batch, checkpoint commit | restating rules in AGENTS.md | AC-107; commands + hash |

Prerequisite: this plan's Plan Review (`ACCEPT`/`ACCEPT_WITH_NOTES` or waiver).

## 7. Documentation Contract

| Document | Action | Owned IDs | Reason |
|---|---|---|---|
| `docs/architecture/frontend-ui.md` | CREATE | `UI-G01`–`UI-G05` | new module contract (already written, PLANNED) |
| `docs/plans/ui-port.md` | CREATE | — | this plan |
| `docs/architecture/README.md` | UPDATE | — | index row |
| `docs/plans/README.md` | UPDATE | — | index row |
| `docs/README.md` | UPDATE | — | `UI-` ownership + architecture row |
| `docs/diagrams/ui/README.md` | CREATE | — | baseline index (`DOC-G01/G04`) |
| `docs/prd.md` | UPDATE | — | §7 baseline links; no ID changes |
| `scripts/check_docs.py` | UPDATE | — | DOCS_DIRS |
| `docs/test-report.md` | UPDATE AFTER TEST | `TC-UI-*` rows | measured evidence only |

## 8. Risks and rollback

- Risk: woff2 download fails → fallback = commit the Fontshare CSS import
  (runtime, like the demo) and record the deviation in the contract.
- Risk: visual drift vs demo → AC-104 screenshot comparison catches it.
- Rollback: frontend + docs only; revert branch commits.

## 9. Open questions

None blocking. Non-blocking: whether `/metrics` charts need a chart lib —
answered in its own feature phase, not here.

## 10. Decision log

- **2026-12-12 (planner, corrected in review)**: self-host General Sans over
  the demo's runtime Fontshare link — deployed app must not depend on a third
  party at build or run time; visuals identical. Google Fonts ban rationale:
  browser-path failure vs CLI success (measured), i.e. non-deterministic, not
  total outage — see contract Rulings. Evidence: contract matrix row Fonts.
- **2026-12-12 (planner)**: mock ledger rows, faucet, duplicate seal are
  demo-only and must not ship to `frontend/` (honesty rules, `DOC-07`);
  deferred to the §4 API phase.
- **2026-12-12 (user)**: 「过了」 approves the Genesis demo as the port baseline.

## 11. Change Log

- **2026-12-12**: Plan created (branch `feat/ui-port`).
- **2026-12-12**: U1–U4 implemented. Evidence: build + tsc pass; headless
  audit on `/` — computed family General Sans, 0 external requests, header
  centre diff 0.00px; `check_docs.py` 0 violations / 17 md; AC-105 full visual
  audit of unused-yet components (Chip, LedgerStrip, TxDialog) is deferred to
  the page phases that render them (markup is a verbatim port of the audited
  demo).
- **2026-12-12 (implementation review)**: lint error in `SiteHeader`
  (`<a>` → `Link`), `LedgerStrip` head on the wrong node (`BUG-01`), duplicate
  account menu in the hero, mono stack aligned to `UI-G03`; AC-105 scoped to
  what `/` renders. Fixed in `3025e62`; measured as `TC-UI01`–`TC-UI05`.
  Deferred: menu focus handling and arrow-key navigation (with the first
  page that needs the menu beyond disconnect).
- **2026-12-12 (plan review round 1)**: P1-1 AC-104 comparison scope defined;
  P2-1 private memory link replaced with measured evidence in the contract;
  P2-2 `LedgerStrip` pure-helper source pinned; P3-1 Demo-controls matrix row;
  P3-2 PRD §7 sentence refresh added to U3.
