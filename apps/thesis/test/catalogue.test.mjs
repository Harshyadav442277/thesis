import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { catalogue } from "../src/catalogue.mjs";

const temp = mkdtempSync(path.join(os.tmpdir(), "thesis-catalogue-"));
const realFetch = globalThis.fetch;
const realStateDir = process.env.THESIS_STATE_DIR;
process.env.THESIS_STATE_DIR = temp;
after(() => {
  globalThis.fetch = realFetch;
  if (realStateDir === undefined) delete process.env.THESIS_STATE_DIR;
  else process.env.THESIS_STATE_DIR = realStateDir;
  rmSync(temp, { recursive: true, force: true });
});

test("prices come from an active miner and the list is cached", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json([
      { id: "1", slug: "a", activation_status: "active", min_price_usdc: 10000 },
      { id: "2", slug: "b", activation_status: "pending", min_price_usdc: 10000 },
      { id: "3", slug: "c", activation_status: "active" },
    ]);
  };
  const reads = catalogue("https://node.invalid");
  assert.equal(await reads.minerPrice("1"), 0.01);
  assert.equal(await reads.minerPrice("2"), null);
  assert.equal(await reads.minerPrice("3"), null);
  assert.equal(await reads.minerPrice("4"), null);
  assert.equal(calls, 1);
});

test("failures are null, never thrown", async () => {
  const reads = catalogue("https://down.invalid");
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  assert.equal(await reads.getIntent("X"), null);
  assert.equal(await reads.minerPrice("1"), null);
  globalThis.fetch = async () => new Response("nope", { status: 500 });
  assert.equal(await reads.signal("0xabc"), null);
});
