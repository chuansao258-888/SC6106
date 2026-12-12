# Frontend UI — Genesis Design System Contract

Status: DONE (2026-12-12) — port accepted after review; evidence in
[Test Report §6.3](../test-report.md) (`TC-UI01`–`TC-UI05`).

> This module contract owns the frontend UI rule IDs `UI-G01`–`UI-G05`
> (plan: [`../plans/ui-port.md`](../plans/ui-port.md)). The Approved Demo
> baseline is `scratch/ui-demo/` (user verdict 「过了」 2026-12-12); its
> `src/styles.css` and `src/ui.jsx` are the reference behaviour. Page wiring
> to live data is owned by [Tech Spec §4](../tech-spec.md) and is not part of
> these rules.

## Rules

| Rule ID | MUST | Test |
|---|---|---|
| `UI-G01` | `frontend/src/app/globals.css` defines the Genesis token set with the same values as the reference (`gp #6366f1`, `gp-hover #4f46e5`, `gp-soft #eef0fe`, `gbg #fafafa`, `gsurface #ffffff`, `gborder #e8e8ec`, `galt #f3f3f5`, `gtext #0a0a0a`, `gtext2 #6b6b6b`, `gneutral #9c9c9c`, `ggreen #20970b`, `gsuccess #10b981`, `gwarning #f59e0b`, `gerror #ef4444`), light-only (no `prefers-color-scheme` override). | `grep -c` of each hex in globals.css; build |
| `UI-G02` | No Google Fonts surface in the frontend: no `next/font/google`, no `fonts.googleapis.com` / `fonts.gstatic.com` (browser fetch of Google Fonts fails on this machine while CLI succeeds — build/runtime must not depend on which path it takes; ruling 2026-12-12). | `grep -rn "next/font/google\|googleapis\|gstatic" frontend/src frontend/next.config.ts` → empty |
| `UI-G03` | General Sans 400/500/600/700 is self-hosted under `frontend/public/fonts/` with `@font-face` in `globals.css`; fallback stack `"General Sans", "DM Sans", sans-serif`; mono stack `ui-monospace, "Cascadia Mono", monospace`. | font files exist; headless computed family = General Sans with network offline |
| `UI-G04` | The presentation components `Btn` (4 tones), `Chip`, `Stamp`, `MetaPill` (h-7), `PageHead`, `Field` + `inputCls`, `LedgerStrip`, `TxDialog` (phase-prop shell) exist as typed TSX under `frontend/src/components/ui/` and keep the alignment rulings (38px buttons, `scrollbar-gutter: stable`). `LedgerStrip`'s status→progress mapping is a pure helper local to the component (input: Tech Spec §2 lifecycle status string); no import from `scratch/` or mock data. | headless screenshot of `/` + vertical-centre audit (≤1.5px) |
| `UI-G05` | The 7 Approved Demo screenshots live in `docs/diagrams/ui/` with an indexed README (status line), PRD §7 links to them, and `scripts/check_docs.py` includes `docs/diagrams` in its index check. | `python scripts/check_docs.py` → 0 violations |

## Reference adaptation matrix (reference = `scratch/ui-demo/`)

| Area | Reference behaviour | Current `frontend/` state | Decision | Reason |
|---|---|---|---|---|
| Tokens | Genesis `@theme` in `styles.css` | geist + dark-mode skeleton CSS | Adopt | identical values (`UI-G01`) |
| Fonts | runtime Fontshare `<link>` | `next/font/google` Geist | Adapt | self-host (`UI-G03`); same visual, no runtime/build-time third party |
| Landing mock ledger rows, faucet, duplicate seal | mock data (`mock.js`) | absent | Defer | demo-only fiction; real rows come with Tech Spec §4 APIs |
| Demo controls (role switcher, clock) | nav-row selects driving mock state | absent | Reject | demo affordance, not product UI |
| Landing hero + connect CTA | static copy, connect button | plain skeleton page | Adopt | no data dependency |
| Header shell | wordmark + account pill menu (role initial) | raw `ConnectWallet` | Adapt | pill restyled now; role badge awaits SIWE roles |
| `TxDialog` | mock timer phases | absent | Adapt | phase-prop shell now; wagmi lifecycle later |
| `ActionButton`, `DueCell`, `can/whyNot` | mock business gates | absent | Defer | needs backend status model (§4) |
| 7 product routes | hash-routed mock pages | single `/` | Defer | feature phases per PRD §7, not this port |
| Dark mode | none (light-only) | skeleton `prefers-color-scheme` | Reject | Genesis is light-only |

## Rulings

- **Fonts (2026-12-12, corrected same day)**: Google Fonts is **unreliable in
  the browser** here — measured: the demo page never loaded DM Sans in the
  user's Chrome or in Playwright's Chromium (css2 request failed; page fell
  back to Segoe UI), while `curl` to the same css2 URL returns HTTP 200 in
  0.07 s → the browser network path (system proxy) differs from the CLI path.
  Self-hosting removes the runtime dependency entirely (`UI-G03`), and
  banning `next/font/google` removes the build-time dependency, whose success
  would depend on which path the build happens to take (`UI-G02`).
  `frontend/src/app/layout.tsx` currently imports `Geist`/`Geist_Mono` and
  must lose them.
- **Comparison scope (2026-12-12, plan review P1-1)**: AC-104 compares the
  header + hero + CTA region only; the demo's mock-data region is expected to
  be absent in the port.
- **LedgerStrip progress (2026-12-12, cross review)**: the demo measured
  progress over all five main statuses while drawing four nodes (Repaid
  hidden until reached), so a Financed invoice put its head node on Listed.
  The port deviates from the reference here: progress and head are computed
  over the rendered nodes, so the head always sits on the current status.
  Recorded as `BUG-01` in the [Test Report](../test-report.md).

## Change Log

- **2026-12-12**: Contract created with plan `docs/plans/ui-port.md`.
- **2026-12-12 (plan review round 1)**: UI-G04 helper clause, Demo-controls
  matrix row, rulings evidence rewritten (P1-1/P2-1/P2-2/P3-1).
- **2026-12-12 (plan review, self-check)**: Fonts ruling corrected — CLI
  reachability to Google Fonts proven (HTTP 200), so the ban rationale is
  browser-path unreliability + build determinism, not total unreachability.
- **2026-12-12**: Status → IMPLEMENTED with plan phases U1–U4 (tokens,
  self-hosted fonts, shell, 8 components, baseline archival).
- **2026-12-12**: Status → DONE after implementation review; LedgerStrip
  ruling added.
