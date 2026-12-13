import assert from "node:assert/strict";
import test from "node:test";

import { encodeAbiParameters, encodeEventTopics, keccak256, toBytes } from "viem";
import type { Hex } from "viem";

import { invoiceRegistryAbi } from "../src/lib/abi.ts";
import {
  advanceCents,
  bpsFromPct,
  centsFromSgd,
  defaultAvailableAt,
  dueEndUnix,
  termsDateError,
  pollState,
  feeCents,
  financierShareCents,
  isOverdue,
  issueUnix,
  listTermsError,
  parseRegisteredTokenId,
  pctFromBps,
  pollUntil,
} from "../src/lib/terms.ts";

test("TC-F03 centsFromSgd parses dollar inputs with up to 2 decimals", () => {
  assert.equal(centsFromSgd("184500.00"), 18_450_000);
  assert.equal(centsFromSgd("1,234.56"), 123_456);
  assert.equal(centsFromSgd("0.05"), 5);
  assert.equal(centsFromSgd("7"), 700);
  assert.equal(centsFromSgd("1.234"), null);
  assert.equal(centsFromSgd(""), null);
  assert.equal(centsFromSgd("-10"), null);
  assert.equal(centsFromSgd("1e3"), null);
});

test("TC-F03 percent <-> bps round-trips list terms (FR-09)", () => {
  assert.equal(bpsFromPct(90), 9_000);
  assert.equal(bpsFromPct(90.55), 9_055);
  assert.equal(bpsFromPct(0), 0);
  assert.equal(bpsFromPct(100), 10_000);
  // 100.001% rounds down to the cap; 100.1% is out of range
  assert.equal(bpsFromPct(100.001), 10_000);
  assert.equal(bpsFromPct(100.1), null);
  assert.equal(bpsFromPct(Number.NaN), null);
  assert.equal(pctFromBps(9_000), "90");
  assert.equal(pctFromBps(200), "2");
  assert.equal(pctFromBps(250), "2.50");
  assert.equal(pctFromBps(9_055), "90.55");
});

test("TC-F03 listTermsError guards the FR-09 bounds", () => {
  assert.equal(listTermsError(90, 2), null);
  assert.equal(listTermsError(0, 2), "Advance must be more than 0%.");
  assert.equal(listTermsError(-5, 2), "Advance must be more than 0%.");
  assert.equal(listTermsError(90, -1), "Fee cannot be negative.");
  assert.equal(listTermsError(95, 6), "Advance + fee must stay within 100%.");
  assert.equal(listTermsError(95, 5), null);
});

test("TC-F03 advance and fee round down, the split keeps financierShare + remainder = F", () => {
  // Tech Spec §2.4: advance = F * advanceBps / 10_000, rounding down
  assert.equal(advanceCents(184_500_00, 9_000), 166_050_00);
  assert.equal(feeCents(184_500_00, 2_00), 3_690_00);
  assert.equal(financierShareCents(184_500_00, 9_000, 2_00), 169_740_00);
  // odd cents: 1 * 1 / 10_000 floors to 0 both ways, invariant holds
  const share = financierShareCents(1, 1, 1);
  assert.equal(share, 0);
  assert.equal(1 - share, 1);
  assert.equal(financierShareCents(999, 3_333, 1), advanceCents(999, 3_333) + feeCents(999, 1));
});

test("TC-F03 issue and due are the first and last second of the UTC day (FR-05, FR-12)", () => {
  const day = "2026-12-28";
  const issue = issueUnix(day);
  const due = dueEndUnix(day);
  if (issue === null || due === null) assert.fail("date math returned null");
  // the API and the indexer read these back as UTC dates, so both must stay on 2026-12-28 UTC
  assert.equal(new Date(issue * 1000).toISOString(), "2026-12-28T00:00:00.000Z");
  assert.equal(new Date(due * 1000).toISOString(), "2026-12-28T23:59:59.000Z");
  assert.equal(isOverdue(day, due * 1000), false);
  assert.equal(isOverdue(day, due * 1000 + 1), true);
  assert.equal(issueUnix("28-12-2026"), null);
});

test("TC-F03 termsDateError compares UTC day bounds with the clock in the same unit (FR-05)", () => {
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);
  assert.equal(termsDateError("2026-12-13", "2026-12-27", now), null);
  assert.equal(termsDateError("2026-12-13", "2026-12-13", now), null); // due end of today
  assert.equal(termsDateError("2026-12-01", "2026-12-12", now), "duePast");
  assert.equal(termsDateError("2026-12-14", "2026-12-27", now), "issueFuture");
  assert.equal(termsDateError("", "2026-12-27", now), "incomplete");
});

test("TC-F03 defaultAvailableAt = due end of day + grace (FR-13)", () => {
  const day = "2026-12-01";
  const due = dueEndUnix(day);
  if (due === null) assert.fail("date math returned null");
  const grace = 7 * 86_400;
  assert.equal(defaultAvailableAt(day, grace), (due + grace) * 1000);
  assert.equal(defaultAvailableAt(day, 604_800n), (due + 604_800) * 1000);
});

test("TC-F03 parseRegisteredTokenId reads the minted id from receipt logs", () => {
  const key = keccak256(toBytes("key"));
  const supplier = "0x1111111111111111111111111111111111111111";
  const buyer = "0x2222222222222222222222222222222222222222";
  const doc = keccak256(toBytes("pdf"));
  const topics = encodeEventTopics({
    abi: invoiceRegistryAbi,
    eventName: "InvoiceRegistered",
    args: { id: 42n, key, supplier },
  }) as [Hex, ...Hex[]];
  const data = encodeAbiParameters(
    [
      { type: "address" },
      { type: "uint128" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "bytes32" },
    ],
    [buyer, 18_450_000n, 1_766_000_000n, 1_768_000_000n, doc],
  ) as Hex;
  const foreign = { data: "0xdeadbeef" as Hex, topics: ["0x01"] as [Hex] };
  assert.equal(parseRegisteredTokenId([foreign, { topics, data }]), 42);
  assert.equal(parseRegisteredTokenId([]), null);
  assert.equal(parseRegisteredTokenId([foreign]), null);
});

test("TC-F03 pollUntil stops on success, failure window, or a throwing check", async () => {
  assert.equal(await pollUntil(async () => true, { intervalMs: 5, timeoutMs: 50 }), true);
  assert.equal(await pollUntil(async () => false, { intervalMs: 5, timeoutMs: 40 }), false);
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls < 2) throw new Error("404 not indexed yet");
    return true;
  };
  assert.equal(await pollUntil(flaky, { intervalMs: 5, timeoutMs: 500 }), true);
});

test("TC-F03 pollState keeps reading until the indexed state arrives (UR-03)", async () => {
  let reads = 0;
  const reaches = pollState(
    async () => ++reads,
    (n) => n >= 3,
    { intervalMs: 1, timeoutMs: 1_000 },
  );
  assert.equal(await reaches(), true);
  assert.equal(reads, 3);

  const never = pollState(async () => "Registered", (s) => s === "Confirmed", { intervalMs: 1, timeoutMs: 20 });
  assert.equal(await never(), false);
});
