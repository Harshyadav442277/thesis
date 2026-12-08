// Email alerts for visitors. One function: ?do=subscribe, confirm, unsubscribe, watch and notify.
// A sign-up counts only after the link in the confirmation mail is followed, every mail can end it, and addresses
// live in one private blob: they are never logged, returned or sent anywhere but the mail service.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { mailer } from "./_mailer.mjs";
import { foreign } from "./ask.mjs";

export const SITE = "https://thesis-tripwire-next.vercel.app";
// A short fixed list: every watched company costs the operator money, whoever asked for it.
export const COMPANIES = { TSLA: "Tesla", AAPL: "Apple", NVDA: "Nvidia" };
export const MAX_SUBSCRIPTIONS = 50; // far below what one mail account may send in a day
const DAY = 86_400_000;
const REPOSITORY = "Harshyadav442277/thesis";
export const AUDIENCE = "thesis-alerts";
const ISSUER = "https://token.actions.githubusercontent.com";

const EMAIL = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
const idOf = (email, ticker) => createHash("sha256").update(`${email}|${ticker}`).digest("hex").slice(0, 32);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const link = (action, id, token) => `${SITE}/api/alerts?do=${action}&id=${id}&t=${token}`;

const reply = (code, json) => ({ code, json });
const go = (where) => ({ code: 302, location: where });
const CHECK_INBOX = reply(200, { message: "Check your inbox (and spam) for a confirmation link." });

async function subscribe(body, { store, mail, now }) {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const ticker = String(body?.ticker ?? "");
  if (!Object.hasOwn(COMPANIES, ticker)) return reply(400, { error: "Pick one of the listed companies." });
  if (email.length > 254 || !EMAIL.test(email)) return reply(400, { error: "That does not look like an email address." });
  const id = idOf(email, ticker);
  const next = await store.update((doc) => {
    // Sign-ups never confirmed are forgotten after two days.
    for (const [key, sub] of Object.entries(doc.subs)) if (!sub.confirmed && now - sub.askedAt > 2 * DAY) delete doc.subs[key];
    const sub = doc.subs[id];
    // The same answer either way, so the form never tells whether an address is on the list.
    if (sub && (sub.confirmed || now - sub.askedAt < DAY)) return { quiet: true };
    if (!sub && Object.keys(doc.subs).length >= MAX_SUBSCRIPTIONS) return { full: true };
    const token = sub?.token ?? randomBytes(24).toString("hex");
    doc.subs[id] = { email, ticker, token, confirmed: false, askedAt: now, lastAlert: null };
    return { token };
  });
  if (next.full) return reply(429, { error: "The sign-up list is full for now." });
  if (next.quiet) return CHECK_INBOX;
  try {
    await mail({
      to: email,
      subject: `Confirm price alerts for ${COMPANIES[ticker]} (${ticker})`,
      text: [
        `Someone, hopefully you, asked for an email when ${COMPANIES[ticker]}'s share price moves fast.`,
        "", `To start, open: ${link("confirm", id, next.token)}`, "",
        "If this was not you, ignore this mail: nothing more will be sent.",
      ].join("\n"),
    });
  } catch {
    await store.update((doc) => void delete doc.subs[id]);
    return reply(502, { error: "The confirmation email could not be sent. Try again later." });
  }
  return CHECK_INBOX;
}

async function confirm(id, token, { store }) {
  const ok = await store.update((doc) => {
    const sub = doc.subs[id];
    if (!sub || !same(sub.token, token)) return false;
    sub.confirmed = true;
    return true;
  });
  return go(ok ? "/?alerts=on" : "/?alerts=bad");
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
  if (!Object.hasOwn(COMPANIES, ticker) || !short(subject, 150) || !short(text, 2000) || !short(id, 200)) {
    return reply(400, { error: "bad alert" });
  }
  const due = Object.entries((await store.read()).subs).filter(([, s]) => s.confirmed && s.ticker === ticker && s.lastAlert !== id);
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
  if (done.length) await store.update((doc) => done.forEach((key) => doc.subs[key] && (doc.subs[key].lastAlert = id)));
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
    const subs = ready ? Object.values((await deps.store.read()).subs) : [];
    return reply(200, { ready, watch: [...new Set(subs.filter((s) => s.confirmed).map((s) => s.ticker))] });
  }
  if (!ready) return reply(503, { error: "Email alerts are not switched on yet." });
  if (method === "GET" && action === "confirm") return confirm(query.get("id"), query.get("t"), deps);
  // A link only shows the button: mail scanners follow links, and must not unsubscribe anyone.
  if (method === "GET" && action === "unsubscribe") {
    const hex = (value) => (/^[0-9a-f]{1,64}$/.test(value ?? "") ? value : "");
    return go(`/?alerts=stop&id=${hex(query.get("id"))}&t=${hex(query.get("t"))}`);
  }
  if (method === "POST" && action === "notify") return notify(body, headers.authorization, deps);
  if (method !== "POST" || (action !== "subscribe" && action !== "unsubscribe")) return reply(404, { error: "unknown request" });
  if (foreign(headers)) return reply(403, { error: "foreign origin" });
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
