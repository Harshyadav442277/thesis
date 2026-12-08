// New check: choose a company and reasons, then buy the checks. Results stay in this browser only.
import { buy, purchaseCount, runCheck, Stop, worstCostUnits } from "/check.js";
import { RUN_CAP_UUSDC } from "/auto.js";
import { SESSION_CAP_UUSDC, MAX_UUSDC, dollars } from "/pay.js";
import { auditClaims, auditCount, figureName, worsened } from "/lib/audit.mjs";
import { figuresCard } from "/audit-card.js";
import { errorText, normalise, readSignal } from "/lib/receipt.mjs";
import { evaluate } from "/lib/rules.mjs";
import { planFor, RELATED_PARTY } from "/lib/sources.mjs";
import { compare, relatedSignal, unbound } from "/lib/verify.mjs";
import { buildThesis } from "/thesis-builder.js";
import { addCheck, lastFor, totalCost, withBases } from "/checks.js";
import { $, play, statusCard, when } from "/views.js";
import { account, onAccount, refreshBalances, walletSigner } from "/wallet.js";

const lib = { auditClaims, errorText, normalise, readSignal, evaluate, planFor, compare, unbound, relatedSignal, RELATED_PARTY };
const MAX_KEPT = 200;
const state = { company: null, running: false, spent: 0, hooks: null, done: "", restored: false };
const today = () => new Date().toISOString().slice(0, 10);
let quiet = null;
/** `{signerFor(cost), refresh()}` from the automatic checks: a signer that needs no wallet pop-up, or null. */
export function setQuietPayer(payer) {
  quiet = payer;
}
const quietSigner = () => {
  try {
    return quiet?.signerFor(worstCost()) ?? null;
  } catch {
    return null;
  }
};
export const refreshForm = () => updateButton();
const FIELDS = ["why", "priceMode", "price", "since"];
const defaults = () => ({ why: "", priceMode: "pct", price: "", since: today(), watchFilings: false });

function readForm() {
  const { elements } = $("reasons");
  return { ...Object.fromEntries(FIELDS.map((name) => [name, elements[name].value])), watchFilings: elements.watchFilings.checked };
}

function writeForm(values) {
  const { elements } = $("reasons");
  for (const name of FIELDS) elements[name].value = values[name] ?? "";
  elements.watchFilings.checked = values.watchFilings;
}

/** The form as a first-time visitor sees it. */
export function resetForm() {
  state.restored = false;
  writeForm(defaults());
}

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
  const form = readForm();
  const watch = form.watchFilings && state.company.c;
  const thesis = buildThesis({
    name: state.company.n, ticker: state.company.t, cik: state.company.c,
    [form.priceMode === "usd" ? "price" : "priceDrop"]: form.price,
    since: watch ? form.since : "",
    claims: form.why,
  });
  return withBases(thesis, ownChecks());
}

function showCards(cards, at, partial = false, figures = null) {
  $("h-results").textContent = `${state.company.n}: ${partial ? "checking now" : `last check, ${when(at)}`}`;
  $("updated").textContent = "";
  $("results-empty").hidden = true;
  $("assumptions").replaceChildren(...[...cards.map(statusCard), figuresCard(figures, figureName)].filter(Boolean));
  $("why-line").hidden = true;
  $("auto-offer").hidden = partial;
}

/** Own results when this wallet has checked this company, otherwise a calm empty state. */
function showResults() {
  const last = account.address && state.company ? lastFor(ownChecks(), state.company.t) : null;
  if (last?.cards?.length) return showCards(last.cards, last.at, false, last.figures);
  $("h-results").textContent = "Results";
  $("updated").textContent = "";
  $("assumptions").replaceChildren();
  $("results-empty").hidden = false;
  $("why-line").hidden = true;
  $("auto-offer").hidden = true;
}

/** Ticks off the setup steps this wallet has done. */
function showSteps() {
  const ready = Boolean(account.address && account.chainOk);
  const funded = account.escrow !== null && account.escrow >= BigInt(MAX_UUSDC);
  const done = {
    "step-wallet": ready,
    "step-gas": funded,
    "step-usdc": funded || (account.wallet ?? 0n) > 0n,
    "step-funds": funded,
  };
  for (const [id, yes] of Object.entries(done)) $(id).classList.toggle("done", Boolean(yes));
}

