import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runEvidence } from "../src/evidence.mjs";
import { openLedger } from "../src/ledger.mjs";
import { runThesis } from "../src/run.mjs";

// Every record below is synthetic and is only ever written to a temp directory.
const file = fileURLToPath(new URL("../theses/aapl.example.json", import.meta.url));
const cfg = { apiKey: "test-secret-value-123", globalCapUsd: 2, relatedParty: [] };
const realStateDir = process.env.THESIS_STATE_DIR;
const temps = [];
let temp;

beforeEach(() => {
  temp = mkdtempSync(path.join(os.tmpdir(), "thesis-evidence-"));
  temps.push(temp);
  process.env.THESIS_STATE_DIR = temp;
});
after(() => {
  if (realStateDir === undefined) delete process.env.THESIS_STATE_DIR;
  else process.env.THESIS_STATE_DIR = realStateDir;
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const exportTo = (outDir) => {
  const lines = [];
  const code = runEvidence(file, { cfg, outDir, log: (line) => lines.push(line) });
  return { code, output: lines.join("\n") };
};

const record = (extra) => ({
  key: "k1", mode: "live", thesisId: "aapl-compounder", assumptionId: "price-floor", role: "primary",
  intent: "I", status: "settled", reservedUsd: 0.01, costUsd: 0.01, signalHash: `0x${"b".repeat(64)}`,
  servedBy: { minerId: "1", minerName: "m" }, relatedParty: false, at: "2026-12-01T00:00:00Z",
  receipt: { apiKey: "x", nested: [{ authToken: "y", amount: 1 }] },
  result: { note: `echo ${cfg.apiKey} tgk_abc` }, ...extra,
});

test("with fixture state only there is nothing to export", async () => {
  await runThesis(file, { cfg });
  const out = path.join(temp, "out");
  assert.deepEqual(exportTo(out), { code: 3, output: "no live records" });
  assert.equal(existsSync(out), false);
});

test("a fixture record in the live ledger is refused", () => {
  const ledger = openLedger(path.join(temp, "live"));
  ledger.append(record({ mode: "FIXTURE" }));
  ledger.append(record({ key: "k2", signalHash: "FIXTURE-1" }));
  assert.equal(exportTo(path.join(temp, "out")).code, 3);
});

test("live records are written with signal links and without secrets", () => {
  const ledger = openLedger(path.join(temp, "live"));
  ledger.append(record({ status: "pending", signalHash: null }));
  ledger.append(record({}));
  ledger.append(record({ key: "other", thesisId: "someone-else" }));
  const out = path.join(temp, "out");
  assert.equal(exportTo(out).code, 0);
  const md = readFileSync(path.join(out, "receipts.md"), "utf8");
  const jsonl = readFileSync(path.join(out, "ledger.jsonl"), "utf8");
  assert.ok(md.includes(`https://devnode.telegraphprotocol.com/engine/v1/signal/0x${"b".repeat(64)}`));
  assert.equal(jsonl.trim().split("\n").length, 2);
  assert.deepEqual(JSON.parse(jsonl.trim().split("\n")[1]).receipt, { nested: [{ amount: 1 }] });
  assert.ok(!jsonl.includes(cfg.apiKey) && !jsonl.includes("tgk_abc"));
});
