// Free, unauthenticated reads from the node. Every function returns null instead of throwing.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stateDir } from "./config.mjs";

const TTL_MS = 3_600_000;

async function getJson(url, { timeoutMs = 15_000, cache = true } = {}) {
  try {
    const dir = path.join(stateDir(), "cache");
    const file = path.join(dir, `${createHash("sha256").update(url).digest("hex")}.json`);
    if (cache) {
      try {
        if (Date.now() - statSync(file).mtimeMs < TTL_MS) return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        // No usable cache entry.
      }
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const body = await response.json();
    if (cache) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(body));
    }
    return body;
  } catch {
    return null;
  }
}

/** @param {string} node the node base URL */
export function catalogue(node) {
  async function getMiner(id) {
    // About 4 MB, so it gets a longer timeout.
    const body = await getJson(`${node}/api/miners`, { timeoutMs: 30_000 });
    const list = Array.isArray(body) ? body : body?.miners;
    const miner = Array.isArray(list) ? list.find((item) => String(item?.id) === String(id)) : null;
    if (!miner) return null;
    const price = Number(miner.min_price_usdc);
    return {
      slug: miner.slug ?? null,
      activationStatus: miner.activation_status ?? null,
      priceUsd: miner.min_price_usdc != null && Number.isFinite(price) && price >= 0 ? price / 1e6 : null,
    };
  }
  return {
    getMiner,
    getIntent: (id) => getJson(`${node}/engine/v1/intents/${encodeURIComponent(id)}`),
    /** The price to reserve, or null when the miner is unreadable, not active or no longer called `slug`. */
    async minerPrice(id, slug) {
      const miner = await getMiner(id);
      if (slug && miner?.slug !== slug) return null;
      return miner?.activationStatus === "active" ? miner.priceUsd : null;
    },
    // Not cached: a signal's verification state is what the caller is checking.
    signal: (hash) => getJson(`${node}/engine/v1/signal/${encodeURIComponent(hash)}`, { cache: false }),
  };
}
