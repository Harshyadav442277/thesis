import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCheck } from "../src/check.mjs";
import { planFor } from "../src/sources.mjs";
import { loadThesis } from "../src/thesis.mjs";

const file = fileURLToPath(new URL("../theses/aapl.example.json", import.meta.url));
const NOW = Date.parse("2026-12-01T12:00:00Z");
const thesis = loadThesis(file, { now: NOW });
const [price, filing, mcap] = thesis.assumptions;

test("primary plans are direct asks with canonical params and no thesis text", () => {
  const plans = thesis.assumptions.map((a) => planFor(thesis, a, "primary", NOW));
  assert.deepEqual(plans.map((p) => p.route.minerId), ["6228", "5283", "6220"]);
  assert.deepEqual(plans.map((p) => p.params), [
    { ticker: "AAPL" },
    { entity: "CIK 0000320193 form 8-K", period: "last 31 days" },
    { asset: "Apple Inc. (AAPL)" },
  ]);
  assert.ok(!JSON.stringify(plans).includes("holds above"));
});

test("verify plans are routed, and filings have none", () => {
  assert.deepEqual(planFor(thesis, price, "verify", NOW).route, { kind: "routed" });
  assert.equal(planFor(thesis, mcap, "verify", NOW).role, "verify");
  assert.equal(planFor(thesis, filing, "verify", NOW), null);
});

test("a thesis can override a miner", () => {
  const other = { ...thesis, sources: { market_cap_floor: { minerId: "7" } } };
  assert.equal(planFor(other, mcap, "primary", NOW).route.minerId, "7");
});

test("check prints three plan lines, the worst case and a related-party warning", async () => {
  const lines = [];
  const reads = {
    getMiner: async (id) => ({ slug: { 6228: "nightshift-stock", 5283: "counterproof-filing-monitor", 6220: "verireceipt" }[id], activationStatus: "active", priceUsd: 0.01 }),
    getIntent: async () => ({}),
  };
  const cfg = { relatedParty: ["6220"], globalCapUsd: 2 };
  const code = await runCheck(file, { cfg, now: NOW, reads, log: (line) => lines.push(line) });
  assert.equal(code, 0);
  assert.equal(lines.filter((line) => line.startsWith("- ")).length, 3);
  assert.match(lines.join("\n"), /worst case per run: \$0\.55;/);
  assert.match(lines.join("\n"), /warning: #6220 is a RELATED PARTY/);
});

test("check refuses a number the node now lists under another name", async () => {
  const reads = { getMiner: async () => ({ slug: "someone-else", activationStatus: "active", priceUsd: 0.01 }), getIntent: async () => ({}) };
  const lines = [];
  const code = await runCheck(file, { cfg: { relatedParty: [], globalCapUsd: 2 }, now: NOW, reads, log: (line) => lines.push(line) });
  assert.equal(code, 1);
  assert.match(lines.join(" "), /would not be bought/);
});

test("check says the worst case is unknown when a miner is not active", async () => {
  const lines = [];
  const reads = { getMiner: async () => null, getIntent: async () => null };
  const cfg = { relatedParty: [], globalCapUsd: 2 };
  const code = await runCheck(file, { cfg, now: NOW, reads, log: (line) => lines.push(line) });
  assert.equal(code, 1);
  assert.match(lines.join("\n"), /worst case per run: unknown/);
});
