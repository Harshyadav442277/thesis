import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runReceipts, runReconcile, runStatus, runVerify } from "../src/commands.mjs";
import { acquireLock, openLedger, releaseLock } from "../src/ledger.mjs";
import { fixturePayer } from "../src/payer.mjs";
import { runThesis } from "../src/run.mjs";

const file = fileURLToPath(new URL("../theses/aapl.example.json", import.meta.url));
const NOW = Date.parse("2026-12-01T12:00:00Z");
const HOUR = 3_600_000;
const cfg = {
  apiKey: "", globalCapUsd: 2, relatedParty: ["4433", "1900999000"], expectedPayer: "",
  node: "https://node.invalid", backend: "https://backend.invalid",
};
const realFetch = globalThis.fetch;
const realStateDir = process.env.THESIS_STATE_DIR;
const temps = [];
let temp;

beforeEach(() => {
  temp = mkdtempSync(path.join(os.tmpdir(), "thesis-run-"));
  temps.push(temp);
  process.env.THESIS_STATE_DIR = temp;
  globalThis.fetch = async () => assert.fail("nothing here may use the network");
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => {
  if (realStateDir === undefined) delete process.env.THESIS_STATE_DIR;
  else process.env.THESIS_STATE_DIR = realStateDir;
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const run = (options = {}) => runThesis(file, { cfg, now: NOW, ...options });
const ledger = (mode = "FIXTURE") => openLedger(path.join(temp, mode));
const capture = (fn) => {
  const lines = [];
  return [fn((line) => lines.push(line)), () => lines.join("\n")];
};
/** A "live" run answered from the baseline fixtures, never from the network. */
const stubLive = (ask) => ({
  live: true, isTracked: () => false, cfg: { ...cfg, apiKey: "k" }, priceFor: async () => 0.01,
  payer: { mode: "live", ask },
});

test("the first run is a labelled baseline of three assumptions", async () => {
  const { exitCode, text } = await run();
  assert.equal(exitCode, 0);
  assert.equal(text.split("\n")[0], "FIXTURE RUN — NOT TELEGRAPH EVIDENCE");
  assert.match(text, /baseline, 3 assumptions/);
  assert.equal(text.match(/^• .*: HOLDING$/gm).length, 3);
  assert.equal(ledger().records().length, 3);
});

test("a repeat in the same window buys nothing and says NO_REPLY", async () => {
  await run();
  assert.deepEqual(await run({ openclaw: true }), { exitCode: 0, text: "NO_REPLY" });
  assert.equal(ledger().history().length, 6);
  assert.match((await run()).text, /no changes/);
});

test("a breach reports the two changes", async () => {
  await run();
  const { exitCode, text } = await run({ scenario: "breach", openclaw: true });
  assert.equal(exitCode, 0);
  assert.match(text, /AAPL holds above \$300: HOLDING → BROKEN/);
  assert.match(text, /No new 8-K since 2026-11-01: HOLDING → WEAKENING/);
  assert.doesNotMatch(text, /Market cap stays/);
});

test("an adverse price is checked with a routed second source", async () => {
  await run();
  const { exitCode, text } = await run({ scenario: "breach" });
  assert.equal(exitCode, 0);
  assert.match(text, /HOLDING → BROKEN \(confirmed by 2 independent sources\)/);
  assert.match(text, /routed → fixture-verifier #900001/);
  const verifies = ledger().records().filter((r) => r.role === "verify");
  assert.deepEqual(verifies.map((r) => [r.route.kind, r.reservedUsd]), [["routed", 0.26]]);
  assert.deepEqual(await run({ scenario: "breach", openclaw: true }), { exitCode: 0, text: "NO_REPLY" });
});

test("disagreeing sources never downgrade the adverse status", async () => {
  await run();
  const { text } = await run({ scenario: "contradiction" });
  assert.match(text, /HOLDING → BROKEN \(contradicted\)/);
  assert.match(text, /sources disagree: \$290\.00 \(nightshift-stock #914003\) vs \$330\.00/);
});

test("a change of verification alone is a finding", async () => {
  await run({ scenario: "breach" });
  const { text } = await run({ scenario: "contradiction", openclaw: true });
  assert.match(text, /BROKEN → BROKEN \(contradicted\) \[verification was confirmed\]/);
});

test("without a readable signal record nothing is confirmed", async () => {
  const { text } = await run({ scenario: "breach", signalFor: async () => null });
  assert.match(text, /BROKEN \(unconfirmed\)/);
  assert.match(text, /signal record could not be read/);
});

test("a related party shown only by the signal record is labelled and kept", async () => {
  const base = fixturePayer("breach");
  const signalFor = async (hash) => {
    const record = await base.signal(hash);
    record.signal.miner_slug = "listed-slug";
    return record;
  };
  const options = { cfg: { ...cfg, relatedParty: ["listed-slug"] }, signalFor, scenario: "breach" };
  const { text } = await run(options);
  assert.match(text, /BROKEN \(unconfirmed\)/);
  assert.match(text, /routed → fixture-verifier #900001 sig FIXTURE-\d+ \[RELATED PARTY\]/);
  assert.equal(ledger().records().find((r) => r.role === "verify").relatedParty, true);
  assert.equal(ledger().spent(), 0.29);
});

test("a related-party second source does not confirm", async () => {
  await run();
  const { text } = await run({ scenario: "relatedverify" });
  assert.match(text, /HOLDING → BROKEN \(unconfirmed\)/);
  assert.match(text, /routed → livecert #4433 sig FIXTURE-\d+ \[RELATED PARTY\]/);
});

test("a cap skips the verify purchase and keeps the primary status", async () => {
  const thesisCaps = { cfg: { ...cfg, globalCapUsd: 2 }, priceFor: async () => 0.15 };
  const { exitCode, text } = await run({ scenario: "breach", ...thesisCaps });
  assert.equal(exitCode, 0);
  assert.match(text, /BROKEN \(unconfirmed \(budget\)\)/);
  assert.equal(ledger().records().filter((r) => r.role === "verify").length, 0);
});

test("an indeterminate verify purchase exits 4 and keeps the primary status", async () => {
  const base = fixturePayer("breach");
  const payer = {
    mode: "live",
    ask: async (plan) =>
      plan.role === "verify"
        ? { outcome: "indeterminate", httpStatus: null, body: null, error: "TimeoutError" }
        : base.ask(plan),
  };
  const { exitCode, text } = await run({ ...stubLive(null), payer, signalFor: async () => null });
  assert.equal(exitCode, 4);
  assert.match(text, /AAPL holds above \$300: BROKEN \(unconfirmed\)/);
  assert.match(text, /payment unknown for key [0-9a-f]{64}/);
});

test("the wrong entity is unknown, never holding", async () => {
  await run();
  const { text } = await run({ scenario: "wrongentity" });
  assert.equal(text.match(/HOLDING → UNKNOWN/g).length, 3);
  assert.match(text, /wrong entity/);
  assert.match(text, /answer is about MSFT, not AAPL/);
});

test("a new filing while already weakening is reported again", async () => {
  await run({ scenario: "breach" });
  const base = fixturePayer("breach");
  const payer = {
    mode: "FIXTURE",
    async ask(plan) {
      const reply = await base.ask(plan);
      if (plan.intent.startsWith("REGULATORY")) {
        const answer = reply.body.result.result;
        answer.urls.push("https://www.sec.gov/Archives/edgar/data/320193/000000000026000009/b.htm");
        answer.filings.push("FIXTURE COMPANY 8-K filed 2026-11-30");
      }
      return reply;
    },
  };
  const { text } = await run({ scenario: "breach", now: NOW + 6 * HOUR, payer });
  assert.match(text, /WEAKENING → WEAKENING \(\+1 new filing\)/);
});

test("a cap stops buying, reports it and exits 2", async () => {
  const { exitCode, text } = await run({ cfg: { ...cfg, globalCapUsd: 2 }, priceFor: async () => 0.25 });
  assert.equal(exitCode, 2);
  assert.match(text, /budget exhausted/);
  assert.equal(ledger().records().length, 2);
  assert.match(text, /Market cap stays above \$4\.5T: UNKNOWN/);
});

test("an indeterminate purchase stops the run, blocks the next and can be reconciled", async () => {
  let asks = 0;
  const failing = stubLive(async () => {
    asks += 1;
    return { outcome: "indeterminate", httpStatus: 500, body: null, error: null };
  });
  const first = await run(failing);
  assert.equal(first.exitCode, 4);
  assert.equal(asks, 1);
  const next = await run({ ...failing, now: NOW + 12 * HOUR, openclaw: true });
  assert.equal(next.exitCode, 4);
  assert.equal(asks, 1);
  const { key } = ledger("live").records()[0];
  assert.ok(next.text.includes(key));

  const [, status] = capture((log) => runStatus(file, { cfg, live: true, log }));
  assert.ok(status().includes(key));
  assert.equal(runReconcile(key, { paid: false, note: "not in spend", log: () => {} }), 0);
  assert.equal(ledger("live").current(key).status, "resolved_unpaid");
  assert.equal(runReconcile(key, { paid: true, note: "again", log: () => {} }), 3);
  assert.equal(runReconcile("0".repeat(64), { paid: true, note: "x", log: () => {} }), 3);
});

test("a rejected key exits 3 after one ask", async () => {
  let asks = 0;
  const options = stubLive(async () => {
    asks += 1;
    return { outcome: "auth", httpStatus: 401, body: { error: "bad key" }, error: null };
  });
  const { exitCode, text } = await run(options);
  assert.deepEqual([exitCode, asks], [3, 1]);
  assert.match(text, /^auth:/);
});

test("--live refuses a tracked .env or a missing key before buying", async () => {
  assert.equal((await run({ live: true, isTracked: () => true })).exitCode, 3);
  assert.equal((await run({ live: true, isTracked: () => false })).exitCode, 3);
  assert.equal((await run({ scenario: "../x" })).exitCode, 3);
});

test("a held lock makes the second run stand down", async () => {
  const dir = path.join(temp, "FIXTURE");
  assert.equal(acquireLock(dir), true);
  assert.deepEqual(await run(), { exitCode: 0, text: "already running" });
  assert.deepEqual(await run({ openclaw: true }), { exitCode: 0, text: "NO_REPLY" });
  releaseLock(dir);
});

test("receipts are labelled and list each purchase", async () => {
  await run();
  const [code, output] = capture((log) => runReceipts(file, { cfg, log }));
  assert.equal(code, 0);
  assert.match(output(), /^FIXTURE RUN/);
  assert.match(output(), /3 purchase record\(s\); reported cost \$0\.03/);
  const [, live] = capture((log) => runReceipts(file, { cfg, live: true, log }));
  assert.equal(live(), "no purchases recorded");
});

test("verify prints the record and warns on another payer", async () => {
  const hash = `0x${"a".repeat(64)}`;
  const record = {
    signal: { miner_slug: "m", subnet_id: "4433", intent_id: "I", wallet_address: "0xABC" },
    verification: { verified: true },
  };
  const lines = [];
  const options = {
    cfg: { ...cfg, expectedPayer: "0xdef" }, reads: { signal: async () => record },
    log: (line) => lines.push(line),
  };
  assert.equal(await runVerify(hash, options), 0);
  assert.match(lines.join("\n"), /miner m #4433\nintent I\nwallet_address 0xABC\nverified true\n\[RELATED PARTY\]\nwarning:/);
  lines.length = 0;
  await runVerify(hash, { ...options, cfg: { ...cfg, expectedPayer: "0xabc" } });
  assert.doesNotMatch(lines.join("\n"), /warning/);
  assert.equal(await runVerify("0x12", options), 3);
  assert.equal(await runVerify(hash, { ...options, reads: { signal: async () => null } }), 1);
});
