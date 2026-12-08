// Thesis as an MCP server: JSON-RPC over stdio, no packages. An agent can plan, rehearse and inspect for free.
// It can spend only when the person who configured the server set THESIS_MCP_LIVE=1.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { report } from "../relay/facts.mjs";
import { topicsIn } from "./audit.mjs";
import { buildThesis } from "../ui/thesis-builder.js";
import { runCheck } from "./check.mjs";
import { runReceipts, runVerify } from "./commands.mjs";
import { APP_DIR, config, stateDir } from "./config.mjs";
import { redact } from "./payer.mjs";
import { runThesis } from "./run.mjs";

// The handshake revisions. A newer client probes `server/discover`, gets "unknown method" and falls back.
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SCENARIOS = ["baseline", "breach", "contradiction", "wrongentity", "relatedverify"];
const EXAMPLE = path.join(APP_DIR, "theses", "aapl.example.json");

const reasons = {
  type: "object",
  properties: {
    ticker: { type: "string", description: "S&P 500 ticker, for example AAPL" },
    assumptions: { type: "array", maxItems: 5, items: { type: "string" }, description: "Why they own it, one assumption per entry, in their words. Each is audited for contrary evidence. The text is sent to miners and is publicly visible." },
    price_above: { type: "number", description: "Reason: the share price stays above this many US dollars" },
    market_value_above_billion: { type: "number", description: "Reason: market value stays above this, in billions of US dollars" },
    filings_since: { type: "string", description: "Reason: flag any 8-K filed on or after this date (YYYY-MM-DD)" },
  },
  required: ["ticker"],
  additionalProperties: false,
};
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const FREE = { readOnlyHint: true, destructiveHint: false };

