#!/usr/bin/env node
// Argument handling only. Each command lives in src/.
import { runCheck } from "../src/check.mjs";
import { runReceipts, runReconcile, runStatus, runVerify } from "../src/commands.mjs";
import { config, ConfigError } from "../src/config.mjs";
import { runEvidence } from "../src/evidence.mjs";
import { redact } from "../src/payer.mjs";
import { runProbe } from "../src/probe.mjs";
import { pulseCommand } from "../src/pulse-command.mjs";
import { runThesis, runWatch } from "../src/run.mjs";
import { ThesisError } from "../src/thesis.mjs";
import { startUi } from "../src/ui.mjs";

const HELP = `usage: thesis <command>
  check <thesis>     validate and show the planned purchases (free)
  run <thesis> [--live] [--openclaw] [--scenario <name>]
                     one cycle; fixtures unless --live
  watch <thesis> --live   keep auditing at the thesis cadence and print only what changed (Ctrl+C stops)
  pulse [AAPL,TSLA] --live [--send] [--test-email]
                     one price-move check; emails with --send, otherwise prints (see README)
  status <thesis> [--live]
  receipts <thesis> [--live]
  verify <0xhash>    read a signal record (free)
  reconcile <key> --paid|--unpaid --note <text>
  evidence <thesis>  export live purchase records to apps/thesis/evidence/
  probe --live       ask the three primary miners once (spends about $0.03 of escrow)
  ui [--port 4317]   local read-only screen on 127.0.0.1; never spends
  help               show this text`;

class UsageError extends Error {}

/** Only the listed flags are accepted, so a mistyped one never changes what is spent. */
function parse(args, switches, values = []) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      rest.push(arg);
    } else if (switches.includes(arg)) {
      flags[arg.slice(2)] = true;
    } else if (values.includes(arg) && args[i + 1] !== undefined && !args[i + 1].startsWith("--")) {
      flags[arg.slice(2)] = args[(i += 1)];
    } else {
      throw new UsageError(`unknown or incomplete option: ${arg}`);
    }
  }
  if (rest.length !== 1) throw new UsageError("expected exactly one argument");
  return { target: rest[0], flags };
}

async function main([command = "help", ...args]) {
  if (command === "help" || command === "--help") {
    console.log(HELP);
    return 0;
  }
  if (command === "probe") {
    // Checked before any config is read: without --live nothing is opened or sent.
    if (args.length !== 1 || args[0] !== "--live") {
      console.log("probe needs --live (it spends about $0.03 of escrow)");
      return 3;
    }
    return runProbe(config({ live: true }));
  }
  if (command === "ui") {
    const port = args.length === 0 ? 4317 : Number(args[1]);
    const valid = args.length === 0 || (args.length === 2 && args[0] === "--port" && /^\d{1,5}$/.test(args[1]));
    if (!valid || port > 65535) throw new UsageError("usage: thesis ui [--port <number>]");
    const server = await startUi({ cfg: config(), port });
    console.log(`Thesis screen: http://127.0.0.1:${server.address().port}  (Ctrl+C to stop)`);
    return 0;
  }
  if (command === "pulse") {
    const flags = args.filter((a) => a.startsWith("--"));
    const rest = args.filter((a) => !a.startsWith("--"));
    const unknown = flags.filter((a) => !["--live", "--send", "--test-email"].includes(a));
    if (unknown.length || rest.length > 1) throw new UsageError("usage: thesis pulse [AAPL,TSLA] --live [--send] [--test-email]");
    if (!flags.includes("--live") && !flags.includes("--test-email")) throw new UsageError("pulse buys prices, so it needs --live");
    return pulseCommand({ list: rest[0], send: flags.includes("--send"), testEmail: flags.includes("--test-email") });
  }
  if (command === "check") {
    const { target } = parse(args, []);
    return runCheck(target, { cfg: config() });
  }
  if (command === "run") {
    const { target, flags } = parse(args, ["--live", "--openclaw"], ["--scenario"]);
    if (flags.live && flags.scenario) throw new UsageError("--scenario is for fixtures, not --live");
    const { exitCode, text } = await runThesis(target, { ...flags, cfg: config({ live: flags.live }) });
    console.log(text);
    return exitCode;
  }
  if (command === "watch") {
    const { target, flags } = parse(args, ["--live"]);
    if (!flags.live) throw new UsageError("watch buys answers, so it needs --live");
    return runWatch(target, { cfg: config({ live: true }) });
  }
  if (command === "status" || command === "receipts") {
    const { target, flags } = parse(args, ["--live"]);
    const handler = command === "status" ? runStatus : runReceipts;
    return handler(target, { cfg: config(), live: flags.live });
  }
  if (command === "verify") {
    const { target } = parse(args, []);
    return runVerify(target, { cfg: config() });
  }
  if (command === "evidence") {
    const { target } = parse(args, []);
    return runEvidence(target, { cfg: config() });
  }
  if (command === "reconcile") {
    const { target, flags } = parse(args, ["--paid", "--unpaid"], ["--note"]);
    if (Boolean(flags.paid) === Boolean(flags.unpaid)) throw new UsageError("give --paid or --unpaid");
    if (!flags.note?.trim()) throw new UsageError('give --note "<evidence>"');
    return runReconcile(target, { paid: Boolean(flags.paid), note: flags.note });
  }
  throw new UsageError(`unknown command: ${command}`);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) console.error(`${err.message}\n${HELP}`);
  else console.error(redact(err.message));
  const refused = err instanceof UsageError || err instanceof ConfigError || err instanceof ThesisError;
  process.exitCode = refused ? 3 : 1;
}
