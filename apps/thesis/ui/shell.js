// The app shell: views, sidebar, the saved-checks list, the check drawer and Settings. Text that came from a server or
// a miner is only ever set as text, never parsed as markup.
import { filterChecks, recentChecks, worstStatus } from "/checks.js";
import { clearOwn, ownChecks, ownPurchases, resetForm } from "/flow.js";
import { $, asked, cost, el, miner, money, open, openReceipt, play, statusCard, when } from "/views.js";
import { account, onAccount } from "/wallet.js";

const TITLES = { new: "New check", checks: "My checks", alerts: "Email alerts", transactions: "Transactions", examples: "Examples" };
let filter = "all";

const statusDot = (status) => el("span", { cls: `dot s-${status}`, "aria-hidden": "true" });

export function showView(name) {
  if (!(name in TITLES)) return;
  for (const key of Object.keys(TITLES)) $(`view-${key}`).hidden = key !== name;
  for (const button of document.querySelectorAll(".nav [data-view]")) {
    if (button.dataset.view === name) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  $("view-title").textContent = TITLES[name];
  closeSide(false);
  if (name === "checks") renderChecks();
}

/** A fresh check: the company is cleared and the reasons go back to their defaults. */
function newCheck() {
  // While automatic checks are on, the form is what each run re-checks: it is left as it is.
  if ($("auto-toggle").dataset.on !== "1") {
    $("company").value = "";
    resetForm();
    $("matches").hidden = true;
    $("company").dispatchEvent(new Event("input", { bubbles: true }));
  }
  showView("new");
  $("company").focus();
}

function openCheck(check) {
  $("h-check-detail").textContent = check.company;
  const bought = ownPurchases().filter((r) => (check.keys ?? []).includes(r.key));
  const reasonOf = (record) => check.cards.find((c) => c.id === record.assumptionId)?.text ?? "";
  const receipts = bought.map((record) => {
    const details = el("button", { type: "button", cls: "receipt", text: "Details" });
    details.addEventListener("click", () => openReceipt(record, reasonOf(record), {}));
    return el("li", {}, [el("span", { text: `${asked(record)}, ${miner(record)}, ${cost(record)} ` }), details]);
  });
  $("check-body").replaceChildren(
    ...(check.form?.why?.trim() ? [el("p", { cls: "why-line", text: `You own it because: ${check.form.why.trim()}` })] : []),
    el("p", { cls: "muted", text: `${when(check.at)}. Paid ${money(check.cost ?? 0)} test USDC on Ethereum Sepolia${check.auto ? ", automatic check" : ""}.` }),
    el("div", { cls: "statuses" }, check.cards.map(statusCard)),
    el("h3", { cls: "side-h", text: "Receipts" }),
    receipts.length ? el("ul", { cls: "receipts" }, receipts) : el("p", { cls: "muted", text: "No purchase records are kept for this check." }),
  );
  open($("check-detail"));
}

function renderRecent() {
  const list = recentChecks(ownChecks());
  $("recent-empty").hidden = list.length > 0;
  $("recent").replaceChildren(...list.map((check) => {
    const status = worstStatus(check.cards);
    const button = el("button", { type: "button", cls: "recent-item", "aria-label": `${check.company}, ${status}` }, [
      statusDot(status), el("span", { cls: "recent-name", text: check.company }),
    ]);
    button.addEventListener("click", () => {
      closeSide(false);
      openCheck(check);
    });
    return el("li", {}, [button]);
  }));
}

function renderList() {
  const all = ownChecks();
  const list = filterChecks(all, filter);
  $("checks-empty").hidden = list.length > 0;
  $("checks-empty").textContent = !account.address
    ? "Connect your wallet to see the checks saved in this browser for it."
    : !all.length ? "No checks yet. Run one from New check." : "Nothing needs attention.";
  $("checks-list").replaceChildren(...list.map((check) => {
    const status = worstStatus(check.cards);
    const row = el("button", { type: "button", cls: "check-row" }, [
      statusDot(status),
      el("span", { cls: "check-main" }, [el("strong", { text: check.company }), el("span", { cls: "muted", text: when(check.at) })]),
      el("span", { cls: `tag ${status}`, text: status.toUpperCase() }),
      el("span", { cls: "check-cost", text: `${money(check.cost ?? 0)} test USDC` }),
    ]);
    row.addEventListener("click", () => openCheck(check));
    return el("li", {}, [row]);
  }));
}

/** Re-reads this wallet's saved checks into the sidebar and My checks. */
export function renderChecks() {
  renderRecent();
  renderList();
}

function openSide() {
  $("side").classList.add("open");
  $("scrim").hidden = false;
  $("menu").setAttribute("aria-expanded", "true");
  $("new-check").focus();
}

function closeSide(refocus = true) {
  if (!$("side").classList.contains("open")) return;
  $("side").classList.remove("open");
  $("scrim").hidden = true;
  $("menu").setAttribute("aria-expanded", "false");
  if (refocus) $("menu").focus();
}

function resetClear() {
  $("clear").hidden = false;
  $("clear-confirm").hidden = true;
}

export function initShell({ relay }) {
  document.body.dataset.mode = relay ? "app" : "readonly";
  for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click", () => showView(button.dataset.view));
  $("new-check").addEventListener("click", newCheck);
  $("menu").addEventListener("click", () => ($("side").classList.contains("open") ? closeSide() : openSide()));
  $("side-close").addEventListener("click", () => closeSide());
  $("scrim").addEventListener("click", () => closeSide());
  $("side-wallet").addEventListener("click", () => closeSide(false));
  document.addEventListener("keydown", (event) => event.key === "Escape" && !document.querySelector("dialog[open]") && closeSide());
  for (const chip of document.querySelectorAll("[data-filter]")) {
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter;
      for (const other of document.querySelectorAll("[data-filter]")) other.setAttribute("aria-pressed", String(other === chip));
      renderList();
    });
  }
  $("clear").addEventListener("click", () => {
    $("clear").hidden = true;
    $("clear-confirm").hidden = false;
    $("clear-done").textContent = "";
    $("clear-no").focus();
  });
  $("clear-no").addEventListener("click", resetClear);
  $("clear-yes").addEventListener("click", () => {
    clearOwn();
    resetClear();
    $("clear-done").textContent = "Cleared. Your saved checks and purchase list are gone from this browser.";
  });
  $("settings").addEventListener("close", () => {
    resetClear();
    $("clear-done").textContent = "";
  });
  onAccount(renderChecks);
  showView(relay ? "new" : "examples");
  renderChecks();
}
