# Thesis — gaps and risks

Ordered by how badly each could sink the entry. Each item has a state: OPEN, CLOSED (with evidence) or
KILLED. Written 2026-11-30 about 19:10 UTC. Nothing below has been run as a paid call.

### G1 · No paid V2 call by this team has ever succeeded — OPEN, entry-killing

Morse's V2 port was never deployed, and its wallet was unfunded (Morse GAPS G39). The API-key path
(`/engine/ask/{minerId}` with escrow) is read from the docs only. These are all unverified:
- that the key path accepts `{intent, params}`;
- what the reply looks like;
- that `cost_usd`, `signal_hash` and `receipt` are present;
- the real price.

Every parser and fixture is a guess until O-3 writes `.thesis/live/probe-*.json`.
**Close by:** owner step O-3. **If it fails:** Phase 9 (x402), which costs about 90 min and needs the
owner's hot-key decision.

### G2 · Escrow-paid calls may have no per-call transaction hash — OPEN, medium

The rules page allows "available transaction or accounting evidence" and says "for batched accounting, provide
the records supported by the network" (read 2026-11-30).

RULES §05 asks for "transaction evidence". Escrow charges at the next ledger root. The receipt is
`fulfillment.payments[].receipt_hash` and the signal record, not an on-chain transfer per call. Evidence
that does exist:
- the escrow deposit transaction (owner, O-2);
- the signal records, through `GET /engine/v1/signal/{hash}`;
- `GET /agent/spend`.

Whether judges accept this is unknown. **Mitigation:** the demo shows the deposit transaction on Sepolia
Etherscan plus signal records. If the probe reply carries any transaction hash, show it.

### G3 · Which wallet a key-paid signal names — OPEN, high (identity rule)

`signal.wallet_address` might be the owner's wallet `0xdAd2…A39e`, an Anjoman-managed address, or empty.
If it is not the owner's wallet, the submission must say plainly that the purchase was made through the
owner's Anjoman account, funded from `0xdAd2…`. `thesis verify` flags any mismatch.
**Close by:** running `verify` on the O-3 hash.

### G4 · Routed asks and the reserved $0.26 — OPEN, medium

The docs say Anjoman sends routed asks with a 260000 μUSDC budget and bills only the answers it uses. Two
things are unverified:
- whether the escrow hold limits other calls while it is held;
- whether a routed reply's `fulfillment.payments` sums to the actual charge.

Thesis reserves $0.26 per verify purchase, so the example run cap is $0.60. A lower cap refuses the
verify purchase and yields `unconfirmed`, which is honest but weaker. Escrow holds about $1 (O-2) and is
the outer cap. If the probe shows routed asks cost $0.01, lower the reserve only with that evidence.

### G5 · The chosen miners are one healthy reply away from failure — OPEN, medium

- #914003 (price) and #731003 (filings) were each seen answering correctly once. #731003's answer came from
  an off-Telegraph probe of its own `base_url`.
- #731003 answered `SEC EDGAR could not be read` to a company-name query in the same minute, so it can fail
  intermittently. Thesis must show `unknown` rather than `holding`; the rules already require that.
- #774921's answer to FINANCIAL_DATA for a ticker was seen only for Apple.
- HTTP 422 ("predicted to fail") is treated as `indeterminate`, because the docs do not say whether it
  comes before payment. That blocks the thesis until `reconcile`.
- Ranks change every epoch, so the routed verifier can land on a junk miner. That makes the result
  `unconfirmed`, never a false confirmation.

### G6 · The commercial case is thinner than the pitch — OPEN, medium (25 points)

Buyable evidence for listed equities is limited to price, market cap and SEC filing events. There are no
revenue, margin or guidance figures: FINANCIAL_DATA returned market cap when asked for revenue. News and
fact-check miners returned nothing usable for company queries in the 2026-11-29 to 30 feed. The product
is honestly "a thesis tripwire with receipts", not an analyst. Say that in the README, not "AI analyst".

### G7 · OpenClaw untested here — OPEN, medium

OpenClaw is not installed on this machine. These are unverified:
- whether `automations create` takes `--every 6h` alongside the positional-schedule form the docs also
  show;
- whether the agent-turn job relays `NO_REPLY` faithfully;
- the exec-approval flow on a Windows gateway;
- `openclaw skills install ./path --as name` on Windows paths.

