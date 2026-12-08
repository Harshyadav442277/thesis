// Which intent, params and miner each assumption type buys. Only these values leave the machine:
// ticker, CIK, form, period and company name, never thresholds. Written assumptions are the exception: their text
// is sent to miners (audit.mjs) and is publicly visible.
import { daysSince } from "./days.mjs";

// `minerId` is the node's registration number, `slug` its name. A purchase is refused unless the node still
// lists that number under that name. `aka` is the number the same miner used until early December 2026.
export const DEFAULT_SOURCES = {
  price_floor: {
    intent: "STOCK_PRICE_US_EQUITY", minerId: "6228", slug: "nightshift-stock", aka: "914003", verify: true,
  },
  no_new_filing: {
    intent: "REGULATORY_FILING_MONITOR_GENERAL", minerId: "5283", slug: "counterproof-filing-monitor",
    aka: "731003", verify: false,
  },
  market_cap_floor: {
    intent: "FINANCIAL_DATA_GENERAL", minerId: "6220", slug: "verireceipt", aka: "774921", verify: true,
  },
};

// Our own miner, LiveCert (registrations 6347 and, before it, 6126), and referenceforge-numeric, labelled as a
// precaution. Numbers and names both, because a reply carries the number and a signal record carries both.
export const RELATED_PARTY = ["6347", "6126", "livecert", "6170", "1900999000", "referenceforge-numeric"];

function paramsFor({ company }, assumption, now) {
  if (assumption.type === "price_floor") return { ticker: company.ticker };
  if (assumption.type === "market_cap_floor") return { asset: `${company.name} (${company.ticker})` };
  return {
    entity: `CIK ${company.cik} form ${assumption.form}`,
    // At least 90 days, so the answer can show what was filed recently; the rules count only from `since`.
    period: `last ${Math.max(90, daysSince(assumption.since, now))} days`,
  };
}

/**
 * @param {"primary"|"verify"} role
 * @returns {import("./payer.mjs").Plan | null} null when this type has no verifier
 */
export function planFor(thesis, assumption, role = "primary", now = Date.now()) {
  const source = DEFAULT_SOURCES[assumption.type];
  if (role === "verify" && !source.verify) return null;
  const chosen = thesis.sources?.[assumption.type]?.minerId ?? source.minerId;
  const direct = chosen === source.minerId
    ? { kind: "direct", minerId: chosen, slug: source.slug, aka: source.aka }
    : { kind: "direct", minerId: chosen };
  return {
    intent: source.intent,
    params: paramsFor(thesis, assumption, now),
    route: role === "verify" ? { kind: "routed" } : direct,
    role,
  };
}
