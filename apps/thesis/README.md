# Thesis

A tripwire for an investment thesis, with receipts. You write down why you hold a US-listed stock as a few
checkable assumptions. Thesis buys evidence for each one through Telegraph, applies fixed rules, and tells
you only when a status changes. It is not an analyst and uses no language model.

**Network: Telegraph testnet (devnode), test USDC on Ethereum Sepolia.**

**Live page:** https://thesis-tripwire-next.vercel.app (a snapshot of real testnet purchases).

**State of this build (2026-12-07):** run live on testnet for Apple and Microsoft, including one routed second
source (Dec 1), and once as a scheduled job inside OpenClaw. Apple was run again on Dec 7 after the node renumbered
miners: three purchases, three verified signal records. Records: [evidence/](evidence/). What is unproven:
[GAPS.md](GAPS.md).

**What you tell it on the web page:** the company; optionally why you own it (never leaves your browser); a fall in
price or market value that should worry you, in per cent from your first check or as a dollar level; and whether new
8-K filings matter. A per cent rule's first check records the starting point and can only come out HOLDING or UNKNOWN.

**Check why you own it (free, no wallet).** Say your reason ("sales keep growing and debt stays low"). Thesis compares
the company's latest 10-K or 10-Q with a year earlier and shows the evidence against it, with a link to the filing,
plus anything else going the wrong way. Six checks: sales, profit, profit per sale, cash from the business, long-term
debt and share count. These figures come straight from the SEC's public data, **not through Telegraph**, and carry no
Telegraph receipt: the miners tried for company figures on 8 Dec returned none, or judged on years-old ones. Agents
get the same through the MCP tool `thesis_reasons`.

## Five questions

- **Who is it for, and how often?** A portfolio manager, analyst or concentrated private investor who holds
  a position on stated reasons. A thesis runs every 6 hours by default.
- **What does it improve?** A thesis decays quietly: a price breaks a level, a company files an 8-K, the
  market cap slips. Checking by hand gets skipped on busy days.
- **What does it do today?** Three assumption types: `price_floor`, `market_cap_floor` and `no_new_filing`.
  Each is HOLDING, WEAKENING, BROKEN or UNKNOWN. An adverse price or market-cap finding is checked with
  one routed (ranked) second source: within 1 % it is confirmed, further apart it is labelled contradicted.
  The second source never downgrades the finding. It counts only if the node's signal record is verified
  and names a different, unrelated miner; otherwise the finding is unconfirmed. It records every purchase, enforces spending caps, never
  buys the same thing twice in a window, and exports the records.
- **Why adopt it?** Every finding names the purchase behind it. A missing or doubtful answer is UNKNOWN,
  never fine. The command line uses your own Anjoman account and balance; the hosted page uses your own
  wallet on Ethereum Sepolia and never sees a key.
- **How do you try it?** See the quick start. It needs Node 24 and no packages, key or money.

## Quick start (fixtures, free, offline)

From the repository root, in PowerShell 7:

```powershell
$t = "apps/thesis/theses/aapl.example.json"
node apps/thesis/bin/thesis.mjs run $t                        # baseline: three assumptions
node apps/thesis/bin/thesis.mjs run $t --scenario breach      # a price break (confirmed) and a new filing
node apps/thesis/bin/thesis.mjs run $t --scenario contradiction # the two sources disagree: contradicted
node apps/thesis/bin/thesis.mjs run $t --scenario wrongentity # answers about another company: UNKNOWN
node apps/thesis/bin/thesis.mjs receipts $t
node --test "apps/thesis/test/*.test.mjs"
```

Fixture output starts with `FIXTURE RUN — NOT TELEGRAPH EVIDENCE`. The numbers in it are made up.
`check` is free too but reads the live miner catalogue:

```powershell
node apps/thesis/bin/thesis.mjs check $t
```

## Local screen

```powershell
node apps/thesis/bin/thesis.mjs ui              # http://127.0.0.1:4317
node apps/thesis/bin/thesis.mjs ui --port 5000
```

