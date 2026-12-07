// The browser check: payment, shared rules, second opinion. The node and the wallet are stubs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { errorText, normalise, readSignal } from "../src/receipt.mjs";
import { evaluate } from "../src/rules.mjs";
import { planFor, RELATED_PARTY } from "../src/sources.mjs";
import { compare, relatedSignal, unbound } from "../src/verify.mjs";
import { buy, purchaseCount, runCheck, Stop, worstCostUnits } from "../ui/check.js";
import { PAY_TO } from "../ui/pay.js";

const lib = { errorText, normalise, readSignal, evaluate, planFor, compare, unbound, relatedSignal, RELATED_PARTY };
const SLUGS = { 6228: "nightshift-stock", 5283: "counterproof-filing-monitor", 6220: "verireceipt" };
const minerFor = async (id) => ({ slug: SLUGS[id], activation_status: "active" });
const WALLET = "0xA27b61cA4377dBda503cFd941f08B4161bB0E3B9";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const hash = (n) => `0x${String(n).repeat(64)}`;

const thesis = {
  id: "my-aapl", name: "Apple Inc.", company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" },
  cadence_minutes: 360, budget: { per_run_usd: 0.6, total_usd: 2 },
  assumptions: [
    { id: "price-floor", text: "AAPL price stays above $300", type: "price_floor", threshold_usd: 300, warn_pct: 5 },
    { id: "no-new-8k", text: "No new 8-K filing since 2026-11-01", type: "no_new_filing", form: "8-K", since: "2026-11-01" },
  ],
};

const quote = (resource) => ({
  status: 402,
  body: { accepts: [{
    scheme: "escrow", network: "eip155:11155111", payTo: PAY_TO,
    extra: { message: `Telegraph Escrow Payment\n\nWallet: {from}\nPay To: ${PAY_TO}\nNetwork: eip155:11155111\nAmount: 10000 uUSDC\nResource: ${resource}\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}` },
  }] },
});
const answer = (minerId, name, symbol, price, signal) => ({
  status: 200,
  body: {
    miner_id: minerId, miner_name: name, intent: "STOCK_PRICE_US_EQUITY", result_shape: "intent",
    result: { symbol, price_usd: price }, field_status: { symbol: "ok", price_usd: "ok" },
    signal_hash: signal, cost_usd: 0.01,
  },
  receipt: { receipt_hash: hash("e"), amount_uusdc: 10000, epoch_id: 94, payer: WALLET.toLowerCase() },
});

/** A node that quotes, then answers a paid request from `replies`. Records every call. */
function node(replies) {
  const calls = [];
  const post = async (request) => {
    calls.push(request);
    if (!request.payment) return quote(request.minerId ? `/v1/ask/${request.minerId}` : "/v1/ask");
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { post, calls };
}

const base = (post, extra = {}) => {
  const signed = [];
  const spent = [];
  const sign = extra.sign ?? (async (message) => {
    signed.push(message);
    return "0xsignature";
  });
  const onSigned = (units, record) => spent.push([units, record]);
  const { sign: _own, ...rest } = extra;
  return { signed, spent, ctx: { lib, address: WALLET, signer: { address: WALLET, sign }, post, onSigned, minerFor, now: () => NOW, ...rest } };
};

test("counts and worst cost: a number can add a second opinion, a filing cannot", () => {
  assert.deepEqual(purchaseCount(thesis), { first: 2, most: 3 });
  assert.equal(worstCostUnits(thesis), 30_000);
});

test("a purchase signs once, sends once and records the receipt", async () => {
  const { post, calls } = node([answer("6228", "nightshift-stock", "AAPL", 290, hash("a"))]);
  const { ctx, signed, spent } = base(post);
  const plan = planFor(thesis, thesis.assumptions[0]);
  const { record, receipt } = await buy({ ...ctx, plan });
  assert.equal(signed.length, 1);
  assert.match(signed[0], /Wallet: 0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9\n/);
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].payment && calls[1].payment);
  assert.equal(spent.length, 1);
  assert.equal(spent[0][0], 10000);
  assert.equal(record.status, "settled");
  assert.equal(record.costUsd, 0.01);
  assert.equal(record.epoch, 94);
  assert.equal(record.receiptHash, hash("e"));
  assert.equal(receipt.result.price_usd, 290);
});

