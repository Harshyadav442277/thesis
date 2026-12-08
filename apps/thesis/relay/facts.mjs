// Checks the reasons for owning a stock against the company's own SEC reports (XBRL company facts).
// Fixed comparisons with the same period a year earlier. Free public data: not bought through Telegraph.
// GET /api/facts?cik=320193. The command line and the MCP server use the same functions.

export const REASONS = {
  sales: { label: "Sales keep growing", words: /\b(sales|revenue|demand|selling)\b|^(?!.*\b(profit|earnings|income|cash|margin)).*\bgrow/i },
  profit: { label: "Profit keeps growing", words: /\b(profit\w*|earnings|income)\b/i },
  margin: { label: "It keeps as much of each sale as profit", words: /\b(margins?|pricing power|efficien\w*)\b/i },
  cash: { label: "The business brings in cash", words: /\bcash\b/i },
  debt: { label: "Debt is not piling up", words: /\b(debt|borrow\w*|leverage|balance sheet)\b/i },
  buyback: { label: "It buys back its own shares", words: /\b(buy\s?backs?|repurchas\w*|dilut\w*|share count)\b/i },
};

/** The checks a sentence is about. An empty list means it names nothing the reports can answer. */
export const reasonsIn = (text) => Object.keys(REASONS).filter((key) => REASONS[key].words.test(String(text ?? "")));

const TAGS = {
  sales: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues",
    "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"],
  profit: ["NetIncomeLoss"],
  cash: ["NetCashProvidedByUsedInOperatingActivities"],
  debt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  shares: ["WeightedAverageNumberOfDilutedSharesOutstanding"],
};

const DAY = 86_400_000;
const days = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY;
const FORMS = /^10-[KQ](\/A)?$/;

/** Reported values of the tag that was reported most recently, newest filing winning for the same period. */
function series(facts, names, unit) {
  let best = [];
  let newest = "";
  for (const name of names) {
    const rows = (facts?.facts?.["us-gaap"]?.[name]?.units?.[unit] ?? []).filter((r) => FORMS.test(r.form));
    const byPeriod = new Map();
    for (const row of rows) {
      const key = `${row.start ?? ""}:${row.end}`;
      if (!byPeriod.has(key) || row.filed > byPeriod.get(key).filed) byPeriod.set(key, row);
    }
    const list = [...byPeriod.values()];
    const last = list.map((r) => r.end).sort().at(-1) ?? "";
    if (last > newest) [best, newest] = [list, last];
  }
  return best;
}

const kind = (row) => {
  if (!row.start) return "instant";
  const length = days(row.start, row.end);
  if (length >= 340 && length <= 380) return "year";
  return length >= 80 && length <= 100 ? "quarter" : null;
};

const yearBefore = (rows, row) => rows.find((r) => kind(r) === kind(row) && Math.abs(days(r.end, row.end) - 365) <= 20);

/** The newest period of the wanted kinds and the same period a year earlier, or null if either is missing or old. */
function pair(rows, kinds, now) {
  const now_ = rows.filter((r) => kinds.includes(kind(r)))
    .sort((a, b) => b.end.localeCompare(a.end) || (kind(a) === "year" ? -1 : 1))[0];
  if (!now_ || (now - Date.parse(now_.end)) / DAY > (kinds.includes("quarter") || kinds.includes("instant") ? 200 : 460)) return null;
  const before = yearBefore(rows, now_);
  return before ? { latest: now_, before } : null;
}

const money = (v) => {
  const [size, letter] = Math.abs(v) >= 1e9 ? [1e9, "B"] : [1e6, "M"];
  return `${v < 0 ? "-" : ""}$${(Math.abs(v) / size).toFixed(1)}${letter}`;
};
const pct = (a, b) => ((a - b) / Math.abs(b)) * 100;
const signed = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
const span = (row) => (row.start ? `${kind(row) === "year" ? "year" : "quarter"} to ${row.end}` : `on ${row.end}`);

