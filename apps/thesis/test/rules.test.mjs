import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate } from "../src/rules.mjs";

const thesis = { company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" } };
const price = { id: "p", type: "price_floor", threshold_usd: 300, warn_pct: 5 };
const mcap = { id: "m", type: "market_cap_floor", threshold_usd: 4e12, warn_pct: 5 };
const filing = { id: "f", type: "no_new_filing", form: "8-K", since: "2026-11-01" };

const intent = (result, extra = {}) => ({
  resultShape: "intent",
  result,
  fieldStatus: Object.fromEntries(Object.keys(result).map((k) => [k, "ok"])),
  refusal: null,
  relatedParty: false,
  ...extra,
});
const raw = (result) => ({ resultShape: "raw", result, fieldStatus: null, refusal: null, relatedParty: false });
const status = (assumption, receipt) => evaluate(assumption, thesis, receipt).status;

test("price bands, including both edges", () => {
  for (const [value, expected] of [
    [299.99, "broken"], [300, "weakening"], [314.99, "weakening"], [315, "holding"], [400, "holding"],
  ]) {
    assert.equal(status(price, intent({ price_usd: value })), expected, String(value));
  }
  assert.equal(status({ ...price, warn_pct: 0 }, intent({ price_usd: 300 })), "weakening");
});

test("an impossible or non-numeric price is unknown", () => {
  for (const value of [0, -1, 1e6, "320", null, NaN]) {
    assert.equal(status(price, intent({ price_usd: value })), "unknown", String(value));
  }
});

test("no receipt, a refusal and an empty result are unknown with a reason", () => {
  for (const receipt of [null, intent({ price_usd: 400 }, { refusal: "no data" }), { ...raw(null) }]) {
    const result = evaluate(price, thesis, receipt);
    assert.equal(result.status, "unknown");
    assert.match(result.reason, /^no usable answer \(/);
  }
});

test("an intent field needs field_status ok", () => {
  for (const fieldStatus of [{ price_usd: "missing" }, { price_usd: "invalid" }, {}, null]) {
    assert.equal(status(price, intent({ price_usd: 400 }, { fieldStatus })), "unknown");
  }
});

test("raw answers are read from the listed keys in order", () => {
  assert.equal(evaluate(price, thesis, raw({ price_usd: 400, price: 1 })).observed.value, 400);
  assert.equal(evaluate(price, thesis, raw({ price: 290, current_price: 400 })).status, "broken");
  assert.equal(status(price, raw({ current_price: 400 })), "holding");
  assert.equal(status(mcap, raw({ asset: "AAPL", market_cap_usd: 5e12 })), "holding");
  assert.equal(status(mcap, raw({ asset: "AAPL", price: 5e12 })), "unknown");
});

test("the entity guard rejects another symbol", () => {
  const result = evaluate(price, thesis, raw({ symbol: "MSFT", price: 400 }));
  assert.equal(result.reason, "answer is about MSFT, not AAPL");
  assert.equal(status(price, raw({ ticker: "aapl", price: 400 })), "holding");
});

test("market cap needs an asset naming the company or its ticker", () => {
  const cap = (asset) => status(mcap, intent({ market_cap_usd: 3e12, ...(asset && { asset }) }));
  assert.equal(cap("Apple Inc. (AAPL)"), "broken");
  assert.equal(cap("aapl"), "broken");
  assert.equal(cap("apple inc."), "broken");
  assert.equal(cap("Microsoft"), "unknown");
  assert.equal(cap("AAPLX Fund"), "unknown");
  assert.equal(cap(undefined), "unknown");
});

const sec = (cik, n = 1) => `https://www.sec.gov/Archives/edgar/data/${cik}/${n}/doc.htm`;
const filed = (dates, cik = 320193) =>
  intent({
    filing_count: dates.length,
    urls: dates.map((_, i) => sec(cik, i)),
    filings: dates.map((date) => `Apple Inc. 8-K filed ${date}`),
  });

test("a filing since the date is weakening and lists date and URL", () => {
  const result = evaluate(filing, thesis, filed(["2026-11-20", "2026-10-01"]));
  assert.equal(result.status, "weakening");
  assert.equal(result.observed.value, 1);
  assert.deepEqual(result.observed.urls, [sec(320193, 0)]);
  assert.ok(result.reason.includes(`2026-11-20 ${sec(320193, 0)}`));
});

test("filing count zero, or only older filings, is holding", () => {
  assert.equal(status(filing, filed([])), "holding");
  assert.equal(status(filing, filed(["2026-10-31"])), "holding");
});

test("undated or unpaired filings are counted", () => {
  const receipt = intent({ filing_count: 1, urls: [sec(320193)], filings: [] });
  assert.equal(status(filing, receipt), "weakening");
});

test("another company's or a non-SEC URL is the wrong entity", () => {
  assert.equal(evaluate(filing, thesis, filed(["2026-11-20"], 789019)).reason, "wrong entity");
  const spoof = intent({ filing_count: 1, urls: ["https://evil.invalid/edgar/data/320193/x"], filings: [] });
  assert.equal(evaluate(filing, thesis, spoof).reason, "wrong entity");
});

test("a count without URLs, or missing fields, is unknown", () => {
  assert.equal(status(filing, intent({ filing_count: 2, urls: [] })), "unknown");
  assert.equal(status(filing, intent({ urls: [] })), "unknown");
  assert.equal(status(filing, intent({ filing_count: 0 })), "unknown");
});

test("a reply naming a different miner is unusable", () => {
  const result = evaluate(price, thesis, intent({ price_usd: 400 }, { mismatch: true }));
  assert.deepEqual([result.status, result.reason], ["unknown", "reply names a different miner"]);
});

test("a related-party answer alone supports no status", () => {
  for (const value of [400, 310, 200]) {
    const result = evaluate(price, thesis, intent({ price_usd: value }, { relatedParty: true }));
    assert.equal(result.status, "unknown");
    assert.equal(result.reason, "only related-party evidence");
  }
});

test("no filings and no list of links is still an answer when it names the company asked about", async () => {
  const { evaluate } = await import("../src/rules.mjs");
  const thesis = { company: { name: "Alphabet Inc.", ticker: "GOOGL", cik: "0001652044" } };
  const assumption = { type: "no_new_filing", form: "8-K", since: "2026-12-08" };
  const reply = (result) => ({ resultShape: "intent", fieldStatus: { entity: "ok", filing_count: "ok", urls: "missing" }, result });
  const none = evaluate(assumption, thesis, reply({ entity: "CIK 0001652044", filing_count: 0, urls: null }));
  assert.equal(none.status, "holding");
  for (const bad of [{ entity: "CIK 0000320193", filing_count: 0 }, { filing_count: 0 }, { entity: "CIK 0001652044", filing_count: 2 }, { entity: "CIK 0001652044" }]) {
    assert.equal(evaluate(assumption, thesis, reply(bad)).status, "unknown", JSON.stringify(bad));
  }
});

test("older filings are listed for reading and do not raise the flag", async () => {
  const { evaluate } = await import("../src/rules.mjs");
  const thesis = { company: { name: "Apple Inc.", ticker: "AAPL", cik: "0000320193" } };
  const url = "https://www.sec.gov/Archives/edgar/data/320193/000114036126042798/a.htm";
  const out = evaluate({ type: "no_new_filing", form: "8-K", since: "2026-12-08" }, thesis, {
    resultShape: "intent", fieldStatus: { filing_count: "ok", urls: "ok" },
    result: { filing_count: 1, urls: [url], filings: ["Apple Inc. 8-K filed 2026-11-09"] },
  });
  assert.equal(out.status, "holding");
  assert.match(out.reason, /Latest one: 2026-11-09/);
  assert.deepEqual(out.observed.recent, [{ url, date: "2026-11-09" }]);
});
