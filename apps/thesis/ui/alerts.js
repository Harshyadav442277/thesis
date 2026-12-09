// Email alerts: price moves for any US company, and the results of automatic checks. Ended from the link in any mail.
import { chosenCompany } from "/flow.js";
import { find } from "/search.js";
import { showView } from "/shell.js";
import { $, el } from "/views.js";

const MOST = 5;
// The same shape the website accepts: AAPL, BRK-B.
const TICKER = /^[A-Z]{1,5}([.-][A-Z])?$/;
const chosen = new Map(); // ticker -> name
let suggested = null; // the company picked for an audit, offered until the visitor chooses their own

const say = (message) => ($("alerts-note").textContent = message);

async function post(action, body, tell = say) {
  const response = await fetch(`/api/alerts?do=${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await response.json().catch(() => ({}));
  tell(out.message ?? out.error ?? "That did not work. Try again later.");
  return response.ok;
}

function draw() {
  $("alerts-chosen").replaceChildren(...[...chosen].map(([ticker, name]) => {
    const remove = el("button", { type: "button", "aria-label": `Remove ${ticker}`, text: "×" });
    remove.addEventListener("click", () => {
      chosen.delete(ticker);
      suggested = null;
      draw();
    });
    return el("li", {}, [el("span", { text: name === ticker ? ticker : `${name} (${ticker})` }), remove]);
  }));
}

function add(ticker, name) {
  if (!chosen.has(ticker) && chosen.size >= MOST) return say(`Up to ${MOST} companies for one address.`);
  chosen.set(ticker, name);
  say("");
  draw();
}

/** The company chosen for an audit is offered here too, until the visitor adds or removes one. */
export function suggestAlert(company) {
  if (!company || !TICKER.test(company.t) || (chosen.size && !suggested)) return;
  chosen.delete(suggested);
  suggested = company.t;
  add(company.t, company.n);
}

function search(companies) {
  const input = $("alerts-company");
  const list = $("alerts-matches");
  const pick = (company) => {
    suggested = null;
    add(company.t, company.n);
    input.value = "";
    list.hidden = true;
  };
  const options = () => {
    const typed = input.value.trim();
    const found = find(companies, typed).map((c) => [`${c.n} (${c.t})`, c]);
    const symbol = typed.toUpperCase();
    // The bundled list holds the larger companies only: any other ticker can be added as typed.
    if (TICKER.test(symbol) && !found.some(([, c]) => c.t === symbol)) found.push([`Add ticker ${symbol}`, { t: symbol, n: symbol }]);
    list.replaceChildren(...found.map(([label, company]) => {
      const button = el("button", { type: "button", role: "option", text: label });
      button.addEventListener("click", () => pick(company));
      return el("li", { role: "presentation" }, [button]);
    }));
    list.hidden = !found.length;
  };
  input.addEventListener("input", options);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      list.hidden || list.querySelector("button")?.click();
    }
    if (event.key === "Escape") list.hidden = true;
  });
}

// The address asked for in Automatic checks, with a random key that shows later results come from this browser.
const MAIL_KEY = "thesis-mail";
const autoSay = (message) => ($("auto-mail-note").textContent = message);

function savedMail() {
  try {
    return JSON.parse(localStorage.getItem(MAIL_KEY));
  } catch {
    return null;
  }
}

async function askForResults(event) {
  event.preventDefault();
  const company = chosenCompany();
  if (!company || !TICKER.test(company.t)) return autoSay("Pick a company on New check first.");
  const email = $("auto-email").value.trim().toLowerCase();
  const old = savedMail();
  const key = old?.email === email ? old.key
    : Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(MAIL_KEY, JSON.stringify({ email, key }));
  $("auto-mail-send").disabled = true;
  autoSay("Sending…");
  await post("subscribe", { email, tickers: [company.t], key }, autoSay).catch(() => autoSay("No connection. Try again."));
  $("auto-mail-send").disabled = false;
}

/** After an automatic check: how many assumptions are in each state. No words of the visitor's are sent. */
export async function mailResult({ ticker, cards, changed }) {
  const mail = savedMail();
  if (!mail || !cards?.length) return;
  const counts = {};
  for (const { status } of cards) counts[status] = (counts[status] ?? 0) + 1;
  await post("report", { ...mail, ticker, counts, changed: changed.length }, autoSay).catch(() => {});
}

/** What a link from a mail asks to see. */
function fromLink() {
  const query = new URLSearchParams(location.search);
  const state = query.get("alerts");
  if (!state) return;
  history.replaceState(null, "", location.pathname);
  showView("alerts");
  if (state === "on") say("Confirmed. You will get an email when the price moves fast.");
  else if (state === "bad") say("That link no longer works. Sign up again here.");
  else if (state === "stop") {
    $("alerts-form").hidden = true;
    $("alerts-stop").hidden = false;
    $("alerts-stop").addEventListener("click", async () => {
      $("alerts-stop").disabled = true;
      await post("unsubscribe", { id: query.get("id"), t: query.get("t") });
    });
  }
}

export async function initAlerts() {
  $("auto-mail").addEventListener("submit", askForResults);
  $("auto-email").value = savedMail()?.email ?? "";
  const companies = await fetch("/companies.json").then((r) => r.json()).catch(() => []);
  search(companies);
  $("alerts-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!chosen.size) {
      say("Add a company first: type its name or ticker and pick it from the list.");
      return $("alerts-company").focus();
    }
    $("alerts-send").disabled = true;
    say("Sending…");
    await post("subscribe", { email: $("alerts-form").elements.email.value, tickers: [...chosen.keys()] })
      .catch(() => say("No connection. Try again."));
    $("alerts-send").disabled = false;
  });
  fromLink();
  const status = await fetch("/api/alerts?do=watch").then((r) => r.json()).catch(() => ({}));
  if (!status.ready) {
    // Said before anyone types an address, not after.
    $("alerts-send").disabled = true;
    say("Email sending is not switched on yet, so sign-ups are closed for now.");
    $("auto-mail-send").disabled = true;
    autoSay("Email sending is not switched on yet.");
  }
}
