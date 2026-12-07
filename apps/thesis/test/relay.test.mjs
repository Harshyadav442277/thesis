// The relay forwards only what the screen needs. The node is a stub: nothing here leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowed, foreign, forward } from "../relay/ask.mjs";
import { forward as ledger, target } from "../relay/ledger.mjs";

const GOOD = { minerId: "6228", intent: "STOCK_PRICE_US_EQUITY", params: { ticker: "AAPL" } };

test("allowed requests are forwarded to the right node address with only intent and params", () => {
  assert.deepEqual(allowed(GOOD), {
    url: "https://devnode.telegraphprotocol.com/engine/v1/ask/6228",
    body: { intent: "STOCK_PRICE_US_EQUITY", params: { ticker: "AAPL" } }, payment: undefined,
  });
  assert.equal(allowed({ ...GOOD, minerId: null }).url, "https://devnode.telegraphprotocol.com/engine/v1/ask");
  assert.equal(allowed({ intent: GOOD.intent, params: GOOD.params }).url.endsWith("/ask"), true);
  assert.equal(allowed({ ...GOOD, payment: "YWJj" }).payment, "YWJj");
});

test("everything else is refused", () => {
  const refused = [
    null, [], "x", {}, { ...GOOD, minerId: "1" }, { ...GOOD, intent: "WEATHER_CHECK_TEMPERATURE" },
    { ...GOOD, params: { ticker: "x".repeat(121) } }, { ...GOOD, params: { ticker: 5 } },
    { ...GOOD, params: { url: "http://evil.example" } }, { ...GOOD, params: "AAPL" }, { ...GOOD, extra: 1 },
    { ...GOOD, payment: "a b" }, { ...GOOD, payment: 5 }, { ...GOOD, payment: "A".repeat(3001) },
  ];
  for (const input of refused) assert.equal(allowed(input), null, JSON.stringify(input));
});

test("a foreign origin is refused; no origin or the same host is not", () => {
  assert.equal(foreign({ host: "thesis.example", origin: "https://evil.example" }), true);
  assert.equal(foreign({ host: "thesis.example", origin: "not a url" }), true);
  assert.equal(foreign({ host: "thesis.example", origin: "https://thesis.example" }), false);
  assert.equal(foreign({ host: "thesis.example" }), false);
});

test("forward sends the payment header once and decodes the receipt header", async () => {
  const calls = [];
  const receipt = { receipt_hash: "0xaa", amount_uusdc: 10000 };
  const send = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ miner_id: "6228" }), {
      status: 200,
      headers: { "x-payment-response": Buffer.from(JSON.stringify(receipt)).toString("base64") },
    });
  };
  const out = await forward({ ...GOOD, payment: "YWJj" }, send);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["X-PAYMENT"], "YWJj");
  assert.equal(calls[0].init.body, JSON.stringify({ intent: GOOD.intent, params: GOOD.params }));
  assert.deepEqual(out, { code: 200, json: { status: 200, body: { miner_id: "6228" }, receipt } });

  const none = await forward(GOOD, async () => new Response('{"accepts":[]}', { status: 402 }));
  assert.deepEqual(none.json, { status: 402, body: { accepts: [] }, receipt: null });
});

test("a refused request never reaches the node, and a node failure is not retried", async () => {
  let calls = 0;
  const send = async () => {
    calls += 1;
    throw new Error("down");
  };
  assert.equal((await forward({ ...GOOD, intent: "X" }, send)).code, 400);
  assert.equal(calls, 0);
  assert.equal((await forward(GOOD, send)).code, 502);
  assert.equal(calls, 1);
});

test("ledger reads only an address or a signal hash", async () => {
  const q = (text) => new URLSearchParams(text);
  const address = "0xdAd201ef02f5C1FBB8f9e931AE9B7c1bF493A39e";
  assert.equal(target(q(`address=${address}`)), `https://devnode.telegraphprotocol.com/v1/ledger/account/${address}`);
  const hash = `0x${"a1".repeat(32)}`;
  assert.equal(target(q(`signal=${hash}`)), `https://devnode.telegraphprotocol.com/engine/v1/signal/${hash}`);
  assert.equal(target(q("miner=6228")), "https://devnode.telegraphprotocol.com/api/miners/6228");
  for (const bad of ["", "miner=", "miner=../x", "miner=1/../2", "miner=nightshift", "address=0x12", "address=../x", "signal=0x12", `signal=${hash}/../x`]) {
    assert.equal(target(q(bad)), null, bad);
  }
  const out = await ledger(q(`address=${address}`), async () => new Response('{"available":"0"}', { status: 200 }));
  assert.deepEqual(out, { code: 200, json: { available: "0" } });
  assert.equal((await ledger(q("address=0x12"), async () => assert.fail("must not fetch"))).code, 400);
});
