# Thesis

A tripwire for an investment thesis, with receipts. You write down why you hold a US-listed stock as a few
checkable assumptions. Thesis buys evidence for each one through Telegraph, applies fixed rules, and tells you
only when a status changes. It uses no language model. Telegraph testnet, test USDC on Ethereum Sepolia.

- New: check why you own a stock against its latest SEC reports, free, on the live page
- Live page (a snapshot of real testnet purchases): https://thesis-tripwire-next.vercel.app
- Use it from an agent: an [MCP server](apps/thesis/README.md#use-it-from-an-agent-mcp) with free planning and rehearsal tools
- The app, its quick start, architecture and limits: [apps/thesis/](apps/thesis/README.md)
- Purchase records from the live runs: [apps/thesis/evidence/](apps/thesis/evidence/)
- What is unproven: [apps/thesis/GAPS.md](apps/thesis/GAPS.md)

Try it with Node 24, no packages, key or money, from this folder:

```bash
node apps/thesis/bin/thesis.mjs run apps/thesis/theses/aapl.example.json
node --test "apps/thesis/test/*.test.mjs"
```
