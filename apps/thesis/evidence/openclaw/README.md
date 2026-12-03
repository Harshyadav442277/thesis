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