Also unverified: whether `--command-argv '["node",…]'` keeps its inner quotes when PowerShell calls an
`openclaw.cmd` shim. If it does not, use the escaped form `'[\"node\",…]'`. Check each with
`openclaw automations create --help` before recording. The command payload is the fallback
that needs no model. "Agent inside OpenClaw" with a command-only job may score lower than an agent-turn
job.

### G8 · Related-party completeness — OPEN, owner decision

The default list is now `4433,1900999000` (labelling both is the safe side). The three primary miners
(914003, 731003, 774921) have wallets and hosts different from those two (`/api/miners`, 2026-11-30); that shows
no visible link, not proof of none. Originally the list was `4433` (LiveCert). Miner `referenceforge-numeric` #1900999000 serves all of these candidate intents. **The owner must decide**
whether it belongs on `THESIS_RELATED_PARTY_MINERS`. An undisclosed related party is disqualifying
(RULES §10).

### G9 · Not built — KILLED for this deadline

- MCP server.
- Hermes support. A shared MCP server would be needed, and it was out of budget.
- `NEWS_SEARCH_GENERAL`, `FACT_CHECK_GENERAL`, `SENTIMENT_ANALYSIS_GENERAL` and `RESEARCH_QUERY_GENERAL`.
- A hosted frontend. (A local screen was added later at the owner's request, see ARCHITECTURE §5a and G23.)

### G10 · Adoption (10 points) is zero by construction — OPEN, low leverage

No outside user exists before the deadline, and none can be manufactured (RULES §10). The owner's own runs
are internal testing and must be labelled so.

### G11 · Facts that drift

- Intent params, miner ids and prices were read 2026-11-30 at about 18:40 UTC.
- The docs pages were updated 2026-11-17 (engine-ask) and 2026-11-23 (api-keys).
- `thesis check` re-reads them before every live run.
- The RULES.md "Must have" list was read by the owner at about 18:45 UTC, not re-read here.

## Added while building offline (2026-11-30 about 19:30 UTC)

### G12 · Reply fields are guessed — OPEN, entry-killing until the probe

`src/receipt.mjs` is the only module that reads an ask reply. It assumes `{result:{miner_id, miner_name,
result_shape, field_status, result, cost_usd, signal_hash, fulfillment}, receipt}`. The fixtures copy that
guess (`_shape: "from docs"`), so passing tests say nothing about a live reply. **Close by:** compare the
probe file under `%LOCALAPPDATA%\thesis-state\live\` with `receipt.mjs` before the first `run --live`.
Field names the rules need: `price_usd`, `market_cap_usd`, `asset`, `urls`, `filing_count`, `filings`.

### G13 · Market cap needs `result.asset` — OPEN, high

§5a makes a market-cap answer without `asset` UNKNOWN. Whether #774921 returns that field is unverified. If it
does not, `mcap-floor` is UNKNOWN on every live run. **Close by:** the third reply in the probe file.

### G14 · Counting the reserve exhausts the caps early — OPEN, medium

A routed verify counts $0.26 even if billed less. While a price or market-cap assumption stays WEAKENING or
BROKEN, every new window buys that verify again: about $0.55 counted per window with both adverse, so the
$2.00 caps allow about three such windows. Both theses share the $2.00 global cap, and the ledger never
resets. **Close by:** owner decision (raise the cap, or edit thresholds), after seeing real routed prices.

### G15 · Probe replies are outside the ledger — OPEN, low

The three probe purchases are not counted against the caps and are not in `evidence`. Their proof is the
probe file and the signal records.

### G16 · `morning.ps1` past its first refusal is untested — OPEN, medium

Only the missing-`.env` path was run; the rest was parsed, not executed.

### G17 · A settled purchase keeps parsed fields only — OPEN, high

The ledger stores what `receipt.mjs` read, not the raw reply. Re-shaping the parser does not repair purchases
already made in the current window; they are reused until the next window. `probe --live` therefore exits
non-zero when the rules cannot read a reply, and `morning.ps1` stops there.

### G18 · Fixture rehearsals use up the fixture caps — OPEN, low

Fixture runs count against the fixture ledger's caps (a routed verify counts $0.26) and that ledger never
resets. Repeated rehearsals end in `budget exhausted` until `%LOCALAPPDATA%\thesis-state\FIXTURE` is deleted.

### G19 · Deviations from the spec

- The notification's spend line reads `Counted against caps`, not `Spend`; statuses are upper case.
- Related-party label is `[RELATED PARTY]` (ARCHITECTURE §5a), not `[RELATED PARTY: our miner]`.
- Modules beyond §5: `money`, `check`, `purchase`, `commands`, `evidence`, `probe`. `Plan` carries `role`.
- Fixture mode reads no catalogue and uses a nominal $0.01 price; a fifth scenario, `relatedverify`.
- A cap refusal on one primary purchase still tries the later ones.
- The probe reads `effectiveBalance` itself; every ask-reply field is read in `receipt.mjs`.
- Stricter than written: the entity guard applies to both result shapes, the ticker must match as a whole
  word, filing URLs must be on sec.gov, a relative or OneDrive state directory is refused, and signal
  records are not cached.

### G20 · Verifier identity rests on one record shape — OPEN, medium

`confirmed` and `contradicted` need `signal.subnet_id`, `signal.miner_slug`, `signal.intent_id`,
`signal.signal_hash` and `verification.verified`. These were read from one `direct_result` record
(`0x863c…0673`, 2026-11-30). Unverified: that a routed answer gets the same record, that `subnet_id` equals
the reply's `miner_id`, and that the record exists and is verified as soon as the reply arrives. If not, the
finding is `unconfirmed`, and a later run in the same window may report the change to `confirmed`. The record
proves who served the signal; the compared value still comes from the reply, not from the record's payload.
`probe --live` does not test a routed answer.

### G21 · "confirmed" depends on which wallet a key-paid signal names — OPEN

Signal records carry `wallet_address` and `created_at` (read 2026-12-01 ~07:45 UTC). If a purchase made with an
API key names a wallet other than `THESIS_EXPECTED_PAYER`, nothing reads "confirmed" until the owner sets that
value from the probe's own signal record.

### G22 · Sound files had an unknown licence — CLOSED 2026-12-04 by removal

The three sound files (`click`, `popup`, `payment`) had no known source or licence. They and the Sounds setting were
removed before this repository was published; the app is silent. Older notes below that mention sounds describe the
build before the removal.

### G23 · Local screen limits — OPEN, low

- Checked in the desktop app's browser pane at 1280 px and 390 px, with fixtures and made-up records in a scratch
  state directory. Not checked against a real live ledger, in Firefox or Safari, or with a screen reader.
- Sound playback was checked by intercepting `play()`; nobody has listened to it.
- The status reason is recomputed from the primary record; for a contradicted finding it does not repeat the
  second value (the notification does).
- Live notifications are not stored, and demo ones are lost when the server stops.
- Anything running on this machine can call the screen's API, including the demo reset.

### G22 · The API-key payment backend was down on 2026-12-01 — OPEN, entry-killing

Every route on https://backend.telegraphprotocol.com (/, /engine/escrow/balance, /agent/spend, /engine/ask/914003) answered Cloudflare 502 from 07:58 to 08:01 UTC, over IPv4 and IPv6 and in a browser. The devnode answered: POST /engine/v1/ask/914003 returned 402 with x402 (Base Sepolia, Solana devnet) and escrow (Ethereum Sepolia, EIP-191) options. Both need a wallet signature per request, so a private key in the app (PHASES Phase 9). Not known: when the backend failed or will return. LiveCert wallet then held about 1.22 Sepolia ETH and 71.28 test USDC.

Update: recovered. /agent/spend, /engine/escrow/balance and /engine/ask answered 401 without a key at 08:35 UTC on 2026-12-01 (expected for no key). The outage is CLOSED; wallet-signed payment (Phase 9) is not needed unless it returns. A paid call is still unproven (G1).

### G23 · The thesis-h2 API key was pasted into the Claude chat on 2026-12-01 — OPEN, owner action

It sits in the session transcript. The agent wrote it to no file and did not use it. The key can spend the escrow balance (testnet USDC). Rotate it at anjoman.ai/dashboard/api-keys; not yet confirmed. The same value showed the redaction pattern missed keys containing _ or -; fixed the same day.

## 2026-12-01 08:39 UTC: first paid probe (testnet) — closes G1, G3, G12-G13 for the three direct asks

`probe --live`, run by the owner. Escrow effective balance before: 1.49 test USDC. Each ask: HTTP 200, cost 0.01,
`result_shape` intent, and an escrow receipt (`rail: escrow`, `settlement: epoch`, epoch 93).

| Miner | Intent | Signal hash | Receipt hash |
|---|---|---|---|
| 914003 | STOCK_PRICE_US_EQUITY | 0xcab0ce773835dc0b035200a088e4e0c4a0975e05219da8cbca1afb730050058d | 0x4bc682441149734fd60815ce7afe73c23ab47981a3631b04c2997a570496b127 |
| 731003 | REGULATORY_FILING_MONITOR_GENERAL | 0x0019d5bf5ea4e7ab056a42c1031cbce04aab5a7a5bda352c3fdba5fcfcc8de3d | 0x47789dd8d38e2953bf7e282c7b8f1e1e6ff2a362045d5b7354cdbf8d96c1ce59 |
| 774921 | FINANCIAL_DATA_GENERAL | 0x637737f4932756b632cd15352343dd068bc88b3ded7af7069803e7a49d31ea77 | 0xd962cdcd3d59b590f1f736019acb20c9dc0e7aae89abc0c06ffa6d036694965a |

- All three signal records read `verification.verified true` (`thesis verify`, same day).
- The payer named is `0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9`, not the LiveCert wallet. On chain, the LiveCert
  wallet `0xdAd2...A39e` called `depositUSDCFor` 5 test USDC at 08:40:24 UTC (Ethereum Sepolia tx
  `0xaed4523dca9572d6ec6e386dd7214ce9b2df36ac880be5637000493ca7cf698f`) and that account's ledger shows 6.5 deposited.
  Inference: it is the Anjoman account's own wallet. The owner has not confirmed the sign-in email. The submission
  must name both addresses.
- `THESIS_EXPECTED_PAYER` must be the `0xa27b` address, or no second source ever reads "confirmed" (G21).
- G2: per-call evidence is the receipt hash and signal record; there is no per-call chain transaction.
- Not yet proven: a routed (verify) ask, a live `run`, the screen on real records.

## 2026-12-01 08:47 to 08:58 UTC: live runs, run by the agent on the owner's instruction (testnet)

- Instruction (owner, in chat): do the live run and finish the project without asking. This replaces the
  "agents never run --live" rule in PHASES.md for this app's testnet runs within its caps.
- Identity: the escrow was funded from `0xdAd2...A39e` (on chain) and the account reports testnet usage. The
  sign-in email could not be read with an API key and is **not verified** (root AGENTS.md asks for it).
- Apple run: 3 settled, verified signal records. Screen picked up each and played the sound (play() observed,
  not listened to).
- OpenClaw 2026.11.13 (npm, isolated folder in %LOCALAPPDATA%\thesis-openclaw, install scripts off): skill
  "Ready"; one command-payload automation run, `ok`; job removed, gateway stopped. Closes G7 in part: no agent
  turn, no channel, no second firing. OpenClaw warns Node 24.19.0 is below its security patch level.
- Microsoft run: routed verify to #40008 `stock-cnbc-aapl` returned MSFT data; signal record bound; "confirmed".
  Closes G20. Reserve 0.26, reported cost 0.01.
- 13 settled purchases in all, 0.13 test USDC; no related-party miner served one.
- Still open: second scheduled firing; a contradiction live; the screen in Firefox or Safari; sound licences;
  key rotation after the chat paste (G23).

## 2026-12-01 13:01 UTC: hosted copy live

The first hosted copy (old design, removed 2026-12-04) — static, on Vercel. Checked: pages,
data and sounds return 200 without sign-in; `/.env.local` returns 404; live and demo views render with no console
errors. It is a snapshot: it does not update and cannot buy. The three sound files are now public; their licence
is still unknown.

## 2026-12-01 ~17:50 UTC: screen redesigned at the owner's request

Demo mode removed from the screen (the CLI fixtures remain, and are the offline and failure-case path); earlier
lines about demo buttons or reset are history. The server is now read-only. Transactions view shows the deposit,
each receipt hash and the epoch 93 batch; a batch is network-wide and the app holds no inclusion proof. A small
"Testnet" label stays in place of the removed banner. Sounds still not listened to.

## 2026-12-01 ~19:35 UTC: wallet-paying hosted page (branch thesis-app)

The hosted page now lets a visitor pay with their own wallet through a relay (relay/ask.mjs, relay/ledger.mjs).
- **Checked:** unit tests for the sign check, payment envelope, call data, relay allowlist and the run logic,
  with a stub node and a stub wallet; the page in a browser at 1920x1080, 1366x768 and 390x844 with a stub
  `window.ethereum` and a stub relay. Two unpaid POSTs to the live node returned the escrow offer used as the
  test vector (direct and routed, $0.01, Sepolia).
- **Not checked:** a paid call from a real wallet; the exact nonce format and personal_sign encoding (hex of the
  message bytes, as MetaMask expects) against the node; Vercel serving `site/api/*.mjs` and `site/lib/*.mjs`
  (JavaScript type under nosniff) and `maxDuration`; the deposit, mint and approve transactions on Sepolia.
- **Company list:** sec.gov refused a script with User-Agent `thesis-build` (HTTP 403, rate-threshold page) twice.
  `ui/companies.json` holds only three pairs confirmed in this repo (AAPL, MSFT, TSLA). Any other ticker can be
  watched for price and market value only; filings need a CIK. Fix: save the SEC file from a browser and run
  `hosted/companies.mjs`.
- **Beyond the brief:** `/api/ledger?signal=0x...` forwards the node's public signal record, because the second
  opinion rules need it; without it every second opinion would read "unconfirmed".
- The build no longer reads `apps/thesis/.env` (it passes an empty config folder).

## 2026-12-01 ~23:55 UTC: app shell (branch thesis-app)

The hosted page is now an app shell: left menu, wallet menu at the top right, New check / My checks / Transactions /
Examples, Settings, and automatic checks only from the FAQ (a dialog). Payment, signing and relay code are unchanged.
- **Checked:** unit tests (215 pass, incl. `test/checks.test.mjs` and `test/shell.test.mjs`); `hosted/build.mjs`; the
  built site in the browser pane at 1366x768, 1536x864, 1920x950 (page `scrollHeight` equals `innerHeight` on all four
  views; only the Transactions and Examples tables scroll, inside their panels) and 390x844 (no horizontal overflow, no target under
  44 px), with a stub `window.ethereum` and a stub relay that never pays; a check through the stub saves to My checks and
  Recent; Esc closes the wallet menu, FAQ, How it works, Settings, the automatic-checks dialog and the mobile menu.
- **Not checked:** a real wallet in a real browser; the automatic-checks dialog with a funded spending wallet; Safari
  and Firefox; a real phone. A check whose purchases all fail is saved as a check with unknown cards and cost 0.
- **Changed storage:** one list per wallet, `thesis-checks:<address>` (up to 100 checks). The earlier per-company
  `thesis-last:*` key is no longer read; "Clear my data" removes it, the checks and `thesis-buys:*`, and leaves the
  spending wallet's key alone.
- **Company list source:** stated by the owner as the S&P 500 table on Wikipedia (CC BY-SA 4.0), with ticker and CIK
  checked on nine companies and ExxonMobil on sec.gov. Not re-checked here. Open question: the file lists XOM under
  CIK 0002115436; confirm that this is the number that was checked on sec.gov, because filing alerts depend on it.
- `src/ui.mjs` gained two lines (the new `shell.js` and `checks.js` are served); no behaviour changed.
- The local read-only screen (`thesis ui`) was only simulated, by setting `data-mode="readonly"` in the browser; it
  was not run against the live state folder.
- "+ New check" leaves the form alone while automatic checks are on, because each run re-checks the form.
- The old hands-free FAQ item was merged into "Can it check automatically?". `SUBMISSION.md`'s demo script was
  reworded for the new menu.


## 2026-12-07 ~18:30 UTC: miner numbers changed under us; fixed

Between Dec 1 and Dec 7 the node began identifying miners by registration number. The three numbers Thesis asked
(914003, 731003, 774921) left the catalogue, so `check` failed and a live run bought nothing. The related-party
list still named 4433, which now belongs to another team, and missed LiveCert's #6347: a routed second opinion
from our own miner would have counted as independent. No recorded purchase was affected.

- **Fixed:** numbers are 6228, 5283 and 6220; a purchase is refused before any signature unless the node still
  lists that number under the expected name and active; LiveCert is listed by number and name; a setting can add
  to the list, never remove from it.
- **Checked, free:** 219 tests; `thesis check` against the live catalogue; unpaid quotes (HTTP 402) for all three
  numbers; one off-Telegraph request to each miner returned a current answer (not purchase evidence).
- **OPEN:** no paid call since the change. That a reply to #6228 names #6228 (or the earlier number, also
  accepted) is inferred from signal records of other callers.
- **OPEN:** another renumbering would stop purchases (safely, nothing signed) until the numbers are updated.

### MCP server built (2026-12-07), replacing the "not built" line in G9

- **Checked:** unit tests; the official TypeScript SDK client over stdio listed the five tools, planned a Nvidia
  check against the live catalogue, ran a rehearsal, read a real signal record and was refused a purchase.
- **OPEN:** no paid `thesis_check` through MCP; not tried inside OpenClaw, Hermes or Claude Desktop.
- **Limit:** only the S&P 500 list; initialization-based protocol revisions only.

## 2026-12-07 ~18:35 UTC: first paid run since the renumbering (testnet), command line

`run aapl.openclaw.json --live`: AAPL $347.79 HOLDING, two 8-K filings WEAKENING, market value $5.056T HOLDING.
Three settled purchases of $0.01 to #6228, #5283 and #6220; each reply named the number asked; all three signal
records read `verified true`, paid by `0xa27b…e3b9`. Closes the "no paid call since the change" item above for the
API-key route.

## 2026-12-07 evening: web form changed

- Per cent rules ("drops by 10%"), an optional "why I own it", filing alerts from today by default, saved reasons per
  company, setup steps with a faucet link, and automatic checks offered beside the results.
- **Checked:** unit tests; in a browser at 1366x768 and 375x812 with a stub wallet and stub answers.
- **OPEN:** still no purchase signed by a real browser wallet; automatic checks never run with a funded spending
  wallet; no real phone, Safari or Firefox.
- **Limit:** the starting point of a per cent rule lives in this browser, per wallet. Clearing data resets it.
- **Limit:** per cent rules exist only on the web page, not in thesis files, the command line or MCP.

## 2026-12-08 01:46 UTC: unattended scheduled run; one UNKNOWN from the market value miner

- A one-shot OpenClaw job fired on its own schedule and bought three answers ([evidence/openclaw](evidence/openclaw/README.md)).
  Closes "no unattended firing observed" for one firing; a repeating schedule has still not been watched.
- #6220 returned `market_cap_usd: null` ("price source rate limit cooldown", the miner's own words on a free request
  just after). Thesis reported UNKNOWN, as designed.
- **OPEN:** each question has one first-choice miner. When it cannot answer, the status is UNKNOWN and no other miner
  is asked. A fallback would cost another purchase and was not built.

## 2026-12-08 ~06:00 UTC: first check paid from a real browser wallet, and what it broke

Run by the owner on the web page (Alphabet, 05:46 UTC). Payment from a browser wallet works: price and filing answers
were bought. This closes "no purchase signed by a real browser wallet".

- **Fixed:** a filing answer of zero filings read as UNKNOWN, because an empty list of links arrives as missing. It now
  reads HOLDING when the answer names the CIK asked about. The page asks for at least 90 days and lists recent 8-Ks
  with dates and links.
- **Fixed:** automatic checks took several steps and ran first after 6 hours. Now one button (two wallet confirmations),
  a check at once, and "Check now" uses the same balance without pop-ups.
- **Checked:** unit tests; a browser run with a stub wallet and stub answers; the node refused an empty throwaway key
  signed the page's way for lack of balance, not for its signature.
- **OPEN:** automatic checks have still not run with real funds.
- **OPEN:** the market value miner failed for Alphabet (HTTP 404 from its own source), shown as UNKNOWN.
- **Not added:** company news. Three off-network tries returned a 2011 article, nothing, and share-trade filler.
- **Limit:** "why I own it" is a note shown back to you. Nothing checks it.

## 2026-12-08 ~07:00 UTC: checking the reason itself

- **Added:** the six SEC-report checks (relay/facts.mjs). Run live for Alphabet and Tesla; locally for Apple, Intel,
  Nike and Microsoft. Seven unit tests.
- **Why not bought on Telegraph:** four paid test asks about Apple's revenue. VeriReceipt answered with no figure; one
  fact check said Unverified; the routed fact check said False using fiscal 2023 figures; the routed financial-data ask
  was refused unpaid (price above balance). Three answered, $0.03 test USDC.
- **Limit:** fixed thresholds, one period against a year earlier. A one-off item can read as BROKEN. Banks, insurers
  and foreign filers may show UNKNOWN. No products, management, competition, news or sentiment.
- **Limit:** the sentence is matched on a few words only; it is not understood.
- **Limit:** the free check is not part of scheduled runs and raises no notification.
- **Removed from the web form:** the market value alert. Market value is price times share count, so it repeated the
  price alert. The command line and MCP still accept it.

- **OPEN:** paying from a browser wallet was not re-run after the 07:00 UTC form change. Answers to the test asks:
  evidence/fundamentals-probe-2026-12-08/answers.json.

## 2026-12-08: audit of written assumptions (src/audit.mjs)

- **Proven:** two live command-line audits on testnet (Tesla, Apple) reached verdicts; Tesla "debt stays low" BROKEN
  from the company's report and three more pieces. The web flow ran end to end with a stand-in wallet and node.
- **Fixed after them:** an unrelated assumption was marked BROKEN from 2014 and 2023 articles; the research question
  asked only for contrary evidence; one HTTP 502 ended a whole audit.
- **OPEN:** those three fixes have unit tests but no live run: backend.telegraphprotocol.com answered 502 afterwards.
- **OPEN:** no audit has been paid from a real browser wallet or run on a schedule with real money.
- **OPEN:** the judge is a small test (3 assumptions, 10 lines, twice). One model counted unrelated bad news.
- **OPEN:** fact check answered "Unverified" in every audit, and once judged on 2023 figures, so it rarely counts.
- **OPEN:** news answers give a site name and date, not a link. Research links are to the answer's sources, not the
  sentence.
- **Safety change:** a lost reply for an audit step no longer blocks later runs. It is counted, never re-bought in its
  window, and three in a row stop the run.
- **Cost:** about $0.08 to $0.28 per audit; the $2.00 cap per thesis allows roughly 7 to 25 audits.
- **Security:** an API key the owner pasted into a chat on 1 Dec was printed again into an assistant session on 8 Dec
  while reading that chat. Rotate it. No key is in this repository.

Later the same day, replacing parts of the block above:
- Second judge changed from miner 6274 (9 of 15, one reversed) to 6183 (14 of 15, none reversed). Judge 1 is 6121,
  which also supplies the research answers, so on those it judges its own wording; research can never break.
- A company figure breaks an assumption only on a move of 5% or more. News must name the company.
- A verdict with a judge's part unanswered no longer replaces a full one or raises an alert.
- At most two purchases in flight; HTTP 429, which charges nothing, is waited out and asked again.
- Sentiment is shown and never changes a verdict. Fact check answered "Unverified" each time, so it has not counted.
- Test spend on 8 Dec was about $2.50 test USDC across fresh state folders, past the app's own $2.00 overall cap.

## Price-move emails (src/pulse.mjs, .github/workflows/price-alerts.yml)

- **Proven:** 262 tests; real prices from miner 6228 change within minutes during market hours; the command printed a
  real alert text with a forced threshold.
- **OPEN:** no email has been delivered: it needs the owner's Resend key. No scheduled run has bought a price.
- **Limit:** one price source. GitHub can delay or drop scheduled runs, so a move can be reported late or missed.
  Scheduled workflows in a public repository are disabled after 60 days without activity.
- **Limit:** for the repository owner only; page visitors cannot sign up.

Later on 8 Dec, replacing the owner-only version above: visitors sign up on the website (relay/alerts.mjs).
- **Proven:** sign-up, confirm, stop in tests and in a browser with a stand-in mail service; the live functions answer.
- **OPEN:** no storage or mail account is set on the live site yet, so no real mail has been sent to anyone.
- **OPEN:** Google may refuse sign-ins from a server; the sender's address is visible to every subscriber.
- **Limit:** an open form can make the sender mail a stranger one confirmation a day per company, up to the cap of 50.

## Email alerts for any company (2026-12-09, branch `alerts-any-company`)

- **Checked:** unit tests, and the form, confirm link, stop link and closed state on a local copy with no real mail.
- **Not proven:** real mail delivery; a price bought for any ticker added this way (only AAPL, TSLA and NVDA before).
- **Known limit:** 10 companies are watched in all, so two addresses with five each, junk tickers included, close the
  list to every other company until they stop. The limit is what caps the operator's spend.
- **Result emails for automatic checks:** run end to end on the local copy with a hand-given result, not from a paid
  automatic run. They go only while the page that runs the checks stays open.
