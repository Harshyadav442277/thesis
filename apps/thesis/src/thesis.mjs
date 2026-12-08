// Loads and validates a thesis file. An unknown key anywhere is an error.
import { readFileSync } from "node:fs";

export { daysSince } from "./days.mjs";

export class ThesisError extends Error {
  name = "ThesisError";
}

const PRICE_KEYS = ["id", "text", "type", "threshold_usd", "warn_pct"];
const ASSUMPTION_KEYS = {
  price_floor: PRICE_KEYS,
  market_cap_floor: PRICE_KEYS,
  no_new_filing: ["id", "text", "type", "form", "since"],
  // An assumption in the owner's words. Its text is sent to miners (audit.mjs).
  claim: ["id", "text", "type"],
};

function need(ok, field, message) {
  if (!ok) throw new ThesisError(`${field}: ${message}`);
}

function object(value, field, keys) {
  need(value !== null && typeof value === "object" && !Array.isArray(value), field, "must be an object");
  for (const key of Object.keys(value)) need(keys.includes(key), `${field}.${key}`, "unknown key");
  return value;
}

const matches = (value, pattern) => typeof value === "string" && pattern.test(value);
const text = (value) => typeof value === "string" && value.trim() !== "";
const positive = (value) => Number.isFinite(value) && value > 0;

function isoDate(value) {
  if (!matches(value, /^\d{4}-\d{2}-\d{2}$/)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value);
}

function assumption(value, field, now) {
  need(value !== null && typeof value === "object", field, "must be an object");
  need(Object.hasOwn(ASSUMPTION_KEYS, value.type), `${field}.type`, "unknown assumption type");
  object(value, field, ASSUMPTION_KEYS[value.type]);
  need(matches(value.id, /^[a-z0-9-]{2,40}$/), `${field}.id`, "must match ^[a-z0-9-]{2,40}$");
  need(text(value.text), `${field}.text`, "must be a non-empty string");
  if (value.type === "claim") {
    need(value.text.length <= 200, `${field}.text`, "must be at most 200 characters");
  } else if (value.type === "no_new_filing") {
    need(matches(value.form, /^[A-Z0-9][A-Z0-9/-]{0,11}$/), `${field}.form`, "must be an SEC form type");
    need(isoDate(value.since), `${field}.since`, "must be an ISO date (YYYY-MM-DD)");
    need(Date.parse(value.since) <= now, `${field}.since`, "must not be in the future");
  } else {
    need(positive(value.threshold_usd), `${field}.threshold_usd`, "must be greater than 0");
    const warn = value.warn_pct ?? 0;
    need(Number.isFinite(warn) && warn >= 0, `${field}.warn_pct`, "must be 0 or more");
  }
}

export function validateThesis(thesis, { globalCapUsd = 2, now = Date.now() } = {}) {
  object(thesis, "thesis", ["id", "name", "company", "cadence_minutes", "budget", "assumptions", "sources"]);
  need(matches(thesis.id, /^[a-z0-9-]{3,40}$/), "id", "must match ^[a-z0-9-]{3,40}$");
  need(text(thesis.name), "name", "must be a non-empty string");

  const company = object(thesis.company, "company", ["name", "ticker", "cik"]);
  need(text(company.name), "company.name", "must be a non-empty string");
  need(matches(company.ticker, /^[A-Z.]{1,6}$/), "company.ticker", "must match ^[A-Z.]{1,6}$");
  need(matches(company.cik, /^\d{10}$/), "company.cik", "must be 10 digits");

  const cadence = thesis.cadence_minutes;
  need(Number.isInteger(cadence) && cadence >= 60, "cadence_minutes", "must be a whole number, 60 or more");

  const budget = object(thesis.budget, "budget", ["per_run_usd", "total_usd"]);
  need(positive(budget.per_run_usd), "budget.per_run_usd", "must be greater than 0");
  need(positive(budget.total_usd), "budget.total_usd", "must be greater than 0");
  need(budget.per_run_usd <= budget.total_usd, "budget.per_run_usd", "must not exceed total_usd");
  need(budget.total_usd <= globalCapUsd, "budget.total_usd", `must not exceed the global cap ${globalCapUsd}`);

  const list = thesis.assumptions;
  need(Array.isArray(list) && list.length >= 1 && list.length <= 8, "assumptions", "must hold 1 to 8 entries");
  need(list.filter((item) => item?.type === "claim").length <= 5, "assumptions", "at most 5 written assumptions");
  list.forEach((item, i) => assumption(item, `assumptions[${i}]`, now));
  need(new Set(list.map((item) => item.id)).size === list.length, "assumptions", "ids must be unique");

  if (thesis.sources !== undefined) {
    const sources = object(thesis.sources, "sources", Object.keys(ASSUMPTION_KEYS));
    for (const [type, source] of Object.entries(sources)) {
      object(source, `sources.${type}`, ["minerId"]);
      need(matches(source.minerId, /^\d+$/), `sources.${type}.minerId`, "must be a numeric string");
    }
  }
  return thesis;
}

/** @param {{globalCapUsd?: number, now?: number}} [options] */
export function loadThesis(path, options) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  } catch (err) {
    throw new ThesisError(`${path}: ${err.message}`);
  }
  return validateThesis(parsed, options);
}

export const windowIndex = (thesis, now) => Math.floor(now / (thesis.cadence_minutes * 60_000));
