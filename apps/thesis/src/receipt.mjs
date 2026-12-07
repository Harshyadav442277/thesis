// The only module that reads fields out of a Telegraph reply or signal record. The envelope below is
// taken from the docs, not from a paid reply (GAPS G1): re-shape it here once a probe file exists.
//
// Ask reply: { result: <node reply>, receipt: <payment> }
// Node reply: { miner_id, miner_name, intent, result_shape, field_status, result, cost_usd,
//               signal_hash, fulfillment: { payments: [{ amount_uusdc, receipt_hash }] } }

const NODE_KEYS = ["result", "signal_hash", "miner_id", "result_shape", "cost_usd"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The node reply inside an ask response body, whether or not it is wrapped. */
function nodeReply(body) {
  if (!isObject(body)) return {};
  const inner = body.result;
  const wrapped = isObject(inner) && ("receipt" in body || NODE_KEYS.some((key) => key in inner));
  return wrapped ? inner : body;
}

/** A whole, non-negative number of micro-USDC, given as a number or a digit string. */
function microAmount(value) {
  const ok = typeof value === "string" ? /^\d+$/.test(value) : Number.isInteger(value) && value >= 0;
  return ok ? Number(value) : NaN;
}

// A reply that states an odd cost is not believed. Caps never count less than the reserve anyway.
function costOf(node) {
  const payments = node.fulfillment?.payments;
  if (Array.isArray(payments) && payments.length > 0) {
    // One bad amount makes the sum NaN, so the whole fulfillment is ignored.
    const sum = payments.reduce((total, payment) => total + microAmount(payment?.amount_uusdc), 0);
    if (Number.isFinite(sum) && sum > 0) return { costUsd: sum / 1e6, costSource: "fulfillment" };
  }
  if (Number.isFinite(node.cost_usd) && node.cost_usd > 0) {
    return { costUsd: node.cost_usd, costSource: "cost_usd" };
  }
  return { costUsd: null, costSource: "reserve" };
}

const prose = (text) => /\S\s+\S/.test(text);

/**
 * The miner's own statement that it could not answer, or null. Ported from Morse `minerRefusal`
 * (telegraph-morse, src/core/receipt.ts).
 * @param {unknown} result
 */
export function refusal(result) {
  if (!isObject(result)) return null;
  const error = typeof result.error === "string" ? result.error : result.error?.message;
  if (typeof error === "string" && error.trim()) {
    const why = [result.reason, result.message, result.detail].find(
      (value) => typeof value === "string" && prose(value),
    );
    return prose(error) || !why ? error.trim() : why.trim();
  }
  const notes = Array.isArray(result.uncertainty)
    ? result.uncertainty
        .map((item) => item?.message)
        .filter((message) => typeof message === "string" && message.trim() !== "")
    : [];
  const refused = /^(rejected|error|invalid[_ ]?input|bad[_ ]?request)$/i;
  if (typeof result.verdict === "string" && refused.test(result.verdict) && notes.length > 0) {
    return notes.join(" ");
  }
  return null;
}

/**
 * @param {{body: any}} payerResult
 * @param {{plan?: import("./payer.mjs").Plan, relatedParty?: string[]}} [context]
 */
export function normalise(payerResult, { plan, relatedParty = [] } = {}) {
  const body = payerResult?.body;
  const node = nodeReply(body);
  // For a direct ask the miner we chose is authoritative, whatever the reply claims. A routed ask
  // that does not say who served it stays unknown, and is never treated as independent.
  const asked = plan?.route.kind === "direct" ? plan.route.minerId : null;
  const reported = node.miner_id != null ? String(node.miner_id) : null;
  const minerId = asked ?? reported;
  const mismatch = asked !== null && reported !== null && reported !== asked && reported !== plan.route.aka;
  const result = node.result ?? null;
  return {
    minerId,
    // On a mismatch the name belongs to the other miner.
    minerName: !mismatch && typeof node.miner_name === "string" ? node.miner_name : null,
    reportedMinerId: reported,
    mismatch,
    relatedParty: [asked, reported].some((id) => id !== null && relatedParty.includes(id)),
    intent: node.intent ?? plan?.intent ?? null,
    resultShape: node.result_shape ?? null,
    result,
    fieldStatus: node.field_status ?? null,
    signalHash: typeof node.signal_hash === "string" ? node.signal_hash : null,
    ...costOf(node),
    refusal: refusal(result),
    receiptRaw: (isObject(body) ? body.receipt : null) ?? null,
  };
}

/** A short error message from a reply that was not an answer. */
export function errorText(body) {
  if (typeof body === "string") return body.slice(0, 300) || null;
  const error = body?.error?.message ?? body?.error ?? body?.message;
  return typeof error === "string" ? error.slice(0, 300) : null;
}

/** A `GET /engine/v1/signal/{hash}` record. */
export function readSignal(record) {
  const signal = record?.signal;
  if (!isObject(signal)) return null;
  return {
    signalHash: signal.signal_hash ?? record.signal_hash ?? null,
    minerSlug: signal.miner_slug ?? null,
    minerId: signal.subnet_id ?? null,
    intent: signal.intent_id ?? null,
    walletAddress: signal.wallet_address ?? null,
    createdAt: signal.created_at ?? null,
    verified: record.verification?.verified === true,
  };
}
