// The user's saved checks: pure helpers, no DOM and no storage. A check is one run, kept with its result cards.

export const MAX_CHECKS = 100;
export const RECENT = 6;
/** Worst first. Unknown is never shown as fine, so it ranks above holding. */
const RANK = { broken: 3, weakening: 2, unknown: 1, holding: 0 };
const rank = (status) => RANK[status] ?? RANK.unknown;

/** The worst status among the cards; a check with no cards is unknown. */
export function worstStatus(cards = []) {
  if (!cards.length) return "unknown";
  const statuses = cards.map((card) => (Object.hasOwn(RANK, card.status) ? card.status : "unknown"));
  return statuses.reduce((worst, status) => (rank(status) > rank(worst) ? status : worst), "holding");
}

export const needsAttention = (check) => worstStatus(check.cards) !== "holding";

export const filterChecks = (list, filter) => (filter === "attention" ? list.filter(needsAttention) : list);

/** Newest first, one entry per id, capped. */
export const addCheck = (list, entry, max = MAX_CHECKS) => [entry, ...list.filter((c) => c.id !== entry.id)].slice(0, max);

export const recentChecks = (list, count = RECENT) => list.slice(0, count);

/** The newest check of a company, or null. */
export const lastFor = (list, ticker) => list.find((c) => c.ticker === ticker) ?? null;

/** Total paid in test USDC, in whole micro-units so the sum carries no float noise. */
export const totalCost = (records) =>
  records.reduce((sum, r) => sum + Math.round((Number.isFinite(r.costUsd) ? r.costUsd : 0) * 1e6), 0) / 1e6;

/** Gives each "% drop" reason the starting point an earlier check of this company recorded, if there is one. */
export function withBases(thesis, list) {
  const cards = list.filter((c) => c.ticker === thesis.company.ticker).flatMap((c) => c.cards ?? []);
  return {
    ...thesis,
    assumptions: thesis.assumptions.map((a) => {
      const base = a.drop_pct && cards.find((c) => c.id === a.id && c.base > 0)?.base;
      return base ? { ...a, base_usd: base } : a;
    }),
  };
}
