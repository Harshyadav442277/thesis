# Purchase records: msft-stress

Network: Telegraph testnet (devnode), test USDC on Ethereum Sepolia. These are the author's own runs
(internal testing), not external demand. Cost is what the reply reported. `ledger.jsonl` holds every
state change. A purchase sent to or served by a listed related party is marked.

Paying wallet named on the receipts: `0xa27b61ca4377dbda503cfd941f08b4161bb0e3b9`. Purchases are charged to its escrow balance and
settled in batches, so the per-purchase evidence is the Telegraph receipt hash and the signal record.

| Time (UTC) | Assumption | Role | Intent | Miner | Status | Reported cost | Signal record | Telegraph receipt |
|---|---|---|---|---|---|---|---|---|
| 2026-12-01T08:57:09.034Z | price-floor | primary | STOCK_PRICE_US_EQUITY | Nightshift US Equity Quotes #914003 | settled | $0.01 | [0xbf361a6bf28291f9458d3f4c876cab308da23f633d512a6d69c188f8df58cdba](https://devnode.telegraphprotocol.com/engine/v1/signal/0xbf361a6bf28291f9458d3f4c876cab308da23f633d512a6d69c188f8df58cdba) | 0x874d72bce91aec8310a51dd07d20bb78692579dc8215cc9261f1bf2ac346cf92 |
| 2026-12-01T08:57:24.962Z | no-new-8k | primary | REGULATORY_FILING_MONITOR_GENERAL | Counterproof SEC Filing Monitor #731003 | settled | $0.01 | [0xbd2d07f849145af8b43b9c1e00f44ad44a3e5fa7ef6480f75cc61f2bbd2ce444](https://devnode.telegraphprotocol.com/engine/v1/signal/0xbd2d07f849145af8b43b9c1e00f44ad44a3e5fa7ef6480f75cc61f2bbd2ce444) | 0xba41b137c5acc0e87ab43ab7f6b8b910d541a31346a5139f3f440c7d5f715093 |
| 2026-12-01T08:57:45.822Z | mcap-floor | primary | FINANCIAL_DATA_GENERAL | VeriReceipt Deterministic Oracle #774921 | settled | $0.01 | [0x490a9ad1ab323d19d348e775386ced0a4c4d723332cac9bf1aabe8315a3fe83b](https://devnode.telegraphprotocol.com/engine/v1/signal/0x490a9ad1ab323d19d348e775386ced0a4c4d723332cac9bf1aabe8315a3fe83b) | 0x6ffc61df569d0cdc099edf55e6899960e1397454d93df6e7c9624c2088bc951c |
| 2026-12-01T08:57:53.056Z | price-floor | verify | STOCK_PRICE_US_EQUITY | CNBC Quote AAPL #40008 | settled | $0.01 | [0xcfac9077c16d11a27f81fc859551077ae42fbf27dc2e29cccab9c4d9d43d647b](https://devnode.telegraphprotocol.com/engine/v1/signal/0xcfac9077c16d11a27f81fc859551077ae42fbf27dc2e29cccab9c4d9d43d647b) | 0x2f685eb35d094c759490f54ef89e857c9f3c89c1160beb386e534f4df2eec8c6 |