It listens on 127.0.0.1 only and is read-only: it answers GET requests over the live ledger and state, and
cannot buy, so it hides the wallet, the check form and My checks, and shows the recorded results. **Transactions** lists every settled live purchase with its signal record, Telegraph receipt hash and
settlement batch; the deposit and batch transactions come from [evidence/settlement.json](evidence/settlement.json)
and are shown only when the purchases were paid by the wallet recorded there. Fixture runs are CLI only and never
appear here. With no live records, the screen shows the command for the first run.

**Hosted page.** `node apps/thesis/hosted/build.mjs` writes `apps/thesis/site/`: the screen, the shared rules
(`site/lib/`, copied from `src/`), a recorded example of real purchases, and two relay functions
(`relay/ask.mjs`, `relay/ledger.mjs` as `site/api/`). A visitor connects a wallet, switches to Ethereum Sepolia,
adds test USDC to a Telegraph escrow balance, picks a company and reasons, and presses Check now. For each purchase
the wallet signs one message; the page refuses to sign unless it is the exact escrow message for $0.01 or less
to the Telegraph contract. The relay forwards three intents to the node, holds no key and logs nothing. Results
stay in the visitor's browser. The page is an app shell: a left menu (New check, My checks, Transactions, Examples,
the last six checks under Recent), the wallet at the top right, and Settings. Automatic checks, which run while the page
stays open from a small spending wallet the visitor funds, are offered beside the results and in the FAQ. The company list is `ui/companies.json`; to widen it, save
https://www.sec.gov/files/company_tickers.json from a browser and run
`node apps/thesis/hosted/companies.mjs <saved file>`.

## Use it from an agent (MCP)

`bin/mcp.mjs` is an MCP server over stdio. It needs Node 24 and no packages. In your client's MCP settings:

```json
{ "mcpServers": { "thesis": { "command": "node", "args": ["<ABS>/apps/thesis/bin/mcp.mjs"] } } }
```

In Claude Code the same thing is one command:

```bash
claude mcp add thesis -- node <ABS>/apps/thesis/bin/mcp.mjs
```

| Tool | Cost | What it does |
|---|---|---|
| `thesis_plan` | free | For an S&P 500 ticker and your reasons: which miners would be asked, the price and the caps |
| `thesis_rehearse` | free, offline | The rules on made-up Apple data, including the failure cases |
| `thesis_receipts` | free | Purchases recorded for a company |
| `thesis_verify` | free | The node's signal record for one purchase |
| `thesis_check` | **test USDC** | Buys the answers and returns each reason's status |

Try: "Plan a thesis check for NVDA: price above 100, market value above 3000 billion, 8-Ks since 2026-11-07."

`thesis_check` is refused unless you set `THESIS_MCP_LIVE=1` in the server's `env`, with `TELEGRAPH_API_KEY` there or in
`apps/thesis/.env`. The agent cannot turn this on. The caps below apply: $0.60 per run, $2.00 per company, $2.00
overall.

**If it fails:** "not in the S&P 500 company list" means the ticker is not covered; "would not be bought" in a plan
means the node no longer lists that miner; a client that speaks only the 2026-07-28 revision cannot connect (the
server uses the `initialize` handshake).

## OpenClaw

```powershell
openclaw skills install apps/thesis/openclaw/thesis --as thesis
openclaw automations create --every 6h --name thesis-aapl --no-deliver --command-argv '["node","<ABS>/apps/thesis/bin/thesis.mjs","run","<ABS>/apps/thesis/theses/aapl.openclaw.json","--live","--openclaw"]'
```

Run on 2026-12-01 with OpenClaw 2026.11.13: [evidence/openclaw](evidence/openclaw/README.md). A live job spends
test USDC every time it fires, within the thesis caps.

## Live run (spends test USDC)

1. Sign in at https://anjoman.ai, claim test USDC, deposit a small amount to escrow and create an API key.
   The escrow balance is your outer spending limit.
2. `Copy-Item apps/thesis/.env.example apps/thesis/.env` and paste the key after `TELEGRAPH_API_KEY=`.
   `.env` is ignored by git.
