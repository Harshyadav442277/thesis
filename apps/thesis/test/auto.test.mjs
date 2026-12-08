// Auto-check: the spending signer, the shared payment path, and the schedule. No network, no real key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { errorText, normalise, readSignal } from "../src/receipt.mjs";
import { evaluate } from "../src/rules.mjs";
import { planFor, RELATED_PARTY } from "../src/sources.mjs";
import { compare, relatedSignal, unbound } from "../src/verify.mjs";
import { createScheduler, escrowOf, INTERVAL_MS, RUN_CAP_UUSDC } from "../ui/auto.js";
import { buy } from "../ui/check.js";
import { data, PAY_TO, toFundingUnits } from "../ui/pay.js";
import { injectedSigner, spendingSigner } from "../ui/signers.js";
import { addressOf, newPrivateKey, recoverAddress } from "../ui/vendor/signer.js";

const lib = { errorText, normalise, readSignal, evaluate, planFor, compare, unbound, relatedSignal, RELATED_PARTY };
const SLUGS = { 6228: "nightshift-stock", 5283: "counterproof-filing-monitor", 6220: "verireceipt" };
const minerFor = async (id) => ({ slug: SLUGS[id], activation_status: "active" });
const NOW = Date.parse("2026-12-01T12:00:00Z");
const thesis = {
  id: "t", name: "Apple Inc.", company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" },
  assumptions: [{ id: "price-floor", text: "AAPL price stays above $300", type: "price_floor", threshold_usd: 300, warn_pct: 5 }],
};
const offer = () => ({
  status: 402,
  body: { accepts: [{
    scheme: "escrow", network: "eip155:11155111", payTo: PAY_TO,
    extra: { message: `Telegraph Escrow Payment\n\nWallet: {from}\nPay To: ${PAY_TO}\nNetwork: eip155:11155111\nAmount: 10000 uUSDC\nResource: /v1/ask/6228\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}` },
  }] },
});

test("a payment signed by the spending wallet recovers to the spending address, through the shared buy()", async () => {
  const key = newPrivateKey();
  const signer = spendingSigner(key);
  assert.equal(signer.address, addressOf(key));
  const signed = [];
  const watching = { ...signer, sign: async (message) => (signed.push(message), signer.sign(message)) };
  const calls = [];
  const post = async (request) => {
    calls.push(request);
    return request.payment ? { status: 503, body: { error: "stop here" } } : offer();
  };
  const { record } = await buy({ lib, minerFor, plan: planFor(thesis, thesis.assumptions[0]), signer: watching, post, onSigned() {}, now: () => NOW });
  const sent = JSON.parse(Buffer.from(calls[1].payment, "base64").toString("utf8"));
  assert.equal(signed.length, 1);
  assert.equal(recoverAddress(signed[0], sent.payload.signature), signer.address);
  assert.equal(sent.payload.authorization.from, signer.address);
  assert.equal(record.payer, signer.address);
  assert.equal(calls.length, 2);
});

test("the spending wallet signs only a Telegraph payment from itself", async () => {
  const signer = spendingSigner(newPrivateKey());
  const own = `Telegraph Escrow Payment\n\nWallet: ${signer.address}\nNonce: 1`;
  assert.match(await signer.sign(own), /^0x[0-9a-f]{130}$/);
  for (const bad of [
    "Sign in to evil.example",
    `Telegraph Escrow Payment\n\nWallet: 0x${"1".repeat(40)}\nNonce: 1`,
    `Wallet: ${signer.address}`,
    42,
  ]) {
    await assert.rejects(() => signer.sign(bad), /only signs Telegraph payments/);
  }
});

test("the injected wallet signer asks the wallet to personal_sign the exact bytes", async () => {
  const seen = [];
  const eth = { request: async (call) => (seen.push(call), "0xsig") };
  const signer = injectedSigner(() => eth, "0xA27b61cA4377dBda503cFd941f08B4161bB0E3B9");
  assert.equal(signer.address, "0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9");
  assert.equal(await signer.sign("hi"), "0xsig");
  assert.deepEqual(seen[0], { method: "personal_sign", params: ["0x6869", "0xA27b61cA4377dBda503cFd941f08B4161bB0E3B9"] });
});

test("funding calls depositUSDCFor(beneficiary, amount) and is capped at $5", () => {
  const to = "0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9";
  assert.equal(data.depositUSDCFor(to, 1_000_000n),
    `0x68ce4e62${"0".repeat(24)}${to.slice(2)}${"0".repeat(59)}f4240`);
  assert.equal(toFundingUnits("1"), 1_000_000n);
  assert.equal(toFundingUnits("5"), 5_000_000n);
  assert.throws(() => toFundingUnits("5.01"), /at most \$5/);
  assert.throws(() => toFundingUnits("0"), /Enter between/);
});

test("escrowOf reads the balance and says null when it cannot", async () => {
  const reply = (ok, body) => async () => ({ ok, json: async () => body });
  assert.equal(await escrowOf("0xabc", reply(true, { available: "930000" })), 930000n);
  assert.equal(await escrowOf("0xabc", reply(true, { available: "x" })), null);
  assert.equal(await escrowOf("0xabc", reply(false, {})), null);
  assert.equal(await escrowOf("0xabc", async () => { throw new Error("offline"); }), null);
});

