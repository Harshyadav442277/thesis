// Builds `apps/thesis/site/`, the hosted screen: static files, the shared rules, a recorded example of real
// purchases, and a small relay (relay/*.mjs as Vercel functions) so a visitor's wallet can pay the node.
// It holds no key and no server state.
//   node apps/thesis/hosted/build.mjs
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP_DIR, config, stateDir } from "../src/config.mjs";
import { LIB, startUi } from "../src/ui.mjs";

const SITE = path.join(APP_DIR, "site");
const UI = path.join(APP_DIR, "ui");
const RELAY = path.join(APP_DIR, "relay");
/** The theses offered in the picker. The transactions list still holds every purchase. */
const OFFERED = ["aapl-openclaw", "msft-stress"];

const realLive = path.join(stateDir(), "live");
const scratch = mkdtempSync(path.join(os.tmpdir(), "thesis-site-"));
process.env.THESIS_STATE_DIR = scratch;
if (existsSync(realLive)) {
  cpSync(realLive, path.join(scratch, "live"), {
    recursive: true,
    filter: (from) => !/probe-|run\.lock/.test(path.basename(from)),
  });
}

const data = { builtAt: new Date().toISOString(), theses: [], state: {}, transactions: null };
// An empty folder as the config directory: the build never reads the app's secret file.
const server = await startUi({ cfg: { ...config({ dir: scratch }), apiKey: "" }, port: 0 });
try {
  const get = async (url) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  };
  const { theses } = await get("/api/theses");
  data.theses = OFFERED.map((id) => theses.find((t) => t.id === id)).filter(Boolean);
  if (data.theses.length !== OFFERED.length) throw new Error(`a thesis is missing: ${OFFERED.join(", ")}`);
  for (const { id } of data.theses) data.state[id] = await get(`/api/state?thesis=${id}`);
  data.transactions = await get("/api/transactions");
} finally {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}

const days = [...new Set(data.transactions.purchases.map((p) => String(p.at).slice(0, 10)))].sort();
if (!days.length) throw new Error("no live purchases on this machine: nothing to snapshot");
const snapshotAt = days.length === 1 ? days[0] : `${days[0]} to ${days.at(-1)}`;

// No local folder or account name may leave this machine.
const json = JSON.stringify(data)
  .replaceAll(JSON.stringify(path.resolve(APP_DIR, "..", "..")).slice(1, -1), "<repo>")
  .replaceAll(path.resolve(APP_DIR, "..", "..").replaceAll("\\", "/"), "<repo>");
if (json.includes(os.userInfo().username)) throw new Error("the snapshot still names the local user; not written");

const FETCH_SHIM = `// Answers the example's requests from a recorded file. Payments go to the relay under /api/ask and /api/ledger.
const real = window.fetch.bind(window);
const loaded = real("/data.json").then((response) => response.json());
const reply = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
window.fetch = async (input, init) => {
  const url = new URL(input, location.origin);
  if (!url.pathname.startsWith("/api/") || ["/api/ask", "/api/ledger", "/api/facts", "/api/alerts"].includes(url.pathname)) return real(input, init);
  const data = await loaded;
  if (url.pathname === "/api/theses") return reply({ theses: data.theses, snapshotAt: ${JSON.stringify(snapshotAt)}, relay: true });
  if (url.pathname === "/api/transactions") return reply(data.transactions);
  return reply(data.state[url.searchParams.get("thesis")]);
};
`;

const SCRIPT = '<script src="/app.js" type="module"></script>';
const html = readFileSync(path.join(UI, "index.html"), "utf8");
if (!html.includes(SCRIPT)) throw new Error(`index.html no longer contains: ${SCRIPT}`);

rmSync(SITE, { recursive: true, force: true });
mkdirSync(SITE, { recursive: true });
const SCREEN = [
  "app.css", "app.js", "views.js", "wallet.js", "flow.js", "check.js", "pay.js", "signers.js", "auto.js", "spender.js",
  "search.js", "audit-card.js", "alerts.js", "shell.js", "checks.js", "thesis-builder.js", "companies.json", "vendor/signer.js",
];
for (const name of SCREEN) cpSync(path.join(UI, name), path.join(SITE, name), { recursive: true });
if (existsSync(path.join(UI, "audit-example.json"))) cpSync(path.join(UI, "audit-example.json"), path.join(SITE, "audit-example.json"));
// One copy of the rules: the browser runs the same files as the command line.
for (const name of LIB) cpSync(path.join(APP_DIR, "src", name), path.join(SITE, "lib", name));
for (const name of ["ask.mjs", "ledger.mjs", "facts.mjs", "alerts.mjs", "_mailer.mjs"]) cpSync(path.join(RELAY, name), path.join(SITE, "api", name));
writeFileSync(path.join(SITE, "index.html"),
  html.replace(SCRIPT, `<script src="/static-api.js" type="module"></script>\n  ${SCRIPT}`));
writeFileSync(path.join(SITE, "static-api.js"), FETCH_SHIM);
// Used by the email functions only. Everything else in the app runs without packages.
writeFileSync(path.join(SITE, "package.json"), `${JSON.stringify({
  private: true, dependencies: { "@vercel/blob": "2.9.0", nodemailer: "10.6.4" },
}, null, 2)}\n`);
writeFileSync(path.join(SITE, "data.json"), json);
writeFileSync(path.join(SITE, "vercel.json"), `${JSON.stringify({
  functions: { "api/*.mjs": { maxDuration: 60 } },
  headers: [{
    source: "/(.*)",
    headers: [
      { key: "Content-Security-Policy", value: "default-src 'self'; base-uri 'none'; frame-ancestors 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ],
  }],
}, null, 2)}\n`);
console.log(`built ${SITE}`);
