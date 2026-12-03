// Kept apart from thesis.mjs, which reads files, so the browser can import it.
const DAY_MS = 86_400_000;

/** Days covered by a filing request: since the date, between 1 and 365. */
export const daysSince = (since, now) =>
  Math.min(365, Math.max(1, Math.ceil((now - Date.parse(`${since}T00:00:00Z`)) / DAY_MS)));
