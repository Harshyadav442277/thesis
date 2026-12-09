// Email alerts for visitors. One function: ?do=subscribe, confirm, unsubscribe, watch and notify.
// A sign-up counts only after the link in the confirmation mail is followed, every mail can end it, and addresses
// live in one private blob: they are never logged, returned or sent anywhere but the mail service.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { mailer } from "./_mailer.mjs";
import { foreign } from "./ask.mjs";

export const SITE = "https://thesis-tripwire-next.vercel.app";
// Any US ticker. The limits are there because every watched company costs the operator money, whoever asked.
export const TICKER = /^[A-Z]{1,5}([.-][A-Z])?$/;
export const MAX_COMPANIES = 10; // different companies watched at once, over all subscribers
export const MAX_PER_ADDRESS = 5;
export const MAX_SUBSCRIBERS = 50; // far below what one mail account may send in a day
const MAILS_PER_DAY = 3; // confirmation mails to one address, so nobody can be flooded through the form
const REPORT_GAP = 5 * 3_600_000; // automatic checks run every 6 or 24 hours
const STATES = ["broken", "weakening", "holding", "unknown"];
const DAY = 86_400_000;
const REPOSITORY = "Harshyadav442277/thesis";
export const AUDIENCE = "thesis-alerts";
const ISSUER = "https://token.actions.githubusercontent.com";

const EMAIL = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
const idOf = (email) => createHash("sha256").update(email).digest("hex").slice(0, 32);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hashed = (key) => createHash("sha256").update(key).digest("hex");
const KEY = /^[0-9a-f]{48}$/;
const link = (action, id, token) => `${SITE}/api/alerts?do=${action}&id=${id}&t=${token}`;

const reply = (code, json) => ({ code, json });
const go = (where) => ({ code: 302, location: where });
const CHECK_INBOX = reply(200, { message: "Check your inbox (and spam) for a confirmation link." });

const watched = (doc) => new Set(Object.values(doc.subs).flatMap((s) => s.tickers));

async function subscribe(body, { store, mail, now }) {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const asked = Array.isArray(body?.tickers) ? [...new Set(body.tickers.map((t) => String(t).trim().toUpperCase()))] : [];
  if (!asked.length || asked.length > MAX_PER_ADDRESS || !asked.every((t) => TICKER.test(t))) {
    return reply(400, { error: `Add 1 to ${MAX_PER_ADDRESS} US companies.` });
  }
  if (email.length > 254 || !EMAIL.test(email)) return reply(400, { error: "That does not look like an email address." });
  const id = idOf(email);
  const next = await store.update((doc) => {
    // Sign-ups never confirmed are forgotten after two days.
    for (const [key, sub] of Object.entries(doc.subs)) if (!sub.tickers.length && now - sub.asks.at(-1) > 2 * DAY) delete doc.subs[key];
    if (new Set([...watched(doc), ...asked]).size > MAX_COMPANIES) return { crowded: true };
    const sub = doc.subs[id];
    if (!sub && Object.keys(doc.subs).length >= MAX_SUBSCRIBERS) return { full: true };
    const asks = (sub?.asks ?? []).filter((at) => now - at < DAY);
    // The same answer either way, so the form never tells whether an address is on the list.
    if (asks.length >= MAILS_PER_DAY) return { quiet: true };
    const token = sub?.token ?? randomBytes(24).toString("hex");
    // Each request has its own confirmation code, so a link approves only what its own mail described.
    const code = randomBytes(24).toString("hex");
    const request = { code, tickers: asked, key: KEY.test(body.key ?? "") ? hashed(body.key) : null };
    doc.subs[id] = { email, token, tickers: sub?.tickers ?? [], keys: sub?.keys ?? [], lastAlert: sub?.lastAlert ?? {},
      reported: sub?.reported ?? {}, pending: [...(sub?.pending ?? []), request].slice(-MAILS_PER_DAY), asks: [...asks, now] };
    return { code };
  });
  if (next.crowded) return reply(429, { error: `${MAX_COMPANIES} companies are already being watched, which is the limit for now. Pick one of those, or try later.` });
  if (next.full) return reply(429, { error: "The sign-up list is full for now." });
  if (next.quiet) return CHECK_INBOX;
  try {
    await mail({
      to: email,
      subject: `Confirm price alerts for ${asked.join(", ")}`,
      text: [
        `Someone, hopefully you, asked for an email when the share price of ${asked.join(", ")} moves fast${KEY.test(body.key ?? "") ? ", and with the results of automatic checks" : ""}.`,
        "", `To start, open: ${link("confirm", id, next.code)}`, "",
        "If this was not you, ignore this mail: nothing more will be sent.",
      ].join("\n"),
    });
  } catch {
    await store.update((doc) => void (doc.subs[id] && !doc.subs[id].tickers.length && delete doc.subs[id]));
    return reply(502, { error: "The confirmation email could not be sent. Try again later." });
  }
  return CHECK_INBOX;
}

