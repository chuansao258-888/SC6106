# Contracts

Status: IMPLEMENTED (2026-12-13) — tested locally; not yet deployed to Sepolia.

Solidity sources and tests for InvoiceChain. Solidity 0.8.28, OpenZeppelin 5,
Hardhat 3 with the viem toolbox. The design is in
[Tech Spec §2](../docs/tech-spec.md).

## Layout

| Path | Contents |
|---|---|
| `contracts/ParticipantRegistry.sol` | KYC'd participants: role, UEN hash, active flag. |
| `contracts/InvoiceRegistry.sol` | One non-transferable ERC-721 per receivable; the invoice key that blocks double financing; lifecycle state. |
| `contracts/FinancingPool.sol` | Listing terms, funding, the repayment split and defaults. |
| `contracts/MockStablecoin.sol` | tSGD (2 decimals) with a once-a-day faucet; testnet only. |
| `contracts/test/` | Test-only Solidity: fuzz (`Split.t.sol`), invariant (`KeyInvariant.t.sol`) and a malicious token for the reentrancy case. |
| `test/` | TypeScript tests, one per `TC-C` case; `helpers.ts` deploys through the ignition module. |
| `ignition/modules/InvoiceChain.ts` | Deploys and wires the four contracts; `gracePeriod` parameter for demo deployments. |
| `scripts/export-abi.ts` | Writes the ABIs to `backend/app/abi/` and `frontend/src/lib/abi.ts`. Run after any contract change. |

## Commands

```bash
npm ci
npx hardhat build
npx hardhat test                                   # TypeScript and Solidity tests
npx hardhat test --coverage
npx hardhat test nodejs --build-profile production --gas-stats
npm run export-abi
```

Gas figures are only meaningful with the `production` profile (optimizer on);
that is also the profile a deployment uses.

## Configuration

`hardhat.config.ts` reads `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY` and
`ETHERSCAN_API_KEY` with `configVariable`. Set them in the Hardhat keystore
(`npx hardhat keystore set <NAME>`) or an untracked `contracts/.env`; never
commit credentials. Deployment steps are in the root README.

## Traceability

Requirements live in [`docs/prd.md`](../docs/prd.md) (`FR-`, `NFR-`, `SR-`);
decisions in [`docs/tech-spec.md`](../docs/tech-spec.md) (`ADR-`, `TH-`); test
evidence in [`docs/test-report.md`](../docs/test-report.md) (`TC-C`).
