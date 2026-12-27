# Synthetic functional evaluation

## Question

Can the implemented reconciliation distinguish a confirmed stock mismatch from an incomplete source feed, without double-counting replayed movements?

## Test design

The evaluation uses the existing browser-side engine, the actual reconciliation SQL, and the deployed mock API's Request/Response handler **locally in-process**. No production traffic or real merchant records are used. A fixed seed (27122026) produces ten parameterised cases in each of ten scenario groups, varying starting stock, sale/return quantities, affected channel, and variance magnitude. Independently specified fixture transactions and reported quantities define the expected balance, status, channel alert, variance, recovered events and audit transition count. The SQL result is then checked against these expected answers.

| Scenario | Cases | Passed |
|---|---:|---:|
| Over-reported stock | 10 | 10 |
| Under-reported stock | 10 | 10 |
| Missed sale recovered, mismatch remains | 10 | 10 |
| Sellable return not reflected in one channel | 10 | 10 |
| Both channels report a mismatch | 10 | 10 |
| Matching sales | 10 | 10 |
| Duplicate events / repeated reconciliation | 10 | 10 |
| Matching sellable return | 10 | 10 |
| Missed sale recovered, no mismatch remains | 10 | 10 |
| Stale feed with an apparent mismatch (defer) | 10 | 10 |
| **Total** | **100** | **100** |

## Results

- **50/50 confirmed discrepancy scenarios detected**, zero missed in these fixtures. Ten scenarios affected both channels; **60/60 expected channel alerts** were opened.
- **40/40 confirmed matching scenarios** produced no alert. No unexpected channel alerts.
- **10/10 stale-feed scenarios** were correctly deferred, despite an apparent variance, rather than treated as a confirmed match or discrepancy.
- **30/30 deliberately missed notifications** were recovered in the scored scenarios; repeated poll events did not change the expected ledger count.
- **100/100 scenarios** passed the combined balance, status, variance, event-count, recovery, alert and history assertions.

The 10 stale cases are not counted as true negatives in the confirmed-confusion matrix; the underlying discrepancy cannot be verified until both feeds are current.

## Negative limitation check (outside scored benchmark)

In a separate synthetic check, physical stock was 11 but both sources and the opening ledger reported 12, with no recorded sale. The query returned matching counts and no alert. The system cannot discover a movement absent from both sources, or a shared error without independent counts. This is why successful reconciliation is evidence of internal consistency, not proof of real-world stock accuracy.

## Reproduce

Run `node evaluate.mjs` from the repository root. The checked-in `evaluation_results.csv` contains all 100 scenario outcomes. `evaluation_results.json` includes the individual transaction fixtures, results and aggregate summary.

These are deliberately constructed functional tests of a single-SKU simulated system, not independent production observations, a statistical estimate of field accuracy, a performance/load benchmark, or a comparison against commercial inventory products. Cases share the same assumptions, including source completeness guarantees. Robust real integrations would need separate testing of pagination, auth, persistent storage, concurrency, data mapping, and unknown/unrecorded sales.
