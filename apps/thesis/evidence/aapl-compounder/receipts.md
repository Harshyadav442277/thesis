# Purchase records: aapl-compounder

Network: Telegraph testnet (devnode), test USDC on Ethereum Sepolia. These are the author's own runs
(internal testing), not external demand. Cost is what the reply reported. `ledger.jsonl` holds every
state change. A purchase sent to or served by a listed related party is marked.

Paying wallet named on the receipts: `0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9`. Purchases are charged to its escrow balance and
settled in batches, so the per-purchase evidence is the Telegraph receipt hash and the signal record.

| Time (UTC) | Assumption | Role | Intent | Miner | Status | Reported cost | Signal record | Telegraph receipt |
|---|---|---|---|---|---|---|---|---|
| 2026-12-01T08:47:30.398Z | price-floor | primary | STOCK_PRICE_US_EQUITY | Nightshift US Equity Quotes #914003 | settled | $0.01 | [0xa8d8aed1e5c53a0c2c2ff2108b0e4a4a0150fcfe764473cd443c6ee48b54e5b0](https://devnode.telegraphprotocol.com/engine/v1/signal/0xa8d8aed1e5c53a0c2c2ff2108b0e4a4a0150fcfe764473cd443c6ee48b54e5b0) | 0x0c7fc6f60a503ecda6d9762fbc4f03143b1ef9461a999b8693dc80041bab01a3 |
| 2026-12-01T08:47:44.269Z | no-new-8k | primary | REGULATORY_FILING_MONITOR_GENERAL | Counterproof SEC Filing Monitor #731003 | settled | $0.01 | [0xaee3de7ce21da4d6f8bed611a7f44411852c1090452dc101f23d74acdda28c84](https://devnode.telegraphprotocol.com/engine/v1/signal/0xaee3de7ce21da4d6f8bed611a7f44411852c1090452dc101f23d74acdda28c84) | 0xcf24f83a95dcf66a3d6faf8b5278a1de433314821b5240f4f46fe881e7f42b48 |
| 2026-12-01T08:48:09.923Z | mcap-floor | primary | FINANCIAL_DATA_GENERAL | VeriReceipt Deterministic Oracle #774921 | settled | $0.01 | [0xb0d7fa8caeab70c27057d8999688f3487d9bcc9a029454ff660f399259eb81c3](https://devnode.telegraphprotocol.com/engine/v1/signal/0xb0d7fa8caeab70c27057d8999688f3487d9bcc9a029454ff660f399259eb81c3) | 0x815dd9ab214537d57e604d1b35ef00505f0e11df1cae8cb41dabd326e3df256f |
