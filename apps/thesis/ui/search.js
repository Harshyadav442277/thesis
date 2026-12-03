// Company search over the bundled list of US-listed companies. It fills name, ticker and CIK.
import { $, el } from "/views.js";

let companies = [];

/** Up to six matches: ticker prefixes first, then names. */
export function find(list, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byTicker = list.filter((c) => c.t.toLowerCase().startsWith(q));
  const byName = list.filter((c) => c.n.toLowerCase().includes(q) && !byTicker.includes(c));
  return [...byTicker, ...byName].slice(0, 6);
}

export async function initSearch(choose) {
  const input = $("company");
  const list = $("matches");
  try {
    companies = await (await fetch("/companies.json")).json();
  } catch {
    companies = [];
  }
  const pick = (company) => {
    input.value = `${company.n} (${company.t})`;
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    choose(company);
  };
  input.addEventListener("input", () => {
    choose(null);
    const typed = input.value.trim();
    const found = find(companies, typed);
    const options = found.map((c) => [`${c.n} (${c.t})`, c]);
    // Not on the list: the ticker alone can still be watched for price and market value.
    const looksLikeTicker = found.length === 0 ? /^[A-Za-z.]{1,6}$/.test(typed) : /^[A-Z.]{1,6}$/.test(typed);
    if (looksLikeTicker && !found.some((c) => c.t.toLowerCase() === typed.toLowerCase())) {
      const symbol = typed.toUpperCase();
      options.push([`Use ticker ${symbol} (price and market value only)`, { t: symbol, n: symbol, c: "" }]);
    }
    list.replaceChildren(...options.map(([label, company]) => {
      const button = el("button", { type: "button", role: "option", text: label });
      button.addEventListener("click", () => pick(company));
      return el("li", { role: "presentation" }, [button]);
    }));
    list.hidden = !options.length;
    input.setAttribute("aria-expanded", String(options.length > 0));
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      list.querySelector("button")?.click();
    }
    if (event.key === "Escape") list.hidden = true;
  });
}
