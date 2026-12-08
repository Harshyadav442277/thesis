import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import { anjomanPayer, fixturePayer, redact } from "../src/payer.mjs";

// Deliberately not key-shaped, so redaction of the literal value is what is tested.
const KEY = "test-secret-value-123";
const cfg = { apiKey: KEY, backend: "https://backend.invalid" , busyWaits: [] };
const direct = {
  intent: "STOCK_PRICE_US_EQUITY",
  params: { ticker: "AAPL" },
  route: { kind: "direct", minerId: "914003" },
};
const realFetch = globalThis.fetch;
const temp = mkdtempSync(path.join(os.tmpdir(), "thesis-payer-"));
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => rmSync(temp, { recursive: true, force: true }));

test("a direct ask posts intent and params to the miner, and a routed ask has no miner", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response('{"result":{"cost_usd":0.01},"receipt":{}}', { status: 200 });
  };
  const result = await anjomanPayer(cfg).ask(direct);
  await anjomanPayer(cfg).ask({ ...direct, route: { kind: "routed" } });
  assert.equal(calls[0].url, "https://backend.invalid/engine/ask/914003");
  assert.equal(calls[1].url, "https://backend.invalid/engine/ask");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), { intent: direct.intent, params: direct.params });
  assert.deepEqual(result.body, { result: { cost_usd: 0.01 }, receipt: {} });
  assert.equal(result.httpStatus, 200);
});

const statuses = [
  [200, "answered"],
  [400, "refused_unpaid"],
  [401, "auth"],
  [403, "auth"],
  [404, "refused_unpaid"],
  [409, "refused_unpaid"],
  [422, "indeterminate"],
  [429, "refused_unpaid"],
  [500, "indeterminate"],
  [503, "refused_unpaid"],
];
for (const [status, outcome] of statuses) {
  test(`HTTP ${status} is ${outcome}, and an echoed key is removed`, async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: `bad ${KEY} anjoman_abc123 tgk_xyz9` }), { status });
    const result = await anjomanPayer(cfg).ask(direct);
    assert.equal(result.outcome, outcome);
    assert.equal(result.body.error, "bad [key] [key] [key]");
    assert.ok(!JSON.stringify(result).includes(KEY));
  });
}

test("a key-shaped value with underscores and hyphens is removed whole", () => {
  // A made-up value. No key argument, so only the shape can catch it.
  assert.equal(redact("a anjoman_9_FAKE_not-a_real-key b tgk_FAKE-x_y c"), "a [key] b [key] c");
});

for (const name of ["AbortError", "TimeoutError", "TypeError"]) {
  test(`a thrown ${name} is indeterminate and its message is redacted`, async () => {
    globalThis.fetch = async () => {
      const err = new Error(`failed with Bearer ${KEY}`, { cause: new Error(`cause ${KEY}`) });
      err.name = name;
      throw err;
    };
    const result = await anjomanPayer(cfg).ask(direct);
    assert.equal(result.outcome, "indeterminate");
    assert.equal(result.httpStatus, null);
    assert.match(result.error, new RegExp(`^${name}: failed with Bearer \\[key\\]`));
    assert.ok(!result.error.includes(KEY));
  });
}

test("a body that never arrives makes a 200 indeterminate but leaves a 401 as auth", async () => {
  for (const [status, outcome] of [[200, "indeterminate"], [401, "auth"]]) {
    globalThis.fetch = async () => ({
      status,
      headers: new Headers(),
      text: async () => {
        throw new TypeError("terminated");
      },
    });
    assert.equal((await anjomanPayer(cfg).ask(direct)).outcome, outcome);
  }
});

test("fixturePayer reads the reply for the intent and role without the network", async () => {
  mkdirSync(path.join(temp, "baseline"));
  writeFileSync(path.join(temp, "baseline", `${direct.intent}.verify.json`), '{"_fixture":"x"}');
  globalThis.fetch = async () => assert.fail("fixtures must not use the network");
  const payer = fixturePayer("baseline", temp);
  assert.equal(payer.mode, "FIXTURE");
  const result = await payer.ask({ ...direct, role: "verify" });
  assert.equal(result.outcome, "answered");
  assert.deepEqual(result.body, { _fixture: "x" });
  await assert.rejects(payer.ask(direct), { code: "ENOENT" });
});

test("only a rate-limit refusal is asked again", async () => {
  let calls = 0;
  globalThis.fetch = async () => new Response("{}", { status: (calls += 1) < 3 ? 429 : 200 });
  assert.equal((await anjomanPayer({ ...cfg, busyWaits: [0, 0, 0] }).ask(direct)).outcome, "answered");
  assert.equal(calls, 3);
  calls = 0;
  globalThis.fetch = async () => new Response("{}", { status: ((calls += 1), 502) });
  await anjomanPayer({ ...cfg, busyWaits: [0, 0, 0] }).ask(direct);
  assert.equal(calls, 1);
});
