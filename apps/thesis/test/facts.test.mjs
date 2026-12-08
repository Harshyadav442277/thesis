// The reason checks: right period, a year apart, UNKNOWN when the reports cannot answer.
import assert from "node:assert/strict";
import test from "node:test";
import { judgeAll, report } from "../relay/facts.mjs";
import { topicsIn as reasonsIn } from "../src/audit.mjs";
import { callTool, reasonText } from "../src/mcp.mjs";

const NOW = Date.parse("2026-12-08T00:00:00Z");
const row = (start, end, val, form = "10-Q") => ({ start, end, val, form, filed: end, accn: "0000000001-26-000001" });
const quarters = (now, before) => [row("2025-07-01", "2025-09-30", before), row("2026-07-01", "2026-09-30", now)];
const company = (tags) => ({
  cik: 1, entityName: "Test Co",
  facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([name, rows]) => [name, { units: { USD: rows, shares: rows } }])) },
});
const of = (facts, reason) => judgeAll(facts, 1, NOW).find((c) => c.reason === reason);

test("a real fall in sales is broken and a rise is holding", () => {
  assert.equal(of(company({ Revenues: quarters(900e6, 1000e6) }), "sales").status, "broken");
  const up = of(company({ Revenues: quarters(1200e6, 1000e6) }), "sales");
  assert.equal(up.status, "holding");
  assert.match(up.text, /\+20\.0%/);
  assert.match(up.source, /sec\.gov\/Archives\/edgar\/data\/1\//);
});

test("no figure a year earlier, an old figure or a year-to-date figure is unknown", () => {
  assert.equal(of(company({ Revenues: [row("2026-07-01", "2026-09-30", 1)] }), "sales").status, "unknown");
  const old = [row("2023-07-01", "2023-09-30", 1), row("2024-07-01", "2024-09-30", 2)];
  assert.equal(of(company({ Revenues: old }), "sales").status, "unknown");
  const ytd = [row("2025-01-01", "2025-09-30", 1), row("2026-01-01", "2026-09-30", 2)];
  assert.equal(of(company({ Revenues: ytd }), "sales").status, "unknown");
  assert.equal(of(company({}), "debt").status, "unknown");
});

test("the tag the company reports now wins over one it stopped using", () => {
  const facts = company({
    RevenueFromContractWithCustomerExcludingAssessedTax: [row("2019-07-01", "2019-09-30", 5)],
    Revenues: quarters(1100e6, 1000e6),
  });
  assert.match(of(facts, "sales").text, /\$1\.1B/);
});

test("margin, debt and share count", () => {
  const facts = company({
    Revenues: quarters(1000e6, 1000e6),
    NetIncomeLoss: quarters(100e6, 200e6),
    LongTermDebtNoncurrent: [{ end: "2025-09-30", val: 1e9, form: "10-Q", filed: "x", accn: "a" },
      { end: "2026-09-30", val: 2e9, form: "10-Q", filed: "y", accn: "b" }],
    WeightedAverageNumberOfDilutedSharesOutstanding: quarters(90e6, 100e6),
  });
  assert.equal(of(facts, "margin").status, "broken");
  assert.equal(of(facts, "debt").status, "broken");
  assert.equal(of(facts, "buyback").status, "holding");
});

test("a sentence picks only the checks it names", () => {
  assert.deepEqual(reasonsIn("Sales keep growing and debt stays low"), ["sales", "debt"]);
  assert.deepEqual(reasonsIn("I like the CEO"), []);
  assert.deepEqual(reasonsIn("profit keeps growing"), ["profit"]);
  assert.deepEqual(reasonsIn("the company keeps growing"), ["sales"]);
});

test("another company's answer and a bad number are refused", async () => {
  const send = async () => ({ ok: true, status: 200, json: async () => ({ cik: 2 }) });
  assert.equal((await report("1", send, NOW)).code, 502);
  assert.equal((await report("abc", send, NOW)).code, 400);
});

test("the agent gets the evidence against reasons it did not name too", async () => {
  const facts = { ...company({ Revenues: quarters(900e6, 1000e6), NetIncomeLoss: quarters(1e6, 2e6) }), cik: 320193 };
  const send = async () => ({ ok: true, status: 200, json: async () => facts });
  const text = await reasonText({ ticker: "AAPL", why: "profit keeps growing" }, send);
  assert.match(text, /not bought through Telegraph/);
  assert.match(text, /Also going the wrong way:\n.*Sales/);
  assert.equal((await callTool("thesis_reasons", { ticker: "ZZZZ" }).catch((e) => ({ text: e.message }))).text.includes("S&P 500"), true);
});
