// `thesis pulse`: one round of price checks. With --send the watched companies come from the website's sign-ups
// and the website sends the mail; without it, name the companies and the alert is only printed.
import { AUDIENCE, SITE, TICKER } from "../relay/alerts.mjs";
import { catalogue } from "./catalogue.mjs";
import { APP_DIR, config, envFileTracked, loadEnv, stateDir } from "./config.mjs";
import { anjomanPayer } from "./payer.mjs";
import { MAX_TICKERS, RULE, runPulse } from "./pulse.mjs";
import { DEFAULT_SOURCES } from "./sources.mjs";

const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

/** Hands an alert to the website. GitHub signs a short-lived token saying which repository's job this is. */
export function viaWebsite(site, env, send = fetch) {
  return async ({ ticker, subject, text, id }) => {
    try {
      const identity = await send(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${AUDIENCE}`, {
        headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
      });
      const { value } = await identity.json();
      const response = await send(`${site}/api/alerts?do=notify`, {
        method: "POST",
        headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, subject, text, id }),
        signal: AbortSignal.timeout(55_000),
      });
      const out = await response.json().catch(() => ({}));
      if (response.ok && out.failed === 0) return { ok: true, sent: out.sent };
      return { ok: false, why: response.ok ? `${out.failed} not delivered` : `HTTP ${response.status}` };
    } catch (err) {
      return { ok: false, why: err.name };
    }
  };
}

export async function pulseCommand({ list, send = false }, { env = process.env, log = console.log, get: read = fetch } = {}) {
  const file = loadEnv(APP_DIR);
  const get = (name) => env[name] || file[name] || "";
  const site = get("ALERT_SITE") || SITE;
  let tickers;
  if (send) {
    const status = await (await read(`${site}/api/alerts?do=watch`)).json().catch(() => ({}));
    if (!status.ready) {
      log("Email alerts are not set up on the website yet, so nothing was bought.");
      return 0;
    }
    tickers = status.watch;
    if (!tickers.length) {
      log("Nobody is subscribed, so nothing was bought.");
      return 0;
    }
  } else {
    tickers = [...new Set(String(list ?? "").split(/[\s,]+/).map((t) => t.toUpperCase()).filter(Boolean))];
  }
  if (!tickers.length || tickers.length > MAX_TICKERS || !tickers.every((t) => TICKER.test(t))) {
    log(`Name 1 to ${MAX_TICKERS} US tickers separated by commas.`);
    return 3;
  }
  if (!get("TELEGRAPH_API_KEY")) {
    log("TELEGRAPH_API_KEY is not set");
    return 3;
  }
  if (envFileTracked()) {
    log("refusing: apps/thesis/.env is tracked by git");
    return 3;
  }
  const cfg = config({ live: true, env });
  // Free: the number must still belong to the miner we expect before anything is bought.
  const { minerId, slug } = DEFAULT_SOURCES.price_floor;
  if ((await catalogue(cfg.node).minerPrice(minerId, slug)) === null) {
    log(`The price miner #${minerId} is not listed as an active ${slug}: nothing was bought.`);
    return 1;
  }
  const rule = { ...RULE, pct: positive(get("THESIS_MOVE_PCT"), RULE.pct), minutes: positive(get("THESIS_MOVE_MINUTES"), RULE.minutes) };
  const { exitCode } = await runPulse({
    tickers, rule, payer: anjomanPayer(cfg), mail: send ? viaWebsite(site, env) : null,
    dir: stateDir(env), relatedParty: cfg.relatedParty, log, discreet: Boolean(env.CI),
  });
  return exitCode;
}