async function confirm(id, code, { store }) {
  const ok = await store.update((doc) => {
    const sub = doc.subs[id];
    // Kept after use: mail scanners may open a link before its reader does, and opening it twice changes nothing.
    const request = sub?.pending.find((p) => same(p.code, code));
    if (!request) return false;
    // The company limit is applied here, because only confirmed companies are bought. Newest choices come first.
    const all = watched(doc);
    const fits = request.tickers.filter((t) => all.has(t) || (all.size < MAX_COMPANIES && all.add(t)));
    sub.tickers = [...new Set([...fits, ...sub.tickers])].slice(0, MAX_PER_ADDRESS);
    if (request.key) sub.keys = [...new Set([request.key, ...sub.keys])].slice(0, 3);
    return sub.tickers.length > 0;
  });
  return go(ok ? "/?alerts=on" : "/?alerts=bad");
}

/**
 * The result of a visitor's own automatic check, mailed to their confirmed address. The browser that signed up holds
 * the key. Only counts travel: the mail's words are all written here, so nothing can be posted through it.
 */
async function report(body, { store, mail, now }) {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const ticker = String(body?.ticker ?? "");
  const count = (value) => (Number.isInteger(value) && value > 0 && value <= 20 ? value : 0);
  const counts = STATES.map((state) => [state, count(body?.counts?.[state])]).filter(([, n]) => n);
  if (!TICKER.test(ticker) || !KEY.test(body?.key ?? "") || !counts.length) return reply(400, { error: "bad report" });
  const id = idOf(email);
  const sub = await store.update((doc) => {
    const found = doc.subs[id];
    if (!found?.keys.includes(hashed(body.key)) || !found.tickers.includes(ticker)) return null;
    if (now - (found.reported[ticker] ?? 0) < REPORT_GAP) return { early: true };
    found.reported[ticker] = now;
    return { token: found.token };
  });
  if (!sub) return reply(403, { error: "Open the confirmation link in your email first." });
  if (sub.early) return reply(200, { message: "A result for this company was mailed less than 5 hours ago." });
  const stop = link("unsubscribe", id, sub.token);
  const changed = count(body.changed);
  const summary = counts.map(([state, n]) => `${n} ${state}`).join(", ");
  try {
    await mail({
      to: email,
      subject: `${ticker} check: ${summary}`,
      text: [
        `Your automatic check of ${ticker} has run: ${summary}.`,
        changed ? `${changed} changed since the check before.` : "Nothing changed since the check before.",
        "", `The evidence is in the browser that ran it, under My checks: ${SITE}`, "",
        `Not investment advice. Stop these emails: ${stop}`,
      ].join("\n"),
      unsubscribe: stop,
    });
  } catch {
    await store.update((doc) => void (doc.subs[id] && delete doc.subs[id].reported[ticker]));
    return reply(502, { error: "The result email could not be sent." });
  }
  return reply(200, { message: "Result mailed." });
}

async function unsubscribe(id, token, { store }) {
  const ok = await store.update((doc) => {
    if (!doc.subs[id] || !same(doc.subs[id].token, token)) return false;
    delete doc.subs[id];
    return true;
  });
  return ok ? reply(200, { message: "Stopped. You will get no more of these alerts." })
    : reply(404, { error: "That link no longer matches a sign-up: it may already be stopped." });
}

