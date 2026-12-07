import assert from "node:assert/strict";
import { RELATED_PARTY } from "../src/sources.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { config, ConfigError, loadEnv, stateDir } from "../src/config.mjs";

const temp = mkdtempSync(path.join(os.tmpdir(), "thesis-config-"));
after(() => rmSync(temp, { recursive: true, force: true }));

test("loadEnv returns nothing when there is no .env", () => {
  assert.deepEqual(loadEnv(path.join(temp, "missing")), {});
});

test("loadEnv reads assignments, quotes, comments, CRLF and a BOM", () => {
  writeFileSync(path.join(temp, ".env"), '﻿A=1\r\n# B=2\r\nC="x y"\r\nD=\r\n E = a=b \r\n');
  assert.deepEqual(loadEnv(temp), { A: "1", C: "x y", D: "", E: "a=b" });
});

test("config has defaults when nothing is set", () => {
  const cfg = config({ dir: path.join(temp, "missing"), env: {} });
  assert.deepEqual(cfg, {
    apiKey: "",
    backend: "https://backend.telegraphprotocol.com",
    node: "https://devnode.telegraphprotocol.com",
    relatedParty: RELATED_PARTY,
    expectedPayer: "",
    globalCapUsd: 2,
    mode: "FIXTURE",
  });
});

test("the process environment wins over .env, and live sets the mode", () => {
  writeFileSync(
    path.join(temp, ".env"),
    "THESIS_GLOBAL_CAP_USD=1.5\nTHESIS_RELATED_PARTY_MINERS= 1, 2 ,\nTELEGRAPH_NODE=http://file/\n",
  );
  const cfg = config({ live: true, dir: temp, env: { TELEGRAPH_NODE: "http://env/" } });
  assert.equal(cfg.globalCapUsd, 1.5);
  // A setting adds to the built-in list and cannot remove our own miner.
  assert.deepEqual(cfg.relatedParty, [...RELATED_PARTY, "1", "2"]);
  assert.ok(cfg.relatedParty.includes("6347") && cfg.relatedParty.includes("livecert"));
  assert.equal(cfg.node, "http://env");
  assert.equal(cfg.mode, "live");
});

test("a bad global cap is refused", () => {
  for (const cap of ["abc", "0", "-1"]) {
    const env = { THESIS_GLOBAL_CAP_USD: cap };
    assert.throws(() => config({ dir: path.join(temp, "missing"), env }), ConfigError);
  }
});

test("stateDir uses the override, then LOCALAPPDATA, then the home directory", () => {
  assert.equal(stateDir({ THESIS_STATE_DIR: temp, LOCALAPPDATA: "ignored" }), path.resolve(temp));
  assert.equal(stateDir({ LOCALAPPDATA: temp }), path.join(temp, "thesis-state"));
  assert.equal(stateDir({}), path.join(os.homedir(), "thesis-state"));
});

test("stateDir refuses a relative or OneDrive path", () => {
  assert.throws(() => stateDir({ THESIS_STATE_DIR: "state" }), ConfigError);
  assert.throws(() => stateDir({ THESIS_STATE_DIR: path.join(temp, "OneDrive", "s") }), ConfigError);
});
