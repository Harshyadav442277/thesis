// One check: buy each reason's answer with a wallet signature, apply the shared rules, ask for a second
// opinion on bad news about a number. No DOM and no globals; the rules arrive as `lib`.
import { authorize, envelope, MAX_UUSDC, randomNonce, readQuote } from "./pay.js";

const SECOND = new Set(["price_floor", "market_cap_floor"]);

/** A fall of `pct` per cent from `base`, to the cent so it reads cleanly. */
const floorOf = (base, pct) => Math.round(base * (100 - pct)) / 100;

/** The assumption the rules judge. Before a starting point exists the floor is as low as a number can be. */
function floored(assumption) {
  if (!assumption.drop_pct) return assumption;
  const base = assumption.base_usd;
  return { ...assumption, threshold_usd: base ? floorOf(base, assumption.drop_pct) : Number.MIN_VALUE };
}

const shownUsd = (value, type) => (type === "market_cap_floor"
  ? `$${(value / 1e12).toFixed(3)}T`
  : `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

/** Keeps the starting point on the card, and says so on the check that set it. */
function startingPoint(card, assumption) {
  if (!assumption.drop_pct || !card.observed) return;
  card.base = assumption.base_usd ?? card.observed.value;
  const floor = floorOf(card.base, assumption.drop_pct);
  if (!assumption.base_usd) {
    card.reason = `Starting point set. Warns below ${shownUsd(floor, assumption.type)} (${assumption.drop_pct}% under this)`;
  }
}
const ADVERSE = new Set(["broken", "weakening"]);

/** Purchases always made, and the most that can be made if every number is bad news. */
export function purchaseCount(thesis, auditCount = () => 0) {
  const written = thesis.assumptions.filter((a) => a.type === "claim").length;
  const first = thesis.assumptions.length - written + auditCount(written);
  return { first, most: first + thesis.assumptions.filter((a) => SECOND.has(a.type)).length };
}

export const worstCostUnits = (thesis, auditCount) => purchaseCount(thesis, auditCount).most * MAX_UUSDC;

/** Ends the whole run: no further signature should be asked for. */
export class Stop extends Error {}

/**
 * One purchase. Asked for a price, signed once, sent once; never retried.
 * @param {{plan, signer: {address: string, sign: Function}, post: Function, lib, onSigned: Function,
 *   minerFor: (id: string) => Promise<object|null>, now?: Function}} ctx
 */
export async function buy({ plan, signer, post, lib, onSigned, minerFor, now = Date.now }) {
  const minerId = plan.route.kind === "direct" ? plan.route.minerId : null;
  const ask = { minerId, intent: plan.intent, params: plan.params };
  const why = (reply) => lib.errorText(reply.body) ?? `HTTP ${reply.status}`;

  // Free, and before any signature: a number that moved to another miner must not be paid.
  if (plan.route.slug) {
    const miner = await minerFor(minerId).catch(() => null);
    if (miner?.slug !== plan.route.slug || miner.activation_status !== "active") {
      throw new Error(`Not bought: the node no longer lists #${minerId} as an active ${plan.route.slug}. Nothing was signed.`);
    }
  }
  let offer = await post(ask);
  // A rate-limit refusal comes before any signature, so waiting and asking again costs nothing.
  for (const ms of [3000, 8000]) {
    if (offer.status !== 429) break;
    await new Promise((done) => setTimeout(done, ms));
    offer = await post(ask);
  }
  if (offer.status !== 402) throw new Error(`No price from the node: ${why(offer)}`);
  const { message, authorization } = authorize(readQuote(offer.body, minerId), signer.address, now(), randomNonce());
  let signature;
  try {
    signature = await signer.sign(message);
  } catch (err) {
    throw new Stop(`Signature not given: ${err.message ?? "the wallet refused"}`);
  }

  const record = {
    key: authorization.nonce, at: new Date(now()).toISOString(), role: plan.role, intent: plan.intent,
    minerId, minerName: null, status: "unconfirmed", costUsd: null, signalHash: null, receiptHash: null,
    payer: authorization.from, epoch: null, relatedParty: false, error: null,
  };
  onSigned(Number(authorization.value), record);
  let reply;
  try {
    reply = await post({ ...ask, payment: envelope(signature, authorization) });
  } catch (err) {
    record.error = `No reply after signing (the payment may have been taken): ${err.message}`;
    return { record, receipt: null };
  }
  if (reply.status !== 200) {
    record.error = why(reply);
    if ([401, 402, 403].includes(reply.status)) {
      throw Object.assign(new Stop(`The node refused the payment: ${record.error}`), { record });
    }
    return { record, receipt: null };
  }
  const receipt = lib.normalise({ body: reply.body }, { plan, relatedParty: lib.RELATED_PARTY });
  Object.assign(record, {
    status: "settled",
    minerId: receipt.minerId,
    minerName: receipt.minerName,
    costUsd: Number(reply.receipt?.amount_uusdc ?? authorization.value) / 1e6,
    signalHash: receipt.signalHash,
    receiptHash: reply.receipt?.receipt_hash ?? null,
    epoch: Number.isInteger(reply.receipt?.epoch_id) ? reply.receipt.epoch_id : null,
    relatedParty: receipt.relatedParty,
  });
  return { record, receipt };
}