3. Edit the thresholds (below), then run `pwsh apps/thesis/morning.ps1`. It checks the setup, runs a paid
   probe of the three miners, asks you to type `YES`, runs one live cycle, verifies each signal record and
   exports the evidence.

By hand: `probe --live`, then `run <thesis> --live`, `receipts <thesis> --live`, `verify <0x hash>` and
`evidence <thesis>`.

## The thesis file

[`theses/aapl.example.json`](theses/aapl.example.json) (JSON has no comments, so they are here).
[`theses/aapl.openclaw.json`](theses/aapl.openclaw.json) is the same with its own id, for OpenClaw.

**The thresholds are example values, not a view and not advice. Replace them with levels you actually
hold before a live run.**

| Field | Example | Meaning |
|---|---|---|
| `price-floor.threshold_usd` | 300 | EXAMPLE. Below it: BROKEN |
| `price-floor.warn_pct` | 5 | EXAMPLE. Within this percentage above the floor: WEAKENING |
| `no-new-8k.since` | 2026-11-01 | EXAMPLE. A filing of `form` dated on or after this: WEAKENING |
| `mcap-floor.threshold_usd` | 4500000000000 | EXAMPLE. Same bands as the price floor |
| `budget.per_run_usd` | 0.60 | Cap for one run |
| `budget.total_usd` | 2.00 | Cap for this thesis |
| `cadence_minutes` | 360 | One purchase per assumption per window of this length |

If you change `text`, keep it in step with the numbers: it is what the notification prints.

## Spending limits

- Three caps are checked before every purchase: per run, per thesis and global
  (`THESIS_GLOBAL_CAP_USD`, default 2.00, shared by all theses).
- A direct purchase reserves the miner's catalogue price. A routed purchase reserves $0.26.
- Caps count the larger of the reported cost and the reserve, so they overstate spend, never understate it.
- `probe --live` is outside the caps: it is three direct asks, run by hand.
- A purchase whose payment is unknown blocks that thesis until you run
  `reconcile <key> --paid|--unpaid --note "<evidence>"`.
- State lives in `%LOCALAPPDATA%\thesis-state` (or `THESIS_STATE_DIR`). Deleting it resets the caps.

## Privacy

Requests to the network are public, together with the paying wallet. Thesis sends only the ticker, CIK,
form, period and company name, never the thesis text, thresholds or positions. It never prints, logs or
stores the API key.

## Data sources

The company list (`ui/companies.json`) comes from the S&P 500 table on Wikipedia, licensed CC BY-SA 4.0. Ticker and
CIK were checked against sec.gov for nine well-known companies and for ExxonMobil; the other entries were not checked
one by one.

## Limitations

- Only price, market cap and SEC filing events. No revenue, margins, guidance or news.
- A filing is a flag for review. The rule cannot tell a scheduled filing from an unscheduled one.
- The filing search covers at most the last 365 days.
- One miner answers each primary question; if it fails or answers about another company, the status is
  UNKNOWN. The second source is whichever miner is ranked first, and may not be usable.
- Holding results are not double-checked. Filings need no second source: the SEC URL is the source.
- A notification is not re-sent if delivery fails after the run recorded the change.
- A price answer carries no ticker, so only a second source could catch a wrong-company price.

## Related party

Our own miner is **LiveCert, registration #6347** (before it, #6126). Thesis never routes to it on purpose. Any answer from a listed
related party is labelled `[RELATED PARTY]`, never counts as independent, and alone cannot support a
status. The built-in list ([src/sources.mjs](src/sources.mjs)) also holds `referenceforge-numeric` (#6170), labelled as
a precaution. `THESIS_RELATED_PARTY_MINERS` can add to the list but cannot shorten it.

## Reuse disclosure

`refusal()` in [`src/receipt.mjs`](src/receipt.mjs), and the practice of labelling related-party answers,
come from our Season I app Morse (`telegraph-morse`, commit `e1ddd75`). Everything else was written in
Season II.

More: [ARCHITECTURE.md](ARCHITECTURE.md), [OpenClaw skill](openclaw/thesis/SKILL.md).
