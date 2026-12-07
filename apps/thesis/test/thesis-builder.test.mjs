// What the "Your reasons" form builds must be a thesis the shared rules accept.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadThesis } from "../src/thesis.mjs";
import { buildThesis } from "../ui/thesis-builder.js";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const INPUT = {
  name: " Microsoft Corporation ", ticker: "msft", cik: "789019",
  price: "400", marketCapBillions: "2,500.5", since: "2026-11-01",
};

function load(thesis) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "thesis-builder-"));
  try {
    const file = path.join(dir, `${thesis.id}.json`);
    writeFileSync(file, JSON.stringify(thesis, null, 2));
    return loadThesis(file, { globalCapUsd: 2, now: NOW });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a built file passes loadThesis", () => {
  const built = load(buildThesis(INPUT, NOW));
  assert.equal(built.id, "my-msft");
  assert.deepEqual(built.company, { name: "Microsoft Corporation", ticker: "MSFT", cik: "0000789019" });
  assert.deepEqual(built.assumptions.map((a) => a.type), ["price_floor", "market_cap_floor", "no_new_filing"]);
  assert.equal(built.assumptions[1].threshold_usd, 2_500_500_000_000);
});

test("each reason alone passes, and a dotted ticker still gives a valid id", () => {
  const base = { name: "B", ticker: "BRK.B", cik: "1067983" };
  for (const reason of [{ price: "1.5" }, { marketCapBillions: "1" }, { since: "2026-12-01" }]) {
    assert.equal(load(buildThesis({ ...base, ...reason }, NOW)).id, "my-brk-b");
  }
});

test("bad input is rejected", () => {
  for (const bad of [
    { name: " " }, { ticker: "" }, { ticker: "TOOLONGX" }, { ticker: "A1" }, { ticker: ".." },
    { cik: "" }, { cik: "12a" }, { cik: "12345678901" }, { cik: "0" },
    { price: "-1" }, { price: "0" }, { price: "abc" }, { marketCapBillions: "1e9" },
    { since: "2026-12-02" }, { since: "2026-02-30" }, { since: "yesterday" },
    { price: "", marketCapBillions: "", since: "" },
  ]) {
    assert.throws(() => buildThesis({ ...INPUT, ...bad }, NOW), Error, JSON.stringify(bad));
  }
});

test("a company without a CIK can have a price or market value reason, never a filing one", () => {
  const base = { name: "Small Co", ticker: "SMLL", cik: "" };
  const built = buildThesis({ ...base, price: "5", marketCapBillions: "1" }, NOW);
  assert.equal(built.company.cik, "");
  assert.equal(built.assumptions.length, 2);
  assert.throws(() => buildThesis({ ...base, since: "2026-11-01" }, NOW), /from the list/);
});

test("a percentage drop has no dollar floor until a first answer, and replaces the dollar field", () => {
  const built = buildThesis({ ...INPUT, priceDrop: "10", marketCapDrop: "4" }, NOW);
  const [price, value] = built.assumptions;
  assert.deepEqual([price.type, price.drop_pct, price.warn_pct, price.threshold_usd], ["price_floor", 10, 5, undefined]);
  assert.deepEqual([value.type, value.drop_pct, value.warn_pct, value.threshold_usd], ["market_cap_floor", 4, 2, undefined]);
  for (const bad of ["0", "100", "-5", "ten"]) assert.throws(() => buildThesis({ ...INPUT, priceDrop: bad }, NOW), Error, bad);
});
