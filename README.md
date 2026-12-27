# Stockline | stock API reconciliation lab

An interactive prototype for detecting discrepancies between an online shop and an in-store till. Inspired by an actual manually corrected retail stock discrepancy; all demo transactions are synthetic.

## Architecture

Two simulated source feeds → HTTP mock API (or local-only transport) → deduplicated SQLite movement ledger → SQL expected vs reported balances → freshness-gated discrepancy alerts.

- Source-scoped event IDs prevent replayed transactions from being counted twice.
- Webhooks ingest new movements; an interval reconciliation recovers missed events.
- Both feeds need a complete-through timestamp and stock snapshots at the same cutoff before variance is confirmed.
- Alerts resolve automatically only when both feeds are current and match; repeated discrepancies reopen the same record with an audit trail.
- No automatic edits to external stock.

## Run the demo

The Netlify deployment serves the interactive dashboard and the mock HTTP endpoint at `/api/mock-source`. In local static mode, uncheck **Use real HTTP mock endpoint**. For local files, run:

```
node build.cjs
python -m http.server 8000 --directory dist
```

Set starting stock to 10, record an offline sale of 3 with the webhook missed, then advance five minutes. Expected stock becomes 7, the recovered sale appears in the ledger and the online +3 discrepancy opens an alert. Adjust online reported stock to 7 and reconcile both sources to resolve. Disconnect a feed to see the alert held while its snapshot is stale.

## API

The Netlify function is a **stateless mock** source endpoint; it accepts synthetic source history supplied by the simulator. GET returns metadata; POST accepts a channel, availability and an operation (`webhook` or `snapshot`). Snapshot returns the source events, reported stock and a complete-through timestamp. The dashboard consumes the returned events and snapshots over HTTP, then performs actual browser-local SQL. An HTTP failure does not advance completeness; no fallback to fabricated success.

The API is not a real marketplace integration or an independent authoritative store of inventory. The interval is a virtual clock, not a persistent scheduler. In production one would need authenticated channel adapters, durable storage and real source completeness/pagination guarantees, canonical cross-source IDs for mirrored transactions, monitoring, independent physical stock counts and a concurrency-safe reservation mechanism. No external stock records are written.

## Verification

```
python check_demo.py
python ingestion_demo.py
python alert_demo.py
node sandbox-test.cjs
node api-test.mjs
```

Original Python demos reproduce specific cases; the JS sandbox uses the same `check.sql` with bundled SQLite via sql.js 1.13.0 (license in sql-js-LICENSE.txt). No user data or credentials.
