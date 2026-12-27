-- For this demo, opening quantities precede the supplied movement window.
-- Both channel snapshots represent shared physical sellable stock, not reserved inventory.
WITH expected AS (
  SELECT o.product_id,
         o.quantity + COALESCE(SUM(CASE
           WHEN m.event_type = 'sale' THEN -m.quantity
           WHEN m.event_type IN ('return','restock') THEN m.quantity
           ELSE 0 END), 0) AS expected_stock
  FROM opening_stock o
  LEFT JOIN movements m
    ON o.product_id = m.product_id
   AND m.occurred_at <= :cutoff
  GROUP BY o.product_id, o.quantity
),
channels AS (SELECT 'online' AS channel UNION ALL SELECT 'offline'),
readiness AS (
  SELECT COUNT(*) AS ready_count
  FROM feed_status
  WHERE channel IN ('online','offline') AND complete_through >= :cutoff
)
SELECT e.product_id, channels.channel, e.expected_stock,
       s.reported_stock,
       CASE WHEN readiness.ready_count = 2 AND s.reported_stock IS NOT NULL
            THEN s.reported_stock - e.expected_stock END AS variance,
       CASE WHEN readiness.ready_count < 2 THEN 'SYNC PENDING'
            WHEN s.reported_stock IS NULL THEN 'SNAPSHOT MISSING'
            WHEN s.reported_stock = e.expected_stock THEN 'MATCH'
            ELSE 'DISCREPANCY' END AS status
FROM expected e
CROSS JOIN channels
CROSS JOIN readiness
LEFT JOIN stock_snapshots s
  ON s.product_id = e.product_id
 AND s.channel = channels.channel
 AND s.snapshot_at = :cutoff
ORDER BY e.product_id, channels.channel;
