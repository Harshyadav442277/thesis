// Auto-check: a spending wallet whose key lives only in this browser, funded from the visitor's own wallet, that
// signs the same checks without a pop-up while this page stays open. The key is shown only when "Back up key"
// is pressed, and is never logged or sent anywhere.
import { createScheduler, escrowOf, INTERVAL_MS } from "/auto.js";
import { currentThesis, refreshForm, run, setQuietPayer, showThesis, worstCost } from "/flow.js";
import { data, dollars, DIAMOND, toFundingUnits, USDC } from "/pay.js";
import { spendingSigner } from "/signers.js";
import { addressOf, newPrivateKey } from "/vendor/signer.js";
import { $, el, ETHERSCAN, link, short, when } from "/views.js";
import { account, onAccount, refreshBalances, transact } from "/wallet.js";

const TICK_MS = 20_000;
const SHOW_KEY_MS = 60_000;
const ui = { escrow: null, funding: false, busy: false, scheduler: null, ticker: null, hide: null, stop: false, owner: null };
const FRESH_MS = 10 * 60_000;

const storeKey = () => `thesis-spender:${account.address}`;
const KEY = /^0x[0-9a-f]{64}$/;

function load() {
  try {
    const record = JSON.parse(localStorage.getItem(storeKey()));
    return KEY.test(record?.key ?? "") ? record : null;
  } catch {
    return null;
  }
}
/** True only when the browser really kept it. */
function save(record) {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(record));
  } catch {
    return false;
  }
  return load()?.key === record.key;
}
function drop() {
  try {
    localStorage.removeItem(storeKey());
  } catch {
    // Nothing kept, nothing to remove.
  }
}

// What is being watched, per wallet: the theses, whether watching is on, and when it last ran.
const watchKey = () => `thesis-watch:${account.address}`;
function watched() {
  try {
    const record = JSON.parse(localStorage.getItem(watchKey()));
    return Array.isArray(record?.theses) ? record : { on: false, theses: [], lastAt: null };
  } catch {
    return { on: false, theses: [], lastAt: null };
  }
}
function keepWatch(change) {
  try {
    localStorage.setItem(watchKey(), JSON.stringify({ ...watched(), ...change }));
  } catch {
    // Watched for this visit only.
  }
}
/** Adds the thesis on screen, replacing an earlier one of the same company. */
function remember() {
  const now = currentThesis();
  keepWatch({ theses: [...watched().theses.filter((t) => t.company.t !== now.company.t), now].slice(-5) });
  return now;
}

function showWatched() {
  const list = account.address ? watched().theses : [];
  $("watched").replaceChildren(...list.map((t) => {
    const stop = el("button", { type: "button", text: "Stop" });
    stop.addEventListener("click", () => {
      keepWatch({ theses: watched().theses.filter((other) => other.company.t !== t.company.t) });
      if (!watched().theses.length) {
        keepWatch({ on: false });
        halt();
      }
      render();
    });
    const lines = t.form.why.split("\n").map((l) => l.trim()).filter(Boolean);
    return el("li", {}, [el("span", { text: `${t.company.n}: ${lines.join("; ") || "price and filing alerts"}` }), stop]);
  }));
}

const note = (message) => ($("spender-note").textContent = message);
const noteNodes = (nodes) => $("spender-note").replaceChildren(...nodes);
const plain = (err) => (err?.code === 4001 ? "You declined in your wallet." : String(err?.message ?? err).slice(0, 200));
const active = () => Boolean(ui.scheduler?.state().active);

function statusText() {
  const s = ui.scheduler?.state();
  if (!active()) return s?.last.startsWith("Stopped") ? s.last : "Off.";
  if (s.running) return "On. Checking now, no pop-ups.";
  const clock = (at) => new Date(at).toLocaleTimeString([], { timeStyle: "short" });
  const last = s.lastAt ? ` ${s.last === "Checked." ? "Checked" : s.last} at ${clock(s.lastAt)}.` : "";
  return `On.${last} Next at ${clock(s.nextAt)}.`;
}

function render() {
  const there = Boolean(account.address);
  const record = there ? load() : null;
  const address = record ? addressOf(record.key) : null;
  $("auto-gate").hidden = there;
  $("spender").hidden = !record;
  if (address) $("spender-addr").replaceChildren(link(short(address), `${ETHERSCAN}/address/${address}`, address));
  $("spender-escrow").textContent = ui.escrow === null ? "unavailable" : `${dollars(ui.escrow)} test USDC`;
  $("spender-fund").disabled = ui.funding || ui.busy || !account.chainOk;
  $("spender-remove").disabled = ui.funding || ui.busy;
  $("auto-toggle").textContent = ui.busy ? "Working…" : active() ? "Turn off" : "Turn on";
  $("auto-toggle").disabled = ui.busy || !there;
  $("auto-toggle").dataset.on = active() ? "1" : "";
  $("auto-status").textContent = statusText();
  showWatched();
}

