// Auto-check: a spending wallet whose key lives only in this browser, funded from the visitor's own wallet, that
// signs the same checks without a pop-up while this page stays open. The key is shown only when "Back up key"
// is pressed, and is never logged or sent anywhere.
import { createScheduler, escrowOf, INTERVAL_MS } from "/auto.js";
import { run, worstCost } from "/flow.js";
import { data, dollars, DIAMOND, toFundingUnits, USDC } from "/pay.js";
import { spendingSigner } from "/signers.js";
import { addressOf, newPrivateKey } from "/vendor/signer.js";
import { $, el, ETHERSCAN, link, short, when } from "/views.js";
import { account, onAccount, refreshBalances, transact } from "/wallet.js";

const TICK_MS = 20_000;
const SHOW_KEY_MS = 60_000;
const ui = { escrow: null, funding: false, scheduler: null, ticker: null, hide: null, stop: false, owner: null };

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

const note = (message) => ($("spender-note").textContent = message);
const noteNodes = (nodes) => $("spender-note").replaceChildren(...nodes);
const plain = (err) => (err?.code === 4001 ? "You declined in your wallet." : String(err?.message ?? err).slice(0, 200));
const active = () => Boolean(ui.scheduler?.state().active);

function statusText() {
  const s = ui.scheduler?.state();
  if (!active()) return s?.last.startsWith("Stopped") ? s.last : "Auto-check is off.";
  if (s.running) return "Auto-check is running now.";
  const last = s.lastAt ? `${when(new Date(s.lastAt).toISOString())}: ${s.last}` : "none yet.";
  return `Last auto-check ${last} Next at ${new Date(s.nextAt).toLocaleTimeString([], { timeStyle: "short" })}.`;
}

function render() {
  const there = Boolean(account.address);
  const record = there ? load() : null;
  const address = record ? addressOf(record.key) : null;
  $("auto-gate").hidden = there;
  $("spender-none").hidden = !(there && !record);
  $("spender").hidden = !record;
  if (address) $("spender-addr").replaceChildren(link(short(address), `${ETHERSCAN}/address/${address}`, address));
  $("spender-escrow").textContent = ui.escrow === null ? "unavailable" : `${dollars(ui.escrow)} test USDC`;
  $("spender-fund").disabled = ui.funding || !account.chainOk;
  $("spender-remove").disabled = ui.funding;
  $("auto").checked = active();
  $("auto-stop").hidden = !active();
  $("auto-status").textContent = statusText();
}

async function refreshEscrow() {
  const record = account.address ? load() : null;
  ui.escrow = record ? await escrowOf(addressOf(record.key)) : null;
  render();
}

function create() {
  const key = newPrivateKey();
  if (!save({ key, fundingTx: null })) {
    return note("This browser would not keep the key, so no wallet was made. Allow site storage and try again.");
  }
  ui.escrow = null;
  note("Spending wallet created. Back up its key, then fund it.");
  render();
  refreshEscrow();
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
    if (!record) throw new Error("Create a spending wallet first.");
    if (!(account.address && account.chainOk)) throw new Error("Connect your wallet on Ethereum Sepolia first.");
    const units = toFundingUnits($("spender-amount").value);
    if (account.wallet !== null && account.wallet < units) throw new Error("Not enough test USDC in your wallet: press Get test USDC in the wallet menu.");
    const to = addressOf(record.key);
    note(`Approve exactly ${dollars(units)} test USDC in your wallet (1 of 2).`);
    await transact(USDC, data.approve(DIAMOND, units), noteNodes);
    note(`Now confirm putting ${dollars(units)} test USDC into the spending wallet ${short(to)} (2 of 2).`);
    const hash = await transact(DIAMOND, data.depositUSDCFor(to, units), noteNodes);
    const current = load();
    if (current && addressOf(current.key) === to) save({ ...current, fundingTx: hash });
    await Promise.all([refreshBalances(), refreshEscrow()]);
    noteNodes([el("span", { text: "Funded. " }), link("Funding transaction", `${ETHERSCAN}/tx/${hash}`, hash)]);
  } catch (err) {
    note(plain(err));
  }
  ui.funding = false;
  render();
}

function notify(changed) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    new Notification("Thesis: a reason changed", { body: changed.map((c) => `${c.text}: ${c.was} to ${c.status}`).join("\n").slice(0, 240) });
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

async function begin() {
  const record = load();
  if (!record) {
    $("auto").checked = false;
    return note("Create and fund a spending wallet first.");
  }
  try {
    worstCost();
  } catch (err) {
    $("auto").checked = false;
    return note(`${err.message} Pick a company and add a reason on New check first.`);
  }
  if ("Notification" in window && Notification.permission === "default") {
    await Notification.requestPermission().catch(() => {});
  }
  halt();
  ui.stop = false;
  ui.owner = account.address;
  ui.scheduler = createScheduler({
    intervalMs: INTERVAL_MS[$("auto-every").value] ?? INTERVAL_MS[6],
    balance: () => escrowOf(addressOf(load().key)),
    costOf: worstCost,
    run: async () => {
      const current = load();
      if (!current) throw new Error("the spending wallet is gone.");
      const out = await run(spendingSigner(current.key), { fundingTx: current.fundingTx ?? null, stopped: () => ui.stop });
      if (out?.changed.length) notify(out.changed);
      return out;
    },
  });
  ui.scheduler.start();
  ui.ticker = setInterval(tick, TICK_MS);
  note("Auto-check is on. It uses the company and reasons on New check at the time of each run.");
  render();
}

export function initSpender() {
  $("spender-create").addEventListener("click", create);
  $("spender-backup").addEventListener("click", backup);
  $("spender-copy").addEventListener("click", copyKey);
  $("spender-hide").addEventListener("click", hideKey);
  $("spender-remove").addEventListener("click", remove);
  $("spender-fund").addEventListener("click", fund);
  $("auto").addEventListener("change", () => ($("auto").checked ? begin() : (halt(), render())));
  $("auto-every").addEventListener("change", () => active() && begin());
  $("auto-stop").addEventListener("click", () => {
    halt();
    note("Auto-check stopped.");
    render();
  });
  onAccount(() => {
    hideKey();
    if (active() && account.address !== ui.owner) {
      halt();
      note("Auto-check stopped because the connected wallet changed.");
    }
    refreshEscrow();
  });
  render();
}
