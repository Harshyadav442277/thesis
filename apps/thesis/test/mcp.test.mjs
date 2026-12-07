// The MCP server: handshake, tool list, free tools, and that nothing can spend without the owner's switch.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { callTool, handle, thesisFile, TOOLS } from "../src/mcp.mjs";

const state = mkdtempSync(path.join(os.tmpdir(), "thesis-mcp-"));
const before = process.env.THESIS_STATE_DIR;
process.env.THESIS_STATE_DIR = state;
after(() => (before === undefined ? delete process.env.THESIS_STATE_DIR : (process.env.THESIS_STATE_DIR = before)));

const call = (name, args, options) => handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, options);

test("initialize echoes a known version, and an unknown method lets a newer client fall back", async () => {
  const hello = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(hello.result.protocolVersion, "2025-06-18");
  assert.deepEqual(hello.result.capabilities, { tools: {} });
  const newer = await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2030-01-01" } });
  assert.equal(newer.result.protocolVersion, "2025-11-25");
  assert.equal((await handle({ jsonrpc: "2.0", id: 3, method: "server/discover" })).error.code, -32601);
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list = await handle({ jsonrpc: "2.0", id: 4, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
});

test("buying is refused without the owner's switch, and nothing runs", async () => {
  for (const env of [{}, { THESIS_MCP_LIVE: "0" }, { THESIS_MCP_LIVE: "true" }, { TELEGRAPH_API_KEY: "k" }]) {
    const reply = await call("thesis_check", { ticker: "AAPL", price_above: 300 }, { env, run: async () => assert.fail("ran") });
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /buying is off/);
  }
});

test("with the switch on, a check runs live on the thesis the arguments describe", async () => {
  const seen = [];
  const run = async (file, options) => {
    seen.push({ thesis: JSON.parse(readFileSync(file, "utf8")), options });
    return { exitCode: 0, text: "THESIS x · receipts: thesis receipts my-msft.json --live" };
  };
  const out = await callTool("thesis_check", { ticker: "msft", price_above: 400, filings_since: "2026-11-01" }, { env: { THESIS_MCP_LIVE: "1" }, run });
  assert.equal(seen[0].options.live, true);
  assert.deepEqual(seen[0].thesis.assumptions.map((a) => a.type), ["price_floor", "no_new_filing"]);
  assert.equal(seen[0].thesis.company.ticker, "MSFT");
  assert.deepEqual(seen[0].thesis.budget, { per_run_usd: 0.6, total_usd: 2 });
  assert.equal(out.text, "THESIS x · receipts: thesis_receipts");
});

test("a bad ticker, no reason and an unknown tool are errors the agent can read", async () => {
  assert.match((await call("thesis_check", { ticker: "ZZZZ", price_above: 1 }, { env: { THESIS_MCP_LIVE: "1" } })).result.content[0].text, /not in the S&P 500/);
  assert.throws(() => thesisFile({ ticker: "AAPL" }), /at least one reason/);
  assert.equal((await call("nope", {})).error.code, -32602);
});

test("rehearsal is free, labelled and offline", async () => {
  const reply = await call("thesis_rehearse", { scenario: "relatedverify" });
  assert.match(reply.result.content[0].text, /FIXTURE RUN/);
});

test("the program speaks one JSON message per line on stdout and nothing else", async () => {
  const bin = fileURLToPath(new URL("../bin/mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [bin], { env: { ...process.env, THESIS_STATE_DIR: state } });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "thesis_rehearse", arguments: {} } },
  ].map((m) => JSON.stringify(m));
  child.stdin.end(`${lines.join("\n")}\nnot json\n`);
  await new Promise((resolve) => child.on("close", resolve));
  const replies = out.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(replies.map((r) => r.id), [1, 2, null]);
  assert.equal(replies[2].error.code, -32700);
});