/** A scheduler on a clock the test moves. */
function schedule({ balance = 1_000_000n, cost = 30_000, run } = {}) {
  const clock = { at: NOW };
  const ran = [];
  const scheduler = createScheduler({
    now: () => clock.at, intervalMs: INTERVAL_MS[6],
    balance: async () => balance, costOf: () => cost,
    run: run ?? (async () => (ran.push(clock.at), { stopped: null })),
  });
  return { clock, ran, scheduler };
}

test("nothing runs before the interval, then one run each interval", async () => {
  const { clock, ran, scheduler } = schedule();
  scheduler.start();
  clock.at += INTERVAL_MS[6] - 1;
  assert.equal((await scheduler.tick()).ran, false);
  clock.at += 1;
  assert.equal((await scheduler.tick()).ran, true);
  assert.equal((await scheduler.tick()).ran, false);
  clock.at += INTERVAL_MS[6];
  await scheduler.tick();
  assert.equal(ran.length, 2);
  assert.equal(scheduler.state().nextAt, clock.at + INTERVAL_MS[6]);
});

test("a run is skipped, and said so, when the balance is below the cost", async () => {
  const { clock, ran, scheduler } = schedule({ balance: 29_999n });
  scheduler.start();
  clock.at += INTERVAL_MS[6];
  const out = await scheduler.tick();
  assert.equal(ran.length, 0);
  assert.match(out.message, /Skipped: the spending wallet has \$0.029999 and a run can cost up to \$0.03/);
  assert.equal(scheduler.state().active, true);
  assert.equal(scheduler.state().nextAt, clock.at + INTERVAL_MS[6]);
  const exact = schedule({ balance: 30_000n });
  exact.scheduler.start();
  exact.clock.at += INTERVAL_MS[6];
  await exact.scheduler.tick();
  assert.equal(exact.ran.length, 1);
});

test("an unreadable balance, nothing to check, or a run above the cap is skipped", async () => {
  for (const [options, pattern] of [
    [{ balance: null }, /balance could not be read/],
    [{ cost: RUN_CAP_UUSDC + 1 }, /above the \$0.60 limit/],
  ]) {
    const { clock, ran, scheduler } = schedule(options);
    scheduler.start();
    clock.at += INTERVAL_MS[6];
    assert.match((await scheduler.tick()).message, pattern);
    assert.equal(ran.length, 0);
  }
  const clock = { at: NOW };
  const scheduler = createScheduler({
    now: () => clock.at, intervalMs: INTERVAL_MS[24], balance: async () => 1n,
    costOf: () => { throw new Error("Pick a company first."); }, run: async () => assert.fail("must not run"),
  });
  scheduler.start();
  clock.at += INTERVAL_MS[24];
  assert.match((await scheduler.tick()).message, /Skipped: Pick a company first/);
});

test("two ticks at once never start two runs", async () => {
  let release;
  let started = 0;
  const { clock, scheduler } = schedule({
    run: () => new Promise((resolve) => { started += 1; release = () => resolve({ stopped: null }); }),
  });
  scheduler.start();
  clock.at += INTERVAL_MS[6];
  const first = scheduler.tick();
  const second = await scheduler.tick();
  clock.at += INTERVAL_MS[6];
  const third = await scheduler.tick();
  assert.equal(second.ran, false);
  assert.equal(third.ran, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 1);
  assert.equal(scheduler.state().running, true);
  release();
  assert.equal((await first).ran, true);
  assert.equal(scheduler.state().running, false);
});

test("a run that stops turns auto-check off and is not retried; a busy page is tried again at the next tick", async () => {
  const stopped = schedule({ run: async () => ({ stopped: "The node refused the payment: nope" }) });
  stopped.scheduler.start();
  stopped.clock.at += INTERVAL_MS[6];
  assert.match((await stopped.scheduler.tick()).message, /^Stopped: The node refused the payment: nope Auto-check is off\.$/);
  assert.equal(stopped.scheduler.state().active, false);
  stopped.clock.at += INTERVAL_MS[6] * 3;
  assert.equal((await stopped.scheduler.tick()).ran, false);

  let busy = true;
  const calls = [];
  const again = schedule({ run: async () => (calls.push(1), busy ? null : { stopped: null }) });
  again.scheduler.start();
  again.clock.at += INTERVAL_MS[6];
  await again.scheduler.tick();
  busy = false;
  assert.equal((await again.scheduler.tick()).ran, true);
  assert.equal(calls.length, 2);
});

test("stop ends the schedule", async () => {
  const { clock, ran, scheduler } = schedule();
  scheduler.start();
  scheduler.stop();
  clock.at += INTERVAL_MS[24] * 2;
  await scheduler.tick();
  assert.equal(ran.length, 0);
});

test("switching on can make the first run due at once", async () => {
  let runs = 0;
  const scheduler = createScheduler({ now: () => 1000, intervalMs: 3_600_000, balance: async () => 1_000_000n, costOf: () => 10_000, run: async () => (runs++, { stopped: null }) });
  scheduler.start(true);
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(runs, 1);
  assert.equal(scheduler.state().nextAt, 1000 + 3_600_000);
});
