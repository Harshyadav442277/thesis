// Price alerts: what counts as a rapid move, and what is bought, sent and remembered. Buys and sends nothing.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { movement, runPulse } from "../src/pulse.mjs";
import { pulseCommand, viaWebsite } from "../src/pulse-command.mjs";

const MIN = 60_000;
const T = Date.parse("2026-12-08T15:00:00Z");
const at = (minutesAgo, price) => ({ at: T - minutesAgo * MIN, price });

test("a rise or a fall of 3% inside an hour is a move; less is not", () => {
  assert.equal(movement([at(30, 100)], 97, T).direction, "down");
  assert.equal(movement([at(30, 100)], 103, T).direction, "up");
  assert.equal(movement([at(30, 100)], 102.9, T), null);
  assert.equal(movement([], 100, T), null);
});

test("a fall is measured from the high of the hour, not only from its start", () => {
  const move = movement([at(50, 100), at(30, 102)], 98, T);
  assert.equal(move.direction, "down");
  assert.equal(move.from.price, 102);
});

test("after a sharp swing the newer move is the one reported", () => {
  assert.equal(movement([at(50, 100), at(30, 93)], 97, T).direction, "up");
  assert.equal(movement([at(50, 93), at(30, 100)], 97, T).direction, "down");
});

test("after a gap the last stored price is the comparison, and older ones inside it are not", () => {
  assert.equal(movement([at(2000, 50), at(1000, 100)], 94, T).from.price, 100);
  assert.equal(movement([at(2000, 50), at(30, 100)], 101, T), null);
});

const answer = (price) => ({
  outcome: "answered", httpStatus: 200,
  body: { result: { miner_id: "6228", result_shape: "intent", field_status: { price_usd: "ok" }, result: { price_usd: price }, signal_hash: "0xabc" } },
});

function setup(prices) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pulse-"));
  const asked = [];
  const sent = [];
  const lines = [];
  let clock = T;
  const queue = [...prices];
  const round = (options = {}) => runPulse({
    tickers: ["TSLA"], dir, log: (l) => lines.push(l), now: () => clock,
    payer: { ask: async (plan) => (asked.push(plan), queue.shift()) },
    mail: async (m) => (sent.push(m), { ok: true }),
    ...options,
  });
  return { dir, asked, sent, lines, round, later: (m) => (clock += m * MIN), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a confirmed move sends one email, buys twice, and does not repeat inside two hours", async () => {
  const s = setup([answer(100), answer(95), answer(95.1), answer(90)]);
  await s.round();
  s.later(15);
  assert.equal((await s.round()).alerts, 1);
  assert.equal(s.asked.length, 3);
  assert.equal(s.asked[0].route.minerId, "6228");
  assert.match(s.sent[0].subject, /^TSLA down 4\.9% in 15 minutes$/);
  s.later(15);
  assert.equal((await s.round()).alerts, 0);
  assert.equal(s.sent.length, 1);
  s.done();
});

test("a move the second reading does not show sends nothing", async () => {
  const s = setup([answer(100), answer(80), answer(100.2)]);
  await s.round();
  s.later(15);
  await s.round();
  assert.equal(s.sent.length, 0);
  assert.equal(JSON.parse(readFileSync(path.join(s.dir, "pulse.json"), "utf8")).samples.TSLA.at(-1).price, 100.2);
  s.done();
});

test("a refused email fails the round and the same move is tried again", async () => {
  const s = setup([answer(100), answer(90), answer(90), answer(90), answer(90)]);
  await s.round();
  s.later(15);
  assert.equal((await s.round({ mail: async () => ({ ok: false, why: "HTTP 403" }) })).exitCode, 1);
  s.later(15);
  assert.equal((await s.round()).alerts, 1);
  s.done();
});

test("no price at all is a failure, never a quiet round", async () => {
  const s = setup([{ outcome: "refused_unpaid", httpStatus: 503, body: {} }]);
  assert.equal((await s.round()).exitCode, 1);
  s.done();
});

test("a public run log names no company and no price", async () => {
  const s = setup([answer(100), answer(90), answer(90)]);
  await s.round({ discreet: true });
  s.later(15);
  await s.round({ discreet: true });
  assert.doesNotMatch(s.lines.join("\n"), /TSLA|\$100|\$90/);
  s.done();
});

test("with nobody subscribed, or the site not set up, nothing is bought", async () => {
  const lines = [];
  for (const status of [{ ready: false, watch: [] }, { ready: true, watch: [] }]) {
    const get = async () => new Response(JSON.stringify(status));
    assert.equal(await pulseCommand({ send: true }, { env: {}, log: (l) => lines.push(l), get }), 0);
  }
  assert.match(lines.join(" "), /not set up.*Nobody is subscribed/);
});

test("the job hands the website a signed token and reports mail it could not deliver", async () => {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(url.includes("notify") ? { sent: 1, failed: 1 } : { value: "signed" }));
  };
  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: "https://id.example/t?x=1", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "r" };
  const out = await viaWebsite("https://site.example", env, send)({ ticker: "TSLA", subject: "s", text: "t", id: "i" });
  assert.match(calls[0].url, /audience=thesis-alerts$/);
  assert.equal(calls[1].init.headers.Authorization, "Bearer signed");
  assert.deepEqual(out, { ok: false, why: "1 not delivered" });
});
