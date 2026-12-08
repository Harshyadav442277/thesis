# Thesis — architecture

Thesis watches one investment thesis about a US-listed company. The thesis is a few typed, machine-checkable
assumptions. On each cycle Thesis buys evidence through Telegraph, evaluates every assumption with
deterministic rules, verifies any adverse finding with an independent source, and writes one notification
when an assumption changes status. Every purchase leaves a receipt and a cost, and a hard budget caps the
total. It runs as a CLI. In OpenClaw it runs as a skill plus a scheduled automation. Network: **Telegraph
testnet (devnode), test USDC on Ethereum Sepolia.** Rules: [RULES.md](RULES.md). Unknowns: [GAPS.md](GAPS.md).

## 1. User and commercial case

- **Who uses it, and how often:** a portfolio manager, analyst or concentrated private investor who holds a
  position on stated reasons. Each thesis runs every 6 hours by default.
- **The problem:** a thesis decays quietly. A price breaks a level, a company files an unscheduled 8-K, or
  the market cap slips. Checking EDGAR and quotes by hand is skipped on busy days.
- **What it does:** it checks each assumption against bought evidence. It says *which* assumption weakened,
  with sources, and stays silent otherwise. Silence is the default: a notification means a status changed.
- **Cost:** about $0.01 per primary purchase on testnet, 3 assumptions per cycle and 4 cycles a day. That
  is about $0.12 a day per thesis before verification buys, enforced by a hard cap. This figure is
  arithmetic on the catalogue price (`min_price_usdc` 10000); the real price is unverified ([GAPS](GAPS.md) G1).
- **Why adopt it:** answers come from primary sources (SEC EDGAR URLs, exchange quotes). Every finding names
  the purchase that supports it. Unknown is reported as unknown, never as fine.
- **Path to adoption:** the user installs one OpenClaw skill and writes a JSON thesis file. Thesis has no
  server and no frontend, and it uses the user's own Anjoman account and balance.

