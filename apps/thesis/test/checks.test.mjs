// The saved-checks helpers behind My checks and Recent: worst status, filtering, ordering and cost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCheck, filterChecks, lastFor, needsAttention, recentChecks, totalCost, worstStatus } from "../ui/checks.js";

const card = (status) => ({ id: status, text: status, status });
const check = (id, ticker, ...statuses) => ({ id, ticker, at: id, cards: statuses.map(card) });

test("the worst status wins, and unknown is never rated fine", () => {
  assert.equal(worstStatus([card("holding"), card("holding")]), "holding");
  assert.equal(worstStatus([card("holding"), card("unknown")]), "unknown");
  assert.equal(worstStatus([card("unknown"), card("weakening")]), "weakening");
  assert.equal(worstStatus([card("weakening"), card("broken"), card("holding")]), "broken");
  assert.equal(worstStatus([]), "unknown");
  assert.equal(worstStatus([card("something-new")]), "unknown");
});

test("needs attention means weakening, broken or unknown", () => {
  assert.equal(needsAttention(check("a", "A", "holding")), false);
  for (const status of ["weakening", "broken", "unknown"]) assert.equal(needsAttention(check("a", "A", "holding", status)), true);
  const list = [check("1", "A", "holding"), check("2", "B", "broken"), check("3", "C", "unknown"), check("4", "D", "holding")];
  assert.deepEqual(filterChecks(list, "attention").map((c) => c.id), ["2", "3"]);
  assert.equal(filterChecks(list, "all"), list);
});

test("a new check goes first, replaces the same id, and the list is capped", () => {
  const list = [check("2", "B", "holding"), check("1", "A", "holding")];
  assert.deepEqual(addCheck(list, check("3", "C", "holding")).map((c) => c.id), ["3", "2", "1"]);
  assert.deepEqual(addCheck(list, check("1", "A", "broken")).map((c) => c.id), ["1", "2"]);
  assert.equal(addCheck(list, check("3", "C", "holding"), 2).length, 2);
});

test("recent holds the newest six and lastFor finds a company's newest check", () => {
  const list = Array.from({ length: 9 }, (_, i) => check(String(9 - i), i % 2 ? "A" : "B", "holding"));
  assert.deepEqual(recentChecks(list).map((c) => c.id), ["9", "8", "7", "6", "5", "4"]);
  assert.equal(lastFor(list, "A").id, "8");
  assert.equal(lastFor(list, "ZZZ"), null);
});

test("total cost adds whole micro-units and ignores purchases with no recorded cost", () => {
  assert.equal(totalCost([{ costUsd: 0.01 }, { costUsd: 0.01 }, { costUsd: 0.01 }]), 0.03);
  assert.equal(totalCost([{ costUsd: 0.1 }, { costUsd: 0.2 }]), 0.3);
  assert.equal(totalCost([{ costUsd: null }, {}]), 0);
});

test("a % drop takes its starting point from an earlier check of the same company only", async () => {
  const { withBases } = await import("../ui/checks.js");
  const thesis = { company: { ticker: "AAPL" }, assumptions: [{ id: "price-floor", drop_pct: 10 }, { id: "mcap-floor", drop_pct: 5 }, { id: "no-new-8k" }] };
  const saved = [
    { ticker: "MSFT", cards: [{ id: "price-floor", base: 999 }] },
    { ticker: "AAPL", cards: [{ id: "price-floor" }] },
    { ticker: "AAPL", cards: [{ id: "price-floor", base: 347 }] },
  ];
  assert.deepEqual(withBases(thesis, saved).assumptions.map((a) => a.base_usd), [347, undefined, undefined]);
});