async function refreshEscrow() {
  const record = account.address ? load() : null;
  ui.escrow = record ? await escrowOf(addressOf(record.key)) : null;
  render();
  refreshForm();
}

function create() {
  const key = newPrivateKey();
  if (!save({ key, fundingTx: null })) {
    throw new Error("This browser would not keep the key. Allow site storage and try again.");
  }
  ui.escrow = null;
}

function hideKey() {
  clearTimeout(ui.hide);
  $("backup-key").textContent = "";
  $("backup").hidden = true;
}

function backup() {
  const record = load();
  if (!record) return;
  $("backup-key").textContent = record.key;
  $("backup").hidden = false;
  clearTimeout(ui.hide);
  ui.hide = setTimeout(hideKey, SHOW_KEY_MS);
}

async function copyKey() {
  const record = load();
  try {
    await navigator.clipboard.writeText(record.key);
    note("Copied. Paste it somewhere safe, then clear your clipboard.");
  } catch {
    note("Could not copy. Select the key and copy it by hand.");
  }
}

function remove() {
  if (ui.funding || !load()) return;
  const ok = confirm("Remove the spending wallet from this browser? Anything left in it becomes unreachable unless you have backed up its key.");
  if (!ok) return;
  halt();
  hideKey();
  drop();
  ui.escrow = null;
  note("Spending wallet removed from this browser.");
  render();
}

async function fund() {
  if (ui.funding) return;
  ui.funding = true;
  render();
  try {
    const record = load();
    if (!record) throw new Error("Press Turn on first.");
    if (!(account.address && account.chainOk)) throw new Error("Connect your wallet on Ethereum Sepolia first.");
    const units = toFundingUnits($("spender-amount").value);
    if (account.wallet !== null && account.wallet < units) throw new Error("Not enough test USDC in your wallet: press Get test USDC in the wallet menu.");
    const to = addressOf(record.key);
    note(`Approve exactly ${dollars(units)} test USDC in your wallet (1 of 2).`);
    await transact(USDC, data.approve(DIAMOND, units), noteNodes);
    note(`Now confirm putting ${dollars(units)} test USDC into the spending wallet ${short(to)} (2 of 2).`);
    const hash = await transact(DIAMOND, data.depositUSDCFor(to, units), noteNodes);
    const current = load();
    if (current && addressOf(current.key) === to) save({ ...current, fundingTx: hash, fundedAt: Date.now() });
    await Promise.all([refreshBalances(), refreshEscrow()]);
    noteNodes([el("span", { text: "Added. " }), link("Funding transaction", `${ETHERSCAN}/tx/${hash}`, hash)]);
    return true;
  } catch (err) {
    note(plain(err));
    return false;
  } finally {
    ui.funding = false;
    render();
  }
}

/** Telegraph can take a moment to show a deposit. */
async function waitFor(cost) {
  for (let i = 0; i < 20; i += 1) {
    await refreshEscrow();
    if (ui.escrow !== null && ui.escrow >= BigInt(cost)) return true;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  return false;
}

/** Everything the button needs: make the key, add money if it is short, switch on and run the first check. */
async function turnOn() {
  if (ui.busy) return;
  if (!(account.address && account.chainOk)) return note("Connect your wallet on Ethereum Sepolia first.");
  let cost;
  try {
    cost = worstCost();
  } catch (err) {
    // Nothing on screen, but there may be saved theses to carry on watching.
    if (!watched().theses.length) return note(`${err.message} Pick a company on New audit first.`);
    showThesis(watched().theses[0]);
    cost = worstCost();
  }
  ui.busy = true;
  render();
  try {
    if (!load()) create();
    await refreshEscrow();
    if (ui.escrow === null) throw new Error("The balance could not be read. Try again.");
    if (ui.escrow < BigInt(cost)) {
      // A deposit sent minutes ago is waited for, never sent twice.
      const justSent = Date.now() - (load().fundedAt ?? 0) < FRESH_MS;
      if (!justSent && !(await fund())) return;
      note("Waiting for Telegraph to show the money…");
      if (!(await waitFor(cost))) throw new Error("The money has not shown up yet. Wait a minute and press Turn on again.");
    }
    remember();
    keepWatch({ on: true });
    await begin();
  } catch (err) {
    note(plain(err));
  } finally {
    ui.busy = false;
    render();
  }
}

function notify(changed) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const line = (c) => (c.was ? `${c.text}: ${c.was} to ${c.status}` : `${c.text}: ${c.fresh} new piece(s) against`);
    const text = (c) => (c.turned ? `${c.text} turned worse: ${c.turned}` : line(c));
    new Notification("Thesis: your assumptions changed", { body: changed.map(text).join("\n").slice(0, 240) });
  } catch {
    // Notifications are optional.
  }
}

