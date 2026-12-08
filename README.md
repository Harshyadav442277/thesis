# Thesis

An investment auditor. Write the assumptions behind a position; Thesis keeps buying evidence through Telegraph, looks
for what argues against each one and alerts you when one may no longer hold. Two bought language models label the
evidence and a fixed rule decides. Telegraph testnet, test USDC on Ethereum Sepolia.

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
