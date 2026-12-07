// New check: choose a company and reasons, then buy the checks. Results stay in this browser only.
import { buy, purchaseCount, runCheck, Stop, worstCostUnits } from "/check.js";
import { RUN_CAP_UUSDC } from "/auto.js";
import { SESSION_CAP_UUSDC, MAX_UUSDC, dollars } from "/pay.js";
import { errorText, normalise, readSignal } from "/lib/receipt.mjs";
import { evaluate } from "/lib/rules.mjs";
import { planFor, RELATED_PARTY } from "/lib/sources.mjs";
import { compare, relatedSignal, unbound } from "/lib/verify.mjs";
import { buildThesis } from "/thesis-builder.js";
import { addCheck, lastFor, totalCost } from "/checks.js";
import { $, play, statusCard, when } from "/views.js";
import { account, onAccount, refreshBalances, walletSigner } from "/wallet.js";

const lib = { errorText, normalise, readSignal, evaluate, planFor, compare, unbound, relatedSignal, RELATED_PARTY };
const MAX_KEPT = 200;
const state = { company: null, running: false, spent: 0, hooks: null, done: "" };

function stored(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
function keep(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Kept for this visit only.
  }
}
const buysKey = () => `thesis-buys:${account.address}`;
const checksKey = () => `thesis-checks:${account.address}`;
export const ownPurchases = () => (account.address ? stored(buysKey()) ?? [] : []);
/** This wallet's saved checks, newest first. */
export const ownChecks = () => (account.address ? stored(checksKey()) ?? [] : []);

/** Forgets the saved checks and purchases of every wallet in this browser. The spending wallet's key is left alone. */
export function clearOwn() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (/^thesis-(buys|checks|last):/.test(key)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing kept, nothing to clear.
  }
  state.hooks.purchases();
  state.hooks.checks();
  showResults();
}

function saveRecord(record) {
  const list = ownPurchases().filter((r) => r.key !== record.key);
  keep(buysKey(), [record, ...list].slice(0, MAX_KEPT));
  state.hooks.purchases();
}

const say = (message) => ($("run-status").textContent = message);
const problem = (message) => {
  $("reasons-note").textContent = message;
};

/** The thesis the form describes, or the reason it cannot be built. */
function thesisFromForm() {
  if (!state.company) throw new Error("Pick a company first.");
  const form = new FormData($("reasons"));
  const watch = form.get("watchFilings") === "on" && state.company.c;
  return buildThesis({
    name: state.company.n, ticker: state.company.t, cik: state.company.c,
    price: form.get("price"), marketCapBillions: form.get("marketCapBillions"), since: watch ? form.get("since") : "",
  });
}

function showCards(cards, at, partial = false) {
  $("h-results").textContent = `${state.company.n}: ${partial ? "checking now" : `last check, ${when(at)}`}`;
  $("updated").textContent = "";
  $("results-empty").hidden = true;
  $("assumptions").replaceChildren(...cards.map(statusCard));
}

/** Own results when this wallet has checked this company, otherwise a calm empty state. */
function showResults() {
  const last = account.address && state.company ? lastFor(ownChecks(), state.company.t) : null;
  if (last?.cards?.length) return showCards(last.cards, last.at);
  $("h-results").textContent = "Results";
  $("updated").textContent = "";
  $("assumptions").replaceChildren();
  $("results-empty").hidden = false;
}

function updateButton() {
  const run = $("run");
  const n = (() => {
    try {
      return purchaseCount(thesisFromForm()).first;
    } catch (err) {
      problem(state.company ? err.message : "Pick a company, then add at least one reason.");
      return 0;
    }
  })();
  if (n) problem("Each reason is one purchase. Bad news about a price or market value adds one second opinion.");
  const ready = account.address && account.chainOk;
  $("cost-line").textContent = n
    ? `${n} purchase${n === 1 ? "" : "s"}, up to ${dollars(n * MAX_UUSDC)} test USDC. Your wallet asks you to sign ${n} message${n === 1 ? "" : "s"}.`
    : "";
  const short = account.escrow !== null && n && account.escrow < BigInt(n * MAX_UUSDC);
  run.disabled = !(ready && n) || state.running || Boolean(short);
  if (!state.running) {
    say(!ready ? "Connect your wallet first (top right)." : short ? "Your Telegraph balance is too low: add funds from the wallet menu." : state.done);
  }
  $("spent").textContent = `${dollars(state.spent)} of ${dollars(SESSION_CAP_UUSDC)} test USDC`;
  $("spent-bar").value = state.spent;
}

async function post(request) {
  const response = await fetch("/api/ask", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error ?? `the relay answered ${response.status}`);
  return json;
}

