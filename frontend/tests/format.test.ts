import assert from "node:assert/strict";
import test from "node:test";

import { duration, fmtDate, shortAddr, sgd, utcLabel, withArticle } from "../src/lib/format.ts";

test("LB-03 picks an before vowels and a before consonants", () => {
  assert.equal(withArticle("admin"), "an admin");
  assert.equal(withArticle("supplier"), "a supplier");
  assert.equal(withArticle("buyer"), "a buyer");
  assert.equal(withArticle("financier"), "a financier");
});

test("TC-FMT sgd formats cents as SGD with grouping (UR-05)", () => {
  assert.equal(sgd(123456n), "S$1,234.56");
  assert.equal(sgd(0), "S$0.00");
  assert.equal(sgd(100000000n), "S$1,000,000.00");
  assert.equal(sgd(5n), "S$0.05");
  assert.equal(sgd(-123456n), "-S$1,234.56");
});

test("TC-FMT shortAddr abbreviates wallets", () => {
  assert.equal(shortAddr("0x1234567890abcdef1234567890abcdef12345678"), "0x1234…5678");
  assert.equal(shortAddr(null), "");
});

test("TC-FMT dates render local time plus a UTC hover label (UR-05)", () => {
  // fixed epoch seconds; expected strings computed against the local zone
  const ts = 1_750_000_000n;
  const local = new Date(Number(ts) * 1000);
  assert.equal(fmtDate(ts), `${local.getDate()} ${local.toLocaleString("en", { month: "short" })} ${local.getFullYear()}`);
  assert.match(utcLabel(ts), /\d{2}:\d{2} UTC$/);
});

test("TC-FMT duration renders cooldown windows", () => {
  assert.equal(duration(3600_000 + 900_000), "1h 15m");
  assert.equal(duration(90_000), "1m 30s");
});
