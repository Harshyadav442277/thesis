// The auto-check schedule. No DOM, no globals: the clock, the balance and the run arrive as arguments, so a
// test can drive it. It never runs two checks at once and never retries a run that stopped.
import { dollars } from "./pay.js";

export const INTERVAL_MS = { 6: 6 * 3_600_000, 24: 24 * 3_600_000 };
/** The most one automatic run may spend. */
export const RUN_CAP_UUSDC = 600_000;

/** The escrow balance of an address in micro-USDC, or null when it cannot be read. */
export async function escrowOf(address, get = fetch) {
  try {
    const response = await get(`/api/ledger?address=${address}`);
    if (!response.ok) return null;
    const body = await response.json();
    return /^\d+$/.test(body?.available ?? "") ? BigInt(body.available) : null;
  } catch {
    return null;
  }
}

/**
 * @param {{now?: () => number, intervalMs: number, balance: () => Promise<bigint|null>,
 *   costOf: () => number, run: () => Promise<{stopped: string|null}|null>}} deps
 *   `costOf` is the most one run can spend (it may throw when there is nothing to check);
 *   `run` returns null when a check is already in progress somewhere else.
 */
export function createScheduler({ now = Date.now, intervalMs, balance, costOf, run }) {
  const s = { active: false, running: false, nextAt: null, lastAt: null, last: "" };

  const done = (startedAt, message) => {
    s.running = false;
    s.lastAt = startedAt;
    s.last = message;
    s.nextAt = s.active ? startedAt + intervalMs : null;
    return { ran: message.startsWith("Checked"), message };
  };

  async function tick() {
    if (!s.active || s.running || now() < s.nextAt) return { ran: false, message: "" };
    s.running = true;
    const startedAt = now();
    try {
      let cost;
      try {
        cost = costOf();
      } catch (err) {
        return done(startedAt, `Skipped: ${err.message}`);
      }
      if (cost > RUN_CAP_UUSDC) return done(startedAt, `Skipped: a run could cost ${dollars(cost)}, above the ${dollars(RUN_CAP_UUSDC)} limit.`);
      const have = await balance().catch(() => null);
      if (have === null) return done(startedAt, "Skipped: the spending wallet's balance could not be read.");
      if (have < BigInt(cost)) {
        return done(startedAt, `Skipped: the spending wallet has ${dollars(have)} and a run can cost up to ${dollars(cost)}. Fund it.`);
      }
      const out = await run();
      if (out === null) {
        s.running = false; // Busy elsewhere: due again at the next tick, nothing was bought.
        return { ran: false, message: "busy" };
      }
      if (out.stopped) {
        s.active = false;
        return done(startedAt, `Stopped: ${out.stopped} Auto-check is off.`);
      }
      return done(startedAt, "Checked.");
    } catch (err) {
      s.active = false;
      return done(startedAt, `Stopped: ${err.message} Auto-check is off.`);
    }
  }

  return {
    state: () => ({ ...s }),
    /** `atOnce` makes the first run due now instead of one interval from now. */
    start(atOnce = false, dueAt = null) {
      s.active = true;
      s.nextAt = dueAt ?? now() + (atOnce ? 0 : intervalMs);
    },
    stop() {
      s.active = false;
      s.nextAt = null;
    },
    tick,
  };
}
