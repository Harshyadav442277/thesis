// Append-only purchase ledger, spending caps and the run lock. One directory per mode.
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync,
} from "node:fs";
import path from "node:path";
import { micro, usd } from "./money.mjs";

const STALE_MS = 30 * 60_000;

const sorted = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]))
    : value;

export const stableJson = (value) => JSON.stringify(sorted(value));

/** sha256 hex of the parts joined with `|`. */
export const key = (parts) => createHash("sha256").update(parts.join("|")).digest("hex");

/** What one ledger record counts against a cap, in micro-USDC. */
function countedMicro(record) {
  if (record.status === "failed_unpaid" || record.status === "resolved_unpaid") return 0;
  // Never less than the reserve: a reply cannot talk the caps down by reporting a small cost.
  return Math.max(micro(record.costUsd ?? 0), micro(record.reservedUsd ?? 0));
}

function parseLines(text) {
  const records = [];
  for (const line of text.split("\n")) {
    try {
      const record = JSON.parse(line);
      if (record?.key) records.push(record);
    } catch {
      // A line cut off by a crash. A pending line is synced before any request, so nothing was sent.
    }
  }
  return records;
}

export function openLedger(dir) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "ledger.jsonl");
  const read = () => {
    try {
      return readFileSync(file, "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return "";
      throw err;
    }
  };
  const history = () => parseLines(read());
  /** The latest line of every key, in first-seen order. */
  const records = () => [...new Map(history().map((record) => [record.key, record])).values()];

  /** Total in USD, counting each key's current state. */
  function spent({ thesisId, runId } = {}) {
    const total = records()
      .filter((r) => (!thesisId || r.thesisId === thesisId) && (!runId || r.runId === runId))
      .reduce((sum, record) => sum + countedMicro(record), 0);
    return total / 1e6;
  }

  return {
    dir,
    history,
    records,
    spent,
    current: (id) => records().find((record) => record.key === id) ?? null,
    append(record) {
      const text = read();
      // Never join a new line onto a half-written one.
      const lead = text && !text.endsWith("\n") ? "\n" : "";
      const fd = openSync(file, "a");
      try {
        writeSync(fd, `${lead}${JSON.stringify(record)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    },
    /**
     * May `priceUsd` be spent? Checks the run, thesis and global caps.
     * @param {{thesisId: string, runId: string}} plan
     * @param {{perRunUsd: number, totalUsd: number, globalUsd: number}} caps
     */
    reserve({ thesisId, runId }, priceUsd, caps) {
      const checks = [
        ["run", spent({ runId }), caps.perRunUsd],
        ["thesis", spent({ thesisId }), caps.totalUsd],
        ["global", spent(), caps.globalUsd],
      ];
      for (const [name, used, cap] of checks) {
        if (micro(used) + micro(priceUsd) > micro(cap)) {
          return { ok: false, reason: `${name} cap ${usd(cap)}: spent ${usd(used)} + ${usd(priceUsd)}` };
        }
      }
      return { ok: true, reason: "" };
    },
  };
}

const held = new Map();

/** True when this process now holds `<dir>/run.lock`. A lock older than 30 minutes is taken over. */
export function acquireLock(dir, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "run.lock");
  const token = `${process.pid}-${randomBytes(4).toString("hex")}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, "wx");
      writeSync(fd, token);
      closeSync(fd);
      held.set(file, token);
      return true;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      try {
        if (now - statSync(file).mtimeMs <= STALE_MS) return false;
        unlinkSync(file);
      } catch (gone) {
        if (gone.code !== "ENOENT") throw gone;
      }
    }
  }
  return false;
}

/** Removes the lock only if this process still owns it. */
export function releaseLock(dir) {
  const file = path.join(dir, "run.lock");
  try {
    if (held.get(file) === readFileSync(file, "utf8")) unlinkSync(file);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  held.delete(file);
}
