# Contracts

Status: IN REVIEW (2026-12-12)

Solidity sources and Hardhat tests for InvoiceChain. Solidity 0.8.28,
OpenZeppelin 5, Hardhat 3 with the viem toolbox (`@nomicfoundation/hardhat-toolbox-viem`).

## Layout

| Path | Contents |
|---|---|
| `contracts/` | Solidity sources. Present: `MockStablecoin.sol` (tSGD, 2 decimals, rate-limited faucet). The registry and financing contracts are PLANNED — see [Tech Spec §2](../docs/tech-spec.md). |
| `test/` | TypeScript tests (Hardhat 3 EDR network). |
| `ignition/` | Hardhat Ignition deploy modules (intended Sepolia deploy path; empty until the contracts land). |
| `hardhat.config.ts` | Compiler profiles and networks; secrets via `configVariable`. |

## Commands

```bash
npm ci
npx hardhat build
npx hardhat test
npx hardhat coverage
```

## Configuration

`hardhat.config.ts` reads `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY` and
`ETHERSCAN_API_KEY` as config variables. Keep them only in an untracked
`contracts/.env`; never commit credentials.

## Traceability

Requirements live in [`docs/prd.md`](../docs/prd.md) (`FR-`, `NFR-`, `SR-`);
decisions in [`docs/tech-spec.md`](../docs/tech-spec.md) (`ADR-`); test evidence
in [`docs/test-report.md`](../docs/test-report.md) (`TC-`).
