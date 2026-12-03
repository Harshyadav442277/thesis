// The three replies of the first paid probe, 2026-12-01 08:39 UTC (testnet), trimmed of long prose. They
// pin the reply shape the parser must read. The signal hashes are checkable on the devnode.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { APP_DIR } from "../src/config.mjs";
import { normalise, readSignal } from "../src/receipt.mjs";
import { evaluate } from "../src/rules.mjs";
import { loadThesis } from "../src/thesis.mjs";

const NOW = Date.parse("2026-12-01T08:40:00Z");
const thesis = loadThesis(path.join(APP_DIR, "theses", "aapl.example.json"), { globalCapUsd: 2, now: NOW });

const receipt = (receipt_hash, miner, intent) => ({
  receipt_hash, rail: "escrow", payer: "0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9", miner, intent,
  amount_uusdc: "10000", epoch_id: 93, settlement: "epoch", chain: "telegraph",
});

function body(minerId, miner_name, intent, result, field_status, signal_hash, paid) {
  return {
    result: {
      miner_id: minerId, miner_name, intent, result, result_shape: "intent", field_status,
      cost_usd: 0.01, signal_hash,
    },
    receipt: paid,
  };
}

const replies = [
  {
    assumption: "price-floor", minerId: "914003", status: "holding",
    body: body("914003", "Nightshift US Equity Quotes", "STOCK_PRICE_US_EQUITY", { price_usd: 354 },
      { price_usd: "ok" }, "0xcab0ce773835dc0b035200a088e4e0c4a0975e05219da8cbca1afb730050058d",
      receipt("0x4bc682441149734fd60815ce7afe73c23ab47981a3631b04c2997a570496b127", "6228", "STOCK_PRICE_US_EQUITY")),
  },
  {
    assumption: "no-new-8k", minerId: "731003", status: "weakening",
    body: body("731003", "Counterproof SEC Filing Monitor", "REGULATORY_FILING_MONITOR_GENERAL", {
      entity: "CIK 0000320193",
      filing_count: 2,
      filings: [
        "Apple Inc. 8-K filed 2026-11-09 (period ending 2026-11-05)",
        "Apple Inc. 8-K filed 2026-11-02 (period ending 2026-11-02)",
      ],
      urls: [
        "https://www.sec.gov/Archives/edgar/data/320193/000114036126042798/ef20085077_8k.htm",
        "https://www.sec.gov/Archives/edgar/data/320193/000032019326000024/aapl-20261102.htm",
      ],
    }, { entity: "ok", filing_count: "ok", filings: "ok", urls: "ok" },
    "0x0019d5bf5ea4e7ab056a42c1031cbce04aab5a7a5bda352c3fdba5fcfcc8de3d",
    receipt("0x47789dd8d38e2953bf7e282c7b8f1e1e6ff2a362045d5b7354cdbf8d96c1ce59", "5283",
      "REGULATORY_FILING_MONITOR_GENERAL")),
  },
  {
    assumption: "mcap-floor", minerId: "774921", status: "holding",
    body: body("774921", "VeriReceipt Deterministic Oracle", "FINANCIAL_DATA_GENERAL",
      { asset: "AAPL", market_cap_usd: 5144392428000, volume_24h_usd: null },
      { asset: "ok", market_cap_usd: "ok", volume_24h_usd: "missing" },
      "0x637737f4932756b632cd15352343dd068bc88b3ded7af7069803e7a49d31ea77",
      receipt("0xd962cdcd3d59b590f1f736019acb20c9dc0e7aae89abc0c06ffa6d036694965a", "6220", "FINANCIAL_DATA_GENERAL")),
  },
];

for (const reply of replies) {
  test(`the real ${reply.assumption} reply reads as ${reply.status}`, () => {
    const assumption = thesis.assumptions.find((a) => a.id === reply.assumption);
    const read = normalise({ body: reply.body }, {
      plan: { intent: reply.body.result.intent, route: { kind: "direct", minerId: reply.minerId } },
      relatedParty: ["4433", "1900999000"],
    });
    assert.deepEqual(
      [read.minerId, read.mismatch, read.relatedParty, read.costUsd, read.costSource, read.refusal],
      [reply.minerId, false, false, 0.01, "cost_usd", null],
    );
    assert.equal(read.signalHash, reply.body.result.signal_hash);
    assert.equal(read.receiptRaw.receipt_hash, reply.body.receipt.receipt_hash);
    assert.equal(evaluate(assumption, thesis, read, NOW).status, reply.status);
  });
}

test("a real signal record is read with its wallet and creation time", () => {
  const read = readSignal({
    signal: {
      signal_hash: replies[0].body.result.signal_hash, miner_slug: "nightshift-stock", subnet_id: "914003",
      intent_id: "STOCK_PRICE_US_EQUITY", wallet_address: "0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9",
      created_at: "2026-12-01T08:39:50.180481Z",
    },
    verification: { verified: true },
  });
  assert.deepEqual(
    [read.minerId, read.verified, read.createdAt],
    ["914003", true, "2026-12-01T08:39:50.180481Z"],
  );
});
