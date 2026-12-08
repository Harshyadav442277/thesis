// Text output: the notification and the receipts table.
import { usd } from "./money.mjs";

export const FIXTURE_BANNER = "FIXTURE RUN — NOT TELEGRAPH EVIDENCE";

export const banner = (mode, text) => (mode === "FIXTURE" ? `${FIXTURE_BANNER}\n${text}` : text);

const upper = (status) => status.toUpperCase();
const related = (flag) => (flag ? " [RELATED PARTY]" : "");
const short = (hash) => (!hash ? "none" : hash.startsWith("0x") && hash.length > 12 ? `${hash.slice(0, 6)}…` : hash);

const VERIFICATION = {
  confirmed: " (confirmed by 2 independent sources)",
  unconfirmed: " (unconfirmed)",
  "unconfirmed (budget)": " (unconfirmed (budget))",
  contradicted: " (contradicted)",
};

function source(evidence) {
  const who = `${evidence.minerName ?? "miner"} #${evidence.minerId ?? "unknown"}`;
  const via = evidence.role === "verify" ? "routed → " : "";
  return `${via}${who} sig ${short(evidence.signalHash)}${related(evidence.relatedParty)}`;
}

function change(finding) {
  const noun = finding.type === "claim" ? "point against" : "filing";
  const grown = finding.newFilings ? ` (+${finding.newFilings} new ${noun})` : "";
  const states = finding.from ? `${upper(finding.from)} → ${upper(finding.to)}` : upper(finding.to);
  const was = finding.wasVerification ? ` [verification was ${finding.wasVerification}]` : "";
  const head = `• ${finding.text}: ${states}${grown}${VERIFICATION[finding.verification] ?? ""}${was}`;
  const sources = finding.evidence.length > 0 ? ` Sources: ${finding.evidence.map(source).join(", ")}` : "";
  const points = (finding.audit?.against ?? []).slice(0, 4).map((p) => `\n  - ${p.text}${p.url ? ` ${p.url}` : ""}`);
  const detail = `${finding.reason}.${sources}`.trim();
  const { tone, factcheck } = finding.audit ?? {};
  const also = [factcheck && `fact check: ${factcheck.verdict}`, tone && `news tone: ${tone.sentiment}`].filter(Boolean);
  return `${head}${points.join("")}${also.length ? `\n  ${also.join(" · ")}` : ""}\n  ${detail}`;
}

/**
 * @param {{name: string, budget: {total_usd: number}}} thesis
 * @param {Array<object>} findings
 * @param {{run: number, thesis: number}} spend counted against the caps
 * @param {"live"|"FIXTURE"} mode
 * @param {{openclaw?: boolean, receiptsCommand?: string, statuses?: Array<{text: string, status: string,
 *   reason: string}>, notes?: string[]}} [options]
 * @returns {string} exactly `NO_REPLY` when there is nothing to say in OpenClaw mode
 */
export function notification(thesis, findings, spend, mode, options = {}) {
  const { openclaw = false, receiptsCommand = "", statuses = [], notes = [] } = options;
  if (openclaw && findings.length === 0 && notes.length === 0) return "NO_REPLY";

  const baseline = findings.length > 0 && findings.every((finding) => finding.from === null);
  const title = baseline
    ? `baseline, ${findings.length} assumptions`
    : findings.length === 0 ? "no changes" : `${findings.length} change${findings.length === 1 ? "" : "s"}`;
  const body = findings.length > 0
    ? findings.map(change)
    : statuses.map((s) => `• ${s.text}: ${upper(s.status)}${s.reason ? ` (${s.reason})` : ""}`);
  const money =
    `Counted against caps: this run ${usd(spend.run)} · thesis ${usd(spend.thesis)} of` +
    ` ${usd(thesis.budget.total_usd)}${receiptsCommand ? ` · receipts: ${receiptsCommand}` : ""}`;
  return banner(
    mode,
    [`THESIS ${thesis.name} — ${title} [Telegraph testnet, test USDC]`, ...body, ...notes, money].join("\n"),
  );
}

/** One line per purchase key. Signal hashes and unresolved keys are printed in full. */
export function receiptsTable(records) {
  if (records.length === 0) return "no purchases recorded";
  const lines = records.map((r) => {
    const cost = r.costUsd === null ? "not reported" : usd(r.costUsd);
    const other = r.mismatch ? ` (reply named miner #${r.servedBy.reportedMinerId})` : "";
    const open = r.status === "pending" || r.status === "indeterminate" ? ` key ${r.key}` : "";
    return (
      `${r.at} ${r.assumptionId} ${r.role} ${r.intent}` +
      ` ${r.servedBy.minerName ?? "miner"} #${r.servedBy.minerId ?? "unknown"}${other}` +
      ` ${r.status} cost ${cost} (reserve ${usd(r.reservedUsd)}) sig ${r.signalHash ?? "none"}` +
      `${related(r.relatedParty)}${open}`
    );
  });
  const reported = records.reduce((sum, r) => sum + Math.round((r.costUsd ?? 0) * 1e6), 0) / 1e6;
  return [...lines, `${records.length} purchase record(s); reported cost ${usd(reported)}`].join("\n");
}