**What it does not do:** it does not judge fundamentals it cannot buy. The miners serving
`FINANCIAL_DATA_GENERAL` return market cap and volume, not revenue or margins. On 2026-11-29 a request for
Apple's revenue returned a market-cap figure (Daemon feed). Thesis therefore has no revenue or margin
assumptions.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Plain Node 24 ESM (`.mjs`), **zero dependencies**, `node:test` | Avoids the OneDrive sync and `node_modules` problems; no build step for Sonnet to break |
| D2 | **Payer = Anjoman API key, paid from escrow** (`TELEGRAPH_API_KEY`), behind a `Payer` interface | No private key on this machine, and the key can be revoked; see the comparison below. x402 with a local key is the documented fallback (Phase 9), built only if Phase 0 fails |
| D3 | **Primary source is a direct ask to a named third-party miner** for each assumption type; the routed (ranked) ask is used for verification | Rank-1 routed miners returned junk for company queries on 2026-11-30: `reg-fedreg-agencies` gave an agency list, `praman-compliance-miner` gave other companies' 10-Qs for "Circle", and `newswire-search` checked NASA and EFF for Coinbase |
| D4 | **Fixed rules decide; bought models only label** (changed 8 Dec). Price and filing alerts are plain comparisons. For assumptions written in words, two chat miners label each piece of evidence for or against, and a fixed rule turns the labels into a status (`src/audit.mjs`) | The owner's idea is to test written assumptions, which comparisons cannot do. Every piece is shown with its source, one model alone is only "disputed", and a reply not in the exact form is ignored |
| D5 | Fixture mode is the default; spending needs `--live` | A run with no flags can never spend money or produce output that looks like evidence |
| D6 | Related-party miners come from a built-in list (`src/sources.mjs`; LiveCert is #6347) that config can only extend | Never force-routed. When routing lands on one, the purchase is labelled, and it never counts as independent verification |

**Payer comparison (D2).** x402 signs each payment locally with `EVM_PRIVATE_KEY`. Under the owner's
identity rule that key is the main wallet `0xdAd201ef02f5C1FBB8f9e931AE9B7c1bF493A39e`, used as a hot key.
x402 would also need four dependencies (`viem`, `@x402/core`, `@x402/evm`, `@x402/fetch`). The API key
holds no funds, cannot withdraw, can be revoked at once, and spends only the escrow balance. Keeping that
balance small is the outer spending cap. **Owner decision O-1** in PHASES.md (not published): it departs from
"payer key in .env".

## 3. Intents and sources (checked live on 2026-11-30, about 18:40–18:55 UTC)

| Assumption type | Intent | Canonical params | Primary miner (direct) | Verification |
|---|---|---|---|---|
| `price_floor` | `STOCK_PRICE_US_EQUITY` (deterministic, `price_usd` scored) | `{ticker}` | `nightshift-stock` #6228 | routed ask, same intent |
| `no_new_filing` | `REGULATORY_FILING_MONITOR_GENERAL` | `{entity:"CIK <10 digits> form <FORM>", period:"last <N> days"}` | `counterproof-filing-monitor` #5283 | none needed: a filing URL under `sec.gov/Archives/edgar/data/<cik>/` is the primary source |
| `market_cap_floor` | `FINANCIAL_DATA_GENERAL` (`market_cap_usd` scored) | `{asset}` | `verireceipt` #6220 | routed ask, same intent |

Stretch only: `NEWS_SEARCH_GENERAL`. Every news answer for a listed company in the feed was empty or
irrelevant. Not used: `FACT_CHECK_GENERAL`, where 23 of 25 feed rows went to `txlens` and mostly said
"insufficient information", and `SENTIMENT_ANALYSIS_GENERAL` and `RESEARCH_QUERY_GENERAL`, which add nothing
checkable. A thesis file may override any miner id in `sources`. Defaults live in `src/sources.mjs`.

## 4. Data flow (one `run`)

```
thesis.json ─► validate ─► lock ─► for each assumption:
   plan purchase (intent, params, route, idempotency key)
   ─► ledger: settled for this key in this window? reuse, no buy
   ─► budget: reserve worst case, or refuse ─► ledger "pending" (fsync)
   ─► Payer.ask() ─► ledger "settled" | "failed_unpaid" | "indeterminate"
   ─► receipt.normalise() ─► rules.evaluate() ─► status
   ─► if weakening/broken and a verifier exists: one verify purchase (same steps) ─► verify.compare()
─► state.json (statuses) ─► findings = changed statuses ─► report: notification text or NO_REPLY ─► unlock
```

## 5. Modules

All paths are under `apps/thesis/`. Keep each file under about 300 lines and use JSDoc types.

| File | Exports (signatures) |
|---|---|
| `bin/thesis.mjs` | CLI: `check`, `run`, `status`, `receipts`, `verify`, `reconcile`, `probe`, `evidence`. Parses `process.argv` by hand. Exit codes: 0 ok, 2 budget exhausted, 3 config/auth error, 4 unresolved `indeterminate` purchase, 1 other |
| `src/config.mjs` | `loadEnv(dir): Record<string,string>` reads `apps/thesis/.env` itself (no dotenv); `config(): {apiKey, backend, node, relatedParty:string[], expectedPayer, globalCapUsd, mode}`. It never logs a value |
| `src/thesis.mjs` | `loadThesis(path): Thesis` throws `ThesisError` with a field path; `windowIndex(thesis, now): number` = `floor(now / (cadence_minutes*60000))` |
| `src/sources.mjs` | `DEFAULT_SOURCES`, `planFor(thesis, assumption, role:"primary"\|"verify"): Plan` → `{intent, params, route:{kind:"direct",minerId}\|{kind:"routed"}}` |
| `src/catalogue.mjs` | Free reads, cached in `.thesis/cache/` for 1 h, with a 30 s timeout for `/api/miners` (about 4 MB) and 15 s for the rest: `getIntent(id)` (`GET {node}/engine/v1/intents/{id}`), `minerPrice(id): number\|null` (`GET {node}/api/miners`, `min_price_usdc/1e6`), `signal(hash)` (`GET {node}/engine/v1/signal/{hash}`) |
| `src/payer.mjs` | `interface Payer { mode:"live"\|"FIXTURE"; ask(plan, {timeoutMs}): Promise<PayerResult> }`; `anjomanPayer(cfg)`, `fixturePayer(scenario)` |
| `src/ledger.mjs` | `openLedger(dir)`, `key(parts): string` (sha256 hex of the joined parts), `current(key)`, `append(record)` (appendFileSync then fsyncSync), `spent({thesisId?, runId?}): number`, `reserve(plan, priceUsd, caps): {ok, reason}`, `acquireLock(dir)` / `releaseLock(dir)` (`openSync(path,"wx")`; stale after 30 min) |
| `src/receipt.mjs` | `normalise(payerResult): Receipt`; `refusal(result): string\|null` (ported from Morse `minerRefusal`) |
| `src/rules.mjs` | `evaluate(assumption, thesis, receipt, now): Evaluation` → `{status, observed, reason}` |
| `src/verify.mjs` | `compare(primary: Evaluation & Receipt, second: Receipt, cfg): {verification, status, reason}` |
| `src/report.mjs` | `notification(thesis, findings, spend, mode): string` (returns `"NO_REPLY"` when there are no findings and `--openclaw` is set); `receiptsTable(records): string` |
| `src/run.mjs` | `runThesis(path, {live, openclaw, scenario, now}): Promise<{exitCode, text}>` |
| `test/*.test.mjs` | One file per module; `npm test` = `node --test apps/thesis/test/` |
| `fixtures/*.json` | Payer replies, each with top-level `"_fixture": "NOT TELEGRAPH EVIDENCE"` |
| `theses/aapl.example.json` | The example thesis (§6) |
| `openclaw/thesis/SKILL.md` | The OpenClaw skill (§11) |

**`anjomanPayer.ask(plan)`.** It sends `POST {backend}/engine/ask/{minerId}` for a direct plan, or
`POST {backend}/engine/ask` for a routed plan. Headers are `Authorization: Bearer <key>` and
`Content-Type: application/json`. The body is `{"intent", "params"}`; no `paymentMethod` field, so escrow
pays. `backend` defaults to `https://backend.telegraphprotocol.com`. The documented reply is
`{result: <node reply>, receipt: <payment>}`. The client timeout is 90 s. It returns
`{outcome, httpStatus, body, startedAt, endedAt}`, where `outcome` is set as follows:
- `"answered"` for a 200 response.
- `"refused_unpaid"` for 400, 404, 409, 429 or 503. The docs say these are answered before any payment and
  nothing is charged.
- `"indeterminate"` for 422, a predicted failure. Whether 422 comes before payment is unverified
  ([GAPS](GAPS.md) G5).
- `"auth"` for 401 or 403, which aborts the run with exit 3.
- `"indeterminate"` for any other status, a timeout, or a network error after the request was sent.

**`fixturePayer`.** It reads `fixtures/<scenario>/<intent>.<role>.json` and returns
`outcome:"answered"`. Its fixture signal hashes start with `FIXTURE-`, so they can never match
`^0x[0-9a-f]{64}$`.

## 5a. Overrides (these win over any other line in this file or PHASES.md)

- **State directory.** Wherever `.thesis/` is written, it means `stateDir()` in `config.mjs`:
  `THESIS_STATE_DIR` if set, else `path.join(process.env.LOCALAPPDATA ?? os.homedir(), "thesis-state")`. Always
  absolute, never cwd-relative, and outside OneDrive. The CLI, the owner and OpenClaw share one ledger. Tests
  and acceptance commands set `THESIS_STATE_DIR` to a fresh temp directory.
- **Related party** is built in: LiveCert (#6347, #6126) and `referenceforge-numeric` (#6170, labelled
  conservatively). The label reads `[RELATED PARTY]`, not "our miner".
- **Missing `result.asset`** on a market-cap answer → `unknown`.
- **`NO_REPLY`** is the whole output, with no banner.
- **Never fail open** (overrides §7 Contradiction). A second source never changes an adverse status: on disagreement the status stays, verification is `contradicted` and both values are in the reason. A change of verification state is itself a finding.
- **Verifier identity** (overrides §7 Contradiction). The reply's `miner_id` is not trusted: `confirmed` or `contradicted` needs the free signal record (`/engine/v1/signal/{hash}`) to be `verified`, match the hash and intent, and name the same miner (`signal.subnet_id`), whose id and `miner_slug` are neither the primary's nor related party; otherwise `unconfirmed`.
- **Identity.** For a direct ask `route.minerId` is the miner id; `relatedParty` is true if it or the reported `miner_id` is listed; a different reported id makes the answer `unknown` (`reply names a different miner`) and never independent verification.
- **Cost.** `fulfillment.payments` counts only if non-empty, all non-negative integers and summing above 0 (else ignored), and `cost_usd` only if finite and above 0; every cap counts `max(reported cost, reservedUsd)`, while receipts show the reported cost.

- **Local screen** (reverses "no frontend", at the owner's request). `thesis ui` (`src/ui.mjs`, static files in
  `ui/`) is a zero-dependency page on 127.0.0.1 that reads state and ledger. It can run and reset fixtures; it has
  no path to a live run or to spending. It refuses foreign `Host` and cross-origin writes, and never sends the key,
  parameters, errors or raw receipts. The reason shown is recomputed from the primary record with `rules.evaluate`.

## 6. Data formats

**Thesis file** (JSON; validated in `loadThesis`, and an unknown key is an error):
```json
{ "id": "aapl-compounder", "name": "Apple: quality compounder",
  "company": { "name": "Apple Inc.", "ticker": "AAPL", "cik": "0000320193" },
  "cadence_minutes": 360,
  "budget": { "per_run_usd": 0.60, "total_usd": 2.00 },
  "assumptions": [
    { "id": "price-floor", "text": "AAPL holds above $300", "type": "price_floor", "threshold_usd": 300, "warn_pct": 5 },
    { "id": "no-new-8k", "text": "No new 8-K since 2026-11-01", "type": "no_new_filing", "form": "8-K", "since": "2026-11-01" },
    { "id": "mcap-floor", "text": "Market cap stays above $4.5T", "type": "market_cap_floor", "threshold_usd": 4500000000000, "warn_pct": 5 } ],
  "sources": { "price_floor": { "minerId": "6228" } } }
```
Validation rules:
- `id` must match `^[a-z0-9-]{3,40}$`.
- `ticker` must match `^[A-Z.]{1,6}$`.
- `cik` must be 10 digits.
- `cadence_minutes` must be at least 60.
- Budgets must be greater than 0. `per_run_usd` must not exceed `total_usd`, and `total_usd` must not
  exceed `THESIS_GLOBAL_CAP_USD`.
- `since` must be an ISO date that is not in the future.
- `assumptions` must hold 1 to 6 entries with unique ids.

**Ledger** is `.thesis/<mode>/ledger.jsonl`. It is append-only, holds one line per state transition, and
the last line for a key is that key's current state:
```json
{ "v": 1, "key": "<sha256>", "mode": "live", "runId": "<iso>-<rand4>", "thesisId": "...", "assumptionId": "...",
  "role": "primary|verify", "intent": "...", "route": { "kind": "direct", "minerId": "6228" }, "params": { },
  "window": 123456, "status": "pending|settled|failed_unpaid|indeterminate|resolved_paid|resolved_unpaid",
  "reservedUsd": 0.01, "costUsd": 0.01, "costSource": "fulfillment|cost_usd|reserve",
  "servedBy": { "minerId": "6228", "minerName": "..." }, "relatedParty": false,
  "signalHash": "0x…", "receipt": { }, "resultShape": "intent|raw", "result": { }, "fieldStatus": { },
  "refusal": null, "httpStatus": 200, "error": null, "at": "<iso>" }
```
The idempotency key is `sha256(thesisId|assumptionId|role|intent|JSON(params sorted)|route|window)`. In
FIXTURE mode `|scenario` is appended. The ledger never stores the API key or request headers.

**Receipt** (`normalise`) has these fields: `{minerId, minerName, relatedParty, intent, resultShape,
result, fieldStatus, signalHash, costUsd, costSource, refusal, receiptRaw}`. `costUsd` is taken from the
first of these sources that exists:
1. the sum of `result.fulfillment.payments[].amount_uusdc / 1e6`;
2. the node's `cost_usd`;
3. `null`. In that case the ledger counts `reservedUsd` and sets `costSource: "reserve"`.

**State** is `.thesis/<mode>/state-<thesisId>.json`:
`{thesisId, updatedAt, assumptions: {<id>: {status, since, lastEvidenceKeys, observed}}}`.

**Finding** is emitted only on a status change, or on a new `contradicted`:
`{assumptionId, text, from, to, verification: "confirmed|unconfirmed|contradicted|n/a", reason, observed:
{value, unit, asOf}, evidence: [{key, minerId, minerName, signalHash, costUsd, relatedParty}]}`.

## 7. Rules (deterministic; `src/rules.mjs`)

*Where this section or §10 differs from §5a or the code (notably: a disagreeing second source no longer changes
a status), §5a and the code are current.*

Every assumption has one of four statuses: `holding`, `weakening`, `broken` or `unknown`. `unknown` always
carries a reason. Thesis never says `holding` without a usable answer from this window.

- **Usable answer.** The ledger status is `settled`, `refusal` is null, and the needed field is present.
  - When `resultShape` is `intent`, the field is present when `fieldStatus[field] === "ok"`.
  - When `resultShape` is `raw`, the field is read from these keys in order: `price_usd`, `price`,
    `current_price` (price) or `market_cap_usd` (market cap).

  Otherwise the status is `unknown`, with reason `no usable answer (<why>)`.
- **Entity guard.** If a raw result has a `symbol` or `ticker` field that differs from the thesis ticker
  (case-insensitive), the status is `unknown` with reason `answer is about <X>, not <TICKER>`.
- **`price_floor`.** The price `p` must be a number with `0 < p < 1e6`, otherwise the status is `unknown`.
  - `p < threshold` → `broken`.
  - `p < threshold × (1 + warn_pct/100)` → `weakening`.
  - Otherwise → `holding`.
- **`market_cap_floor`.** Uses the same bands on `market_cap_usd`. The entity guard requires `result.asset`
  to contain the company name or ticker, case-insensitive.
- **`no_new_filing`.**
  - Request: `entity = "CIK " + cik + " form " + form` and
    `period = "last " + clamp(ceil((now − since)/1 day), 1, 365) + " days"`.
  - Needed fields are `urls` (a list) and `filing_count` (a number).
  - A filing counts only if its URL in `result.urls` contains `/edgar/data/<Number(cik)>/`.
  - When `filings.length === urls.length`, `filings[i]` pairs with `urls[i]`. The filing date is taken from
    `/filed (\d{4}-\d{2}-\d{2})/`, and a date earlier than `since` drops the filing.
  - Counted filings ≥ 1 → `weakening`. The reason lists each date and URL; the filing is a flag for review,
    not proof the thesis is broken. If the set of counted URLs grows while the status stays `weakening`,
    that also emits a finding (`WEAKENING → WEAKENING (+n new filing)`).
  - No counted filings → `holding`, provided one of these holds:
    - `filing_count === 0`;
    - every CIK-matching filing is dated before `since`.
  - Filings returned but none matching the CIK → `unknown` with reason `wrong entity`.
  - Anything else → `unknown`.
  - The rule cannot tell a scheduled filing from an unscheduled one. Assumption text must not claim to.
- **Contradiction (`verify.compare`).** It runs only when the primary result is `weakening` or `broken` and
  the plan has a verifier.
  - The second answer is independent only if its `minerId` differs from the primary's and is not related
    party. If it is not independent, verification is `unconfirmed` and the primary status stands.
  - If the second answer is independent and its value differs from the primary's by at most 1 %,
    verification is `confirmed`.
  - If it differs by more than 1 %, verification is `contradicted`. The status becomes `unknown` with
    reason `sources disagree: $a (<miner>) vs $b (<miner>)`.
  - If the second answer is not usable, verification is `unconfirmed`.
  - For `no_new_filing` verification is always `n/a`, because the SEC URL is the primary source.
- A related-party answer can never be the only support for `holding`, `weakening` or `broken`. It yields
  `unknown`, with reason `only related-party evidence`.

## 8. Budget, idempotency and failure handling

- **Reserve before buying.**
  - A direct plan reserves `minerPrice(minerId)` from the catalogue. If the catalogue cannot be read or the
    miner is not active, Thesis refuses the purchase and the assumption becomes `unknown`. It never guesses
    a price.
  - A routed plan reserves **$0.26**. The docs say Anjoman sends routed asks with a 260000 μUSDC budget, of
    which only the answers used are billed.
- **Three caps, all checked before the pending line is written.** Each is checked as
  `spent + reserved ≤ cap`:
  - the run cap, `per_run_usd`;
  - the thesis cap, `total_usd`;
  - the global cap, `THESIS_GLOBAL_CAP_USD` (default 2.00).
  
  If a cap would be crossed by a **primary** purchase, no purchase is made, the run reports
  `budget exhausted` and exits 2. Unbought assumptions are `unknown`. If a cap would be crossed by a
  **verify** purchase, Thesis skips it, keeps the primary status, marks verification
  `unconfirmed (budget)` and exits 0.
- **`spent`** counts the following:
  - `settled` and `resolved_paid` records, at `costUsd` or else `reservedUsd`;
  - `pending` and `indeterminate` records, at `reservedUsd`;
  - `failed_unpaid` and `resolved_unpaid` records, at 0.
- **No double payment.**
  - A key already `settled` in this window is reused, with no new purchase.
  - A key that is `pending` or `indeterminate` blocks the run for that thesis. No purchase is made, the run
    exits 4, and the message names the key and how to reconcile it.
  - `failed_unpaid` may be retried once in the next run.
  - Thesis never retries inside a run.
- **Reconcile** is `thesis reconcile <key> --paid|--unpaid --note "<evidence>"`, run by the owner after
  checking `GET {backend}/agent/spend`. It appends a `resolved_*` line.
- **Lock.** `.thesis/<mode>/run.lock` stops overlapping cron runs. A second run exits 0 with `NO_REPLY` in
  `--openclaw` mode, and with "already running" otherwise.
- **Order.** Primary purchases are sequential, then verify purchases. Thesis makes at most one verify
  purchase per assumption per window, so it stays well under the documented limit of 30 requests a minute.

## 9. Security and privacy

- `apps/thesis/.env` (gitignored) holds `TELEGRAPH_API_KEY`. The CLI refuses `--live` if `.env` is tracked
  (`git ls-files --error-unmatch apps/thesis/.env` succeeds). It never prints, logs or stores the key.
  Errors are redacted with `/(?:anjoman|tgk)_[A-Za-z0-9_-]+/g → "[key]"`.
- Requests to the network are public: questions appear in the Daemon feed together with the paying wallet.
  Thesis sends only the ticker, CIK, form, period and asset name, never the thesis text or positions.
- Agents never touch a wallet, key or signature. The owner creates the key, deposits escrow and runs
  every `--live` command, including the first OpenClaw automation.
- Fixture output goes only to `.thesis/FIXTURE/`. Every fixture line and notification starts with
  `FIXTURE RUN — NOT TELEGRAPH EVIDENCE`. The `evidence` command refuses FIXTURE records.
- `.gitignore` (in `apps/thesis/`) lists `.env` and `.thesis/`.

## 10. Notification format (`report.notification`)

```
THESIS Apple: quality compounder — 1 change [Telegraph testnet, test USDC]
• AAPL holds above $300: HOLDING → WEAKENING (confirmed by 2 independent sources)
  $309.10 vs floor $300 (inside the 5% band). Sources: nightshift-stock #6228 sig 0x12ab…, routed → <miner> sig 0x34cd…
Spend: this run $0.02 · thesis $0.11 of $2.00 · receipts: thesis receipts theses/aapl.json
```
- A related-party source gets the suffix ` [RELATED PARTY: our miner]`.
- The first ever run reports every status as a baseline.
- With `--openclaw` and no findings, the output is exactly `NO_REPLY`.

## 11. OpenClaw integration (verified from docs.openclaw.ai on 2026-11-30; not installed here)

- **Install** (Windows PowerShell): `iwr -useb https://openclaw.ai/install.ps1 | iex`. It needs Node
  24.16+; this machine has Node 24.19. Source: docs.openclaw.ai/install.
- **Skill.** `openclaw/thesis/SKILL.md` has this frontmatter:

  ```yaml
  name: thesis
  description: <one line>
  version: 0.1.0
  metadata:
    openclaw:
      requires:
        bins: [node]
  ```

  The body tells the agent to run `node <repo>/apps/thesis/bin/thesis.mjs status|receipts|run …` and
  relay the output verbatim. The agent must never edit `.env`, pass `--live` unless the user asked for it
  in this conversation, or invent a status.
  - Install with `openclaw skills install ./apps/thesis/openclaw/thesis --as thesis`.
  - Source: docs.openclaw.ai/cli/skills and /clawhub/skill-format.
  - The skill does not declare `TELEGRAPH_API_KEY` in `requires.env`, because the CLI reads its own `.env`.
- **Continuous run.** The primary path is an agent-turn automation:
  `openclaw automations create --every 6h --name "thesis-aapl" --message "<prompt>" --announce --channel telegram --to "<chat id>"`.
  The fallback has no model cost: the same job with `--command-argv '["node","<abs>\\apps\\thesis\\bin\\thesis.mjs","run","<abs>\\apps\\thesis\\theses\\aapl.json","--live","--openclaw"]'`
  in place of `--message`.
  - A command payload delivers stdout, and an output of `NO_REPLY` posts nothing.
  - A non-zero exit records an error and can trigger failure alerts.
  - On Windows, `--command` uses `cmd.exe`, so use `--command-argv`.
  - Source: docs.openclaw.ai/automation/cron-jobs/payloads, /delivery and /schedules.
- MCP server and Hermes are not built ([GAPS](GAPS.md) G9).

## 12. Verified external facts

| Fact | Source | Checked |
|---|---|---|
| Canonical ask `{intent, params}`; 400/429/503 are answered before payment; reply fields `result_shape`, `field_status`, `cost_usd`, `signal_hash`, `fulfillment.payments` | anjoman.ai/docs/using/engine-ask (updated 2026-11-17) | 2026-11-30 |
| API key endpoints `/engine/ask`, `/engine/ask/{minerId}`, `/agent/spend`, `/engine/escrow/balance`; escrow is the default payer; routed asks carry a 0.26 budget; 30 requests/min per key | anjoman.ai/docs/using/api-keys (updated 2026-11-23) | 2026-11-30 |
| Params: STOCK_PRICE `{ticker}`, REG_FILING `{entity, period}`, FINANCIAL_DATA `{asset}`; all `ready`, lifecycle `active` | `GET devnode…/engine/v1/intents/{ID}` | 2026-11-30 18:40 UTC |
| #914003, #731003 and #774921 are active, `min_price_usdc` 10000 | `GET devnode…/api/miners` | 2026-11-30 |
| #731003 returns Apple 8-Ks with `sec.gov/Archives/edgar/data/320193/` URLs for `entity "CIK 0000320193 form 8-K"` | off-Telegraph probe of its own `base_url` (not evidence) | 2026-11-30 18:53 UTC |
| Signal record has `signal.wallet_address`, `miner_slug`, `intent_id`, `verification.verified` | `GET devnode…/engine/v1/signal/0x863c…0673` | 2026-11-30 |
| Rank-1 routed answers for company filing and news queries were wrong-entity or empty | `GET devnode…/daemon/api/questions` (3,000 rows, 2026-11-29 to 30) | 2026-11-30 |

**Reuse disclosure.** `refusal()` and the related-party ordering idea are ported from our Season I app
Morse (`telegraph-morse`, commit `e1ddd75`, `src/core/receipt.ts` and `telegraph.ts`). Everything else is
new in Season II.

**Signal binding (live only).** "confirmed" also requires a 32-byte hex signal hash, not already on another
purchase, whose record names `THESIS_EXPECTED_PAYER` and was created no more than 5 minutes before the
purchase. Anything else reads "unconfirmed" and the primary status stands.
