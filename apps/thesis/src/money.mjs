// Money is compared and summed in integer micro-USDC so a cap edge is never decided by float error.

export const RESERVE_ROUTED_USD = 0.26;
/** The network's lowest price. A miner's advertised price is its own claim, so no ask reserves less. */
export const MIN_RESERVE_USD = 0.01;

export const micro = (usd) => Math.round(usd * 1e6);

/** `$0.55`, `$0.0123`. */
export function usd(amount) {
  const text = (micro(amount) / 1e6).toFixed(6).replace(/0{1,4}$/, "");
  return `$${text}`;
}
