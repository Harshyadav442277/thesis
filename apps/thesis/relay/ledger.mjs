// GET /api/ledger. Reads three public records from the node: ?address= for a prepaid balance, ?signal= for
// the signal record a second opinion is checked against, and ?miner= for who holds a miner number.

const NODE = "https://devnode.telegraphprotocol.com";

/** The node address for a query, or null. */
export function target(query) {
  const address = query.get("address");
  if (address !== null) return /^0x[0-9a-fA-F]{40}$/.test(address) ? `${NODE}/v1/ledger/account/${address}` : null;
  const miner = query.get("miner");
  if (miner !== null) return /^\d{1,10}$/.test(miner) ? `${NODE}/api/miners/${miner}` : null;
  const signal = query.get("signal");
  return /^0x[0-9a-f]{64}$/.test(signal ?? "") ? `${NODE}/engine/v1/signal/${signal}` : null;
}

export async function forward(query, send = fetch) {
  const url = target(query);
  if (!url) return { code: 400, json: { error: "request not allowed" } };
  try {
    const response = await send(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
    return { code: response.status, json: await response.json() };
  } catch (err) {
    return { code: 502, json: { error: `the node did not answer (${err.name})` } };
  }
}

export default async function handler(req, res) {
  const out = req.method === "GET"
    ? await forward(new URL(req.url, "http://relay.invalid").searchParams)
    : { code: 405, json: { error: "GET only" } };
  res.statusCode = out.code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out.json));
}
