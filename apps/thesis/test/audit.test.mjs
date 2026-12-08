// The audit: what is read from answers, what the judges may say, and the fixed rule. Buys nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { auditClaims, auditCount, auditPlan, decide, judgeParts, names, readVerdict, recent, searchWords, worsened } from "../src/audit.mjs";
import { blocking } from "../src/purchase.mjs";
import { validateThesis } from "../src/thesis.mjs";
import { buildThesis } from "../ui/thesis-builder.js";

const company = { name: "Tesla, Inc.", ticker: "TSLA", cik: "0001318605" };
const ballot = (against = [], support = [], answered = 1) => ({ against: new Set(against), support: new Set(support), answered });
const piece = (kind, text = kind) => ({ kind, text });

test("a company report counted against by both judges breaks the assumption", () => {
  const out = decide([{ ...piece("report"), severe: true }], [ballot([0]), ballot([0])]);
  assert.equal(out.status, "broken");
  assert.equal(out.against.length, 1);
});

test("a small move in a company figure warns but does not break", async () => {
  const buy = async (plan) => (plan.intent === "CHAT_COMPLETION_GENERAL" ? receipt({ reply: "A against=1 for=none" }) : null);
  const run = (text, status) => auditClaims({
    company, claims: [{ id: "claim-1", text: "Sales keep growing" }], buy, reports: async () => [{ reason: "sales", status, text }],
  });
  assert.equal((await run("Sales $28.0B (quarter), against $28.1B a year earlier (-0.2%)", "broken"))[0].status, "weakening");
  assert.equal((await run("Sales $20.0B (quarter), against $28.1B a year earlier (-28.8%)", "broken"))[0].status, "broken");
});

test("one judge alone is only disputed, and research alone can never break", () => {
  assert.equal(decide([piece("report")], [ballot([0]), ballot()]).status, "unknown");
  assert.equal(decide([piece("news", "a"), piece("news", "b")], [ballot([0, 1]), ballot()]).status, "weakening");
  const two = [piece("research", "a"), piece("research", "b")];
  assert.equal(decide(two, [ballot([0, 1]), ballot([0, 1])]).status, "weakening");
});

test("support holds only when both agree; silence and no judge are unknown", () => {
  assert.equal(decide([piece("news")], [ballot([], [0]), ballot([], [0])]).status, "holding");
  assert.equal(decide([piece("news")], [ballot([], [0]), ballot()]).status, "unknown");
  assert.equal(decide([piece("news")], [ballot(), ballot()]).status, "unknown");
  assert.equal(decide([piece("news")], [ballot([0], [], 0)]).reason, "no judge gave a usable answer");
});

test("only the exact reply form is believed", () => {
  assert.deepEqual(readVerdict("A against=1,2 for=none", 3), { against: [1, 2], support: [] });
  for (const bad of ["A against=9 for=none", "Sure! A against=1 for=2", "A against=1", "", null]) {
    assert.equal(readVerdict(bad, 3), null, String(bad));
  }
});

test("old material is dropped", () => {
  assert.equal(recent({ text: "A 2023 article says staff pay for lunch" }, 2026), false);
  assert.equal(recent({ text: "Staff pay for lunch", sources: ["https://x.com/story/2014/04/06/y"] }, 2026), false);
  assert.equal(recent({ text: "Sales fell in 2026 against 2023" }, 2026), true);
  assert.equal(recent({ text: "Sales fell", sources: ["https://x.com/a"] }, 2026), true);
});

test("judge messages fit the 2000 character limit in at most two parts", () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ text: "x".repeat(180) + i }));
  const parts = judgeParts(company, "Car demand keeps growing", items, "2026-12-08");
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => p.message.length <= 2000));
  assert.equal(parts[1].from, parts[0].count);
});

test("a headline must name the company", () => {
  const apple = { name: "Apple Inc.", ticker: "AAPL" };
  assert.equal(names(apple, "Why 90% of employees want healthier food in office canteens"), false);
  assert.equal(names(apple, "Apple's staff canteen reopens"), true);
  assert.equal(names({ name: "Alphabet Inc.", ticker: "GOOGL" }, "Google faces a fine"), true);
  for (const [name, ticker, headline] of [
    ["Amazon.com, Inc.", "AMZN", "Amazon cuts prices"], ["Walt Disney Company (The)", "DIS", "Disney raises fees"],
    ["Coca-Cola Company (The)", "KO", "Coca-Cola sales slip"], ["McDonald's", "MCD", "McDonald's adds stores"],
    ["AT&T", "T", "AT&T raises its dividend"], ["American Express", "AXP", "American Express beats estimates"],
  ]) assert.equal(names({ name, ticker }, headline), true, name);
  assert.equal(names({ name: "American Express", ticker: "AXP" }, "American shoppers spend less"), false);
  assert.equal(names({ name: "AT&T", ticker: "T" }, "A look at T bills"), false);
});

