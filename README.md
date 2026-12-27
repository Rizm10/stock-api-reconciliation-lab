# Stockline | Stock API Reconciliation Lab

Stockline is an interactive prototype that finds stock discrepancies between an online shop and an in-store till.

**Live demo:** [Stockline](https://stock-api-reconciliation-lab.netlify.app/)

## Demo video

[VIDEO HERE]

## Why I built it

In January 2025, while selling through TikTok Shop and in person, I noticed that my online stock count did not match the stock I actually had.

I resolved the issue manually at the time, but it made me wonder whether a system could detect these discrepancies automatically.

## How it works

Two simulated sales channels → HTTP mock API → SQLite movement ledger → stock reconciliation → discrepancy alerts.

- **Transaction ingestion:** incoming webhooks record sales and sellable returns using source-specific transaction IDs. Replayed events are not counted twice.
- **Periodic reconciliation:** a simulated five-minute check retrieves missed events and stock snapshots from both channels.
- **SQL checks:** the ledger calculates expected stock and compares it against each channel's reported stock. Both sources must be complete through the same cutoff before a discrepancy is confirmed.
- **Alert lifecycle:** confirmed mismatches open alerts. Stale feeds do not close them. Fresh, matching feeds resolve an alert automatically; later mismatches reopen the same record with an audit history.
- **Control:** the prototype detects discrepancies without automatically overwriting external stock.

The Netlify function at `/api/mock-source` returns mock HTTP webhook and snapshot responses. It is stateless and accepts synthetic source histories supplied by the simulator. The dashboard consumes these responses and executes the actual [SQL reconciliation query](check.sql) using browser-local SQLite (sql.js). An HTTP failure does not advance the source's completeness timestamp.

## Results

I designed the evaluation with AI assistance: 100 synthetic scenarios, covering 10 scenario types with 10 parameterised variations each.

| Test | Result |
|---|---:|
| Confirmed discrepancies detected | 50/50 |
| False alerts across matching scenarios | 0/40 |
| Stale-feed cases correctly deferred | 10/10 |
| Missed notifications recovered | 30/30 |

The notification-recovery count overlaps with the scenario groups. All 100 scenarios passed their functional checks. These results demonstrate behaviour under the simulated conditions, not real-world detection accuracy.

See the [full evaluation](EVALUATION.md), [scenario results](evaluation_results.csv) and [reproducible test script](evaluate.mjs).

## How to run

Open the [live demo](https://stock-api-reconciliation-lab.netlify.app/) and:

1. Set starting stock to 10 units.
2. Record an offline sale of 3 with **Simulate missed webhook** enabled.
3. Advance five minutes and reconcile both channels. SQL calculates expected stock of 7, and the online channel's +3 discrepancy opens an alert.
4. Set the mock online reported count to 7 and reconcile both sources. The alert resolves once both feeds are current and agree.

To run locally:

```bash
node build.cjs
python -m http.server 8000 --directory dist
```

Open http://localhost:8000. Disable **Use real HTTP mock endpoint** for local static testing.

### Verify the implementation

```bash
python check_demo.py
python ingestion_demo.py
python alert_demo.py
node sandbox-test.cjs
node api-test.mjs
node evaluate.mjs
```

The Python scripts demonstrate the reconciliation and alert logic. The Node.js tests exercise the browser SQLite engine and mock API handler locally; the evaluation produces the CSV and JSON result files.

## Limitations

- If a sale is never recorded by either source, the system cannot detect it. An independent physical stock check remains necessary.
- All source data and timing are simulated. The mock API has no durable server-side inventory state, authentication or production channel integration.
- The virtual five-minute interval is not a persistent automated scheduler. Real integrations would need reliable source completeness and pagination guarantees, canonical cross-channel event mapping, and durable storage.
- Concurrent transactions and inventory reservations are not supported. Live operation would require concurrency-safe stock controls.
- No external stock records are written.

This is an AI-assisted prototype using simulated data, not a live TikTok Shop integration.
