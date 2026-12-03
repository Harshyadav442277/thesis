import assert from "node:assert/strict";
import { test } from "node:test";
import { normalise, readSignal, refusal } from "../src/receipt.mjs";

const direct = { intent: "I", params: {}, route: { kind: "direct", minerId: "914003" } };
const wrap = (node) => ({ body: { result: node, receipt: { tx: "t" } } });

test("the fulfillment payments are summed first", () => {
  const receipt = normalise(
    wrap({
      miner_id: 914003,
      cost_usd: 0.5,
      result: { price_usd: 1 },
      signal_hash: "0xabc",
      result_shape: "intent",
      field_status: { price_usd: "ok" },
      fulfillment: { payments: [{ amount_uusdc: 10000 }, { amount_uusdc: "2500" }] },
    }),
    { plan: direct },
  );
  assert.equal(receipt.costUsd, 0.0125);
  assert.equal(receipt.costSource, "fulfillment");
  assert.equal(receipt.minerId, "914003");
  assert.equal(receipt.mismatch, false);
  assert.equal(receipt.signalHash, "0xabc");
  assert.deepEqual(receipt.result, { price_usd: 1 });
  assert.deepEqual(receipt.fieldStatus, { price_usd: "ok" });
  assert.deepEqual(receipt.receiptRaw, { tx: "t" });
});

test("cost_usd is used when there are no payments", () => {
  const receipt = normalise(wrap({ cost_usd: 0.01, result: {}, fulfillment: { payments: [] } }));
  assert.equal(receipt.costUsd, 0.01);
  assert.equal(receipt.costSource, "cost_usd");
});

test("no cost at all is marked for the reserve", () => {
  const receipt = normalise(wrap({ result: {} }));
  assert.equal(receipt.costUsd, null);
  assert.equal(receipt.costSource, "reserve");
});

test("an unwrapped node reply is read too", () => {
  const receipt = normalise({ body: { signal_hash: "0x1", result: { price: 2 } } });
  assert.equal(receipt.signalHash, "0x1");
  assert.deepEqual(receipt.result, { price: 2 });
});

test("a direct ask falls back to the chosen miner, a routed ask does not", () => {
  const related = { relatedParty: ["4433"] };
  assert.equal(normalise(wrap({ result: {} }), { plan: direct }).minerId, "914003");
  const routed = { ...direct, route: { kind: "routed" } };
  assert.equal(normalise(wrap({ result: {} }), { plan: routed }).minerId, null);
  assert.equal(normalise(wrap({ miner_id: "4433" }), { plan: routed, ...related }).relatedParty, true);
});

test("a non-JSON body yields an empty receipt", () => {
  const receipt = normalise({ body: "<html>" }, { plan: direct });
  assert.equal(receipt.result, null);
  assert.equal(receipt.signalHash, null);
});

test("refusal reads an error, and a rejected verdict with uncertainty", () => {
  assert.equal(refusal({ error: "SEC EDGAR could not be read" }), "SEC EDGAR could not be read");
  assert.equal(refusal({ error: "bad_id", reason: "That is not an id." }), "That is not an id.");
  assert.equal(
    refusal({ verdict: "rejected", uncertainty: [{ message: "A hostname is required." }] }),
    "A hostname is required.",
  );
  assert.equal(refusal({ verdict: "rejected" }), null);
  assert.equal(refusal({ price_usd: 1 }), null);
  assert.equal(refusal("text"), null);
});

test("for a direct ask the asked miner is authoritative", () => {
  const read = (node, relatedParty) => normalise(wrap({ result: {}, ...node }), { plan: direct, relatedParty });
  const other = read({ miner_id: "5", miner_name: "other" }, ["4433"]);
  assert.deepEqual(
    [other.minerId, other.reportedMinerId, other.mismatch, other.relatedParty, other.minerName],
    ["914003", "5", true, false, null],
  );
  // Listed under either id.
  assert.equal(read({ miner_id: "4433" }, ["4433"]).relatedParty, true);
  assert.equal(read({ miner_id: "5" }, ["914003"]).relatedParty, true);
  assert.equal(read({}, ["914003"]).relatedParty, true);
  assert.equal(read({ miner_id: 914003 }, []).mismatch, false);
});

test("odd payment amounts discard the whole fulfillment", () => {
  const bad = [
    [], [{}], [{ amount_uusdc: 0 }], [{ amount_uusdc: -1 }], [{ amount_uusdc: 1.5 }],
    [{ amount_uusdc: "1e4" }], [{ amount_uusdc: " 5" }], [{ amount_uusdc: "" }], [{ amount_uusdc: null }],
    [{ amount_uusdc: true }], [{ amount_uusdc: 10000 }, { amount_uusdc: -5000 }],
    [{ amount_uusdc: 10000 }, { amount_uusdc: "x" }],
  ];
  for (const payments of bad) {
    const receipt = normalise(wrap({ result: {}, cost_usd: 0.02, fulfillment: { payments } }));
    assert.deepEqual([receipt.costUsd, receipt.costSource], [0.02, "cost_usd"], JSON.stringify(payments));
  }
  const mixed = [{ amount_uusdc: 0 }, { amount_uusdc: "20000" }];
  assert.equal(normalise(wrap({ result: {}, fulfillment: { payments: mixed } })).costUsd, 0.02);
});

test("a cost_usd that is not a positive number is ignored", () => {
  for (const cost of [0, -1, "0.01", null, Infinity, NaN]) {
    const receipt = normalise(wrap({ result: {}, cost_usd: cost }));
    assert.deepEqual([receipt.costUsd, receipt.costSource], [null, "reserve"], String(cost));
  }
});

test("a signal record is read from signal and verification", () => {
  const record = {
    signal: { signal_hash: "0xs", miner_slug: "m", subnet_id: "1", intent_id: "I", wallet_address: "0xA" },
    verification: { verified: true },
  };
  assert.deepEqual(readSignal(record), {
    signalHash: "0xs", minerSlug: "m", minerId: "1", intent: "I", walletAddress: "0xA", createdAt: null,
    verified: true,
  });
  assert.equal(readSignal({}), null);
  assert.equal(readSignal(null), null);
});
