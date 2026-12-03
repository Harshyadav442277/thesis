// The local screen: it must refuse foreign callers, never write, and never leak.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { LIB, startUi } from "../src/ui.mjs";

const KEY = "anjoman_seededSECRETvalue123";
const THESIS = "aapl-compounder";
const PAYER = JSON.parse(readFileSync(new URL("../evidence/settlement.json", import.meta.url), "utf8")).payer;
let dir;
let server;
let host;
const previous = process.env.THESIS_STATE_DIR;

before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "thesis-ui-"));
  process.env.THESIS_STATE_DIR = dir;
  const cfg = {
    apiKey: KEY, relatedParty: ["4433"], globalCapUsd: 2, expectedPayer: "",
    backend: "http://127.0.0.1:9", node: "http://127.0.0.1:9",
  };
  server = await startUi({ cfg, port: 0 });
  host = `127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
  if (previous === undefined) delete process.env.THESIS_STATE_DIR;
  else process.env.THESIS_STATE_DIR = previous;
});

/** `node:http`, not fetch: fetch rewrites dot segments and does not let a test set Host. */
function call(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: server.address().port, path: url, method, headers: { host, ...headers } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const state = (thesis = THESIS) => call(`/api/state?thesis=${thesis}`);

test("serves the page with a CSP and nosniff, and refuses any other Host", async () => {
  const page = await call("/");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /default-src 'self'/);
  assert.equal(page.headers["x-content-type-options"], "nosniff");
  const served = [
    "/app.css", "/app.js", "/thesis-builder.js", "/views.js", "/wallet.js", "/flow.js", "/check.js", "/pay.js", "/signers.js", "/auto.js", "/spender.js", "/vendor/signer.js", "/search.js", "/shell.js", "/checks.js",
    "/companies.json", "/lib/rules.mjs", "/lib/receipt.mjs", "/lib/money.mjs", "/lib/verify.mjs", "/lib/sources.mjs",
    "/lib/days.mjs",
  ];
  for (const url of served) {
    assert.equal((await call(url)).status, 200, url);
  }
  for (const bad of ["evil.example", "127.0.0.1", `evil.example:${server.address().port}`]) {
    assert.equal((await call("/api/theses", { headers: { host: bad } })).status, 403, bad);
  }
  const local = await call("/api/theses", { headers: { host: `localhost:${server.address().port}` } });
  assert.equal(local.status, 200);
});

test("is read-only: other methods are 404 and no request writes", async () => {
  for (const url of ["/api/demo-run", "/api/demo-reset", "/api/state", "/api/transactions"]) {
    const reply = await call(url, {
      method: "POST",
      headers: { origin: `http://${host}`, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(reply.status, 404, url);
  }
  assert.deepEqual(JSON.parse((await state()).text).records, []);
  assert.deepEqual(JSON.parse((await call("/api/transactions")).text), { purchases: [], settlement: null });
  assert.deepEqual(readdirSync(dir), []);
});

/** One settled and one pending record, with the key planted in every field that must not leave. */
function seed(extra = {}) {
  const live = path.join(dir, "live");
  mkdirSync(live, { recursive: true });
  const record = {
    key: "k1", thesisId: THESIS, assumptionId: "price-floor", role: "primary", intent: "STOCK_PRICE_US_EQUITY",
    runId: "r1", status: "settled", at: "2026-12-01T00:00:00.000Z", reservedUsd: 0.01, costUsd: 0.01,
    servedBy: { minerId: "4433", minerName: `miner ${KEY}` }, signalHash: KEY,
    receipt: { secretReceipt: KEY, epoch_id: 93, receipt_hash: KEY, payer: PAYER },
    params: { secretParam: KEY }, error: `secretError ${KEY}`,
    note: `secretNote ${KEY}`, result: { secretResult: KEY }, resultShape: "intent", ...extra,
  };
  const pending = { ...record, key: "k2", status: "pending" };
  writeFileSync(path.join(live, "ledger.jsonl"), `${JSON.stringify(record)}\n${JSON.stringify(pending)}\n`);
  const text = `THESIS x\nbody ${KEY}\nCounted against caps: receipts: C:/Users/someone/x`;
  writeFileSync(path.join(live, `state-${THESIS}.json`), JSON.stringify({ assumptions: {}, lastNotification: { text } }));
  return live;
}

test("state and transactions never carry the API key, raw receipts, parameters or errors", async () => {
  const live = seed();
  try {
    for (const url of [`/api/state?thesis=${THESIS}`, "/api/transactions", "/api/theses"]) {
      const reply = await call(url);
      assert.equal(reply.status, 200, url);
      assert.ok(!reply.text.includes(KEY), url);
      assert.ok(!/secret(Receipt|Param|Error|Note|Result)/.test(reply.text), url);
    }
    const view = JSON.parse((await state()).text);
    assert.equal(view.records.at(-1).relatedParty, true);
    assert.ok(view.notification.startsWith("body ") && !view.notification.includes("C:/Users"));
    const { purchases, settlement } = JSON.parse((await call("/api/transactions")).text);
    assert.equal(purchases.length, 1, "only settled purchases");
    assert.equal(purchases[0].epoch, 93);
    assert.equal(purchases[0].company, "Apple Inc.");
    assert.match(settlement.epochs["93"].tx, /^0x[0-9a-f]{64}$/);
  } finally {
    rmSync(live, { recursive: true, force: true });
  }
});

test("another wallet's purchases are not shown beside the committed settlement record", async () => {
  const live = seed({ receipt: { epoch_id: 93, payer: `0x${"1".repeat(40)}` } });
  try {
    assert.equal(JSON.parse((await call("/api/transactions")).text).settlement, null);
  } finally {
    rmSync(live, { recursive: true, force: true });
  }
});

test("traversal and unlisted paths are 404", async () => {
  for (const url of [
    "/../src/ui.mjs", "/..%2fsrc%2fui.mjs", "/%2e%2e/%2e%2e/package.json", "/sounds/../../.env",
    "/sounds/..\\..\\package.json", "/.env", "/index.html", "//etc/passwd", "/theses/aapl.example.json",
    "/evidence/settlement.json",
  ]) {
    assert.equal((await call(url)).status, 404, url);
  }
});

test("the screen files hold no practice-data wording and never parse text as HTML", () => {
  for (const name of ["index.html", "app.js", "app.css", "thesis-builder.js", "views.js", "wallet.js", "flow.js", "check.js", "pay.js", "search.js", "shell.js", "checks.js"]) {
    const text = readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8");
    assert.ok(!/demo|fixture|mock|innerHTML/i.test(text), name);
  }
});

test("unknown thesis is 400", async () => {
  assert.equal((await state("nope")).status, 400);
  assert.equal((await state("..%2Fpackage")).status, 400);
  assert.equal((await call("/api/state")).status, 400);
});

test("the shared rules the browser imports need nothing from node and only each other", () => {
  for (const name of LIB) {
    const text = readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
    for (const [, from] of text.matchAll(/^import .* from "(.*)";/gm)) {
      assert.ok(/^\.\/[a-z]+\.mjs$/.test(from) && LIB.includes(from.slice(2)), `${name} imports ${from}`);
    }
  }
});