test("the search names the company and the subject of the assumption", () => {
  assert.equal(searchWords("Apple Inc.", "iPhone demand stays strong"), "Apple iPhone demand");
  assert.equal(auditPlan("news", company, "Debt stays low").params.query, "Tesla Debt");
});

const receipt = (result) => ({ result, resultShape: "raw", signalHash: "0x1", refusal: null, mismatch: false, relatedParty: false });

test("one audit buys all seven kinds, stays inside its count, and judges each assumption", async () => {
  const bought = [];
  const answers = {
    STOCK_PRICE_US_EQUITY: { price_usd: 300 },
    REGULATORY_FILING_MONITOR_GENERAL: { filings: ["8-K filed 2026-12-01"], urls: ["https://www.sec.gov/x"] },
    FINANCIAL_DATA_GENERAL: { metrics: "revenue $1; net income $2" },
    NEWS_SEARCH_GENERAL: { answer: 'Coverage includes: "Tesla China sales fall again" (site.com, 11 November 2026).' },
    RESEARCH_QUERY_GENERAL: { answer: "Deliveries contracted during 2026 in several markets.", sources: [] },
    FACT_CHECK_GENERAL: { verdict: "Unverified", reasoning: "no match" },
    SENTIMENT_ANALYSIS_GENERAL: { sentiment: "Negative", score: 0.9 },
    CHAT_COMPLETION_GENERAL: { reply: "A against=1 for=none" },
  };
  const buy = async (plan) => {
    bought.push(plan.intent);
    return receipt(answers[plan.intent]);
  };
  const reports = async () => [{ reason: "sales", status: "broken", text: "Sales $1 against $2", source: "https://www.sec.gov/y" }];
  const out = await auditClaims({ company, claims: [{ id: "claim-1", text: "Car demand keeps growing" }], buy, reports, now: Date.parse("2026-12-08") });
  assert.equal(out[0].status, "broken");
  assert.match(out[0].against[0].text, /^Company report/);
  assert.equal(new Set(bought).size, 8); // the seven kinds of evidence, and the judge
  assert.ok(bought.length <= auditCount(1));
  assert.equal(out[0].tone.sentiment, "Negative");
});

test("written assumptions are a thesis type, five at most", () => {
  const built = buildThesis({ name: "Tesla", ticker: "TSLA", cik: "1318605", claims: "Debt stays low\n\nDemand grows" });
  assert.deepEqual(built.assumptions.map((a) => a.type), ["claim", "claim"]);
  validateThesis(built);
  assert.throws(() => buildThesis({ name: "T", ticker: "TSLA", cik: "1", claims: ["a", "b", "c", "d", "e", "f"] }), /at most 5/);
  assert.throws(() => buildThesis({ name: "T", ticker: "TSLA", cik: "", claims: ["a"] }), /company from the list/);
});

test("a lost reply for an audit step does not block the next run; a lost alert purchase still does", () => {
  const ledger = { records: () => [{ thesisId: "t", status: "indeterminate", role: "news" }] };
  assert.equal(blocking(ledger, "t"), null);
  ledger.records = () => [{ thesisId: "t", status: "indeterminate", role: "primary" }];
  assert.equal(blocking(ledger, "t").role, "primary");
});

test("a figure on another subject is not shown, and background figures can never break", async () => {
  const sent = [];
  const buy = async (plan) => {
    if (plan.intent === "CHAT_COMPLETION_GENERAL") sent.push(plan.params.message);
    return plan.intent === "CHAT_COMPLETION_GENERAL" ? receipt({ reply: "A against=1 for=none" }) : null;
  };
  const reports = async () => [
    { reason: "profit", status: "broken", text: "Profit $1 against $2" },
    { reason: "debt", status: "broken", text: "Long-term debt $3 against $2" },
  ];
  const run = (text) => auditClaims({ company, claims: [{ id: "claim-1", text }], buy, reports, parallel: true });
  assert.equal((await run("Debt stays low"))[0].status, "broken");
  assert.doesNotMatch(sent[0], /Profit/);
  assert.ok((await run("Debt stays low"))[0].missing.includes("news"));
  assert.equal((await run("Staff love the food"))[0].status, "weakening");
});

test("a company figure that turns worse is reported, and one that was already bad is not repeated", () => {
  const at = (status, filed = "2026-07-01") => [{ reason: "sales", status, filed }];
  assert.equal(worsened(at("holding"), at("broken")).length, 1);
  assert.equal(worsened(at("broken"), at("broken")).length, 0);
  assert.equal(worsened(at("broken"), at("broken", "2026-10-30")).length, 1);
  assert.equal(worsened(at("broken"), at("holding", "2026-10-30")).length, 0);
  assert.equal(worsened(undefined, at("broken")).length, 0);
});

test("one period of accounts or one price cannot support an assumption", () => {
  assert.equal(decide([piece("accounts"), piece("price")], [ballot([], [0, 1]), ballot([], [0, 1])]).status, "unknown");
});
