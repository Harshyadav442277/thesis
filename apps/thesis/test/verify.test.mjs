import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, isSignalHash, unbound } from "../src/verify.mjs";

const thesis = { company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" } };
const assumption = { id: "p", type: "price_floor", threshold_usd: 300, warn_pct: 5 };
const record = {
  signalHash: "0xb", intent: "I", minerId: "7", minerSlug: "v", verified: true,
};
const cfg = { relatedParty: ["4433", "livecert"], assumption, thesis, signal: record };
const primary = {
  status: "broken", reason: "below", minerId: "914003", minerName: "n", signalHash: "0xa",
  observed: { value: 200, unit: "price_usd" },
};
const second = (price, extra = {}) => ({
  minerId: "7", minerName: "v", relatedParty: false, mismatch: false, refusal: null,
  signalHash: "0xb", intent: "I", resultShape: "raw", result: { symbol: "AAPL", price }, ...extra,
});

test("within 1 % is confirmed, including the edge", () => {
  for (const price of [200, 198, 202]) {
    const result = compare(primary, second(price), cfg);
    assert.deepEqual([result.verification, result.status], ["confirmed", "broken"], String(price));
  }
});

test("more than 1 % apart is contradicted and the adverse status stands", () => {
  for (const status of ["weakening", "broken"]) {
    // Even a second value that would be holding does not downgrade the finding.
    const result = compare({ ...primary, status }, second(400), cfg);
    assert.deepEqual([result.verification, result.status], ["contradicted", status]);
    assert.equal(result.reason, "below; sources disagree: $200.00 (n #914003) vs $400.00 (v #7)");
  }
});

const unproven = [
  ["unreadable", null],
  ["unverified", { verified: false }],
  ["for another signal", { signalHash: "0xc" }],
  ["for another intent", { intent: "J" }],
  ["naming another miner", { minerId: "8" }],
  ["naming no miner", { minerId: null }],
  ["with the primary's slug", { minerSlug: "n" }],
  ["with a listed slug", { minerSlug: "livecert" }],
];
for (const [name, change] of unproven) {
  test(`a signal record ${name} leaves the finding unconfirmed`, () => {
    for (const price of [200, 400]) {
      const signal = change && { ...record, ...change };
      const result = compare(primary, second(price), { ...cfg, signal });
      assert.deepEqual([result.verification, result.status], ["unconfirmed", "broken"]);
    }
  });
}

test("a reply claiming a new id for the primary's signal record is not believed", () => {
  const signal = { ...record, minerId: "914003", minerSlug: "n" };
  assert.equal(compare(primary, second(200), { ...cfg, signal }).verification, "unconfirmed");
  const claimed = compare(primary, second(200, { minerId: "914003" }), { ...cfg, signal });
  assert.equal(claimed.verification, "unconfirmed");
});

const dependent = [
  ["the same miner", { minerId: "914003" }],
  ["a listed related party", { minerId: "4433" }],
  ["a flagged related party", { relatedParty: true }],
  ["an unnamed miner", { minerId: null }],
  ["a mismatched reply", { mismatch: true }],
  ["a missing signal hash", { signalHash: null }],
  ["the primary's signal hash", { signalHash: "0xa" }],
];
for (const [name, extra] of dependent) {
  test(`${name} is not independent, even when it disagrees`, () => {
    const result = compare(primary, second(999, extra), cfg);
    assert.deepEqual([result.verification, result.status], ["unconfirmed", "broken"]);
  });
}

test("a missing or unusable second answer is unconfirmed", () => {
  for (const answer of [
    null,
    second("200"),
    second(200, { refusal: "no data" }),
    second(200, { result: { symbol: "MSFT", price: 200 } }),
  ]) {
    const result = compare(primary, answer, cfg);
    assert.deepEqual([result.verification, result.status], ["unconfirmed", "broken"]);
    assert.match(result.reason, /^below; second source not counted: /);
  }
});

test("market caps are compared the same way", () => {
  const mcap = { id: "m", type: "market_cap_floor", threshold_usd: 4e12 };
  const first = { ...primary, observed: { value: 3e12, unit: "market_cap_usd" } };
  const answer = second(0, { result: { asset: "AAPL", market_cap_usd: 3.5e12 } });
  const result = compare(first, answer, { ...cfg, assumption: mcap });
  assert.equal(result.reason, "below; sources disagree: $3.000T (n #914003) vs $3.500T (v #7)");
});

const bought = { boughtAt: "2026-12-01T10:00:00Z", usedHashes: ["0xold"], expectedPayer: "0xAbC" };
const fresh = { signalHash: "0xnew", walletAddress: "0xabc", createdAt: "2026-12-01T09:59:30Z" };

test("a signal record made for this purchase is bound to it", () => {
  assert.equal(unbound(fresh, bought), null);
});

const foreign = [
  ["a replayed hash", { signalHash: "0xold" }, {}, /another purchase/],
  ["another wallet", { walletAddress: "0xdef" }, {}, /another wallet/],
  ["no wallet", { walletAddress: null }, {}, /another wallet/],
  ["no expected payer", {}, { expectedPayer: "" }, /no expected payer/],
  ["an old record", { createdAt: "2026-12-01T09:00:00Z" }, {}, /older than/],
  ["no creation time", { createdAt: null }, {}, /no creation time/],
];
for (const [name, record_, purchase, why] of foreign) {
  test(`${name} is not bound to the purchase`, () => {
    assert.match(unbound({ ...fresh, ...record_ }, { ...bought, ...purchase }), why);
  });
}

test("an unbound record leaves the finding unconfirmed", () => {
  const result = compare(primary, second(200), { ...cfg, binding: "the signal record names another wallet" });
  assert.deepEqual([result.verification, result.status], ["unconfirmed", "broken"]);
});

test("only a 32-byte hex string is a signal hash", () => {
  assert.equal(isSignalHash(`0x${"a".repeat(64)}`), true);
  for (const value of ["0xa", "FIXTURE-1", `0x${"a".repeat(64)}/../x`, null]) assert.equal(isSignalHash(value), false);
});
