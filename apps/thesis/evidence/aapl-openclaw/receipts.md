# Purchase records: aapl-openclaw

Network: Telegraph testnet (devnode), test USDC on Ethereum Sepolia. These are the author's own runs
(internal testing), not external demand. Cost is what the reply reported. `ledger.jsonl` holds every
state change. A purchase sent to or served by a listed related party is marked.

Paying wallet named on the receipts: `0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9`. Purchases are charged to its escrow balance and
settled in batches, so the per-purchase evidence is the Telegraph receipt hash and the signal record.

| Time (UTC) | Assumption | Role | Intent | Miner | Status | Reported cost | Signal record | Telegraph receipt |
|---|---|---|---|---|---|---|---|---|
| 2026-12-01T08:53:36.971Z | price-floor | primary | STOCK_PRICE_US_EQUITY | Nightshift US Equity Quotes #914003 | settled | $0.01 | [0x8da26729d506497f9af799c8b352ac665b4eee9a7e1e39c32a3354dbd0f277dc](https://devnode.telegraphprotocol.com/engine/v1/signal/0x8da26729d506497f9af799c8b352ac665b4eee9a7e1e39c32a3354dbd0f277dc) | 0xf4051fd7a9438237e36046cd773042af7aa2239b51ed98d6c2d2c3f58a5a0c9d |
| 2026-12-01T08:53:51.343Z | no-new-8k | primary | REGULATORY_FILING_MONITOR_GENERAL | Counterproof SEC Filing Monitor #731003 | settled | $0.01 | [0x4210da62c71be516ab08640a587f7c39554ea2f4ce28eb55354c6f5ed2289d15](https://devnode.telegraphprotocol.com/engine/v1/signal/0x4210da62c71be516ab08640a587f7c39554ea2f4ce28eb55354c6f5ed2289d15) | 0x5e8fee5f2b6de7cd386ef75c991db49d10aac7f96d52bca0a031f365f08e4ffd |
| 2026-12-01T08:54:10.821Z | mcap-floor | primary | FINANCIAL_DATA_GENERAL | VeriReceipt Deterministic Oracle #774921 | settled | $0.01 | [0xca8dfc5498ff18542defdb8d735982e203b6362a35ad94505b655a9e89edc7e5](https://devnode.telegraphprotocol.com/engine/v1/signal/0xca8dfc5498ff18542defdb8d735982e203b6362a35ad94505b655a9e89edc7e5) | 0xece309a8788f79d90d3b0d00abe39b943f91ac8dd360e20b3d260747ed230dbc |
| 2026-12-07T18:33:50.699Z | price-floor | primary | STOCK_PRICE_US_EQUITY | Nightshift US Equity Quotes #6228 | settled | $0.01 | [0x8ecaf50fa4aaa1f3fdf0b520a8735cf2cca1bad5b89c2c55b28a392b73254065](https://devnode.telegraphprotocol.com/engine/v1/signal/0x8ecaf50fa4aaa1f3fdf0b520a8735cf2cca1bad5b89c2c55b28a392b73254065) | 0xc193b600bc7353aa37dcf473aaa447d834bfd29033a927ed20ad216af8fb54cd |
| 2026-12-07T18:34:03.158Z | no-new-8k | primary | REGULATORY_FILING_MONITOR_GENERAL | Counterproof SEC Filing Monitor #5283 | settled | $0.01 | [0x6d36432bd3545d6c232bbd4765cd8095ce83abede3c6d3ce5bb57f4dceb8b895](https://devnode.telegraphprotocol.com/engine/v1/signal/0x6d36432bd3545d6c232bbd4765cd8095ce83abede3c6d3ce5bb57f4dceb8b895) | 0xacdcccba2898b410b6d6661abf95202584d04ef340cd9ae7906aa7b19d8715fc |
| 2026-12-07T18:34:21.964Z | mcap-floor | primary | FINANCIAL_DATA_GENERAL | VeriReceipt Deterministic Oracle #6220 | settled | $0.01 | [0x518f941ca78bcafb0e9f3b9349f2b504800afbef00a6eac49d6eb904ec55db32](https://devnode.telegraphprotocol.com/engine/v1/signal/0x518f941ca78bcafb0e9f3b9349f2b504800afbef00a6eac49d6eb904ec55db32) | 0x10926749976b5aa415052cb83441799e94a9834aab64294125bc3f0b7137f102 |
