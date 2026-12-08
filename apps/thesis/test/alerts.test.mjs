// Visitor sign-ups: nothing is sent without a confirmation, anyone can stop, and only our job can send an alert.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { AUDIENCE, MAX_SUBSCRIPTIONS, route } from "../relay/alerts.mjs";
import { mailer } from "../relay/_mailer.mjs";

const NOW = Date.parse("2026-12-08T16:00:00Z");
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const claims = { iss: "https://token.actions.githubusercontent.com", aud: AUDIENCE, repository: "Harshyadav442277/thesis", ref: "refs/heads/main", exp: NOW / 1000 + 300 };

function jwt(over = {}) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "RS256", kid: "k1" })}.${part({ ...claims, ...over })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

function setup() {
  const doc = { subs: {} };
  const mails = [];
  const deps = {
    store: { read: async () => structuredClone(doc), update: async (change) => change(doc) },
    mail: async (m) => void mails.push(m), keys: async () => [jwk], now: NOW,
  };
  const call = (method, query, body, headers = {}) =>
    route({ method, query: new URLSearchParams(query), body, headers }, deps);
  const signUp = (email, ticker = "TSLA") => call("POST", "do=subscribe", { email, ticker });
  const linkIn = (mail, action) => new URL(mail.text.match(new RegExp(`https://\\S+do=${action}\\S+`))[0]).search.slice(1);
  const alert = (token = jwt(), id = "a1") =>
    call("POST", "do=notify", { ticker: "TSLA", subject: "TSLA down 3.1%", text: "moved", id }, { authorization: `Bearer ${token}` });
  return { doc, mails, deps, call, signUp, linkIn, alert };
}

test("sign up, confirm, receive, stop, and receive nothing more", async () => {
  const s = setup();
  assert.equal((await s.signUp("A@Example.com")).code, 200);
  assert.deepEqual((await s.alert()).json, { sent: 0, failed: 0 });
  assert.equal((await s.call("GET", s.linkIn(s.mails[0], "confirm"))).location, "/?alerts=on");
  assert.deepEqual((await s.call("GET", "do=watch")).json, { ready: true, watch: ["TSLA"] });
  assert.deepEqual((await s.alert()).json, { sent: 1, failed: 0 });
  assert.equal(s.mails[1].to, "a@example.com");
  const stop = new URLSearchParams(s.linkIn(s.mails[1], "unsubscribe"));
  // Following the link only shows the button.
  assert.match((await s.call("GET", stop.toString())).location, /^\/\?alerts=stop&id=/);
  assert.equal(Object.keys(s.doc.subs).length, 1);
  assert.equal((await s.call("POST", "do=unsubscribe", { id: stop.get("id"), t: stop.get("t") })).code, 200);
  assert.deepEqual((await s.alert(jwt(), "a2")).json, { sent: 0, failed: 0 });
});

test("the same alert is not mailed twice, and a failed one is tried again", async () => {
  const s = setup();
  await s.signUp("a@example.com");
  await s.call("GET", s.linkIn(s.mails[0], "confirm"));
  const send = s.deps.mail;
  s.deps.mail = async () => {
    throw new Error("550 a@example.com");
  };
  assert.deepEqual((await s.alert()).json, { sent: 0, failed: 1 });
  s.deps.mail = send;
  assert.deepEqual((await s.alert()).json, { sent: 1, failed: 0 });
  assert.deepEqual((await s.alert()).json, { sent: 0, failed: 0 });
});

test("one confirmation a day per address, and the answer never says who is on the list", async () => {
  const s = setup();
  const first = await s.signUp("a@example.com");
  const second = await s.signUp("a@example.com");
  assert.deepEqual(first.json, second.json);
  assert.equal(s.mails.length, 1);
  for (const bad of ["no", "a@b", "a@example.com\nBcc: x@y.com", "<x>@y.com"]) assert.equal((await s.signUp(bad)).code, 400, bad);
  assert.equal((await s.signUp("a@example.com", "GME")).code, 400);
  assert.equal((await s.call("POST", "do=subscribe", { email: "b@example.com", ticker: "TSLA" }, { origin: "https://evil.example", host: "site" })).code, 403);
});

test("the list is capped", async () => {
  const s = setup();
  for (let i = 0; i < MAX_SUBSCRIPTIONS; i += 1) await s.signUp(`u${i}@example.com`);
  assert.equal((await s.signUp("late@example.com")).code, 429);
});

test("only our own job on the main branch may send an alert", async () => {
  const s = setup();
  for (const token of [jwt({ repository: "someone/else" }), jwt({ ref: "refs/heads/x" }), jwt({ aud: "other" }),
    jwt({ exp: NOW / 1000 - 1 }), `${jwt().slice(0, -4)}AAAA`, "nonsense", ""]) {
    assert.equal((await s.alert(token)).code, 403);
  }
});

test("without a mail account the form says so and nothing is stored", async () => {
  const s = setup();
  s.deps.mail = null;
  assert.equal((await s.signUp("a@example.com")).code, 503);
  assert.deepEqual((await s.call("GET", "do=watch")).json, { ready: false, watch: [] });
  assert.deepEqual(s.doc.subs, {});
  assert.equal(mailer({}), null);
  assert.equal(typeof mailer({ GMAIL_USER: "a@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh" }), "function");
});
