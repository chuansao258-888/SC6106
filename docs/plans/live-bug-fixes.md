# Live Bug Fixes (BUG-12 – BUG-14)

Status: DONE (2026-12-15) — implemented by Qwen Code, accepted by the orchestrator at `eee087e`, and deployed on Render

> Medium-tier ruling for the three defects the Sepolia acceptance pass found
> ([acceptance-sepolia-run.md](../acceptance-sepolia-run.md)). Defect IDs belong to the
> [Test Report](../test-report.md) §9.1; this plan only links to them.

## Rulings (2026-12-13, orchestrator, user asked for the fixes)

| ID | Rule | Evidence | Test |
|---|---|---|---|
| LB-01 | The `/account` company UEN check accepts exactly what the backend accepts: after trimming and upper-casing, `^(\d{8}[A-Z]\|\d{9}[A-Z]\|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z])$`. The value sent to the API is the trimmed, upper-cased string. The error reads "UEN format not recognised" with a detail naming the three formats and examples `53123456K`, `201523411K`, `T09LL0001B`. The check lives in a pure exported function in `frontend/src/lib/account.ts`. | `backend/app/verification.py:30` (`_UEN_FORMAT`), `backend/app/hashing.py:22` (`normalize_uen`); live refusal of `201912345K` | `LB-01` cases in `frontend/tests/account.test.ts` |
| LB-02 | Before every write in a `useTx` sequence, the step is simulated read-only (`publicClient.simulateContract` with the connected account, same address, ABI, function, args, value). If the simulation throws, the dialog shows `messageFor(error)` and the sequence stops with no wallet prompt. Each step is simulated just before its own write, after the previous step is mined (so approve → fund still works). The simulate-then-decide logic is a pure exported helper in `frontend/src/lib/` taking a client-like object, so it is unit-testable without wagmi. | `frontend/src/hooks/useTx.ts:99` sends without simulating; live self-invoice and paused register reached MetaMask; Sepolia simulation returned `SameParty` / `EnforcedPause`; `revertMessages` already maps both (`frontend/src/lib/errors.ts`) | `LB-02` cases in a new `frontend/tests/preflight.test.ts` |
| LB-02a | (Review ruling, 2026-12-13.) A step after the first is simulated at the block of the previous step's receipt (`blockNumber`), not at `latest`, so a load-balanced RPC node behind that block cannot report a stale allowance. The preflight blocks only when the error decodes to a contract revert (a custom-error name in the cause chain or the node's revert text); any other error (network, unknown block) lets the write proceed as before. | Reads go through `NEXT_PUBLIC_SEPOLIA_RPC_URL` (`frontend/src/lib/wagmi.ts`); stale post-transaction reads on that path were already fixed once (`861ef12`) | `LB-02a` cases in `frontend/tests/preflight.test.ts` |
| LB-02b | (Acceptance ruling, 2026-12-13.) `messageFor` also reads `data.errorName`, the field viem's `ContractFunctionRevertedError` fills, so a decoded revert gets its plain message. | A real `simulateContract` on Sepolia returned `data.errorName: "SameParty"` and the preflight showed "execution reverted" until this rule | `LB-02b` case in `frontend/tests/preflight.test.ts`; live run: self-invoice → "Company already on this invoice", normal register → no block |
| LB-03 | The header tooltip uses the right article: "Sign in as an admin to open this", "Sign in as a supplier to open this"; "Only for … accounts" stays article-free. Article choice is a small pure helper. | `frontend/src/components/HeaderNav.tsx:47` | `LB-03` cases in an existing or new `frontend/tests/*.test.ts` |

## Boundary

- Allowed: `frontend/src/lib/account.ts`, a new `frontend/src/lib/preflight.ts`, `frontend/src/hooks/useTx.ts`,
  `frontend/src/app/account/page.tsx`, `frontend/src/components/HeaderNav.tsx`, `frontend/src/lib/format.ts`
  (only if the article helper goes there), `frontend/tests/`.
- Not allowed: contracts, backend, e2e, other pages, dependency changes, test loosening.
- Deferred: disabling the register form while paused (LB-02 already stops the write; `SIMP-02`).

## Verification

`cd frontend && npm test && npm run lint && npm run build`, all green; then the orchestrator updates
BUG-12 – BUG-14 in the Test Report with the fix commit.
