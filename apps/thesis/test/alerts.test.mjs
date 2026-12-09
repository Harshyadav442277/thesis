// Visitor sign-ups: nothing is sent without a confirmation, anyone can stop, and only our job can send an alert.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { AUDIENCE, MAX_COMPANIES, MAX_SUBSCRIBERS, route } from "../relay/alerts.mjs";
import { mailer } from "../relay/_mailer.mjs";
import { MAX_TICKERS } from "../src/pulse.mjs";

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
  const signUp = (email, ...tickers) => call("POST", "do=subscribe", { email, tickers: tickers.length ? tickers : ["TSLA"] });
  const linkIn = (mail, action) => new URL(mail.text.match(new RegExp(`https://\\S+do=${action}\\S+`))[0]).search.slice(1);
  const alert = (token = jwt(), id = "a1", ticker = "TSLA") =>
    call("POST", "do=notify", { ticker, subject: `${ticker} down 3.1%`, text: "moved", id }, { authorization: `Bearer ${token}` });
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

test("at most three confirmations a day per address, and the answer never says who is on the list", async () => {
  const s = setup();
  const first = await s.signUp("a@example.com");
  for (let i = 0; i < 5; i += 1) assert.deepEqual((await s.signUp("a@example.com")).json, first.json);
  assert.equal(s.mails.length, 3);
  for (const bad of ["no", "a@b", "a@example.com\nBcc: x@y.com", "<x>@y.com"]) assert.equal((await s.signUp(bad)).code, 400, bad);
  for (const bad of ["", "TOOLONGX", "A B", "<B>", "1234"]) assert.equal((await s.signUp("c@example.com", bad)).code, 400, bad);
  assert.equal((await s.signUp("c@example.com", "A", "B", "C", "D", "E", "F")).code, 400);
  assert.equal((await s.call("POST", "do=subscribe", { email: "b@example.com", tickers: ["TSLA"] }, { origin: "https://evil.example", host: "site" })).code, 403);
});

test("the list is capped", async () => {
  const s = setup();
  for (let i = 0; i < MAX_SUBSCRIBERS; i += 1) await s.signUp(`u${i}@example.com`);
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

test("any US ticker can be added, several at once, and each is alerted separately", async () => {
  const s = setup();
  await s.signUp("a@example.com", "gme", "BRK-B");
  await s.call("GET", s.linkIn(s.mails[0], "confirm"));
  assert.deepEqual((await s.call("GET", "do=watch")).json.watch, ["GME", "BRK-B"]);
  assert.deepEqual((await s.alert(jwt(), "x", "GME")).json, { sent: 1, failed: 0 });
  assert.deepEqual((await s.alert(jwt(), "y", "BRK-B")).json, { sent: 1, failed: 0 });
  assert.deepEqual((await s.alert(jwt(), "x", "GME")).json, { sent: 0, failed: 0 });
  // A company added later needs its own confirmation, and joins the ones already there.
  await s.signUp("a@example.com", "F");
  assert.equal((await s.call("GET", "do=watch")).json.watch.includes("F"), false);
  await s.call("GET", s.linkIn(s.mails.at(-1), "confirm"));
  assert.deepEqual((await s.call("GET", "do=watch")).json.watch, ["F", "GME", "BRK-B"]);
});

test("no more companies are watched than the job can check", async () => {
  assert.equal(MAX_COMPANIES, MAX_TICKERS);
  const s = setup();
  const names = [..."ABCDEFGHIJ"];
  await s.signUp("one@example.com", ...names.slice(0, 5));
  await s.signUp("two@example.com", ...names.slice(5, 9));
  await s.signUp("late@example.com", "K", "L");
  for (const mail of s.mails.slice(0, 2)) await s.call("GET", s.linkIn(mail, "confirm"));
  // Asked while there was room, confirmed after it filled: only what still fits is taken.
  await s.call("GET", s.linkIn(s.mails[2], "confirm"));
  assert.equal((await s.call("GET", "do=watch")).json.watch.length, MAX_COMPANIES);
  assert.equal((await s.signUp("more@example.com", "Z")).code, 429);
  assert.equal((await s.signUp("more@example.com", "A")).code, 200);
});

test("an automatic check's result goes only to a confirmed address, from the browser that signed up", async () => {
  const s = setup();
  const key = "a".repeat(48);
  const report = (over = {}) => s.call("POST", "do=report", { email: "a@example.com", key, ticker: "TSLA", counts: { broken: 1, holding: 2 }, changed: 1, ...over });
  await s.call("POST", "do=subscribe", { email: "a@example.com", tickers: ["TSLA"], key });
  assert.equal((await report()).code, 403);
  await s.call("GET", s.linkIn(s.mails[0], "confirm"));
  assert.equal((await report({ key: "b".repeat(48) })).code, 403);
  assert.equal((await report({ ticker: "AAPL" })).code, 403);
  assert.equal((await report({ counts: { "<a>": 1 } })).code, 400);
  assert.equal((await report()).code, 200);
  assert.equal(s.mails[1].subject, "TSLA check: 1 broken, 2 holding");
  assert.match(s.mails[1].text, /1 changed since/);
  await report();
  assert.equal(s.mails.length, 2);
});

test("a confirmation link approves only its own request, however many came after it", async () => {
  const s = setup();
  const mine = "a".repeat(48);
  const theirs = "b".repeat(48);
  const ask = (key, ticker) => s.call("POST", "do=subscribe", { email: "a@example.com", tickers: [ticker], key });
  const report = (key, ticker) => s.call("POST", "do=report", { email: "a@example.com", key, ticker, counts: { broken: 1 } });
  await ask(mine, "TSLA");
  await ask(theirs, "GME");
  const first = s.linkIn(s.mails[0], "confirm");
  for (const attempt of [1, 2]) assert.equal((await s.call("GET", first)).location, "/?alerts=on", `opened ${attempt}`);
  assert.deepEqual((await s.call("GET", "do=watch")).json.watch, ["TSLA"]);
  assert.equal((await report(theirs, "TSLA")).code, 403);
  assert.equal((await report(mine, "TSLA")).code, 200);
});