function halt() {
  ui.stop = true;
  ui.scheduler?.stop();
  clearInterval(ui.ticker);
  ui.ticker = null;
  ui.owner = null;
}

async function tick() {
  if (!ui.scheduler) return;
  if (account.address !== ui.owner) {
    halt();
    note("Auto-check stopped because the connected wallet changed.");
    return render();
  }
  await ui.scheduler.tick();
  if (!active()) halt();
  render();
  if (ui.scheduler?.state().lastAt) refreshEscrow();
}

/** Starts the schedule. `resumeAt` keeps the timetable after a reload; otherwise the first run is now. */
async function begin(resumeAt = null) {
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
  halt();
  ui.stop = false;
  ui.owner = account.address;
  ui.scheduler = createScheduler({
    intervalMs: INTERVAL_MS[$("auto-every").value] ?? INTERVAL_MS[6],
    balance: () => escrowOf(addressOf(load().key)),
    costOf: () => {
      const first = watched().theses[0];
      if (!first) throw new Error("nothing is being watched.");
      showThesis(first);
      return worstCost();
    },
    run: async () => {
      let last = { stopped: null, changed: [] };
      for (const thesis of watched().theses) {
        const current = load();
        if (!current) throw new Error("the spending wallet is gone.");
        showThesis(thesis);
        const out = await run(spendingSigner(current.key), { fundingTx: current.fundingTx ?? null, stopped: () => ui.stop });
        if (out === null) return null;
        if (out.changed.length) notify(out.changed);
        last = out;
        if (out.stopped) break;
      }
      keepWatch({ lastAt: Date.now() });
      return last;
    },
  });
  ui.scheduler.start(true, resumeAt);
  ui.ticker = setInterval(tick, TICK_MS);
  ui.busy = false;
  note("It audits every thesis listed below at each run. Keep this page open.");
  render();
  const first = tick();
  render();
  await first;
}

export function initSpender() {
  $("spender-backup").addEventListener("click", backup);
  $("spender-copy").addEventListener("click", copyKey);
  $("spender-hide").addEventListener("click", hideKey);
  $("spender-remove").addEventListener("click", remove);
  $("spender-fund").addEventListener("click", async () => (await fund()) && refreshEscrow());
  $("watch").addEventListener("click", () => {
    // While watching, the button adds the thesis on screen to the list.
    if (active()) {
      try {
        note(`Now also watching ${remember().company.n}.`);
      } catch (err) {
        note(err.message);
      }
      render();
    }
    $("auto-dialog").showModal();
  });
  $("auto-toggle").addEventListener("click", () => {
    if (!active()) return turnOn();
    keepWatch({ on: false });
    halt();
    note("Switched off. Nothing more will be bought automatically.");
    render();
  });
  $("auto-every").addEventListener("change", () => active() && begin());
  // "Check now" pays from the money set aside when there is enough, so the wallet is not asked.
  setQuietPayer({
    signerFor: (cost) => {
      const record = account.address ? load() : null;
      return record && ui.escrow !== null && ui.escrow >= BigInt(cost) ? { ...spendingSigner(record.key), quiet: true } : null;
    },
    refresh: refreshEscrow,
  });
  onAccount(() => {
    hideKey();
    if (active() && account.address !== ui.owner) {
      halt();
      note("Auto-check stopped because the connected wallet changed.");
    }
    refreshEscrow().then(resume);
  });
  render();
}

/** After a reload, watching carries on from where it was once the wallet is connected again. */
function resume() {
  if (active() || !account.address || !account.chainOk || !load()) return;
  const record = watched();
  if (!record.on || !record.theses.length) return;
  const interval = INTERVAL_MS[$("auto-every").value] ?? INTERVAL_MS[24];
  begin(Math.max(Date.now(), (record.lastAt ?? 0) + interval));
}
