// `thesis ui`: a local, read-only screen over the live state directory. It cannot buy anything.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { APP_DIR, stateDir } from "./config.mjs";
import { openLedger } from "./ledger.mjs";
import { redact } from "./payer.mjs";
import { receiptFrom } from "./purchase.mjs";
import { evaluate } from "./rules.mjs";
import { readState } from "./run.mjs";
import { loadThesis } from "./thesis.mjs";

const UI_DIR = path.join(APP_DIR, "ui");
const THESES_DIR = path.join(APP_DIR, "theses");
const SETTLEMENT = path.join(APP_DIR, "evidence", "settlement.json");

/** The only files ever served. The request path is a lookup key, never part of a file path. */
const STATIC = new Map(
  [
    ["/", "index.html", "text/html; charset=utf-8"],
    ["/app.css", "app.css", "text/css; charset=utf-8"],
    ["/app.js", "app.js", "text/javascript; charset=utf-8"],
    ["/thesis-builder.js", "thesis-builder.js", "text/javascript; charset=utf-8"],
    ["/views.js", "views.js", "text/javascript; charset=utf-8"],
    ["/wallet.js", "wallet.js", "text/javascript; charset=utf-8"],
    ["/flow.js", "flow.js", "text/javascript; charset=utf-8"],
    ["/audit-card.js", "audit-card.js", "text/javascript; charset=utf-8"],
    ["/alerts.js", "alerts.js", "text/javascript; charset=utf-8"],
    ["/check.js", "check.js", "text/javascript; charset=utf-8"],
    ["/pay.js", "pay.js", "text/javascript; charset=utf-8"],
    ["/signers.js", "signers.js", "text/javascript; charset=utf-8"],
    ["/auto.js", "auto.js", "text/javascript; charset=utf-8"],
    ["/spender.js", "spender.js", "text/javascript; charset=utf-8"],
    ["/vendor/signer.js", "vendor/signer.js", "text/javascript; charset=utf-8"],
    ["/search.js", "search.js", "text/javascript; charset=utf-8"],
    ["/shell.js", "shell.js", "text/javascript; charset=utf-8"],
    ["/checks.js", "checks.js", "text/javascript; charset=utf-8"],
    ["/companies.json", "companies.json", "application/json; charset=utf-8"],
  ].map(([url, file, type]) => [url, { file: path.join(UI_DIR, file), type }]),
);

/** The shared rules the screen runs in the browser, served from src/ so there is one copy of the logic. */
export const LIB = ["rules", "receipt", "money", "verify", "sources", "days", "audit"].map((name) => `${name}.mjs`);
for (const name of LIB) {
  STATIC.set(`/lib/${name}`, { file: path.join(APP_DIR, "src", name), type: "text/javascript; charset=utf-8" });
}

