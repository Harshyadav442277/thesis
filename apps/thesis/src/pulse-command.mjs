// `thesis pulse`: reads the settings and runs one round. Everything comes from the environment or apps/thesis/.env.
import { catalogue } from "./catalogue.mjs";
import { APP_DIR, config, envFileTracked, loadEnv, stateDir } from "./config.mjs";
import { sendEmail } from "./email.mjs";
import { anjomanPayer } from "./payer.mjs";
import { MAX_TICKERS, RULE, runPulse } from "./pulse.mjs";
import { DEFAULT_SOURCES } from "./sources.mjs";

const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

export async function pulseCommand({ list, send = false, testEmail = false }, { env = process.env, log = console.log } = {}) {
  const file = loadEnv(APP_DIR);
  const get = (name) => env[name] || file[name] || "";
  const tickers = [...new Set(String(list || get("THESIS_WATCH")).split(/[\s,]+/).map((t) => t.toUpperCase()).filter(Boolean))];
  const mailbox = { apiKey: get("RESEND_API_KEY"), to: get("ALERT_EMAIL_TO"), from: get("ALERT_EMAIL_FROM") || "Thesis <onboarding@resend.dev>" };
  const wantsMail = send || testEmail;
  const missing = [
    ...(wantsMail && !mailbox.apiKey ? ["RESEND_API_KEY"] : []),
    ...(wantsMail && !mailbox.to ? ["ALERT_EMAIL_TO"] : []),
    ...(!testEmail && !tickers.length ? ["THESIS_WATCH"] : []),
    ...(!testEmail && !get("TELEGRAPH_API_KEY") ? ["TELEGRAPH_API_KEY"] : []),
  ];
  if (missing.length) {
    log(`Not set up yet. Missing: ${missing.join(", ")}`);
    // Nothing configured at all is a fresh copy, not a failure; half a setup is.
    return !mailbox.apiKey && !mailbox.to && !tickers.length ? 0 : 3;
  }

  if (testEmail) {
    const sent = await sendEmail(mailbox, {
      subject: "Thesis price alerts: test",
      text: "This is a test. Price alerts from Thesis will arrive at this address.",
      id: `thesis-pulse-test-${Date.now()}`,
    });
    log(sent.ok ? "Test email accepted. Check your inbox and spam folder." : `The test email was not accepted (${sent.why}).`);
    return sent.ok ? 0 : 1;
  }

  const bad = tickers.filter((t) => !/^[A-Z.]{1,6}$/.test(t));
  if (bad.length || tickers.length > MAX_TICKERS) {
    log(`THESIS_WATCH must be 1 to ${MAX_TICKERS} US tickers separated by commas.`);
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
    tickers, rule, payer: anjomanPayer(cfg), mail: send ? (email) => sendEmail(mailbox, email) : null,
    dir: stateDir(env), relatedParty: cfg.relatedParty, log, discreet: Boolean(env.CI),
  });
  return exitCode;
}