async function secondOpinion(ctx, thesis, assumption, first, card) {
  const { lib, purchase, signalFor, address, usedHashes, now = Date.now } = ctx;
  const plan = lib.planFor(thesis, assumption, "verify", now());
  const boughtAt = new Date(now()).toISOString();
  const second = await purchase(plan, assumption);
  const receipt = second.receipt;
  const signal = receipt?.signalHash ? lib.readSignal(await signalFor(receipt.signalHash).catch(() => null)) : null;
  const compared = lib.compare(
    { ...card, minerId: first.minerId, minerName: first.minerName, signalHash: first.signalHash },
    receipt,
    {
      relatedParty: lib.RELATED_PARTY, assumption, thesis, signal,
      binding: lib.unbound(signal, { boughtAt, usedHashes: [...usedHashes, first.signalHash], expectedPayer: address }),
    },
  );
  // The signal record names who served it; label the purchase even if the reply did not.
  if (lib.relatedSignal(signal, lib.RELATED_PARTY)) {
    second.record.relatedParty = true;
    ctx.onRelated?.(second.record, assumption);
  }
  card.verification = compared.verification;
  card.reason = second.record.error ? `${card.reason}; second opinion failed: ${second.record.error}` : compared.reason;
}

/**
 * @param {{thesis, lib, purchase: (plan, assumption) => Promise<{record, receipt}>, signalFor: Function,
 *   address: string, usedHashes: string[], onCard: Function, now?: Function}} ctx
 * @returns {Promise<{cards: object[], stopped: string|null}>} reasons not reached after a stop have no card
 */
export async function runCheck(ctx) {
  const { thesis, lib, purchase, onCard, now = Date.now } = ctx;
  const cards = [];
  for (const assumption of thesis.assumptions.filter((a) => a.type !== "claim")) {
    const card = {
      id: assumption.id, text: assumption.text, status: "unknown", observed: null, reason: "",
      verification: null, signalHash: null, at: new Date(now()).toISOString(),
    };
    try {
      const { record, receipt } = await purchase(lib.planFor(thesis, assumption, "primary", now()), assumption);
      if (!receipt) {
        card.reason = record.error;
      } else {
        const watched = floored(assumption);
        Object.assign(card, lib.evaluate(watched, thesis, receipt, now()), { signalHash: receipt.signalHash });
        startingPoint(card, assumption);
        if (SECOND.has(assumption.type) && ADVERSE.has(card.status)) {
          try {
            await secondOpinion(ctx, thesis, watched, receipt, card);
          } catch (err) {
            card.verification = "unconfirmed";
            card.reason = `${card.reason}; no second opinion: ${err.message}`;
            if (err instanceof Stop) {
              cards.push(card);
              onCard(card);
              return { cards, stopped: err.message };
            }
          }
        }
      }
    } catch (err) {
      card.reason = err.message;
      if (err instanceof Stop) {
        cards.push(card);
        onCard(card);
        return { cards, stopped: err.message };
      }
    }
    cards.push(card);
    onCard(card);
  }
  const claims = thesis.assumptions.filter((a) => a.type === "claim");
  const stopped = claims.length ? await audit(ctx, claims, cards) : null;
  return { cards, stopped };
}

/** The written assumptions, audited together. Adds their cards and returns why it stopped, or null. */
async function audit(ctx, claims, cards) {
  const { thesis, lib, purchase, onCard, reports, now = Date.now } = ctx;
  let lost = 0;
  const buy = async (plan, owner) => {
    const claim = claims.find((c) => c.id === owner) ?? { id: owner, text: "company evidence" };
    let receipt = null;
    try {
      ({ receipt } = await purchase(plan, claim));
    } catch (err) {
      if (err instanceof Stop) throw err;
    }
    lost = receipt ? 0 : lost + 1;
    if (lost >= 4) throw new Stop("Four purchases in a row got no answer, so the audit stopped.");
    return receipt;
  };
  const at = new Date(now()).toISOString();
  const card = (claim, extra) => ({
    id: claim.id, text: claim.text, observed: null, verification: null, signalHash: null, at, ...extra,
  });
  try {
    const found = await lib.auditClaims({ company: thesis.company, claims, buy, reports, now: now(), parallel: ctx.parallel });
    for (const [i, result] of found.entries()) {
      const next = card(claims[i], { status: result.status, reason: result.reason, audit: result });
      cards.push(next);
      onCard(next);
    }
    return null;
  } catch (err) {
    for (const claim of claims) {
      const next = card(claim, { status: "unknown", reason: err.message });
      cards.push(next);
      onCard(next);
    }
    return err.message;
  }
}