test("nothing is signed when the node's message is wrong, and a refused signature stops the run", async () => {
  const bad = async () => ({ status: 402, body: { accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: PAY_TO, extra: { message: "Sign in" } }] } });
  const { ctx, signed } = base(bad);
  await assert.rejects(() => buy({ ...ctx, plan: planFor(thesis, thesis.assumptions[0]) }), /Not signed/);
  assert.equal(signed.length, 0);

  const { post } = node([]);
  const refuse = base(post, { sign: async () => { throw new Error("User rejected the request"); } });
  await assert.rejects(() => buy({ ...refuse.ctx, plan: planFor(thesis, thesis.assumptions[0]) }), Stop);
  assert.equal(refuse.spent.length, 0);
});

test("a failure after signing is shown, counted and never retried", async () => {
  const { post, calls } = node([{ status: 503, body: { error: "miner busy" } }]);
  const { ctx, spent } = base(post);
  const { record, receipt } = await buy({ ...ctx, plan: planFor(thesis, thesis.assumptions[0]) });
  assert.equal(receipt, null);
  assert.equal(record.status, "unconfirmed");
  assert.equal(record.error, "miner busy");
  assert.equal(spent.length, 1);
  assert.equal(calls.length, 2);

  const lost = node([new Error("network down")]);
  const again = await buy({ ...base(lost.post).ctx, plan: planFor(thesis, thesis.assumptions[0]) });
  assert.match(again.record.error, /may have been taken/);

  const refused = node([{ status: 402, body: { error: "insufficient balance" } }]);
  await assert.rejects(() => buy({ ...base(refused.post).ctx, plan: planFor(thesis, thesis.assumptions[0]) }), Stop);
});

test("a broken price buys one routed second opinion and is confirmed by a verified, bound signal record", async () => {
  const { post, calls } = node([
    answer("6228", "nightshift-stock", "AAPL", 290, hash("a")),
    answer("40008", "CNBC Quote AAPL", "AAPL", 291, hash("b")),
    { status: 200, body: { result: { filings: [], urls: [], filing_count: 0 } } },
  ]);
  const signals = {
    [hash("b")]: { signal: { signal_hash: hash("b"), subnet_id: "40008", miner_slug: "CNBC Quote AAPL", intent_id: "STOCK_PRICE_US_EQUITY", wallet_address: WALLET.toLowerCase(), created_at: new Date(NOW + 1000).toISOString() }, verification: { verified: true } },
  };
  const { ctx } = base(post);
  const cards = [];
  const result = await runCheck({
    ...ctx, thesis, purchase: (plan, a) => buy({ ...ctx, plan, assumption: a }),
    signalFor: async (h) => signals[h], usedHashes: [], onCard: (c) => cards.push(c),
  });
  assert.equal(result.stopped, null);
  assert.equal(cards[0].status, "broken");
  assert.equal(cards[0].verification, "confirmed");
  assert.deepEqual(calls.filter((c) => c.payment).map((c) => c.minerId), ["6228", null, "5283"]);
  assert.equal(cards.length, 2, "the filing reason is still checked");
  assert.equal(cards[1].status, "holding");
});

test("a signature refusal stops the run and reports the reasons not reached", async () => {
  const { post } = node([]);
  const { ctx } = base(post, { sign: async () => { throw new Error("denied"); } });
  const cards = [];
  const result = await runCheck({
    ...ctx, thesis, purchase: (plan) => buy({ ...ctx, plan }), signalFor: async () => null, usedHashes: [], onCard: (c) => cards.push(c),
  });
  assert.match(result.stopped, /Signature not given/);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].status, "unknown");
});

