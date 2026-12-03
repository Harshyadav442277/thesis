import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runProbe } from "../src/probe.mjs";

const KEY = "test-secret-value-123";
const cfg = { apiKey: KEY, backend: "https://backend.invalid" };
const realFetch = globalThis.fetch;
const realStateDir = process.env.THESIS_STATE_DIR;
const temps = [];
let temp;

beforeEach(() => {
  temp = mkdtempSync(path.join(os.tmpdir(), "thesis-probe-"));
  temps.push(temp);
  process.env.THESIS_STATE_DIR = temp;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => {
  if (realStateDir === undefined) delete process.env.THESIS_STATE_DIR;
  else process.env.THESIS_STATE_DIR = realStateDir;
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const PAYLOADS = {
  914003: { symbol: "AAPL", price_usd: 300 },
  731003: { filing_count: 0, filings: [], urls: [] },
  774921: { asset: "Apple Inc. (AAPL)", market_cap_usd: 4e12 },
};

/** Stubs fetch and runs the probe, returning what was called and printed. */
async function probe(askStatus, { balanceStatus = 200, isTracked = () => false, payloads = PAYLOADS } = {}) {
  const urls = [];
  const lines = [];
  globalThis.fetch = async (url, init) => {
    urls.push(url);
    if (url.endsWith("/engine/escrow/balance")) {
      return new Response('{"effectiveBalance":"1.00"}', { status: balanceStatus });
    }
    const payload = payloads[url.split("/").pop()];
    const fieldStatus = Object.fromEntries(Object.keys(payload ?? {}).map((name) => [name, "ok"]));
    const body = {
      result: {
        cost_usd: 0.01, signal_hash: "0xabc", result_shape: "intent",
        result: payload, field_status: fieldStatus,
      },
      echo: KEY,
    };
    return new Response(JSON.stringify(body), {
      status: askStatus,
      headers: { "x-session": "header-value-not-kept" },
    });
  };
  const code = await runProbe(cfg, { log: (line) => lines.push(line), isTracked });
  return { code, urls, output: lines.join("\n") };
}

function probeFile() {
  const dir = path.join(temp, "live");
  const [name, ...rest] = readdirSync(dir);
  assert.equal(rest.length, 0);
  return { path: path.join(dir, name), text: readFileSync(path.join(dir, name), "utf8") };
}

test("three asks go into one file, with header names only and no key", async () => {
  const { code, urls, output } = await probe(200);
  assert.equal(code, 0);
  assert.deepEqual(
    urls.slice(1).map((url) => url.split("/").pop()),
    ["914003", "731003", "774921"],
  );
  const file = probeFile();
  const record = JSON.parse(file.text);
  assert.equal(record.asks.length, 3);
  assert.equal(record.asks[0].httpStatus, 200);
  assert.ok(record.asks[0].headerNames.includes("x-session"));
  assert.ok(!file.text.includes("header-value-not-kept"));
  assert.ok(!file.text.includes(KEY));
  assert.ok(!output.includes(KEY));
  assert.ok(output.includes(`probe file: ${file.path}`));
  assert.ok(output.includes("effectiveBalance 1.00"));
  assert.ok(output.includes("cost_usd 0.01 signal_hash 0xabc result_shape intent"));
});

test("a signed reply the rules cannot read fails the probe", async () => {
  for (const payloads of [
    {},
    { ...PAYLOADS, 774921: { market_cap_usd: 4e12 } },
    { ...PAYLOADS, 914003: { price: 300 } },
  ]) {
    temp = mkdtempSync(path.join(os.tmpdir(), "thesis-probe-"));
    temps.push(temp);
    process.env.THESIS_STATE_DIR = temp;
    const { code, urls, output } = await probe(200, { payloads });
    assert.equal(code, 1);
    // All three are still asked, so the file shows every shape.
    assert.equal(urls.length, 4);
    assert.match(output, /stop: #\d+ cannot be used by the rules: /);
  }
});

test("an auth outcome stops after the first ask", async () => {
  const { code, urls } = await probe(401);
  assert.equal(code, 3);
  assert.equal(urls.length, 2);
  assert.equal(JSON.parse(probeFile().text).asks.length, 1);
});

test("a rejected key at the balance check buys nothing", async () => {
  const { code, urls } = await probe(200, { balanceStatus: 401 });
  assert.equal(code, 3);
  assert.equal(urls.length, 1);
});

test("an indeterminate ask exits 4 and a refusal exits 1", async () => {
  assert.equal((await probe(500)).code, 4);
  temp = mkdtempSync(path.join(os.tmpdir(), "thesis-probe-"));
  temps.push(temp);
  process.env.THESIS_STATE_DIR = temp;
  assert.equal((await probe(503)).code, 1);
});

test("a tracked .env stops the probe before any request", async () => {
  const { code, urls } = await probe(200, { isTracked: () => true });
  assert.equal(code, 3);
  assert.equal(urls.length, 0);
});

test("the CLI refuses probe without --live", () => {
  const bin = fileURLToPath(new URL("../bin/thesis.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [bin, "probe"], { encoding: "utf8" });
  assert.equal(run.status, 3);
  assert.equal(run.stdout.trim(), "probe needs --live (it spends about $0.03 of escrow)");
});
