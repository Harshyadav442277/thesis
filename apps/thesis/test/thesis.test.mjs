import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { daysSince, loadThesis, ThesisError, validateThesis, windowIndex } from "../src/thesis.mjs";

const file = fileURLToPath(new URL("../theses/aapl.example.json", import.meta.url));
const NOW = Date.parse("2026-12-01T12:00:00Z");
const example = () => JSON.parse(readFileSync(file, "utf8"));

test("the example thesis is valid", () => {
  assert.equal(loadThesis(file, { now: NOW }).assumptions.length, 3);
});

const bad = [
  ["unknown top key", (t) => (t.extra = 1), "thesis.extra"],
  ["id", (t) => (t.id = "A"), "id"],
  ["name", (t) => (t.name = ""), "name"],
  ["company key", (t) => (t.company.isin = "x"), "company.isin"],
  ["ticker", (t) => (t.company.ticker = "aapl"), "company.ticker"],
  ["cik", (t) => (t.company.cik = "320193"), "company.cik"],
  ["cadence", (t) => (t.cadence_minutes = 59), "cadence_minutes"],
  ["per-run budget", (t) => (t.budget.per_run_usd = 0), "budget.per_run_usd"],
  ["total budget", (t) => (t.budget.total_usd = -1), "budget.total_usd"],
  ["run above total", (t) => (t.budget.per_run_usd = 3), "budget.per_run_usd"],
  ["total above global", (t) => (t.budget.total_usd = 2.01), "budget.total_usd"],
  ["no assumptions", (t) => (t.assumptions = []), "assumptions"],
  ["seven assumptions", (t) => (t.assumptions = Array(7).fill(t.assumptions[0])), "assumptions"],
  ["duplicate ids", (t) => t.assumptions.push(t.assumptions[0]), "assumptions"],
  ["type", (t) => (t.assumptions[0].type = "revenue"), "assumptions[0].type"],
  ["assumption key", (t) => (t.assumptions[1].warn_pct = 1), "assumptions[1].warn_pct"],
  ["threshold", (t) => (t.assumptions[0].threshold_usd = "300"), "assumptions[0].threshold_usd"],
  ["warn_pct", (t) => (t.assumptions[0].warn_pct = -1), "assumptions[0].warn_pct"],
  ["form", (t) => (t.assumptions[1].form = "8 K"), "assumptions[1].form"],
  ["since format", (t) => (t.assumptions[1].since = "2026-13-01"), "assumptions[1].since"],
  ["since in the future", (t) => (t.assumptions[1].since = "2026-12-02"), "assumptions[1].since"],
  ["source type", (t) => (t.sources = { revenue: { minerId: "1" } }), "sources.revenue"],
  ["source miner", (t) => (t.sources = { price_floor: { minerId: 6228 } }), "sources.price_floor.minerId"],
];
for (const [name, change, field] of bad) {
  test(`validation refuses a bad ${name}`, () => {
    const thesis = example();
    change(thesis);
    assert.throws(
      () => validateThesis(thesis, { now: NOW }),
      (err) => err instanceof ThesisError && err.message.startsWith(`${field}:`),
    );
  });
}

test("windows and filing periods follow the clock", () => {
  assert.equal(windowIndex({ cadence_minutes: 60 }, 3_600_000 * 5 + 1), 5);
  assert.equal(daysSince("2026-11-01", NOW), 31);
  assert.equal(daysSince("2026-12-01", Date.parse("2026-12-01T00:00:00Z")), 1);
  assert.equal(daysSince("2020-01-01", NOW), 365);
});
