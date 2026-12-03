// Rewrites ui/companies.json from a saved copy of https://www.sec.gov/files/company_tickers.json.
// SEC refuses anonymous scripts, so save that file from a browser first:
//   node apps/thesis/hosted/companies.mjs "<path to company_tickers.json>"
import { readFileSync, writeFileSync } from "node:fs";

const source = process.argv[2];
if (!source) throw new Error("give the path of the saved company_tickers.json");
const list = Object.values(JSON.parse(readFileSync(source, "utf8")))
  .slice(0, 600)
  .map((row) => ({ t: String(row.ticker), n: String(row.title), c: String(row.cik_str).padStart(10, "0") }))
  .filter((row) => /^[A-Z.-]{1,6}$/.test(row.t) && /^\d{10}$/.test(row.c) && row.n);
if (list.length < 500) throw new Error(`only ${list.length} usable rows: not written`);
writeFileSync(new URL("../ui/companies.json", import.meta.url), `[\n${list.map((row) => JSON.stringify(row)).join(",\n")}\n]\n`);
console.log(`wrote ${list.length} companies`);
