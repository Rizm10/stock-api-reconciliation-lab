# Project record
STATE: PACKAGE
Question: Can a missed offline sale be recovered and its subsequent online stock discrepancy identified using a common SQL ledger?
Data: one synthetic product variant, 2 opening units, 2 sales; mock feed responses at simulated cutoffs.
Method: namespaced transaction IDs, event ingestion, periodic reconciliation, SQL expected vs reported units, freshness-gated alert lifecycle.
Verified: all three scripts completed their embedded assertions; replay has seven stages generated directly from Python/SQLite. No live integration or real dataset.
Experiment: story-first hook; compare with preceding result-led checkout post. Interactive replay is an additional exploratory format change, not a perfectly controlled A/B test.
Status: packaged, not published. Metrics pending.

## 27 Dec v2
User rejected fixed slides and approved a genuinely interactive sandbox with product-like dashboard design. Same check.sql, executed using browser-local SQLite. Arbitrary opening stock, per-channel sales, sellable returns, missing notifications, source count edits, API outage, five-minute virtual clock, manual polls, live alert lifecycle and audit history. Node/sql.js assertions and browser controls verified. No marketplace or POS connection. Private preview only, no LinkedIn publication.

## v3: HTTP transport
A stateless Netlify mock source API receives simulated source requests and returns validated event and snapshot payloads, including 503 for unavailable sources. The browser can consume the endpoint and execute the same actual SQLite query. This is an HTTP transport demonstration, not a live commerce integration. Tests exercise Request/Response handlers and their integration with SQLite locally.
