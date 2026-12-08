// Deterministic status rules. Nothing is `holding` without a usable answer.
import { usd } from "./money.mjs";

const RAW_KEYS = {
  price_usd: ["price_usd", "price", "current_price"],
  market_cap_usd: ["market_cap_usd"],
};

/** A field of a usable answer, or undefined. */
function field(receipt, name) {
  if (receipt.resultShape === "intent") {
    return receipt.fieldStatus?.[name] === "ok" ? receipt.result?.[name] : undefined;
  }
  const keys = RAW_KEYS[name] ?? [name];
  const found = keys.find((key) => receipt.result?.[key] !== undefined && receipt.result[key] !== null);
  return found ? receipt.result[found] : undefined;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (haystack, word) => new RegExp(`(^|[^a-z0-9])${escape(word)}($|[^a-z0-9])`, "i").test(haystack);

/** Why the answer is about the wrong company, or null. */
function wrongEntity(assumption, { company }, result) {
  const symbol = result.symbol ?? result.ticker;
  if (typeof symbol === "string" && symbol.toUpperCase() !== company.ticker) {
    return `answer is about ${symbol}, not ${company.ticker}`;
  }
  if (assumption.type !== "market_cap_floor") return null;
  const asset = result.asset;
  if (typeof asset !== "string" || !asset.trim()) return "the answer does not name the asset";
  if (asset.toLowerCase().includes(company.name.toLowerCase()) || hasWord(asset, company.ticker)) return null;
  return `answer is about ${asset}, not ${company.ticker}`;
}

const outcome = (status, observed = null, reason = "") => ({ status, observed, reason });
const unusable = (why) => outcome("unknown", null, `no usable answer (${why})`);

function floor(assumption, thesis, receipt, asOf) {
  const name = assumption.type === "price_floor" ? "price_usd" : "market_cap_usd";
  const value = field(receipt, name);
  if (value === undefined) return unusable(`no ${name}`);
  const entity = wrongEntity(assumption, thesis, receipt.result);
  if (entity) return outcome("unknown", null, entity);
  const limit = name === "price_usd" ? 1e6 : Number.MAX_VALUE;
  if (typeof value !== "number" || !(value > 0 && value < limit)) return unusable(`${name} is not a valid number`);

  const observed = { value, unit: name, asOf };
  const threshold = assumption.threshold_usd;
  const warn = assumption.warn_pct ?? 0;
  const shown = name === "price_usd" ? usd(value) : `$${(value / 1e12).toFixed(3)}T`;
  const bar = name === "price_usd" ? usd(threshold) : `$${(threshold / 1e12).toFixed(3)}T`;
  if (value < threshold) return outcome("broken", observed, `${shown} is below the floor ${bar}`);
  // `<=` so that a value exactly on the floor is weakening even with a 0% band.
  if (value <= threshold || value < (threshold * (100 + warn)) / 100) {
    return outcome("weakening", observed, `${shown} vs floor ${bar} (inside the ${warn}% band)`);
  }
  return outcome("holding", observed, `${shown} vs floor ${bar}`);
}

function secUrlFor(url, cik) {
  try {
    const { hostname, pathname } = new URL(url);
    return /(^|\.)sec\.gov$/.test(hostname) && pathname.includes(`/edgar/data/${Number(cik)}/`);
  } catch {
    return false;
  }
}

// With nothing filed there is no link to tie the answer to the company, so it must name the CIK it was asked about.
function nothingFiled(result, cik) {
  const named = /CIK\s*0*(\d+)/i.exec(String(result?.entity ?? ""))?.[1];
  return result?.filing_count === 0 && !(result.urls?.length > 0) && Number(named) === Number(cik);
}

function filing(assumption, thesis, receipt, asOf) {
  const urls = field(receipt, "urls");
  const count = field(receipt, "filing_count");
  if (!Array.isArray(urls)) {
    if (!nothingFiled(receipt.result, thesis.company.cik)) return unusable("no urls list");
    const none = { value: 0, unit: "filings", asOf, urls: [] };
    return outcome("holding", none, `no ${assumption.form} filing since ${assumption.since}`);
  }
  if (typeof count !== "number") return unusable("no filing_count");
  const titles = receipt.result.filings;
  const paired = Array.isArray(titles) && titles.length === urls.length;
  const matched = urls
    .map((url, i) => ({
      url,
      date: (paired && /filed (\d{4}-\d{2}-\d{2})/.exec(String(titles[i]))?.[1]) || null,
    }))
    .filter(({ url }) => secUrlFor(url, thesis.company.cik));
  // An undated filing is counted: it is a flag for review, not a verdict.
  const counted = matched.filter(({ date }) => !date || date >= assumption.since);
  const observed = {
    value: counted.length, unit: "filings", asOf, urls: counted.map(({ url }) => url),
    recent: matched.slice(0, 5),
  };
  if (counted.length > 0) {
    const list = counted.map(({ url, date }) => `${date ?? "undated"} ${url}`).join("; ");
    return outcome("weakening", observed, `${counted.length} ${assumption.form} filing(s) to review: ${list}`);
  }
  if (urls.length > 0 && matched.length === 0) return outcome("unknown", null, "wrong entity");
  if (count === 0 || matched.length > 0) {
    const last = matched.map(({ date }) => date).filter(Boolean).sort().at(-1);
    const latest = last ? `. Latest one: ${last}` : "";
    return outcome("holding", observed, `no ${assumption.form} filing since ${assumption.since}${latest}`);
  }
  return outcome("unknown", null, `${count} filing(s) reported without a usable URL`);
}

/**
 * @param {ReturnType<import("./receipt.mjs").normalise> | null} receipt
 * @returns {{status: "holding"|"weakening"|"broken"|"unknown", observed: any, reason: string}}
 */
export function evaluate(assumption, thesis, receipt, now = Date.now()) {
  if (!receipt) return unusable("not bought");
  if (receipt.mismatch) return outcome("unknown", null, "reply names a different miner");
  if (receipt.refusal) return unusable(`miner refused: ${receipt.refusal}`);
  if (!receipt.result || typeof receipt.result !== "object") return unusable("empty result");
  const asOf = receipt.result.as_of ?? receipt.result.checked_at ?? new Date(now).toISOString();
  const rule = assumption.type === "no_new_filing" ? filing : floor;
  const result = rule(assumption, thesis, receipt, asOf);
  if (receipt.relatedParty && result.status !== "unknown") {
    return outcome("unknown", result.observed, "only related-party evidence");
  }
  return result;
}
