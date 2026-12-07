// Compares an adverse price or market-cap finding with a second, independent answer. A second source can
// confirm a finding or dispute it. It can never downgrade it.
import { usd } from "./money.mjs";
import { evaluate } from "./rules.mjs";
import { DEFAULT_SOURCES } from "./sources.mjs";

const TOLERANCE = 0.01;
const SKEW_MS = 5 * 60_000;

export const isSignalHash = (hash) => typeof hash === "string" && /^0x[0-9a-f]{64}$/.test(hash);

/**
 * Why a live signal record cannot be tied to the purchase just made, or null. Stops an old or borrowed
 * record from confirming a finding.
 * @param {{boughtAt: string, usedHashes: string[], expectedPayer: string}} purchase
 */
export function unbound(signal, { boughtAt, usedHashes, expectedPayer }) {
  if (!signal) return null; // `compare` reports an unreadable record itself.
  if (usedHashes.includes(signal.signalHash)) return "its signal hash is already on another purchase";
  if (!expectedPayer) return "no expected payer is set to check the record against";
  if (String(signal.walletAddress).toLowerCase() !== expectedPayer.toLowerCase()) {
    return "the signal record names another wallet";
  }
  const created = Date.parse(signal.createdAt);
  if (!Number.isFinite(created)) return "the signal record has no creation time";
  if (created < Date.parse(boughtAt) - SKEW_MS) return "the signal record is older than this purchase";
  return null;
}

const amount = (value, unit) => (unit === "market_cap_usd" ? `$${(value / 1e12).toFixed(3)}T` : usd(value));
const who = (receipt) => `${receipt.minerName ?? "miner"} #${receipt.minerId}`;

/** True when the signal record's miner id or slug is on the related-party list. */
export const relatedSignal = (signal, relatedParty) =>
  Boolean(signal) && [signal.minerId, signal.minerSlug].some((id) => id != null && relatedParty.includes(String(id)));

/** Why the reply alone already rules the second answer out, or null. */
function notIndependent(primary, second, relatedParty) {
  if (!second.minerId) return "it does not name its miner";
  if (second.mismatch) return "reply names a different miner";
  if (second.minerId === primary.minerId) return "it came from the same miner";
  if (second.relatedParty || relatedParty.includes(second.minerId)) return "it came from a related party";
  if (!second.signalHash) return "it has no signal hash";
  if (second.signalHash === primary.signalHash) return "it cites the primary's signal";
  return null;
}

/**
 * The reply's own miner id is not trusted: the node's signal record must be verified and name the same
 * serving miner, and that miner must be neither the primary nor a related party.
 * @param {ReturnType<import("./receipt.mjs").readSignal>} signal
 */
function notProven(primary, second, signal, relatedParty) {
  if (!signal) return "its signal record could not be read";
  if (!signal.verified) return "its signal record is not verified";
  if (signal.signalHash !== second.signalHash) return "the signal record is for another signal";
  if (signal.intent !== second.intent) return "the signal record is for another intent";
  if (String(signal.minerId) !== second.minerId) return "the signal record names a different miner";
  const source = Object.values(DEFAULT_SOURCES).find((s) => s.minerId === primary.minerId);
  const sameSlug = (primary.minerName && signal.minerSlug === primary.minerName) || signal.minerSlug === source?.slug;
  if (String(signal.minerId) === primary.minerId || sameSlug) return "the signal record shows the same miner";
  if (relatedSignal(signal, relatedParty)) return "the signal record shows a related party";
  return null;
}

/**
 * @param {object} primary the primary evaluation merged with its receipt (status weakening or broken)
 * @param {ReturnType<import("./receipt.mjs").normalise> | null} second
 * @param {{relatedParty: string[], assumption: object, thesis: object,
 *   signal: ReturnType<import("./receipt.mjs").readSignal>}} cfg
 * @returns {{verification: "confirmed"|"unconfirmed"|"contradicted", status: string, reason: string}}
 *   `status` is always the primary's
 */
export function compare(primary, second, { relatedParty, assumption, thesis, signal, binding = null }) {
  const result = (verification, note) => ({
    verification,
    status: primary.status,
    reason: note ? `${primary.reason}; ${note}` : primary.reason,
  });
  const uncounted = (why) => result("unconfirmed", `second source not counted: ${why}`);
  if (!second) return uncounted("not bought");
  const dependent = notIndependent(primary, second, relatedParty);
  if (dependent) return uncounted(dependent);
  const answer = evaluate(assumption, thesis, second);
  if (answer.status === "unknown") return uncounted(answer.reason);
  const unproven = notProven(primary, second, signal, relatedParty) ?? binding;
  if (unproven) return uncounted(unproven);

  const a = primary.observed.value;
  const b = answer.observed.value;
  // The small extra keeps a difference of exactly 1 % inside the tolerance.
  if (Math.abs(a - b) <= Math.abs(a) * TOLERANCE * (1 + 1e-9)) return result("confirmed");
  const { unit } = primary.observed;
  return result(
    "contradicted",
    `sources disagree: ${amount(a, unit)} (${who(primary)}) vs ${amount(b, unit)} (${who(second)})`,
  );
}
