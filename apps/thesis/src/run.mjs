// One cycle: buy each assumption's evidence, evaluate it, and report what changed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { catalogue } from "./catalogue.mjs";
import { APP_DIR, envFileTracked, stateDir } from "./config.mjs";
import { acquireLock, openLedger, releaseLock } from "./ledger.mjs";
import { anjomanPayer, fixturePayer } from "./payer.mjs";
import { blocking, purchase, receiptFrom } from "./purchase.mjs";
import { banner, notification } from "./report.mjs";
import { readSignal } from "./receipt.mjs";
import { evaluate } from "./rules.mjs";
import { planFor } from "./sources.mjs";
import { loadThesis } from "./thesis.mjs";
import { compare, isSignalHash, relatedSignal, unbound } from "./verify.mjs";

export const stateFile = (dir, thesisId) => path.join(dir, `state-${thesisId}.json`);

/** A notification is posted to chats and screens, so it never carries the local folder path. */
export function shownPath(file) {
  const relative = path.relative(path.resolve(APP_DIR, "..", ".."), path.resolve(file));
  const inside = !relative.startsWith("..") && !path.isAbsolute(relative);
  return inside ? relative.replaceAll("\\", "/") : path.basename(file);
}

export function readState(dir, thesisId) {
  try {
    return JSON.parse(readFileSync(stateFile(dir, thesisId), "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return { thesisId, updatedAt: null, assumptions: {} };
  }
}

function writeState(dir, state) {
  const file = stateFile(dir, state.thesisId);
  writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${file}.tmp`, file);
}

const evidenceOf = (record, receipt, role) => ({
  key: record.key,
  role,
  minerId: receipt.minerId,
  minerName: receipt.minerName,
  signalHash: receipt.signalHash,
  costUsd: receipt.costUsd,
  relatedParty: receipt.relatedParty,
});

/** Buys and evaluates one assumption's primary evidence. */
async function primary(ctx, assumption) {
  const plan = planFor(ctx.thesis, assumption, "primary", ctx.now);
  const bought = await purchase(ctx, assumption, plan);
  const result = {
    assumption, state: bought.state, why: bought.reason, key: bought.key,
    evidence: [], verification: "n/a", receipt: null,
  };
  if (bought.state !== "settled") {
    const why = bought.state === "budget" ? `budget exhausted, ${bought.reason}` : bought.reason;
    return { ...result, status: "unknown", observed: null, reason: `no usable answer (${why})` };
  }
  const receipt = receiptFrom(bought.record, ctx.relatedParty);
  const evaluation = evaluate(assumption, ctx.thesis, receipt, Date.parse(bought.record.at));
  return { ...result, ...evaluation, receipt, evidence: [evidenceOf(bought.record, receipt, "primary")] };
}

/** Buys a second answer for an adverse result and applies the comparison to it. */
async function secondSource(ctx, result) {
  const { assumption } = result;
  if (result.status !== "weakening" && result.status !== "broken") return null;
  const plan = planFor(ctx.thesis, assumption, "verify", ctx.now);
  if (!plan) return null;
  const bought = await purchase(ctx, assumption, plan);
  // A verify purchase the caps refuse is skipped: the primary status stands.
  if (bought.state === "budget") {
    result.verification = "unconfirmed (budget)";
    return bought;
  }
  const receipt = bought.state === "settled" ? receiptFrom(bought.record, ctx.relatedParty) : null;
  const primaryAnswer = { ...result.receipt, status: result.status, reason: result.reason, observed: result.observed };
  // A free read. Without it the second answer cannot be counted.
  const live = ctx.payer.mode === "live";
  const hash = receipt?.signalHash;
  const signal = hash && (!live || isSignalHash(hash)) ? readSignal(await ctx.signalFor(hash)) : null;
  // A fixture's stand-in record has no wallet or time to bind to.
  const binding = live && signal
    ? unbound(signal, {
        boughtAt: bought.record.at,
        usedHashes: ctx.ledger.records().filter((r) => r.key !== bought.record.key).map((r) => r.signalHash),
        expectedPayer: ctx.expectedPayer,
      })
    : null;
  const checked = compare(primaryAnswer, receipt, {
    relatedParty: ctx.relatedParty, assumption, thesis: ctx.thesis, signal, binding,
  });
  Object.assign(result, checked);
  // The record outranks the reply: label and keep a related party the reply did not admit to.
  if (receipt && !receipt.relatedParty && relatedSignal(signal, ctx.relatedParty)) {
    receipt.relatedParty = true;
    ctx.ledger.append({ ...bought.record, relatedParty: true, signalMiner: signal.minerId });
  }
  if (receipt) result.evidence.push(evidenceOf(bought.record, receipt, "verify"));
  return bought;
}

/** The new state entry, and a finding when there is something to report. */
function compareWithState(previous, result, at) {
  const { assumption, status, observed, reason, verification, evidence } = result;
  const changed = previous?.status !== status;
  const reverified = !changed && previous.verification !== verification;
  const seen = previous?.observed?.urls ?? [];
  const newFilings =
    !changed && status === "weakening" ? (observed?.urls ?? []).filter((url) => !seen.includes(url)).length : 0;
  const entry = {
    status, since: changed ? at : previous.since, lastEvidenceKeys: evidence.map((e) => e.key),
    observed, verification,
  };
  if (!changed && !reverified && newFilings === 0) return { entry, finding: null };
  const finding = {
    assumptionId: assumption.id, text: assumption.text, from: previous?.status ?? null, to: status,
    verification, reason, observed, evidence, newFilings,
    wasVerification: reverified ? previous.verification : null,
  };
  return { entry, finding };
}

async function cycle(ctx, { dir, file, openclaw }) {
  const { thesis, ledger } = ctx;
  const live = ctx.payer.mode === "live";
  const open = blocking(ledger, thesis.id);
  if (open) {
    const text = `unresolved purchase: payment unknown, nothing was bought.\nkey ${open.key}\n` +
      "Check GET {backend}/agent/spend, then run:\n" +
      `thesis reconcile ${open.key} --paid|--unpaid --note "<evidence>"`;
    return { exitCode: 4, text: banner(ctx.payer.mode, text) };
  }

  const results = [];
  let halted = null;
  const rejected = (why) => ({
    exitCode: 3,
    text: banner(ctx.payer.mode, `auth: the key was rejected, nothing further was bought. ${why}`),
  });
  const unknownPayment = (state) => state === "indeterminate" || state === "blocked";
  // Every primary purchase first, then the second opinions.
  for (const assumption of thesis.assumptions) {
    const result = await primary(ctx, assumption);
    if (result.state === "auth") return rejected(result.why);
    results.push(result);
    if (unknownPayment(result.state)) {
      halted = result;
      break;
    }
  }
  for (const result of results) {
    // After an unknown payment nothing more is bought.
    if (halted) break;
    const second = await secondSource(ctx, result);
    if (second?.state === "auth") return rejected(second.reason);
    if (second && unknownPayment(second.state)) halted = second;
  }

  for (const result of results) {
    const adverse = result.status === "weakening" || result.status === "broken";
    if (halted && adverse && result.verification === "n/a" && planFor(thesis, result.assumption, "verify", ctx.now)) {
      result.verification = "unconfirmed";
    }
  }

  const state = readState(dir, thesis.id);
  const at = new Date(ctx.now).toISOString();
  const findings = [];
  for (const result of results) {
    const { entry, finding } = compareWithState(state.assumptions[result.assumption.id], result, at);
    state.assumptions[result.assumption.id] = entry;
    if (finding) findings.push(finding);
  }
  state.updatedAt = at;
  writeState(dir, state);

  const notes = [];
  let exitCode = 0;
  if (results.some((result) => result.state === "budget")) {
    notes.push("budget exhausted: some assumptions were not bought and are unknown.");
    exitCode = 2;
  }
  if (halted) {
    notes.push(
      `payment unknown for key ${halted.key}: buying stopped. Reconcile it before the next run:` +
        ` thesis reconcile ${halted.key} --paid|--unpaid --note "<evidence>"`,
    );
    exitCode = 4;
  }
  const spend = { run: ledger.spent({ runId: ctx.runId }), thesis: ledger.spent({ thesisId: thesis.id }) };
  const text = notification(thesis, findings, spend, ctx.payer.mode, {
    openclaw,
    notes,
    receiptsCommand: `thesis receipts ${shownPath(file)}${live ? " --live" : ""}`,
    statuses: results.map((r) => ({ text: r.assumption.text, status: r.status, reason: r.reason })),
  });
  // Kept for the screen. A run with nothing to say leaves the last notification in place.
  if (findings.length > 0 || notes.length > 0) {
    state.lastNotification = { at, text };
    writeState(dir, state);
  }
  return { exitCode, text };
}

/**
 * Fixture mode unless `live`. `payer`, `priceFor` and `isTracked` are injected by tests.
 * @returns {Promise<{exitCode: number, text: string}>}
 */
export async function runThesis(file, options) {
  const {
    cfg, live = false, openclaw = false, scenario = "baseline", now = Date.now(),
    isTracked = envFileTracked,
  } = options;
  const thesis = loadThesis(file, { globalCapUsd: cfg.globalCapUsd, now });
  if (live) {
    if (isTracked()) return { exitCode: 3, text: "refusing: apps/thesis/.env is tracked by git" };
    if (!cfg.apiKey) return { exitCode: 3, text: "TELEGRAPH_API_KEY is not set" };
  } else if (!/^[a-z0-9-]+$/.test(scenario) || !existsSync(path.join(APP_DIR, "fixtures", scenario))) {
    return { exitCode: 3, text: `unknown scenario: ${scenario}` };
  }

  const dir = path.join(stateDir(), live ? "live" : "FIXTURE");
  if (!acquireLock(dir)) return { exitCode: 0, text: openclaw ? "NO_REPLY" : "already running" };
  try {
    const payer = options.payer ?? (live ? anjomanPayer(cfg) : fixturePayer(scenario));
    const ctx = {
      thesis,
      ledger: openLedger(dir),
      payer,
      signalFor: options.signalFor ?? (live ? catalogue(cfg.node).signal : payer.signal ?? (async () => null)),
      // Fixture mode makes no request at all, so its price is nominal.
      priceFor: options.priceFor ?? (live ? catalogue(cfg.node).minerPrice : async () => 0.01),
      runId: `${new Date(now).toISOString()}-${randomBytes(2).toString("hex")}`,
      now,
      scenario,
      globalCapUsd: cfg.globalCapUsd,
      relatedParty: cfg.relatedParty,
      expectedPayer: cfg.expectedPayer,
    };
    return await cycle(ctx, { dir, file, openclaw });
  } finally {
    releaseLock(dir);
  }
}
