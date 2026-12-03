// POST /api/ask. Browsers cannot send the payment header to the node (CORS), so this forwards one
// narrowly allowed request. It holds no key, keeps nothing and logs nothing.

const NODE = "https://devnode.telegraphprotocol.com/engine/v1/ask";
const INTENTS = new Set(["STOCK_PRICE_US_EQUITY", "REGULATORY_FILING_MONITOR_GENERAL", "FINANCIAL_DATA_GENERAL"]);
const MINERS = new Set(["914003", "731003", "774921"]);
const PARAMS = new Set(["ticker", "asset", "entity", "period"]);
const MAX_BODY = 4096;
const TIMEOUT_MS = 58_000;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const short = ([key, value]) => PARAMS.has(key) && typeof value === "string" && value.length <= 120;

/** The only requests that are forwarded, or null. */
export function allowed(input) {
  if (!isObject(input) || Object.keys(input).some((k) => !["minerId", "intent", "params", "payment"].includes(k))) {
    return null;
  }
  const { minerId = null, intent, params, payment } = input;
  if (minerId !== null && !MINERS.has(minerId)) return null;
  if (!INTENTS.has(intent) || !isObject(params) || !Object.entries(params).every(short)) return null;
  if (payment !== undefined && !(typeof payment === "string" && /^[A-Za-z0-9+/=]{1,3000}$/.test(payment))) return null;
  return { url: minerId === null ? NODE : `${NODE}/${minerId}`, body: { intent, params }, payment };
}

/** A browser always names its origin on a POST; another site's page is refused. */
export function foreign(headers) {
  if (!headers.origin) return false;
  try {
    return new URL(headers.origin).host !== headers.host;
  } catch {
    return true;
  }
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 2000);
  }
}

function paymentReceipt(header) {
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

/** One attempt, never retried. @returns {Promise<{code: number, json: object}>} */
export async function forward(input, send = fetch) {
  const request = allowed(input);
  if (!request) return { code: 400, json: { error: "request not allowed" } };
  try {
    const response = await send(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(request.payment ? { "X-PAYMENT": request.payment } : {}) },
      body: JSON.stringify(request.body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = parse(await response.text());
    const receipt = paymentReceipt(response.headers.get("x-payment-response"));
    return { code: 200, json: { status: response.status, body, receipt } };
  } catch (err) {
    return { code: 502, json: { error: `the node did not answer (${err.name})` } };
  }
}

async function readBody(req) {
  if (Number(req.headers["content-length"]) >= MAX_BODY) return null;
  // Vercel may have parsed the body already; a plain Node server has not.
  if (req.body !== undefined) {
    return Buffer.byteLength(JSON.stringify(req.body)) < MAX_BODY ? req.body : null;
  }
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length >= MAX_BODY) return null;
  }
  return JSON.parse(text);
}

function reply(res, code, json) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(json));
}

export default async function handler(req, res) {
  if (req.method !== "POST") return reply(res, 405, { error: "POST only" });
  if (foreign(req.headers)) return reply(res, 403, { error: "foreign origin" });
  let input;
  try {
    input = await readBody(req);
  } catch {
    input = null;
  }
  const out = await forward(input);
  return reply(res, out.code, out.json);
}
