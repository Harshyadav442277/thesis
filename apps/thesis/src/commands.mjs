// `status`, `receipts`, `verify` and `reconcile`. None of them can spend.
import { existsSync } from "node:fs";
import path from "node:path";
import { catalogue } from "./catalogue.mjs";
import { stateDir } from "./config.mjs";
import { acquireLock, openLedger, releaseLock } from "./ledger.mjs";
import { redact } from "./payer.mjs";
import { readSignal } from "./receipt.mjs";
import { banner, receiptsTable } from "./report.mjs";
import { readState } from "./run.mjs";
import { loadThesis } from "./thesis.mjs";

const modeOf = (live) => (live ? "live" : "FIXTURE");

/** The thesis and the ledger of one mode. */
function open(file, { cfg, live }) {
  const thesis = loadThesis(file, { globalCapUsd: cfg.globalCapUsd });
  const mode = modeOf(live);
  const dir = path.join(stateDir(), mode);
  const ledger = openLedger(dir);
  return { thesis, mode, dir, ledger, records: ledger.records().filter((r) => r.thesisId === thesis.id) };
}

export function runStatus(file, { cfg, live = false, log = console.log }) {
  const { thesis, mode, dir, records } = open(file, { cfg, live });
  const state = readState(dir, thesis.id);
  const lines = [`${thesis.name} (${thesis.id}), last run ${state.updatedAt ?? "never"}`];
  for (const assumption of thesis.assumptions) {
    const entry = state.assumptions[assumption.id];
    lines.push(
      entry
        ? `- ${assumption.text}: ${entry.status.toUpperCase()} since ${entry.since}`
        : `- ${assumption.text}: never checked`,
    );
  }
  for (const record of records.filter((r) => r.status === "pending" || r.status === "indeterminate")) {
    lines.push(`unresolved purchase, reconcile it: ${record.key}`);
  }
  log(banner(mode, lines.join("\n")));
  return 0;
}

export function runReceipts(file, { cfg, live = false, log = console.log }) {
  const { mode, records } = open(file, { cfg, live });
  log(banner(mode, receiptsTable(records)));
  return 0;
}

export async function runVerify(hash, { cfg, log = console.log, reads = catalogue(cfg.node) }) {
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) {
    log("verify needs a signal hash: 0x followed by 64 hex characters");
    return 3;
  }
  const signal = readSignal(await reads.signal(hash));
  if (!signal) {
    log(`no signal record could be read for ${hash}`);
    return 1;
  }
  log(`signal ${hash}`);
  log(`miner ${signal.minerSlug} #${signal.minerId}`);
  log(`intent ${signal.intent}`);
  log(`wallet_address ${signal.walletAddress || "none"}`);
  log(`verified ${signal.verified}`);
  if (cfg.relatedParty.includes(String(signal.minerId))) log("[RELATED PARTY]");
  if (!cfg.expectedPayer) {
    log("payer not checked: THESIS_EXPECTED_PAYER is not set");
  } else if (String(signal.walletAddress).toLowerCase() !== cfg.expectedPayer.toLowerCase()) {
    log(`warning: wallet_address differs from THESIS_EXPECTED_PAYER ${cfg.expectedPayer}`);
  }
  return signal.verified ? 0 : 1;
}

/** Records what the owner found out about a purchase whose payment was unknown. */
export function runReconcile(id, { paid, note, log = console.log }) {
  for (const mode of ["live", "FIXTURE"]) {
    const dir = path.join(stateDir(), mode);
    if (!existsSync(path.join(dir, "ledger.jsonl"))) continue;
    const ledger = openLedger(dir);
    if (!ledger.current(id)) continue;
    // A pending record may belong to a run that is still going.
    if (!acquireLock(dir)) {
      log("a run holds the lock; try again when it ends (a dead lock expires after 30 minutes)");
      return 1;
    }
    try {
      const record = ledger.current(id);
      if (record.status !== "pending" && record.status !== "indeterminate") {
        log(`nothing to reconcile: ${id} is ${record.status}`);
        return 3;
      }
      const status = paid ? "resolved_paid" : "resolved_unpaid";
      ledger.append({ ...record, status, note: redact(note), at: new Date().toISOString() });
      log(`${id} is now ${status} (${mode})`);
      return 0;
    } finally {
      releaseLock(dir);
    }
  }
  log(`no purchase with key ${id}`);
  return 3;
}
