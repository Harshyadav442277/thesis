// Exports live purchase records for the submission. Fixture records are never exported.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { APP_DIR, stateDir } from "./config.mjs";
import { openLedger } from "./ledger.mjs";
import { usd } from "./money.mjs";
import { redact } from "./payer.mjs";
import { loadThesis } from "./thesis.mjs";

const SIGNAL_URL = "https://devnode.telegraphprotocol.com/engine/v1/signal/";
const SECRET_KEY = /key|token|auth/i;

const isLive = (record) => record.mode === "live" && !String(record.signalHash).startsWith("FIXTURE");

function scrub(value) {
  if (Array.isArray(value)) return value.map(scrub);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([name]) => !SECRET_KEY.test(name)).map(([name, item]) => [name, scrub(item)]),
  );
}

function row(record) {
  const link = /^0x[0-9a-f]{64}$/i.test(record.signalHash ?? "")
    ? `[${record.signalHash}](${SIGNAL_URL}${record.signalHash})`
    : "none";
  const cost = record.costUsd === null ? "not reported" : usd(record.costUsd);
  const miner = `${record.servedBy.minerName ?? "miner"} #${record.servedBy.minerId ?? "unknown"}`;
  const cells = [
    record.at, record.assumptionId, record.role, record.intent,
    `${miner}${record.relatedParty ? " [RELATED PARTY]" : ""}`, record.status, cost, link,
    record.receipt?.receipt_hash ?? "none",
  ];
  return `| ${cells.map((cell) => String(cell).replaceAll("|", "\\|")).join(" | ")} |`;
}

const payers = (records) =>
  [...new Set(records.map((r) => r.receipt?.payer).filter(Boolean))].map((p) => `\`${p}\``).join(", ") || "none";

function table(thesis, records) {
  return [
    `# Purchase records: ${thesis.id}`,
    "",
    "Network: Telegraph testnet (devnode), test USDC on Ethereum Sepolia. These are the author's own runs",
    "(internal testing), not external demand. Cost is what the reply reported. `ledger.jsonl` holds every",
    "state change. A purchase sent to or served by a listed related party is marked.",
    "",
    `Paying wallet named on the receipts: ${payers(records)}. Purchases are charged to its escrow balance and`,
    "settled in batches, so the per-purchase evidence is the Telegraph receipt hash and the signal record.",
    "",
    "| Time (UTC) | Assumption | Role | Intent | Miner | Status | Reported cost | Signal record | Telegraph receipt |",
    "|---|---|---|---|---|---|---|---|---|",
    ...records.map(row),
    "",
  ].join("\n");
}

export function runEvidence(file, { cfg, log = console.log, outDir } = {}) {
  const thesis = loadThesis(file, { globalCapUsd: cfg.globalCapUsd });
  const ledger = openLedger(path.join(stateDir(), "live"));
  const mine = (record) => record.thesisId === thesis.id && isLive(record);
  const records = ledger.records().filter(mine);
  if (records.length === 0) {
    log("no live records");
    return 3;
  }
  const dir = outDir ?? path.join(APP_DIR, "evidence", thesis.id);
  mkdirSync(dir, { recursive: true });
  const clean = (text) => redact(text, cfg.apiKey);
  const lines = ledger.history().filter(mine).map((r) => JSON.stringify({ ...r, receipt: scrub(r.receipt) }));
  writeFileSync(path.join(dir, "ledger.jsonl"), clean(`${lines.join("\n")}\n`));
  writeFileSync(path.join(dir, "receipts.md"), clean(table(thesis, records)));
  log(`wrote ${records.length} live record(s) to ${dir}`);
  return 0;
}
