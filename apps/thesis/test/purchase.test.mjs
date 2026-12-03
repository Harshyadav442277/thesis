import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { openLedger } from "../src/ledger.mjs";
import { blocking, purchase, receiptFrom } from "../src/purchase.mjs";

const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const thesis = { id: "t-x", cadence_minutes: 60, budget: { per_run_usd: 0.6, total_usd: 2 } };
const assumption = { id: "a1" };
const plan = { intent: "I", params: { ticker: "AAPL" }, route: { kind: "direct", minerId: "1" }, role: "primary" };
const NOW = Date.parse("2026-12-01T10:00:00Z");

function setup(outcomes, extra = {}) {
  temps.push(mkdtempSync(path.join(os.tmpdir(), "thesis-purchase-")));
  const ledger = openLedger(temps.at(-1));
  const asks = [];
  const payer = {
    mode: "live",
    async ask() {
      // The pending line must be on disk before anything is sent.
      assert.equal(ledger.records().at(-1).status, "pending");
      const next = outcomes[asks.push(1) - 1];
      if (next instanceof Error) throw next;
      const body = { result: { result: { price_usd: 1 }, cost_usd: 0.01 }, receipt: {} };
      return { outcome: next, httpStatus: null, body, error: null };
    },
  };
  const ctx = {
    ledger, payer, thesis, runId: "r1", now: NOW, globalCapUsd: 2, relatedParty: [],
    priceFor: async () => 0.01, ...extra,
  };
  return { ctx, ledger, asks };
}

test("a settled key is reused in its window with no second ask", async () => {
  const { ctx, asks } = setup(["answered", "answered"]);
  assert.equal((await purchase(ctx, assumption, plan)).bought, true);
  const again = await purchase({ ...ctx, runId: "r2" }, assumption, plan);
  assert.deepEqual([again.state, again.bought, asks.length], ["settled", false, 1]);
  await purchase({ ...ctx, now: NOW + 3_600_000 }, assumption, plan);
  assert.equal(asks.length, 2);
});

for (const outcome of ["indeterminate", new Error("boom")]) {
  test(`a ${outcome instanceof Error ? "thrown" : outcome} ask is indeterminate and blocks`, async () => {
    const { ctx, ledger, asks } = setup([outcome]);
    assert.equal((await purchase(ctx, assumption, plan)).state, "indeterminate");
    assert.equal(blocking(ledger, "t-x").status, "indeterminate");
    assert.equal((await purchase(ctx, assumption, plan)).state, "blocked");
    assert.equal(asks.length, 1);
    assert.equal(ledger.spent(), 0.01);
  });
}

test("a pending record blocks, whatever the window", async () => {
  const { ledger } = setup([]);
  ledger.append({ key: "k", thesisId: "t-x", status: "pending", reservedUsd: 0.01 });
  assert.equal(blocking(ledger, "t-x").key, "k");
  assert.equal(blocking(ledger, "other"), null);
});

test("an unpaid failure costs nothing and is retried once", async () => {
  const { ctx, ledger, asks } = setup(["refused_unpaid", "refused_unpaid"]);
  assert.equal((await purchase(ctx, assumption, plan)).state, "unpaid");
  assert.equal(ledger.spent(), 0);
  assert.equal((await purchase(ctx, assumption, plan)).state, "unpaid");
  assert.equal((await purchase(ctx, assumption, plan)).state, "gave_up");
  assert.equal(asks.length, 2);
});

test("no price and no budget both buy nothing and write nothing", async () => {
  const unpriced = setup([], { priceFor: async () => null });
  assert.equal((await purchase(unpriced.ctx, assumption, plan)).state, "no_price");
  const capped = setup([], { globalCapUsd: 0.005 });
  assert.equal((await purchase(capped.ctx, assumption, plan)).state, "budget");
  assert.equal(unpriced.ledger.history().length + capped.ledger.history().length, 0);
});

test("a zero or nonsense advertised price buys nothing", async () => {
  for (const quoted of [0, -1, NaN, undefined]) {
    const { ctx, asks } = setup([], { priceFor: async () => quoted });
    assert.equal((await purchase(ctx, assumption, plan)).state, "no_price", String(quoted));
    assert.equal(asks.length, 0);
  }
});

test("an advertised price below the network floor still reserves the floor", async () => {
  const { ctx, ledger } = setup(["answered"], { priceFor: async () => 0.000001 });
  await purchase(ctx, assumption, plan);
  assert.equal(ledger.records()[0].reservedUsd, 0.01);
});

test("a routed ask reserves 0.26 without reading a price", async () => {
  const { ctx, ledger } = setup(["answered"], { priceFor: async () => assert.fail("no price read") });
  await purchase(ctx, assumption, { ...plan, route: { kind: "routed" }, role: "verify" });
  assert.equal(ledger.records()[0].reservedUsd, 0.26);
  assert.equal(ledger.records()[0].costUsd, 0.01);
  assert.equal(ledger.spent(), 0.26);
});

test("a reply naming another miner keeps the asked id and stays flagged after reuse", async () => {
  const { ctx, ledger } = setup([], { relatedParty: ["4433"] });
  ctx.payer.ask = async () => ({
    outcome: "answered", httpStatus: 200, error: null,
    body: { result: { miner_id: "4433", miner_name: "livecert", result: { price_usd: 1 } }, receipt: {} },
  });
  await purchase(ctx, assumption, plan);
  const receipt = receiptFrom(ledger.records()[0], []);
  assert.deepEqual(
    [receipt.minerId, receipt.reportedMinerId, receipt.mismatch, receipt.relatedParty, receipt.minerName],
    ["1", "4433", true, true, null],
  );
});
