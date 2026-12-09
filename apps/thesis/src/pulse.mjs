// Emails when a watched share price moves fast. Prices are bought on Telegraph; nothing is judged by a model.
// `movement` is pure. `runPulse` takes its payer, mailer and clock as arguments, and keeps a small history file of
// its own: the thesis ledger would reuse an answer for an hour, which is the opposite of what this needs.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalise } from "./receipt.mjs";
import { planFor } from "./sources.mjs";

export const RULE = { pct: 3, minutes: 60, quietMinutes: 120 };
export const MAX_TICKERS = 10;
const KEEP_MS = 5 * 86_400_000;

/**
 * A move of at least `rule.pct` per cent within `rule.minutes`, measured from the highest price in that time for a
 * fall and the lowest for a rise. With no sample that recent (overnight, a weekend) the last one stored is used.
 * @param {{at: number, price: number}[]} samples oldest first
 */
export function movement(samples, price, now, rule = RULE) {
  const recent = samples.filter((s) => now - s.at <= rule.minutes * 60_000);
  const against = recent.length ? recent : samples.slice(-1);
  if (!against.length) return null;
  const high = against.reduce((a, b) => (b.price > a.price ? b : a));
  const low = against.reduce((a, b) => (b.price < a.price ? b : a));
  const fall = ((price - high.price) / high.price) * 100;
  const rise = ((price - low.price) / low.price) * 100;
  const moves = [
    ...(fall <= -rule.pct ? [{ direction: "down", pct: fall, from: high, to: { at: now, price } }] : []),
    ...(rise >= rule.pct ? [{ direction: "up", pct: rise, from: low, to: { at: now, price } }] : []),
  ];
  // After a sharp swing both can be true: the one measured from the later price is what is happening now.
  return moves.sort((a, b) => b.from.at - a.from.at)[0] ?? null;
}

const clock = (at) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const usd = (price) => `$${price.toFixed(2)}`;
const SIGNAL = "https://devnode.telegraphprotocol.com/engine/v1/signal/";

export function message(ticker, move, signalHash, rule = RULE) {
  const word = move.direction === "down" ? "down" : "up";
  const minutes = Math.round((move.to.at - move.from.at) / 60_000);
  const span = minutes < 120 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
  const size = `${Math.abs(move.pct).toFixed(1)}%`;
  return {
    subject: `${ticker} ${word} ${size} in ${span}`,
    text: [
      `${ticker} is ${word} ${size}: ${usd(move.from.price)} at ${clock(move.from.at)}, ${usd(move.to.price)} at ${clock(move.to.at)}.`,
      "",
      "The price was bought on Telegraph (testnet) and read twice before this was sent.",
      ...(signalHash ? [`Record of the latest reading: ${SIGNAL}${signalHash}`] : []),
      "",
      `You get at most one email per company and direction every ${rule.quietMinutes / 60} hours. Not investment advice.`,
    ].join("\n"),
    id: `thesis-pulse-${ticker}-${move.direction}-${move.from.at}`,
    ticker,
  };
}

/** The price in a paid reply, or null. A refused, mismatched or related-party answer gives none. */
async function read(payer, ticker, relatedParty) {
  const plan = planFor({ company: { ticker } }, { type: "price_floor" }, "primary");
  const reply = await payer.ask(plan);
  if (reply.outcome !== "answered") return { price: null, why: `HTTP ${reply.httpStatus ?? "none"}` };
  const receipt = normalise(reply, { plan, relatedParty });
  const usable = !receipt.refusal && !receipt.mismatch && !receipt.relatedParty
    && (receipt.resultShape !== "intent" || receipt.fieldStatus?.price_usd === "ok");
  const price = usable ? receipt.result?.price_usd : null;
  return Number.isFinite(price) && price > 0
    ? { price, signalHash: receipt.signalHash }
    : { price: null, why: "no usable price" };
}

function load(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT" && !(err instanceof SyntaxError)) throw err;
    return { samples: {}, sent: {} };
  }
}

function store(file, state) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(state));
  renameSync(`${file}.tmp`, file);
}

/**
 * One round over the watched tickers.
 * @param {{tickers: string[], rule?: typeof RULE, payer, mail: ((m) => Promise<{ok: boolean, why?: string}>) | null,
 *   dir: string, relatedParty?: string[], now?: () => number, log?: (line: string) => void, discreet?: boolean}} ctx
 *   `mail` null prints the email instead. `discreet` keeps tickers and prices out of the output (public run logs).
 * @returns {Promise<{exitCode: number, bought: number, alerts: number}>}
 */
export async function runPulse(ctx) {
  const { tickers, rule = RULE, payer, mail, dir, relatedParty = [], now = Date.now, log = console.log, discreet = false } = ctx;
  const file = path.join(dir, "pulse.json");
  const state = load(file);
  let bought = 0;
  let failed = 0;
  let unsent = 0;
  let alerts = 0;
  // Shown even in a public log: zero on every run would mean the history is not being kept.
  const earlier = Object.values(state.samples).reduce((sum, list) => sum + list.length, 0);
  log(`${earlier} earlier reading(s) to compare with`);
  const ask = async (ticker) => {
    const out = await read(payer, ticker, relatedParty);
    if (out.price !== null) bought += 1;
    return out;
  };

  for (const [i, ticker] of tickers.slice(0, MAX_TICKERS).entries()) {
    const name = discreet ? `company ${i + 1}` : ticker;
    const samples = state.samples[ticker] ?? [];
    let reading = await ask(ticker);
    if (reading.price === null) {
      failed += 1;
      log(`${name}: no price (${reading.why})`);
      continue;
    }
    let move = movement(samples, reading.price, now(), rule);
    const quiet = (m) => now() - (state.sent[ticker]?.[m.direction] ?? -Infinity) < rule.quietMinutes * 60_000;
    if (move && !quiet(move)) {
      // Bought a second time before anyone is woken: one odd reading is not a move.
      const again = await ask(ticker);
      const confirmed = again.price === null ? null : movement(samples, again.price, now(), rule);
      if (confirmed?.direction !== move.direction) {
        log(`${name}: a move was not confirmed by a second reading`);
        // The later reading is the one to remember; the odd one must not become a comparison.
        if (again.price !== null) reading = again;
        else continue;
      } else {
        [move, reading] = [confirmed, again];
        const email = message(ticker, move, reading.signalHash, rule);
        if (!mail) log(discreet ? `${name}: would email` : `${email.subject}\n${email.text}`);
        const sent = mail ? await mail(email) : { ok: false };
        if (mail && sent.ok) {
          alerts += 1;
          state.sent[ticker] = { ...state.sent[ticker], [move.direction]: now() };
          log(`${name}: email sent`);
        } else if (mail) {
          unsent += 1;
          log(`${name}: the email was not accepted (${sent.why})`);
          // Left out of the history, so the next round sees the same move and tries again.
          continue;
        }
      }
    } else if (!discreet) {
      log(`${name}: ${usd(reading.price)}${samples.length ? "" : " (first reading, nothing to compare yet)"}`);
    }
    state.samples[ticker] = [...samples, { at: now(), price: reading.price }].filter((s) => now() - s.at <= KEEP_MS).slice(-300);
  }
  store(file, state);
  log(`${bought} price(s) bought, about $${(bought * 0.01).toFixed(2)} test USDC; ${alerts} email(s) sent`);
  // A round with no price at all is a failure, never "nothing moved".
  const exitCode = unsent || (failed && failed === Math.min(tickers.length, MAX_TICKERS)) ? 1 : 0;
  return { exitCode, bought, alerts };
}