function updateButton() {
  const run = $("run");
  const n = (() => {
    try {
      return purchaseCount(thesisFromForm(), auditCount).first;
    } catch (err) {
      problem(state.company ? err.message : "Pick a company, then write at least one assumption.");
      return 0;
    }
  })();
  if (n) problem("An audit buys about 8 answers per line and 4 about the company.");
  const ready = account.address && account.chainOk;
  showSteps();
  const silent = n && ready ? quietSigner() : null;
  $("cost-line").textContent = !n
    ? ""
    : `Up to ${n} purchase${n === 1 ? "" : "s"}, at most ${dollars(n * MAX_UUSDC)} test USDC. ${silent
      ? "Paid from the money set aside: no wallet pop-ups."
      : n > 3 ? 'First it sets test money aside: two wallet confirmations, then no pop-ups.'
        : `Your wallet will pop up ${n} time${n === 1 ? "" : "s"}.`}`;
  // More than a few purchases are paid from money set aside, so the main balance does not matter then.
  const short = !silent && n <= 3 && account.escrow !== null && n && account.escrow < BigInt(n * MAX_UUSDC);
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
export const worstCost = () => worstCostUnits(thesisFromForm(), auditCount);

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
  if (!auto && state.spent + worstCostUnits(thesis, auditCount) > SESSION_CAP_UUSDC) {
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
  let figures = null;
  let runSpent = 0;
  const own = (record, assumptionId) => ({
    ...record, company: thesis.company.name, assumptionId, ...(auto ? { auto: true, fundingTx: auto.fundingTx ?? null } : {}),
  });
  let asked = 0;
  const purchase = async (plan, assumption) => {
    asked += 1;
    if (auto?.stopped()) throw new Stop("Stopped by you.");
    if (auto && runSpent + MAX_UUSDC > RUN_CAP_UUSDC) throw new Stop(`This run reached its ${dollars(RUN_CAP_UUSDC)} limit.`);
    say(auto || signer.quiet ? `Buying: ${assumption.text}` : `Wallet pop-up ${asked}, confirm it: ${assumption.text}`);
    let out;
    try {
      out = await buy({
        lib, plan, signer, post, minerFor,
        onSigned: (units, record) => {
          // Counted when signed: a failed reply may still have charged.
          if (auto) runSpent += units;
          else state.spent += units;
          keys.add(record.key);
          saveRecord(own(record, assumption.id));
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
    // A written assumption is the same one only if its words are the same.
    // Audits are compared with the last full one, and a partly judged audit raises no alert.
    const last = card.audit
      ? ownChecks().filter((c) => c.ticker === thesis.company.ticker).flatMap((c) => c.cards)
        .find((c) => c.text === card.text && c.audit?.complete)
      : previous?.cards?.find((c) => c.id === card.id);
    const judged = !card.audit || card.audit.complete;
    if (judged && last?.status && last.status !== card.status) card.was = last.status;
    if (judged && card.audit && last?.audit) {
      const seen = new Set(last.audit.against.map((p) => p.text));
      card.fresh = card.audit.against.filter((p) => !seen.has(p.text)).length;
    }
    shown.push(card);
    showCards(shown, null, true);
  };
  let result;
  try {
    const onRelated = (record, assumption) => saveRecord(own(record, assumption.id));
    const reports = async () => {
      figures = (await (await fetch(`/api/facts?cik=${thesis.company.cik}`)).json()).checks ?? null;
      return figures;
    };
    // Side by side only when no pop-up is involved: stacked wallet requests would expire before being approved.
    const parallel = Boolean(auto || signer.quiet);
    result = await runCheck({ thesis, lib, purchase, signalFor, address: signer.address, usedHashes, onCard, onRelated, reports, parallel });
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
      cards: result.cards, figures, keys: [...keys], cost: totalCost(bought), form: readForm(), ...(auto ? { auto: true } : {}),
    }));
    state.hooks.checks();
  }
  if (!result.stopped) showResults();
  state.done = result.stopped ?? "Done. See Transactions for each purchase's receipt.";
  play("payment");
  updateButton();
  await refreshBalances();
  await quiet?.refresh();
  updateButton();
  const earlier = ownChecks().find((c) => c.ticker === thesis.company.ticker && c.figures && c.figures !== figures
    && c.id !== ownChecks()[0]?.id)?.figures;
  const turned = worsened(earlier, figures).map((f) => ({ text: `${thesis.company.ticker} ${figureName(f.reason)}`, turned: f.text }));
  return { stopped: result.stopped, changed: [...result.cards.filter((c) => c.was || c.fresh), ...turned] };
}

/** The company and form on screen now, to be remembered for watching. Throws when there is nothing to watch. */
export function currentThesis() {
  thesisFromForm();
  return { company: state.company, form: readForm() };
}

/** Puts a remembered thesis back on screen, so the next run is of exactly that one. */
export function showThesis({ company, form }) {
  $("company").value = `${company.n} (${company.t})`;
  chooseCompany(company);
  writeForm(form);
  updateButton();
}

export function chooseCompany(company) {
  state.company = company;
  const note = $("chosen");
  note.hidden = !company;
  if (company) {
    note.textContent = company.c ? `${company.n} (${company.t}), SEC CIK ${company.c}` : `${company.t}: price only`;
  }
  // A company checked before gets its own reasons back, so the starting date does not move.
  const saved = company && account.address ? lastFor(ownChecks(), company.t)?.form : null;
  if (saved) {
    writeForm(saved);
    state.restored = true;
  } else if (company && state.restored) {
    resetForm();
  }
  $("reasons").elements.watchFilings.disabled = !company?.c;
  $("reasons").elements.since.disabled = !company?.c;
  updateButton();
  showResults();
}

export function initFlow(hooks) {
  state.hooks = hooks;
  resetForm();
  $("reasons").elements.since.max = today();
  $("reasons").addEventListener("input", updateButton);
  $("reasons").addEventListener("submit", (event) => event.preventDefault());
  $("run").addEventListener("click", () => {
    const silent = quietSigner();
    // Never a pop-up per purchase for an audit: it offers to set money aside instead.
    if (!silent && purchaseCount(thesisFromForm(), auditCount).first > 3) return $("auto-dialog").showModal();
    run(silent ?? undefined);
  });
  onAccount(() => {
    state.hooks.purchases();
    state.hooks.checks();
    updateButton();
    showResults();
  });
  updateButton();
}
