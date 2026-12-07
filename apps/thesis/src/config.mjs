// Configuration. Nothing here prints or logs a value read from the environment.
import { execFileSync } from "node:child_process";
import { RELATED_PARTY } from "./sources.mjs";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** apps/thesis, independent of the working directory. */
export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export class ConfigError extends Error {
  name = "ConfigError";
}

/** True when git tracks apps/thesis/.env. `--live` refuses to run then. */
export function envFileTracked() {
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", ".env"], { cwd: APP_DIR, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads `<dir>/.env`. A missing file is an empty result.
 * @param {string} dir
 * @returns {Record<string, string>}
 */
export function loadEnv(dir) {
  let text;
  try {
    text = readFileSync(path.join(dir, ".env"), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new ConfigError(`cannot read .env (${err.code})`);
  }
  const out = {};
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2];
    out[match[1]] = value;
  }
  return out;
}

/**
 * Where the ledger, cache and probe files live. Absolute and outside OneDrive.
 * @param {Record<string, string | undefined>} [env]
 */
export function stateDir(env = process.env) {
  const override = env.THESIS_STATE_DIR;
  if (override && !path.isAbsolute(override)) {
    throw new ConfigError("THESIS_STATE_DIR must be an absolute path");
  }
  const dir = path.resolve(override || path.join(env.LOCALAPPDATA ?? os.homedir(), "thesis-state"));
  if (dir.split(path.sep).some((part) => /^onedrive/i.test(part))) {
    throw new ConfigError(`state directory must be outside OneDrive: ${dir}`);
  }
  return dir;
}

/**
 * A non-empty process environment variable wins over `.env`.
 * @param {{live?: boolean, dir?: string, env?: Record<string, string | undefined>}} [options]
 */
export function config({ live = false, dir = APP_DIR, env = process.env } = {}) {
  const file = loadEnv(dir);
  const get = (name, fallback = "") => env[name] || file[name] || fallback;
  const globalCapUsd = Number(get("THESIS_GLOBAL_CAP_USD", "2.00"));
  if (!Number.isFinite(globalCapUsd) || globalCapUsd <= 0) {
    throw new ConfigError("THESIS_GLOBAL_CAP_USD must be a number greater than 0");
  }
  const url = (name, fallback) => get(name, fallback).replace(/\/+$/, "");
  return {
    apiKey: get("TELEGRAPH_API_KEY"),
    backend: url("TELEGRAPH_BACKEND", "https://backend.telegraphprotocol.com"),
    node: url("TELEGRAPH_NODE", "https://devnode.telegraphprotocol.com"),
    // The setting adds to the built-in list; it can never remove our own miner from it.
    relatedParty: [...new Set([...RELATED_PARTY, ...get("THESIS_RELATED_PARTY_MINERS")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)])],
    expectedPayer: get("THESIS_EXPECTED_PAYER"),
    globalCapUsd,
    mode: live ? "live" : "FIXTURE",
  };
}