test("an unreadable signal record leaves the second opinion unconfirmed", async () => {
  const { post } = node([
    answer("6228", "nightshift-stock", "AAPL", 290, hash("a")),
    answer("40008", "CNBC Quote AAPL", "AAPL", 291, hash("b")),
    { status: 200, body: { result: { filings: [], urls: [], filing_count: 0 } } },
  ]);
  const { ctx } = base(post);
  const cards = [];
  await runCheck({
    ...ctx, thesis, purchase: (plan) => buy({ ...ctx, plan }),
    signalFor: async () => { throw new Error("404"); }, usedHashes: [], onCard: (c) => cards.push(c),
  });
  assert.equal(cards[0].verification, "unconfirmed");
  assert.match(cards[0].reason, /signal record could not be read/);
});

test("a number the node now lists under another name is not paid: nothing is quoted or signed", async () => {
  for (const listed of [null, { slug: "someone-else", activation_status: "active" }, { slug: "nightshift-stock", activation_status: "inactive" }]) {
    const { post, calls } = node([]);
    const { ctx, signed } = base(post, { minerFor: async () => listed });
    await assert.rejects(() => buy({ ...ctx, plan: planFor(thesis, thesis.assumptions[0]) }), /Nothing was signed/);
    assert.equal(signed.length, 0);
    assert.equal(calls.length, 0);
  }
});

test("a reply under the miner's earlier number is still that miner", async () => {
  const { post } = node([answer("914003", "Nightshift", "AAPL", 330, hash("a"))]);
  const plan = planFor(thesis, thesis.assumptions[0]);
  assert.equal(plan.route.aka, "914003");
  const { receipt } = await buy({ ...base(post).ctx, plan });
  assert.equal(receipt.mismatch, false);
});

test("a second opinion served by our own miner confirms nothing and is labelled", async () => {
  const { post } = node([
    answer("6228", "Nightshift", "AAPL", 290, hash("a")),
    answer("6347", "LiveCert", "AAPL", 291, hash("b")),
    { status: 200, body: { result: { filings: [], urls: [], filing_count: 0 } } },
  ]);
  const signal = { signal: { signal_hash: hash("b"), subnet_id: "6347", miner_slug: "livecert", intent_id: "STOCK_PRICE_US_EQUITY", wallet_address: WALLET.toLowerCase(), created_at: new Date(NOW + 1000).toISOString() }, verification: { verified: true } };
  const { ctx } = base(post);
  const cards = [];
  const labelled = [];
  await runCheck({
    ...ctx, thesis, purchase: (plan) => buy({ ...ctx, plan }), signalFor: async () => signal, usedHashes: [],
    onCard: (c) => cards.push(c), onRelated: (record) => labelled.push(record),
  });
  assert.equal(cards[0].verification, "unconfirmed");
  assert.match(cards[0].reason, /related party/);
  assert.equal(labelled.length, 1);
  assert.equal(labelled[0].relatedParty, true);
});

test("a % drop: the first answer sets the starting point, a later one is judged against it", async () => {
  const fall = { ...thesis, assumptions: [{ id: "price-floor", text: "AAPL price has not dropped 10%", type: "price_floor", drop_pct: 10, warn_pct: 5 }] };
  const once = async (price, start, verify = []) => {
    const { post } = node([answer("6228", "Nightshift", "AAPL", price, hash("a")), ...verify]);
    const { ctx } = base(post);
    const cards = [];
    const assumptions = fall.assumptions.map((a) => (start ? { ...a, base_usd: start } : a));
    await runCheck({
      ...ctx, thesis: { ...fall, assumptions }, purchase: (plan) => buy({ ...ctx, plan }),
      signalFor: async () => null, usedHashes: [], onCard: (c) => cards.push(c),
    });
    return cards[0];
  };
  const first = await once(347);
  assert.deepEqual([first.status, first.base], ["holding", 347]);
  assert.match(first.reason, /Starting point set\. Warns below \$312\.3 \(10% under this\)/);
  const same = await once(340, 347);
  assert.deepEqual([same.status, same.base], ["holding", 347]);
  assert.equal((await once(320, 347)).status, "weakening");
  const fallen = await once(300, 347, [answer("40008", "Other", "AAPL", 301, hash("b"))]);
  assert.deepEqual([fallen.status, fallen.base, fallen.verification], ["broken", 347, "unconfirmed"]);
});
