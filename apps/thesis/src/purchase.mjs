// One purchase: reuse, reserve, write `pending`, ask once, record the outcome. Never retries.
import { AUDIT_SOURCES } from "./audit.mjs";
import { key, stableJson } from "./ledger.mjs";
import { MIN_RESERVE_USD, RESERVE_ROUTED_USD } from "./money.mjs";
import { errorText, normalise } from "./receipt.mjs";
import { windowIndex } from "./thesis.mjs";

const STATUS = {
  answered: "settled",
  refused_unpaid: "failed_unpaid",
  auth: "failed_unpaid",
  indeterminate: "indeterminate",
};

/**
 * The first purchase of this thesis whose payment is unknown. It blocks all further buying. An audit step is the
 * exception: it is one of many small pieces, it keeps its place in the ledger, and its window is never re-bought.
 */
export const blocking = (ledger, thesisId) =>
  ledger.records().find(
    (r) => r.thesisId === thesisId && (r.status === "pending" || r.status === "indeterminate")
      && !Object.hasOwn(AUDIT_SOURCES, r.role),
  ) ?? null;

/** Unpaid attempts that count towards the one retry. A rejected key does not. */
const unpaidAttempts = (ledger, id) =>
  ledger.history().filter(
    (r) => r.key === id && r.status === "failed_unpaid" && r.httpStatus !== 401 && r.httpStatus !== 403,
  ).length;

/** The receipt of a settled record, in the shape `rules.evaluate` reads. */
export function receiptFrom(record, relatedParty = []) {
  const { minerId, minerName } = record.servedBy;
  return {
    minerId,
    minerName,
    reportedMinerId: record.servedBy.reportedMinerId ?? null,
    mismatch: record.mismatch === true,
    relatedParty:
      record.relatedParty ||
      relatedParty.includes(minerId) ||
      relatedParty.includes(record.servedBy.reportedMinerId),
    intent: record.intent,
    resultShape: record.resultShape,
    result: record.result,
    fieldStatus: record.fieldStatus,
    signalHash: record.signalHash,
    costUsd: record.costUsd,
    costSource: record.costSource,
    refusal: record.refusal,
    receiptRaw: record.receipt,
  };
}

/**
 * @param {{ledger, payer, thesis, runId: string, now: number, scenario?: string,
 *   globalCapUsd: number, relatedParty: string[], priceFor: (minerId: string) => Promise<number|null>}} ctx
 * @returns {Promise<{state: "settled"|"no_price"|"budget"|"gave_up"|"paid_no_answer"|"blocked"|
 *   "unpaid"|"auth"|"indeterminate", record: any, reason: string, bought: boolean}>}
 */
export async function purchase(ctx, assumption, plan) {
  const { ledger, payer, thesis, runId, now } = ctx;
  const window = windowIndex(thesis, now);
  const id = key([
    thesis.id, assumption.id, plan.role, plan.intent, stableJson(plan.params), stableJson(plan.route),
    window, ...(payer.mode === "FIXTURE" ? [ctx.scenario] : []),
  ]);
  const done = (state, record, reason = "", bought = false) => ({ state, record, reason, bought, key: id });

  const current = ledger.current(id);
  if (current?.status === "settled") return done("settled", current);
  if (current?.status === "pending" || current?.status === "indeterminate") {
    return done("blocked", current, "payment unknown");
  }
  if (current?.status === "resolved_paid") return done("paid_no_answer", current, "paid but no answer recorded");
  if (current?.status === "failed_unpaid" && unpaidAttempts(ledger, id) >= 2) {
    return done("gave_up", current, "already failed twice in this window");
  }

  const quoted = plan.route.kind === "direct" ? await ctx.priceFor(plan.route.minerId, plan.route.slug) : RESERVE_ROUTED_USD;
  // Zero, negative, missing and non-numeric prices are all refused.
  if (!(Number.isFinite(quoted) && quoted > 0)) {
    return done("no_price", null, `miner ${plan.route.minerId} is not active or its price is unreadable`);
  }
  const price = Math.max(quoted, MIN_RESERVE_USD);
  const cap = ledger.reserve({ thesisId: thesis.id, runId }, price, {
    perRunUsd: thesis.budget.per_run_usd,
    totalUsd: thesis.budget.total_usd,
    globalUsd: ctx.globalCapUsd,
  });
  if (!cap.ok) return done("budget", null, cap.reason);

  const pending = {
    v: 1, key: id, mode: payer.mode, runId, thesisId: thesis.id, assumptionId: assumption.id,
    role: plan.role, intent: plan.intent, route: plan.route, params: plan.params, window,
    ...(payer.mode === "FIXTURE" ? { scenario: ctx.scenario } : {}),
    status: "pending", reservedUsd: price, costUsd: null, costSource: "reserve",
    servedBy: { minerId: plan.route.minerId ?? null, minerName: null }, relatedParty: false, mismatch: false,
    signalHash: null, receipt: null, resultShape: null, result: null, fieldStatus: null,
    refusal: null, httpStatus: null, error: null, at: new Date().toISOString(),
  };
  ledger.append(pending);

  let reply;
  try {
    reply = await payer.ask(plan);
  } catch (err) {
    // A fixture cannot charge. Anything else may have.
    const outcome = payer.mode === "FIXTURE" ? "refused_unpaid" : "indeterminate";
    reply = { outcome, httpStatus: null, body: null, error: `${err.name}: ${err.code ?? "ask failed"}` };
  }
  const receipt = normalise(reply, { plan, relatedParty: ctx.relatedParty });
  const status = STATUS[reply.outcome] ?? "indeterminate";
  const record = {
    ...pending,
    status,
    costUsd: status === "settled" ? receipt.costUsd : null,
    costSource: status === "settled" ? receipt.costSource : "reserve",
    servedBy: {
      minerId: receipt.minerId, minerName: receipt.minerName, reportedMinerId: receipt.reportedMinerId,
    },
    relatedParty: receipt.relatedParty,
    mismatch: receipt.mismatch,
    signalHash: receipt.signalHash,
    receipt: receipt.receiptRaw,
    resultShape: receipt.resultShape,
    result: receipt.result,
    fieldStatus: receipt.fieldStatus,
    refusal: receipt.refusal,
    httpStatus: reply.httpStatus,
    error: reply.error ?? (status === "settled" ? null : errorText(reply.body)),
    at: new Date().toISOString(),
  };
  ledger.append(record);

  if (status === "settled") return done("settled", record, "", true);
  const why = `${reply.outcome}${reply.httpStatus ? ` (HTTP ${reply.httpStatus})` : ""}` +
    `${record.error ? `: ${record.error}` : ""}`;
  if (reply.outcome === "auth") return done("auth", record, why, true);
  return done(status === "indeterminate" ? "indeterminate" : "unpaid", record, why, true);
}