/** The scheduled job proves itself with GitHub's signed identity token, so no shared password exists. */
export async function fromOurJob(token, { keys, now }) {
  try {
    const [head, payload, signature] = String(token).split(".");
    const header = JSON.parse(Buffer.from(head, "base64url"));
    const claims = JSON.parse(Buffer.from(payload, "base64url"));
    const jwk = header.alg === "RS256" ? (await keys()).find((k) => k.kid === header.kid) : null;
    return Boolean(jwk)
      && verify("RSA-SHA256", Buffer.from(`${head}.${payload}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))
      && claims.iss === ISSUER && claims.aud === AUDIENCE && claims.repository === REPOSITORY
      && claims.ref === "refs/heads/main" && claims.exp * 1000 > now;
  } catch {
    return false;
  }
}

async function notify(body, authorization, { store, mail, now, keys }) {
  if (!(await fromOurJob(String(authorization ?? "").replace(/^Bearer /, ""), { keys, now }))) {
    return reply(403, { error: "not allowed" });
  }
  const { ticker, subject, text, id } = body ?? {};
  const short = (value, most) => typeof value === "string" && value.length > 0 && value.length <= most;
  if (!TICKER.test(String(ticker)) || !short(subject, 150) || !short(text, 2000) || !short(id, 200)) {
    return reply(400, { error: "bad alert" });
  }
  const due = Object.entries((await store.read()).subs).filter(([, s]) => s.tickers.includes(ticker) && s.lastAlert[ticker] !== id);
  const done = [];
  for (const [key, sub] of due) {
    const stop = link("unsubscribe", key, sub.token);
    try {
      await mail({ to: sub.email, subject, text: `${text}\n\nStop these alerts: ${stop}`, unsubscribe: stop });
      done.push(key);
    } catch {
      // Counted as failed below. The address is not reported.
    }
  }
  // Remembered per subscriber, so a retry mails only those who were missed.
  if (done.length) await store.update((doc) => done.forEach((key) => doc.subs[key] && (doc.subs[key].lastAlert[ticker] = id)));
  return reply(200, { sent: done.length, failed: due.length - done.length });
}

/**
 * @param {{method: string, query: URLSearchParams, body?: any, headers: object}} req
 * @param {{store: object|null, mail: Function|null, keys: () => Promise<object[]>, now: number}} deps
 */
export async function route({ method, query, body, headers }, deps) {
  const action = query.get("do");
  const ready = Boolean(deps.store && deps.mail);
  if (method === "GET" && action === "watch") {
    return reply(200, { ready, watch: ready ? [...watched(await deps.store.read())] : [] });
  }
  if (!ready) return reply(503, { error: "Email alerts are not switched on yet." });
  if (method === "GET" && action === "confirm") return confirm(query.get("id"), query.get("t"), deps);
  // A link only shows the button: mail scanners follow links, and must not unsubscribe anyone.
  if (method === "GET" && action === "unsubscribe") {
    const hex = (value) => (/^[0-9a-f]{1,64}$/.test(value ?? "") ? value : "");
    return go(`/?alerts=stop&id=${hex(query.get("id"))}&t=${hex(query.get("t"))}`);
  }
  if (method === "POST" && action === "notify") return notify(body, headers.authorization, deps);
  if (method !== "POST" || !["subscribe", "unsubscribe", "report"].includes(action)) return reply(404, { error: "unknown request" });
  if (foreign(headers)) return reply(403, { error: "foreign origin" });
  if (action === "report") return report(body, deps);
  return action === "subscribe" ? subscribe(body, deps) : unsubscribe(body?.id, body?.t, deps);
}

/** Every sign-up in one private blob, rewritten only if nobody else changed it meanwhile. */
async function blobStore() {
  const { get, put } = await import("@vercel/blob");
  const where = "alerts/subscribers.json";
  const load = async () => {
    const found = await get(where, { access: "private", useCache: false });
    if (!found) return { doc: { subs: {} }, etag: null };
    return { doc: JSON.parse(await new Response(found.stream).text()), etag: found.blob.etag };
  };
  return {
    read: async () => (await load()).doc,
    async update(change) {
      for (let attempt = 1; ; attempt += 1) {
        const { doc, etag } = await load();
        const out = change(doc);
        try {
          await put(where, JSON.stringify(doc), {
            access: "private", contentType: "application/json", addRandomSuffix: false,
            ...(etag ? { allowOverwrite: true, ifMatch: etag } : {}),
          });
          return out;
        } catch (err) {
          if (attempt === 4) throw err;
        }
      }
    },
  };
}

async function readBody(req) {
  if (Number(req.headers["content-length"]) > 6000) return null;
  if (req.body !== undefined) return req.body;
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 6000) return null;
  }
  return text ? JSON.parse(text) : null;
}

let signingKeys;
const githubKeys = async () => (signingKeys ??= (await (await fetch(`${ISSUER}/.well-known/jwks`)).json()).keys);

export default async function handler(req, res) {
  let out;
  try {
    const stored = process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID;
    out = await route(
      {
        method: req.method, query: new URL(req.url, "http://alerts.invalid").searchParams,
        body: req.method === "POST" ? await readBody(req) : null, headers: req.headers,
      },
      { store: stored ? await blobStore() : null, mail: mailer(), keys: githubKeys, now: Date.now() },
    );
  } catch (err) {
    // The name only: a message could carry an address.
    console.error(`alerts failed: ${err.name}`);
    out = reply(500, { error: "That did not work. Try again later." });
  }
  res.statusCode = out.code;
  res.setHeader("Cache-Control", "no-store");
  if (out.location) {
    res.setHeader("Location", out.location);
    return res.end();
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.end(JSON.stringify(out.json));
}
