---
name: thesis
description: Check an investment thesis against evidence bought through Telegraph (testnet) and report only what changed.
version: 0.1.0
metadata:
  openclaw:
    requires:
      bins: [node]
---

# Thesis

Thesis watches one investment thesis about a US-listed company. The thesis is a JSON file of checkable
assumptions: a price floor, a market-cap floor, and "no new SEC filing of a form since a date". Each run
buys evidence through Telegraph (testnet, test USDC), applies fixed rules and reports the assumptions whose
status changed: HOLDING, WEAKENING, BROKEN or UNKNOWN. An adverse price or market-cap finding is checked
with one routed second source and labelled confirmed, unconfirmed or contradicted.

## Commands

Replace `<repo>` with the absolute path of the repository.

Show the planned purchases and their worst-case cost (free):

```
node <repo>/apps/thesis/bin/thesis.mjs check <repo>/apps/thesis/theses/aapl.openclaw.json
```

Show the last known status of each assumption (free):

```
node <repo>/apps/thesis/bin/thesis.mjs status <repo>/apps/thesis/theses/aapl.openclaw.json --live
```

List what was bought, with costs and signal hashes (free):

```
node <repo>/apps/thesis/bin/thesis.mjs receipts <repo>/apps/thesis/theses/aapl.openclaw.json --live
```

Check one signal record (free):

```
node <repo>/apps/thesis/bin/thesis.mjs verify <0x signal hash>
```

Rehearse with fixture data (free, not evidence):

```
node <repo>/apps/thesis/bin/thesis.mjs run <repo>/apps/thesis/theses/aapl.openclaw.json --openclaw
```

Run a live cycle (spends test USDC from the user's escrow, within the thesis caps):

```
node <repo>/apps/thesis/bin/thesis.mjs run <repo>/apps/thesis/theses/aapl.openclaw.json --live --openclaw
```

## Rules for the agent

- Relay the command output verbatim. If it is `NO_REPLY`, reply `NO_REPLY` and nothing else.
- Pass `--live` only when the user asked for a live run in this conversation or in the scheduled
  instruction the user created.
- Never read, print or edit `apps/thesis/.env`. Never ask for the API key.
- Never edit a thesis file, a cap or the ledger unless the user asks.
- Never state a status, price or filing that is not in the output. UNKNOWN does not mean fine.
- Never run `reconcile` on your own: the user checks the account first.
- A line starting `FIXTURE RUN` is rehearsal data. Say so if you mention it.
- Exit codes: 0 ok, 2 budget exhausted, 3 configuration or key problem, 4 a purchase whose payment is
  unknown. Report a non-zero exit; do not retry it.
