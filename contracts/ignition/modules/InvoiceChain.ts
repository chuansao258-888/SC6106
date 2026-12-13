import { buildModule } from "@nomicfoundation/ignition-core";
import { keccak256, toBytes } from "viem";

const POOL_ROLE = keccak256(toBytes("POOL_ROLE"));
const VERIFIER_ROLE = keccak256(toBytes("VERIFIER_ROLE"));
const SEVEN_DAYS = 7n * 24n * 60n * 60n;

// A demo deployment passes a short grace period (e.g. 600 s) through
// `--parameters` so a default can be declared live; production keeps 7 days.
export default buildModule("InvoiceChainModule", (m) => {
  const gracePeriod = m.getParameter("gracePeriod", SEVEN_DAYS);
  const verifier = m.getParameter("verifier", m.getAccount(0));

  const token = m.contract("MockStablecoin");
  const participantRegistry = m.contract("ParticipantRegistry");
  const invoiceRegistry = m.contract("InvoiceRegistry", [participantRegistry]);
  const financingPool = m.contract("FinancingPool", [invoiceRegistry, participantRegistry, token]);

  m.call(invoiceRegistry, "grantRole", [POOL_ROLE, financingPool]);
  m.call(participantRegistry, "grantRole", [VERIFIER_ROLE, verifier]);
  m.call(financingPool, "setGracePeriod", [gracePeriod]);

  return { token, participantRegistry, invoiceRegistry, financingPool };
});