export const TOOLS = [
  {
    name: "thesis_reasons",
    description: "Free. Check why someone owns a stock against the company's latest SEC reports: sales, profit, profit per sale, cash, debt and share count, each compared with a year earlier and linked to the filing. Pass the owner's own sentence as `why`. It cannot judge products, management or news. Not bought through Telegraph.",
    inputSchema: {
      type: "object",
      properties: { ticker: { type: "string", description: "S&P 500 ticker" }, why: { type: "string", description: "Why they own it, in their words" } },
      required: ["ticker"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "thesis_plan",
    description: "Free. Show what checking these reasons would buy on Telegraph (testnet): which miners, the price and the spending caps. Give at least one reason.",
    inputSchema: reasons, annotations: { ...FREE, openWorldHint: true },
  },
  {
    name: "thesis_check",
    description: "SPENDS test USDC. Buy the answers on Telegraph (testnet) and report each reason as HOLDING, WEAKENING, BROKEN or UNKNOWN. About $0.01 per reason, plus up to $0.26 reserved for a second opinion on bad news. Refused unless the server was started with THESIS_MCP_LIVE=1. UNKNOWN does not mean fine.",
    inputSchema: reasons, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "thesis_rehearse",
    description: "Free and offline. Run the rules on made-up Apple data to see the output and the failure cases. Never present the result as real.",
    inputSchema: object({ scenario: { type: "string", enum: SCENARIOS, default: "baseline" } }), annotations: FREE,
  },
  {
    name: "thesis_receipts",
    description: "Free. List the purchases made for a company: miner, cost and signal hash.",
    inputSchema: object({ ticker: { type: "string" } }, ["ticker"]), annotations: FREE,
  },
  {
    name: "thesis_verify",
    description: "Free. Read the node's signal record for one purchase: which miner served it, which wallet paid and whether it verifies.",
    inputSchema: object({ signal_hash: { type: "string", description: "0x followed by 64 hex characters" } }, ["signal_hash"]),
    annotations: { ...FREE, openWorldHint: true },
  },
];

const companies = () => JSON.parse(readFileSync(path.join(APP_DIR, "ui", "companies.json"), "utf8"));

/** The SEC-report check as text. Evidence against reasons not mentioned is listed too. */
export async function reasonText(args, send = fetch) {
  const ticker = String(args.ticker ?? "").trim().toUpperCase();
  const company = companies().find((entry) => entry.t === ticker);
  if (!company) throw new Error(`${ticker || "(no ticker)"} is not in the S&P 500 company list.`);
  const out = await report(company.c, send);
  if (out.code !== 200) throw new Error(out.json.error);
  const mine = topicsIn(args.why);
  const line = (c) => `${c.status.toUpperCase()} | ${c.label}: ${c.text}${c.source ? ` | ${c.source}` : ""}`;
  const picked = out.json.checks.filter((c) => !mine.length || mine.includes(c.reason));
  const others = out.json.checks.filter((c) => mine.length && !mine.includes(c.reason) && /broken|weakening/.test(c.status));
  return [
    `${out.json.company}, from its own SEC reports (free, not bought through Telegraph).`,
    ...(args.why && !mine.length ? ["The sentence given names nothing the reports can answer, so it was not checked."] : []),
    ...picked.map(line),
    ...(others.length ? ["Also going the wrong way:", ...others.map(line)] : []),
  ].join("\n");
}

/** Writes the thesis the arguments describe and returns its path. Throws with a message the agent can act on. */
export function thesisFile(args, now = Date.now()) {
  const ticker = String(args.ticker ?? "").trim().toUpperCase();
  const company = companies().find((entry) => entry.t === ticker);
  if (!company) throw new Error(`${ticker || "(no ticker)"} is not in the S&P 500 company list.`);
  const thesis = buildThesis({
    name: company.n, ticker, cik: company.c, price: args.price_above,
    marketCapBillions: args.market_value_above_billion, since: args.filings_since, claims: args.assumptions ?? [],
  }, now);
  const dir = path.join(stateDir(), "mcp");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${thesis.id}.json`);
  writeFileSync(file, JSON.stringify(thesis, null, 2));
  return file;
}

/** A command that prints through `log` becomes one text result. */
async function collected(command) {
  const lines = [];
  const code = await command((line) => lines.push(line));
  return { text: lines.join("\n"), isError: code !== 0 };
}

/** Receipts need only the thesis id, so a ticker with no stored thesis gets a placeholder reason. */
const storedThesis = (ticker) => thesisFile({ ticker, price_above: 1 });

export async function callTool(name, args = {}, { env = process.env, run = runThesis } = {}) {
  if (name === "thesis_reasons") return { text: await reasonText(args), isError: false };
  if (name === "thesis_plan") {
    const file = thesisFile(args);
    return collected((log) => runCheck(file, { cfg: config({ env }), log }));
  }
  if (name === "thesis_check") {
    if (env.THESIS_MCP_LIVE !== "1") {
      return { isError: true, text: "Not run: buying is off. The person who set up this server must add THESIS_MCP_LIVE=1 and a TELEGRAPH_API_KEY. Do not ask for the key in chat. thesis_plan and thesis_rehearse are free." };
    }
    const { exitCode, text } = await run(thesisFile(args), { cfg: config({ live: true, env }), live: true });
    return { text: text.replace(/ · receipts: .*$/m, " · receipts: thesis_receipts"), isError: exitCode !== 0 };
  }
  if (name === "thesis_rehearse") {
    const scenario = args.scenario ?? "baseline";
    if (!SCENARIOS.includes(scenario)) return { isError: true, text: `scenario must be one of ${SCENARIOS.join(", ")}` };
    const { exitCode, text } = await run(EXAMPLE, { cfg: config({ env }), scenario });
    return { text, isError: exitCode !== 0 };
  }
  if (name === "thesis_receipts") {
    // Reading must not overwrite the reasons of an earlier check.
    const ticker = String(args.ticker ?? "").trim().toUpperCase();
    const file = path.join(stateDir(), "mcp", `my-${ticker.toLowerCase().split(".").filter(Boolean).join("-")}.json`);
    let target = file;
    try {
      readFileSync(file);
    } catch {
      target = storedThesis(ticker);
    }
    return collected((log) => runReceipts(target, { cfg: config({ env }), live: true, log }));
  }
  return collected((log) => runVerify(String(args.signal_hash ?? ""), { cfg: config({ env }), log }));
}

const failure = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

/** The reply to one message, or null when none is due. */
export async function handle(message, options) {
  const { id, method, params = {} } = message ?? {};
  if (typeof method !== "string") return id === undefined ? null : failure(id, -32600, "invalid request");
  if (id === undefined) return null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const asked = params.protocolVersion;
    return ok({
      protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "thesis", version: "0.1.0" },
      instructions: "Thesis checks why someone owns a US stock against answers bought on Telegraph (testnet, test USDC). Relay results as written; UNKNOWN is not fine, and rehearsal data is not evidence.",
    });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: TOOLS });
  if (method !== "tools/call") return failure(id, -32601, `unknown method: ${method}`);
  if (!TOOLS.some((tool) => tool.name === params.name)) return failure(id, -32602, `unknown tool: ${params.name}`);
  try {
    const { text, isError } = await callTool(params.name, params.arguments ?? {}, options);
    return ok({ content: [{ type: "text", text }], isError });
  } catch (err) {
    return ok({ content: [{ type: "text", text: redact(err.message) }], isError: true });
  }
}

/** One message per line, answered in order so two runs never fight for the ledger. */
export function serve(input, output, options) {
  const send = (reply) => reply && output.write(`${JSON.stringify(reply)}\n`);
  let queue = Promise.resolve();
  let buffer = "";
  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
      queue = queue.then(async () => {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          return send(failure(null, -32700, "parse error"));
        }
        send(await handle(message, options));
      });
    }
  });
}