const filingUrl = (cik, accn) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replaceAll("-", "")}/${accn}-index.htm`;

const UNKNOWN = "the company's reports do not give this figure in a form that can be compared";

function judge(key, facts, cik, now) {
  const base = { reason: key, label: REASONS[key].label };
  const done = (status, text, latest) => ({
    ...base, status, text, ...(latest ? { source: filingUrl(cik, latest.accn), form: latest.form, filed: latest.filed } : {}),
  });
  const unknown = () => done("unknown", UNKNOWN);
  const flows = ["quarter", "year"];

  if (key === "margin") {
    const sales = series(facts, TAGS.sales, "USD");
    const profit = pair(series(facts, TAGS.profit, "USD"), flows, now);
    if (!profit) return unknown();
    const same = (p) => sales.find((r) => r.start === p.start && r.end === p.end);
    const [a, b] = [same(profit.latest), same(profit.before)];
    if (!a?.val || !b?.val) return unknown();
    const [m1, m0] = [(profit.latest.val / a.val) * 100, (profit.before.val / b.val) * 100];
    const change = m1 - m0;
    const status = m1 < 0 || change < -3 ? "broken" : change < -1 ? "weakening" : "holding";
    return done(status, `Kept ${m1.toFixed(1)} cents of each sales dollar as profit (${span(profit.latest)}), `
      + `against ${m0.toFixed(1)} cents a year earlier`, profit.latest);
  }

  const unit = key === "buyback" ? "shares" : "USD";
  const rows = series(facts, TAGS[key === "buyback" ? "shares" : key], unit);
  // Cash flow is reported as a running total inside the year, so only full years compare cleanly.
  const found = pair(rows, key === "cash" ? ["year"] : key === "debt" ? ["instant"] : flows, now);
  if (!found || !found.before.val) return unknown();
  const { latest, before } = found;
  const change = pct(latest.val, before.val);
  const versus = `against ${key === "buyback" ? `${(before.val / 1e6).toFixed(0)}M` : money(before.val)} a year earlier (${signed(change)}%)`;

  if (key === "sales" || key === "profit") {
    const word = key === "sales" ? "Sales" : "Profit";
    const status = change < 0 || (key === "profit" && latest.val < 0) ? "broken" : change < 3 ? "weakening" : "holding";
    return done(status, `${word} ${money(latest.val)} (${span(latest)}), ${versus}`, latest);
  }
  if (key === "cash") {
    const status = latest.val <= 0 ? "broken" : change < -10 ? "weakening" : "holding";
    return done(status, `Cash from the business ${money(latest.val)} (${span(latest)}), ${versus}`, latest);
  }
  if (key === "debt") {
    const status = change > 20 ? "broken" : change > 5 ? "weakening" : "holding";
    return done(status, `Long-term debt ${money(latest.val)} (${span(latest)}), ${versus}`, latest);
  }
  const status = change > 0.5 ? "broken" : change > -0.5 ? "weakening" : "holding";
  return done(status, `${(latest.val / 1e6).toFixed(0)}M shares (${span(latest)}), ${versus}`, latest);
}

/** Every check for one company, so evidence against reasons the owner did not pick is shown too. */
export function judgeAll(facts, cik, now = Date.now()) {
  return Object.keys(REASONS).map((key) => judge(key, facts, cik, now));
}

export async function report(cik, send = fetch, now = Date.now()) {
  if (!/^\d{1,10}$/.test(String(cik ?? ""))) return { code: 400, json: { error: "a company number (CIK) is needed" } };
  try {
    const response = await send(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, {
      headers: { "User-Agent": "thesis-research-client contact@example.com" },
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
    if (response.status === 404) return { code: 404, json: { error: "the SEC holds no report figures for this company" } };
    if (!response.ok) return { code: 502, json: { error: `the SEC did not answer (HTTP ${response.status})` } };
    const facts = await response.json();
    if (Number(facts.cik) !== Number(cik)) return { code: 502, json: { error: "the SEC answered about another company" } };
    return { code: 200, json: { cik: Number(cik), company: facts.entityName, checks: judgeAll(facts, cik, now) } };
  } catch (err) {
    return { code: 502, json: { error: `the SEC did not answer (${err.name})` } };
  }
}

export default async function handler(req, res) {
  const out = req.method === "GET"
    ? await report(new URL(req.url, "http://relay.invalid").searchParams.get("cik"))
    : { code: 405, json: { error: "GET only" } };
  res.statusCode = out.code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", out.code === 200 ? "public, max-age=3600" : "no-store");
  res.end(JSON.stringify(out.json));
}