async function signalFor(hash) {
  const response = await fetch(`/api/ledger?signal=${hash}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function minerFor(id) {
  const response = await fetch(`/api/ledger?miner=${id}`);
  return response.ok ? (await response.json()).miner ?? null : null;
}

/** The most one check of the current form can spend, in micro-USDC. Throws when there is nothing to check. */
export const worstCost = () => worstCostUnits(thesisFromForm());

/**
 * One check, signed by `signer` (the connected wallet unless told otherwise). `auto` is set for a run by the
 * spending wallet: `{fundingTx, stopped: () => boolean}`. Returns null when a check is already running.
 * @returns {Promise<{stopped: string|null, changed: object[]}|null>}
 */
export async function run(signer = walletSigner(), auto = null) {
  if (state.running) return null;
  let thesis;
  try {
    thesis = thesisFromForm();
  } catch (err) {
    say(err.message);
    return { stopped: err.message, changed: [] };
  }
  if (!auto && state.spent + worstCostUnits(thesis) > SESSION_CAP_UUSDC) {
    say(`Not started: this could take the session past ${dollars(SESSION_CAP_UUSDC)} test USDC (spent ${dollars(state.spent)}).`);
    return { stopped: "over the session limit", changed: [] };
  }
  state.running = true;
  state.done = "";
  updateButton();
  const previous = state.company ? lastFor(ownChecks(), state.company.t) : null;
  const usedHashes = ownPurchases().map((r) => r.signalHash).filter(Boolean);
  const shown = [];
  const keys = new Set();
  let current = null;
  let runSpent = 0;
  const own = (record, assumptionId) => ({
    ...record, company: thesis.company.name, assumptionId, ...(auto ? { auto: true, fundingTx: auto.fundingTx ?? null } : {}),
  });
  const purchase = async (plan, assumption) => {
    current = assumption;
    if (auto?.stopped()) throw new Stop("Stopped by you.");
    if (auto && runSpent + MAX_UUSDC > RUN_CAP_UUSDC) throw new Stop(`This run reached its ${dollars(RUN_CAP_UUSDC)} limit.`);
    say(auto ? `Auto-check: ${assumption.text}` : `Waiting for your wallet: ${assumption.text}`);
    let out;
    try {
      out = await buy({
        lib, plan, signer, post, minerFor,
        onSigned: (units, record) => {
          // Counted when signed: a failed reply may still have charged.
          if (auto) runSpent += units;
          else state.spent += units;
          keys.add(record.key);
          saveRecord(own(record, current.id));
          updateButton();
        },
      });
    } catch (err) {
      if (err.record) {
        keys.add(err.record.key);
        saveRecord(own(err.record, assumption.id));
      }
      throw err;
    }
    keys.add(out.record.key);
    saveRecord(own(out.record, assumption.id));
    return out;
  };
  const onCard = (card) => {
    const before = previous?.cards?.find((c) => c.id === card.id)?.status;
    if (before && before !== card.status) card.was = before;
    shown.push(card);
    showCards(shown, null, true);
  };
  let result;
  try {
    const onRelated = (record, assumption) => saveRecord(own(record, assumption.id));
    result = await runCheck({ thesis, lib, purchase, signalFor, address: signer.address, usedHashes, onCard, onRelated });
  } catch (err) {
    result = { cards: shown, stopped: err instanceof Stop ? err.message : `Stopped: ${err.message}` };
  }
  state.running = false;
  // A run that stopped part-way is shown, but does not replace the last complete check.
  if (result.cards.length && (!result.stopped || !previous)) {
    const at = new Date().toISOString();
    const bought = ownPurchases().filter((r) => keys.has(r.key));
    keep(checksKey(), addCheck(ownChecks(), {
      id: `${at}:${thesis.company.ticker}`, at, ticker: thesis.company.ticker, company: thesis.company.name,
      cards: result.cards, keys: [...keys], cost: totalCost(bought), ...(auto ? { auto: true } : {}),
    }));
    state.hooks.checks();
  }
  if (!result.stopped) showResults();
  state.done = result.stopped ?? "Done. See Transactions for each purchase's receipt.";
  play("payment");
  updateButton();
  await refreshBalances();
  updateButton();
  return { stopped: result.stopped, changed: result.cards.filter((c) => c.was) };
}

export function chooseCompany(company) {
  state.company = company;
  const note = $("chosen");
  note.hidden = !company;
  if (company) {
    note.textContent = company.c ? `${company.n} (${company.t}), SEC CIK ${company.c}` : `${company.t}: price and market value only`;
  }
  $("reasons").elements.watchFilings.disabled = !company?.c;
  $("reasons").elements.since.disabled = !company?.c;
  updateButton();
  showResults();
}

export function initFlow(hooks) {
  state.hooks = hooks;
  const since = $("reasons").elements.since;
  const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  since.value = day(30);
  since.max = day(0);
  $("reasons").addEventListener("input", updateButton);
  $("reasons").addEventListener("submit", (event) => event.preventDefault());
  $("run").addEventListener("click", () => run());
  onAccount(() => {
    state.hooks.purchases();
    state.hooks.checks();
    updateButton();
    showResults();
  });
  updateButton();
}
