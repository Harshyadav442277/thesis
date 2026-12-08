// "Why do you own it?" checked against the company's SEC reports. Free, needs no wallet, buys nothing.
import { $, el, link } from "/views.js";

const WORDS = {
  sales: /\b(sales|revenue|demand|selling)\b|^(?!.*\b(profit|earnings|income|cash|margin)).*\bgrow/i,
  profit: /\b(profit\w*|earnings|income)\b/i,
  margin: /\b(margins?|pricing power|efficien\w*)\b/i,
  cash: /\bcash\b/i,
  debt: /\b(debt|borrow\w*|leverage|balance sheet)\b/i,
  buyback: /\b(buy\s?backs?|repurchas\w*|dilut\w*|share count)\b/i,
};

let company = null;
let asked = 0;

const boxes = () => [...$("reasons").querySelectorAll("input[name=reason]")];

function ready() {
  const button = $("check-reasons");
  button.disabled = !company?.c;
  $("reason-note").textContent = !company ? "Pick a company first."
    : !company.c ? "This ticker has no SEC company number, so its reports cannot be read."
      : "Free. No wallet needed.";
}

export function chooseReasonCompany(next) {
  company = next;
  asked += 1;
  $("reason-results").hidden = true;
  ready();
}

function card(check) {
  return el("article", { cls: "card" }, [
    el("div", { cls: "card-head" }, [el("span", { cls: `tag ${check.status}`, text: check.status.toUpperCase() })]),
    el("h3", { text: check.label }),
    el("p", { cls: "muted", text: check.text }),
    ...(check.source ? [el("div", { cls: "links" }, [link(`Read the ${check.form} filed ${check.filed}`, check.source)])] : []),
  ]);
}

const failing = (c) => c.status === "broken" || c.status === "weakening";

function verdict(mine) {
  const against = mine.filter(failing).length;
  const unknown = mine.filter((c) => c.status === "unknown").length;
  const tail = unknown ? ` ${unknown} could not be checked.` : "";
  const all = mine.length === 1 ? "Your reason" : `Your ${mine.length} reasons`;
  if (against) return `${against} of ${mine.length} ${mine.length === 1 ? "reason has" : "reasons have"} evidence against.${tail}`;
  if (unknown === mine.length) return `${all} could not be checked.`;
  return `No evidence against what could be checked.${tail}`;
}

function show(data) {
  const ticked = boxes().filter((b) => b.checked).map((b) => b.value);
  const mine = data.checks.filter((c) => !ticked.length || ticked.includes(c.reason));
  const others = data.checks.filter((c) => ticked.length && !ticked.includes(c.reason) && failing(c));
  const why = $("reasons").elements.why.value.trim();
  const unread = why && !Object.values(WORDS).some((w) => w.test(why));
  $("reason-results").replaceChildren(
    el("h3", { text: `${data.company}: ${ticked.length ? verdict(mine) : "what the latest reports say"}` }),
    ...(unread ? [el("p", { cls: "hint", text: `"${why}" is not something the reports can answer, so it was not checked.` })] : []),
    ...mine.map(card),
    ...(others.length ? [el("h3", { text: "Also going the wrong way (reasons you did not pick)" }), ...others.map(card)] : []),
    el("p", { cls: "hint", text: "From the company's own reports to the SEC, compared with a year earlier by fixed rules. "
      + "Free public data, not bought through Telegraph. A fall can have one-off causes: read the filing. Not investment advice." }),
  );
}

async function run() {
  const mine = ++asked;
  const out = $("reason-results");
  out.hidden = false;
  $("results-empty").hidden = true;
  out.replaceChildren(el("p", { cls: "muted", text: `Reading ${company.n}'s reports…` }));
  let data;
  try {
    const response = await fetch(`/api/facts?cik=${encodeURIComponent(company.c)}`);
    data = await response.json();
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  } catch (err) {
    if (mine === asked) out.replaceChildren(el("p", { cls: "muted", text: `Could not read the reports: ${err.message}` }));
    return;
  }
  if (mine === asked) show(data);
}

export function initReasons() {
  $("reasons").elements.why.addEventListener("input", (event) => {
    for (const box of boxes()) box.checked = WORDS[box.value].test(event.target.value);
  });
  $("check-reasons").addEventListener("click", run);
  ready();
}
