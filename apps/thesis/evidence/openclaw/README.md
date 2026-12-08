# Thesis inside OpenClaw: what was run

OpenClaw 2026.11.13 (npm package `openclaw`), isolated state folder, loopback-only gateway, on the author's
machine on 2026-12-01. Telegraph testnet, test USDC. This is the author's own test, not external demand.

1. `openclaw skills install apps/thesis/openclaw/thesis --as thesis`. `openclaw skills info thesis` then said:

```
thesis ✓ Ready

Check an investment thesis against evidence bought through Telegraph (testnet) and report only what changed.

Details:
  Source: openclaw-workspace
  Path: <home>\AppData\Local\thesis-openclaw\state\workspace\skills\thesis\SKILL.md
  Visible to model: yes
  Available as command: yes

Requirements:
  Binaries: ✓ node
```

2. `openclaw automations create --every 6h --name thesis-aapl --command-argv '["node","<repo>/apps/thesis/bin/thesis.mjs",
   "run","<repo>/apps/thesis/theses/aapl.openclaw.json","--live","--openclaw"]' --no-deliver`
3. `openclaw automations run <jobId> --wait`: status `ok`, completion `succeeded`,
   started 2026-12-01T14:23:14.296+05:30, 57 s. Full record: [automation-runs.json](automation-runs.json).
   Its purchases: [../aapl-openclaw/receipts.md](../aapl-openclaw/receipts.md).
4. The job was then removed and the gateway stopped.

Limits: the job was a command payload, so no language model took an agent turn; no chat channel was connected, so
nothing was delivered to a user; it was triggered once by hand, and no second scheduled firing was observed.

## 2026-12-08: a run nobody triggered

A one-shot job was created at 01:43:04 UTC to fire at 01:45:34 UTC, and no `automations run` command was issued.
The scheduler started it, it made three purchases (#6228, #5283, #6220; each signal record reads `verified true`) and finished `ok`:
[unattended-run-2026-12-08.json](unattended-run-2026-12-08.json); purchases in
[../aapl-openclaw/receipts.md](../aapl-openclaw/receipts.md). It reported one change, market value HOLDING to UNKNOWN:
the miner returned no figure because its own price source was rate-limiting it. Same limits as above otherwise: a
command payload, no agent turn, no chat channel, and one firing.

`../aapl-openclaw/receipts.md` holds every purchase made for that thesis: the rows of 1 Dec (OpenClaw, triggered by
hand), 7 Dec 18:33 to 18:34 (a command-line run, not OpenClaw) and 8 Dec 01:45 to 01:46 (the unattended job).
