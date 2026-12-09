// Email alerts, on the first screen: add any US company, give an address, and end it from the link in any alert.
import { find } from "/search.js";
import { showView } from "/shell.js";
import { $, el } from "/views.js";

const MOST = 5;
// The same shape the website accepts: AAPL, BRK-B.
const TICKER = /^[A-Z]{1,5}([.-][A-Z])?$/;
const chosen = new Map(); // ticker -> name
let suggested = null; // the company picked for an audit, offered until the visitor chooses their own

const say = (message) => ($("alerts-note").textContent = message);

async function post(action, body) {
  const response = await fetch(`/api/alerts?do=${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await response.json().catch(() => ({}));
  say(out.message ?? out.error ?? "That did not work. Try again later.");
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

function goToForm() {
  showView("new");
  $("alerts-card").scrollIntoView({ block: "start" });
}

/** What a link from a mail asks to see. */
function fromLink() {
  const query = new URLSearchParams(location.search);
  const state = query.get("alerts");
  if (!state) return;
  history.replaceState(null, "", location.pathname);
  goToForm();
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
  for (const button of document.querySelectorAll("[data-alerts]")) {
    button.addEventListener("click", () => {
      goToForm();
      $("alerts-company").focus();
    });
  }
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
  }
}
