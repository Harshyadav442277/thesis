// Paid probe: asks each primary miner once and keeps the raw replies in one file.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { envFileTracked, stateDir } from "./config.mjs";
import { anjomanPayer, redact } from "./payer.mjs";
import { normalise } from "./receipt.mjs";
import { evaluate } from "./rules.mjs";
import { DEFAULT_SOURCES } from "./sources.mjs";

/** @type {import("./payer.mjs").Plan[]} */
export const PROBES = [
  {
    intent: "STOCK_PRICE_US_EQUITY",
    params: { ticker: "AAPL" },
    route: { kind: "direct", minerId: DEFAULT_SOURCES.price_floor.minerId, aka: "914003" },
  },
  {
    intent: "REGULATORY_FILING_MONITOR_GENERAL",
    params: { entity: "CIK 0000320193 form 8-K", period: "last 90 days" },
    route: { kind: "direct", minerId: DEFAULT_SOURCES.no_new_filing.minerId, aka: "731003" },
  },
  {
    intent: "FINANCIAL_DATA_GENERAL",
    params: { asset: "Apple Inc. (AAPL)" },
    route: { kind: "direct", minerId: DEFAULT_SOURCES.market_cap_floor.minerId, aka: "774921" },
  },
];

const APPLE = { company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" } };

/**
 * One assumption per probe, in PROBES order. The thresholds are irrelevant: the only question is
 * whether the rules can read the reply, because a live run stores what the parser read.
 */
function probeAssumptions(now) {
  const since = new Date(now - 90 * 86_400_000).toISOString().slice(0, 10);
  return [
    { type: "price_floor", threshold_usd: 1 },
    { type: "no_new_filing", form: "8-K", since },
    { type: "market_cap_floor", threshold_usd: 1 },
  ];
}

async function escrowBalance(cfg) {
  try {
    const response = await fetch(`${cfg.backend}/engine/escrow/balance`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const text = redact(await response.text(), cfg.apiKey);
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: keep the text.
    }
    return { httpStatus: response.status, body, error: null };
  } catch (err) {
    return { httpStatus: null, body: null, error: redact(`${err.name}: ${err.message}`, cfg.apiKey) };
  }
}

/**
 * @param {ReturnType<import("./config.mjs").config>} cfg
 * @returns {Promise<number>} exit code
 */
export async function runProbe(cfg, { log = console.log, isTracked = envFileTracked } = {}) {
  if (isTracked()) {
    log("refusing: apps/thesis/.env is tracked by git");
    return 3;
  }
  if (!cfg.apiKey) {
    log("TELEGRAPH_API_KEY is not set");
    return 3;
  }

  const dir = path.join(stateDir(), "live");
  mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const file = path.join(dir, `probe-${startedAt.replace(/[:.]/g, "-")}.json`);
  const record = { startedAt, backend: cfg.backend, escrowBalance: null, asks: [] };
  // Rewritten after every step, so a paid reply survives a later crash.
  const save = () => writeFileSync(file, redact(JSON.stringify(record, null, 2), cfg.apiKey));

  record.escrowBalance = await escrowBalance(cfg);
  save();
  log(`probe file: ${file}`);
  const balance = record.escrowBalance;
  log(`effectiveBalance ${balance.body?.effectiveBalance ?? `n/a (HTTP ${balance.httpStatus})`}`);
  if (balance.httpStatus === 401 || balance.httpStatus === 403) {
    log("auth: the key was rejected; nothing was bought");
    return 3;
  }

  const payer = anjomanPayer(cfg);
  const outcomes = [];
  let unsigned = 0;
  let mismatched = 0;
  let unreadable = 0;
  const assumptions = probeAssumptions(Date.now());
  for (const [i, plan] of PROBES.entries()) {
    const reply = await payer.ask(plan);
    record.asks.push({
      minerId: plan.route.minerId,
      intent: plan.intent,
      params: plan.params,
      ...reply,
    });
    save();
    outcomes.push(reply.outcome);
    const receipt = normalise(reply, { plan });
    if (reply.outcome === "answered" && !receipt.signalHash) unsigned += 1;
    if (receipt.mismatch) mismatched += 1;
    log(
      `#${plan.route.minerId} ${plan.intent}: outcome ${reply.outcome} (HTTP ${reply.httpStatus ?? "none"})` +
        ` cost_usd ${receipt.costUsd ?? "n/a"} signal_hash ${receipt.signalHash ?? "n/a"}` +
        ` result_shape ${receipt.resultShape ?? "n/a"}`,
    );
    if (reply.outcome === "auth") return 3;
    if (reply.outcome !== "answered") continue;
    const read = evaluate(assumptions[i], APPLE, receipt);
    if (read.status === "unknown") {
      unreadable += 1;
      log(`stop: #${plan.route.minerId} cannot be used by the rules: ${read.reason}`);
    }
  }
  if (outcomes.includes("indeterminate")) return 4;
  if (unsigned > 0) log("stop: an answered reply has no signal_hash where receipt.mjs looks for it");
  if (mismatched > 0) log("stop: a reply names a different miner than the one asked");
  return unsigned === 0 && mismatched === 0 && unreadable === 0 && outcomes.every((outcome) => outcome === "answered") ? 0 : 1;
}
