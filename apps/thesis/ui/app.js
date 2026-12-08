// The screen. Server data includes miner-supplied text: it is only ever set as text, never parsed as markup.
import { chooseCompany, initFlow, ownPurchases } from "/flow.js";
import { figuresCard } from "/audit-card.js";
import { figureName } from "/lib/audit.mjs";
import { initSearch } from "/search.js";
import { initShell, renderChecks } from "/shell.js";
import { $, ADDRESS, ETHERSCAN, HASH, batchLink, el, link, money, open, purchaseRows, short, statusCard, when, play } from "/views.js";
import { initSpender } from "/spender.js";
import { account, initWallet, onAccount, walletRow } from "/wallet.js";

const POLL_MS = 5000;
const page = { relay: false, snapshotAt: null, example: null, label: "", batches: {}, recorded: [] };
let shownTransactions = "";
let shownState = "";
/** Keys of the purchases already seen; null until the first load, so old records stay silent. */
let seen = null;

async function api(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `request failed (${response.status})`);
  return data;
}

function problem(message) {
  $("problem").textContent = message;
  $("problem").hidden = !message;
}

const dayLabel = (at) => {
  if (at.includes(" to ")) return at.split(" to ").map(dayLabel).join(" and ");
  const day = new Date(`${at}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? at : day.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
};

/** The recorded example: result cards of the chosen thesis, under Examples. */
function showExample() {
  $("example-title").textContent = page.label ? `Real purchases from ${page.label}` : "Recorded purchases";
  $("picker-wrap").hidden = $("thesis").options.length < 2;
  const data = page.example;
  if (!data) return;
  const signalOf = (a) => data.records.find((r) => r.assumptionId === a.id && r.role === "primary")?.signalHash ?? null;
  $("example-updated").textContent = data.updatedAt ? `Last check ${when(data.updatedAt)}.` : "";
  $("example-cards").replaceChildren(...data.assumptions.map((a) =>
    statusCard(a.status ? { ...a, signalHash: signalOf(a) } : { ...a, status: "unknown", reason: "Not checked yet." })));
}

/** A recorded real audit, so the result can be read without a wallet. */
async function showExampleAudit() {
  const response = await fetch("/audit-example.json").catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) : null;
  if (!data) return;
  $("example-audit").replaceChildren(...[el("h2", { text: `Real audit of ${data.company}, ${data.at.slice(0, 10)}` }),
    ...data.cards.map(statusCard), figuresCard(data.figures, figureName)].filter(Boolean));
}

function summaryBox(label, value) {
  return el("div", {}, [el("span", { cls: "muted", text: label }), el("strong", {}, [value])]);
}

const groupRow = (text) => el("tr", { cls: "group-row" }, [el("th", { scope: "colgroup", colspan: "8", text })]);

/** One table: this wallet's own purchases first, then the recorded ones. */
function renderRows() {
  const own = ownPurchases();
  const recorded = page.label ? `Real purchases from ${page.label}` : "Recorded purchases";
  const rows = [
    ...(own.length ? [groupRow("Your purchases"), ...purchaseRows(own, {}, (p) => p.assumptionId ?? "")] : []),
    ...(page.recorded.length ? [...(own.length ? [groupRow(recorded)] : []), ...purchaseRows(page.recorded, page.batches)] : []),
  ];
  $("rows").replaceChildren(...rows);
  $("ex-rows").replaceChildren(...purchaseRows(page.recorded, page.batches));
  $("ex-table").hidden = !page.recorded.length;
  $("table").hidden = !rows.length;
  $("no-purchases").hidden = rows.length > 0;
  $("no-purchases").textContent = "No purchases recorded yet.";
}

function renderTransactions({ purchases, settlement }) {
  page.batches = settlement?.epochs ?? {};
  page.recorded = purchases;
  const total = purchases.reduce((sum, p) => sum + Math.round((p.costUsd ?? 0) * 1e6), 0) / 1e6;
  const payer = settlement?.payer ?? purchases.find((p) => p.payer)?.payer ?? "";
  const boxes = [
    summaryBox("Purchases", String(purchases.length)),
    summaryBox("Total paid (test USDC)", money(total)),
    summaryBox("Paying wallet", ADDRESS.test(payer) ? link(short(payer), `${ETHERSCAN}/address/${payer}`, payer) : "none"),
  ];
  const deposit = settlement?.deposit?.tx ?? "";
  if (HASH.test(deposit)) {
    boxes.push(summaryBox("Deposit transaction", link(short(deposit), `${ETHERSCAN}/tx/${deposit}`, deposit)));
  }
  const epochs = [...new Set(purchases.map((p) => p.epoch))].filter((e) => HASH.test(page.batches[e]?.tx ?? ""));
  if (epochs.length) {
    boxes.push(summaryBox("Settlement batches", el("span", { cls: "links" }, epochs.map((e) => batchLink({ epoch: e }, page.batches)))));
  }
  $("summary").replaceChildren(...boxes);
  renderRows();
  const related = purchases.filter((p) => p.relatedParty).length;
  $("related-count").textContent = related
    ? `It answered ${related} of the example purchases shown.`
    : "It answered none of the example purchases shown.";
}

async function refresh() {
  const id = $("thesis").value;
  if (!id) return;
  try {
    const [state, transactions] = await Promise.all([api(`/api/state?thesis=${encodeURIComponent(id)}`), api("/api/transactions")]);
    if ($("thesis").value !== id) return; // The choice changed while this was loading.
    problem("");
    const keys = transactions.purchases.map((p) => p.key);
    if (seen && keys.some((key) => !seen.has(key))) play("payment");
    seen = new Set([...(seen ?? []), ...keys]);
    const nextTransactions = JSON.stringify(transactions);
    if (nextTransactions !== shownTransactions) {
      shownTransactions = nextTransactions;
      renderTransactions(transactions);
    }
    const nextState = JSON.stringify(state);
    if (nextState !== shownState) {
      shownState = nextState;
      page.example = state;
      showExample();
    }
  } catch (err) {
    problem(`Could not read the records: ${err.message}`);
  }
}

/** Opens the automatic-check controls, from the results or from the FAQ. */
function autoEntry() {
  $("faq").close();
  if (account.address) open($("auto-dialog"));
  else walletRow();
}

function wire() {
  for (const button of document.querySelectorAll("[data-open]")) {
    button.addEventListener("click", () => open($(button.dataset.open)));
  }
  for (const button of document.querySelectorAll("dialog .close")) {
    button.addEventListener("click", () => button.closest("dialog").close());
  }
  $("open-auto").addEventListener("click", autoEntry);
  $("results-auto").addEventListener("click", autoEntry);
  const label = () => ($("open-auto").textContent = account.address ? "Set up automatic checks" : "Connect a wallet first");
  onAccount(label);
  label();
  $("thesis").addEventListener("change", () => {
    shownState = "";
    page.example = null;
    refresh();
  });
}

async function start() {
  wire();
  try {
    const { theses, snapshotAt, relay } = await api("/api/theses");
    page.relay = Boolean(relay);
    page.snapshotAt = snapshotAt ?? null;
    page.label = snapshotAt ? dayLabel(snapshotAt) : "";
    $("thesis").replaceChildren(...theses.map((t) => el("option", { value: t.id, text: t.name })));
    initShell({ relay: page.relay });
    if (page.relay) {
      initWallet();
      initFlow({ purchases: renderRows, checks: renderChecks });
      initSpender();
      await initSearch(chooseCompany);
      showExampleAudit();
      renderRows();
    }
    if (!theses.length) problem("No valid thesis file in apps/thesis/theses. Run thesis check to see why.");
    await refresh();
    if (snapshotAt) {
      // A recorded copy: nothing will ever change, so nothing is polled.
      $("current").textContent = `The examples are a recording of real purchases made on ${snapshotAt}. They do not update. Your own checks are live.`;
      $("faq-current").hidden = false;
    } else {
      setInterval(refresh, POLL_MS);
    }
  } catch (err) {
    problem(`Could not load: ${err.message}`);
  }
}

start();
