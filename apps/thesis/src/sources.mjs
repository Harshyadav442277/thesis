// Which intent, params and miner each assumption type buys. Only these values leave the machine:
// ticker, CIK, form, period and company name. Never the thesis text or its thresholds.
import { daysSince } from "./days.mjs";

export const DEFAULT_SOURCES = {
  price_floor: { intent: "STOCK_PRICE_US_EQUITY", minerId: "914003", verify: true },
  no_new_filing: { intent: "REGULATORY_FILING_MONITOR_GENERAL", minerId: "731003", verify: false },
  market_cap_floor: { intent: "FINANCIAL_DATA_GENERAL", minerId: "774921", verify: true },
};

function paramsFor({ company }, assumption, now) {
  if (assumption.type === "price_floor") return { ticker: company.ticker };
  if (assumption.type === "market_cap_floor") return { asset: `${company.name} (${company.ticker})` };
  return {
    entity: `CIK ${company.cik} form ${assumption.form}`,
    period: `last ${daysSince(assumption.since, now)} days`,
  };
}

/**
 * @param {"primary"|"verify"} role
 * @returns {import("./payer.mjs").Plan | null} null when this type has no verifier
 */
export function planFor(thesis, assumption, role = "primary", now = Date.now()) {
  const source = DEFAULT_SOURCES[assumption.type];
  if (role === "verify" && !source.verify) return null;
  const minerId = thesis.sources?.[assumption.type]?.minerId ?? source.minerId;
  return {
    intent: source.intent,
    params: paramsFor(thesis, assumption, now),
    route: role === "verify" ? { kind: "routed" } : { kind: "direct", minerId },
    role,
  };
}