const HEADERS = {
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function theses(cfg) {
  const found = new Map();
  for (const name of readdirSync(THESES_DIR).filter((n) => n.endsWith(".json")).sort()) {
    const file = path.join(THESES_DIR, name);
    try {
      const thesis = loadThesis(file, { globalCapUsd: cfg.globalCapUsd });
      found.set(thesis.id, { thesis, file, shown: `apps/thesis/theses/${name}` });
    } catch {
      // An invalid file is not offered; `thesis check` says why.
    }
  }
  return found;
}

/** Miner-supplied values leave as capped text or finite numbers, never as objects. */
const makeClean = (apiKey) => (value, max = 200) =>
  typeof value === "string" || typeof value === "number" ? redact(value, apiKey).slice(0, max) : null;
const number = (value) => (Number.isFinite(value) ? value : null);

/** The rule's reason is not kept in the state file, so it is recomputed from the primary record. */
function reasonFor(assumption, thesis, entry, records, relatedParty) {
  if (!entry.lastEvidenceKeys?.length) return "no usable answer in the last check";
  const record = records.find((r) => entry.lastEvidenceKeys.includes(r.key) && r.role === "primary");
  if (!record) return null;
  const again = evaluate(assumption, thesis, receiptFrom(record, relatedParty), Date.parse(record.at));
  return again.status === entry.status ? again.reason : null;
}

const liveDir = () => path.join(stateDir(), "live");

/** openLedger creates its directory, so it is only opened where a ledger already exists. */
const liveLedger = () => (existsSync(path.join(liveDir(), "ledger.jsonl")) ? openLedger(liveDir()) : null);

const isRelated = (r, cfg) =>
  Boolean(r.relatedParty) ||
  [r.servedBy?.minerId, r.servedBy?.reportedMinerId].some((id) => cfg.relatedParty.includes(String(id)));

/** The fields of one ledger record that may leave the server. */
const publicRecord = (r, cfg, clean) => ({
  key: clean(r.key),
  at: clean(r.at),
  thesisId: clean(r.thesisId),
  assumptionId: clean(r.assumptionId),
  role: clean(r.role),
  intent: clean(r.intent),
  minerName: clean(r.servedBy?.minerName),
  minerId: clean(r.servedBy?.minerId),
  status: clean(r.status),
  costUsd: number(r.costUsd),
  reservedUsd: number(r.reservedUsd),
  signalHash: clean(r.signalHash),
  receiptHash: clean(r.receipt?.receipt_hash),
  payer: clean(r.receipt?.payer),
  epoch: Number.isInteger(r.receipt?.epoch_id) ? r.receipt.epoch_id : null,
  relatedParty: isRelated(r, cfg),
});

/** Only the on-screen fields of the committed settlement record; null when it is missing or unreadable. */
function settlementFor(clean) {
  try {
    const found = JSON.parse(readFileSync(SETTLEMENT, "utf8"));
    const batch = (b) => ({ tx: clean(b?.tx), at: clean(b?.at, 40) });
    const epochs = Object.entries(found.epochs ?? {}).filter(([id]) => /^\d+$/.test(id));
    return {
      payer: clean(found.payer),
      deposit: { ...batch(found.deposit), amountUsd: number(found.deposit?.amountUsd) },
      epochs: Object.fromEntries(epochs.map(([id, b]) => [id, batch(b)])),
    };
  } catch {
    return null;
  }
}

/** Every settled live purchase, across every thesis, newest first. */
function transactions(cfg, clean) {
  const names = new Map([...theses(cfg).values()].map(({ thesis }) => [thesis.id, thesis.company.name]));
  const purchases = (liveLedger()?.records() ?? [])
    .filter((r) => r.status === "settled")
    .map((r) => ({ ...publicRecord(r, cfg, clean), company: clean(names.get(r.thesisId) ?? r.thesisId) }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const settlement = settlementFor(clean);
  // The committed batches belong to one wallet: another wallet's purchases are not shown beside them.
  const theirs = purchases.some((p) => p.payer && p.payer.toLowerCase() === settlement?.payer?.toLowerCase());
  return { purchases, settlement: theirs ? settlement : null };
}

/** The title and totals lines repeat the screen, and the totals line can name a local folder. */
const alertText = (text) =>
  typeof text === "string"
    ? text.split("\n").filter((line) => !/^(THESIS |Counted against caps:)/.test(line)).join("\n")
    : null;

function snapshot({ thesis, shown }, cfg, clean) {
  const dir = liveDir();
  const ledger = liveLedger();
  const records = (ledger?.records() ?? []).filter((r) => r.thesisId === thesis.id);
  const state = readState(dir, thesis.id);
  const lastRun = records.reduce((best, r) => (!best || String(r.at) > String(best.at) ? r : best), null);
  const spent = (filter) => ledger?.spent(filter) ?? 0;

  const assumptions = thesis.assumptions.map((assumption) => {
    const entry = state.assumptions[assumption.id];
    const seen = entry?.observed;
    return {
      id: assumption.id,
      text: clean(assumption.text, 300),
      status: entry ? clean(entry.status) : null,
      since: entry ? clean(entry.since) : null,
      verification: entry ? clean(entry.verification) : null,
      reason: entry ? clean(reasonFor(assumption, thesis, entry, records, cfg.relatedParty), 2000) : null,
      observed: seen
        ? {
            value: number(seen.value),
            unit: clean(seen.unit, 40),
            asOf: clean(seen.asOf, 40),
            urls: Array.isArray(seen.urls) ? seen.urls.slice(0, 20).map((url) => clean(url, 400)) : [],
          }
        : null,
    };
  });

  return {
    thesis: {
      id: thesis.id,
      name: clean(thesis.name),
      company: { name: clean(thesis.company.name), ticker: thesis.company.ticker },
    },
    updatedAt: clean(state.updatedAt),
    assumptions,
    records: records.map((r) => publicRecord(r, cfg, clean)).reverse(),
    spend: { run: spent({ runId: lastRun?.runId ?? "none" }), thesis: spent({ thesisId: thesis.id }), global: spent() },
    caps: { run: thesis.budget.per_run_usd, thesis: thesis.budget.total_usd, global: cfg.globalCapUsd },
    firstRunCommand: `node apps/thesis/bin/thesis.mjs run ${shown} --live`,
    notification: clean(alertText(state.lastNotification?.text), 6000),
  };
}

/** @returns {Promise<import("node:http").Server>} listening on 127.0.0.1 only */
export function startUi({ cfg, port = 4317 }) {
  const clean = makeClean(cfg.apiKey);

  const send = (res, status, body, type = "application/json; charset=utf-8") => {
    res.writeHead(status, { ...HEADERS, "Content-Type": type });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const pick = (id) => {
    const found = theses(cfg).get(id);
    if (!found) throw new Refused(400, "unknown thesis");
    return found;
  };
  /** Theses that already have an alert come first, so the screen opens on something to read. */
  const listing = () =>
    [...theses(cfg).values()]
      .map(({ thesis }) => ({
        id: thesis.id,
        name: clean(thesis.name),
        alerted: Boolean(readState(path.join(stateDir(), "live"), thesis.id).lastNotification),
      }))
      .sort((a, b) => b.alerted - a.alerted)
      .map(({ id, name }) => ({ id, name }));

  async function route(req, res, server) {
    const hosts = ["127.0.0.1", "localhost"].map((name) => `${name}:${server.address().port}`);
    if (!hosts.includes(req.headers.host)) throw new Refused(403, "unexpected Host");
    const [pathname, ...query] = req.url.split("?");
    if (req.method !== "GET") throw new Refused(404, "not found");

    const asset = STATIC.get(pathname);
    if (asset) return send(res, 200, readFileSync(asset.file), asset.type);
    if (pathname === "/api/theses") return send(res, 200, { theses: listing(), relay: false });
    if (pathname === "/api/transactions") return send(res, 200, transactions(cfg, clean));
    if (pathname === "/api/state") {
      const chosen = pick(new URLSearchParams(query.join("?")).get("thesis"));
      return send(res, 200, snapshot(chosen, cfg, clean));
    }
    throw new Refused(404, "not found");
  }

  const server = createServer((req, res) => {
    route(req, res, server).catch((err) => {
      const known = err instanceof Refused;
      if (!known) console.error(redact(err.message, cfg.apiKey));
      send(res, known ? err.status : 500, { error: known ? err.message : "internal error; see the terminal" });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
