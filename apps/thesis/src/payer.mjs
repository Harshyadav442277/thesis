// The two ways to get an answer: a paid Anjoman ask (escrow, API key) or a local fixture.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { APP_DIR } from "./config.mjs";

/**
 * @typedef {{intent: string, params: object, role?: "primary"|"verify",
 *   route: {kind: "direct", minerId: string} | {kind: "routed"}}} Plan
 * @typedef {{outcome: "answered"|"refused_unpaid"|"auth"|"indeterminate", httpStatus: number|null,
 *   body: any, headerNames: string[], error: string|null, startedAt: string, endedAt: string}} PayerResult
 */

const TIMEOUT_MS = 90_000;
const UNPAID = new Set([400, 404, 409, 429, 503]);

/** Removes the key, and anything shaped like one, from a string. */
export function redact(text, key = "") {
  const out = key ? String(text).split(key).join("[key]") : String(text);
  // Keys carry `_` and `-` after the prefix, so both belong to the match.
  return out.replace(/(?:anjoman|tgk)_[A-Za-z0-9_-]+/g, "[key]");
}

function outcomeFor(status) {
  if (status === 200) return "answered";
  if (status === 401 || status === 403) return "auth";
  if (UNPAID.has(status)) return "refused_unpaid";
  return "indeterminate";
}

function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** @param {{apiKey: string, backend: string}} cfg */
export function anjomanPayer(cfg) {
  const { apiKey, backend, busyWaits = [8_000, 20_000, 40_000] } = cfg;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  return {
    mode: "live",
    /**
     * One request. The only retry is for HTTP 429, which refuses it before anything is bought.
     * @param {Plan} plan @returns {Promise<PayerResult>}
     */
    async ask(plan, options) {
      let result = await this.once(plan, options);
      for (const ms of busyWaits) {
        if (result.httpStatus !== 429) break;
        await wait(ms);
        result = await this.once(plan, options);
      }
      return result;
    },
    async once(plan, { timeoutMs = TIMEOUT_MS } = {}) {
      const suffix = plan.route.kind === "direct" ? `/${encodeURIComponent(plan.route.minerId)}` : "";
      const result = {
        outcome: "indeterminate",
        httpStatus: null,
        body: null,
        headerNames: [],
        error: null,
        startedAt: new Date().toISOString(),
        endedAt: "",
      };
      try {
        const response = await fetch(`${backend}/engine/ask${suffix}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ intent: plan.intent, params: plan.params }),
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
        result.httpStatus = response.status;
        result.headerNames = [...response.headers.keys()];
        result.outcome = outcomeFor(response.status);
        result.body = parseBody(redact(await response.text(), apiKey));
      } catch (err) {
        // A 200 whose body never arrived may have been paid for. Other statuses keep their meaning.
        if (result.outcome === "answered") result.outcome = "indeterminate";
        const cause = err.cause?.code ?? err.cause?.message;
        result.error = redact(`${err.name}: ${err.message}${cause ? ` (${cause})` : ""}`, apiKey);
      }
      result.endedAt = new Date().toISOString();
      return result;
    },
  };
}

/**
 * Replies from `<root>/<scenario>/<intent>.<role>.json`. Spends nothing.
 * @param {string} scenario
 */
export function fixturePayer(scenario, root = path.join(APP_DIR, "fixtures")) {
  return {
    mode: "FIXTURE",
    /** The stand-in signal record that a fixture reply carries under `_signal`, or null. */
    async signal(hash) {
      const dir = path.join(root, scenario);
      for (const name of await readdir(dir)) {
        const record = JSON.parse(await readFile(path.join(dir, name), "utf8"))._signal;
        if (record?.signal?.signal_hash === hash) return record;
      }
      return null;
    },
    /** @param {Plan} plan @returns {Promise<PayerResult>} */
    async ask(plan) {
      const file = path.join(root, scenario, `${plan.intent}.${plan.role ?? "primary"}.json`);
      const startedAt = new Date().toISOString();
      const body = JSON.parse(await readFile(file, "utf8"));
      return {
        outcome: "answered",
        httpStatus: 200,
        body,
        headerNames: [],
        error: null,
        startedAt,
        endedAt: new Date().toISOString(),
      };
    },
  };
}
