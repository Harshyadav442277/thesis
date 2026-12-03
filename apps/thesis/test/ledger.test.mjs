import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { acquireLock, key, openLedger, releaseLock, stableJson } from "../src/ledger.mjs";

const temps = [];
const fresh = () => {
  temps.push(mkdtempSync(path.join(os.tmpdir(), "thesis-ledger-")));
  return temps.at(-1);
};
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const record = (id, status, extra = {}) => ({
  key: id, status, thesisId: "t", runId: "r", reservedUsd: 0.26, ...extra,
});
const wide = { perRunUsd: 9, totalUsd: 9, globalUsd: 9 };

test("keys do not depend on property order", () => {
  assert.equal(stableJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.match(key(["a", "b"]), /^[0-9a-f]{64}$/);
  assert.notEqual(key(["a", "b"]), key(["a", "c"]));
});

test("the last line of a key is its state", () => {
  const ledger = openLedger(fresh());
  ledger.append(record("k", "pending"));
  assert.equal(ledger.current("k").status, "pending");
  ledger.append(record("k", "settled", { costUsd: 0.01 }));
  assert.equal(ledger.current("k").status, "settled");
  assert.equal(ledger.records().length, 1);
  assert.equal(ledger.history().length, 2);
  assert.equal(ledger.current("none"), null);
});

test("spent counts at least the reserve, and nothing for unpaid records", () => {
  const ledger = openLedger(fresh());
  // Reported below the reserve: the reserve counts. Reported above it: the cost counts.
  ledger.append(record("a", "settled", { costUsd: 0.01 }));
  ledger.append(record("b", "settled", { costUsd: null }));
  ledger.append(record("h", "settled", { costUsd: 0.3 }));
  ledger.append(record("c", "pending"));
  ledger.append(record("d", "indeterminate"));
  ledger.append(record("e", "failed_unpaid"));
  ledger.append(record("f", "resolved_unpaid"));
  ledger.append(record("g", "resolved_paid", { costUsd: 0.02, thesisId: "other", runId: "s" }));
  assert.equal(ledger.spent(), 1.6);
  assert.equal(ledger.spent({ thesisId: "t" }), 1.34);
  assert.equal(ledger.spent({ runId: "s" }), 0.26);
});

for (const [name, caps] of [
  ["run", { ...wide, perRunUsd: 0.03 }],
  ["thesis", { ...wide, totalUsd: 0.03 }],
  ["global", { ...wide, globalUsd: 0.03 }],
]) {
  test(`the ${name} cap allows exactly the cap and refuses more`, () => {
    const ledger = openLedger(fresh());
    ledger.append(record("a", "settled", { costUsd: 0.01, reservedUsd: 0.01 }));
    ledger.append(record("b", "settled", { costUsd: 0.01, reservedUsd: 0.01 }));
    const plan = { thesisId: "t", runId: "r" };
    assert.equal(ledger.reserve(plan, 0.01, caps).ok, true);
    const refused = ledger.reserve(plan, 0.010001, caps);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, new RegExp(`^${name} cap`));
  });
}

test("a half-written last line is ignored and does not corrupt the next one", () => {
  const dir = fresh();
  const ledger = openLedger(dir);
  ledger.append(record("a", "settled", { costUsd: 0.01 }));
  appendFileSync(path.join(dir, "ledger.jsonl"), '{"key":"b","status":"pend');
  assert.equal(ledger.records().length, 1);
  ledger.append(record("c", "pending"));
  assert.deepEqual(ledger.records().map((r) => r.key), ["a", "c"]);
});

test("the lock is exclusive until released, and a stale one is taken over", () => {
  const dir = fresh();
  assert.equal(acquireLock(dir), true);
  assert.equal(acquireLock(dir), false);
  releaseLock(dir);
  assert.equal(acquireLock(dir), true);
  const old = new Date(Date.now() - 31 * 60_000);
  utimesSync(path.join(dir, "run.lock"), old, old);
  assert.equal(acquireLock(dir), true);
  releaseLock(dir);
});
