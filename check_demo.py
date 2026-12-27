import sqlite3
from pathlib import Path
SQL = (Path(__file__).parent / "check.sql").read_text()
CUTOFF = '2026-12-27T12:05:00Z'
SKU = 'shirt-blue-M'

def replay(stale=False, returned=False):
    db = sqlite3.connect(':memory:')
    db.row_factory = sqlite3.Row
    db.executescript("""
    CREATE TABLE opening_stock(product_id TEXT PRIMARY KEY, quantity INTEGER NOT NULL);
    CREATE TABLE movements(transaction_id TEXT PRIMARY KEY, product_id TEXT NOT NULL, channel TEXT NOT NULL, event_type TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0), occurred_at TEXT NOT NULL);
    CREATE TABLE stock_snapshots(product_id TEXT NOT NULL, channel TEXT NOT NULL, reported_stock INTEGER NOT NULL, snapshot_at TEXT NOT NULL, PRIMARY KEY(product_id,channel,snapshot_at));
    CREATE TABLE feed_status(channel TEXT PRIMARY KEY, complete_through TEXT NOT NULL);
    """)
    db.execute('INSERT INTO opening_stock VALUES (?,?)',(SKU,2))
    db.execute('INSERT INTO movements VALUES (?,?,?,?,?,?)',
        ('online:1',SKU,'online','sale',1,'2026-12-27T12:01:00Z'))
    if not stale:
        db.execute('INSERT INTO movements VALUES (?,?,?,?,?,?)',
            ('offline:1',SKU,'offline','sale',1,'2026-12-27T12:02:00Z'))
    if returned:
        db.execute('INSERT INTO movements VALUES (?,?,?,?,?,?)',('online:return:1',SKU,'online','return',1,'2026-12-27T12:04:00Z'))
    db.executemany('INSERT INTO feed_status VALUES (?,?)', [('online',CUTOFF),('offline','2026-12-27T12:01:30Z' if stale else CUTOFF)])
    db.execute('INSERT INTO stock_snapshots VALUES (?,?,?,?)',(SKU,'online',1,CUTOFF))
    if not stale:
        db.execute('INSERT INTO stock_snapshots VALUES (?,?,?,?)',(SKU,'offline',1 if returned else 0,CUTOFF))
    return [dict(r) for r in db.execute(SQL, {'cutoff': CUTOFF})]

if __name__ == '__main__':
    a=replay()
    b=replay(stale=True)
    c=replay(returned=True)
    assert [r['status'] for r in a] == ['MATCH','DISCREPANCY']
    assert a[1]['expected_stock']==0 and a[1]['variance']==1
    assert all(r['status']=='SYNC PENDING' and r['variance'] is None for r in b)
    assert all(r['expected_stock']==1 and r['status']=='MATCH' for r in c)
    for label,rows in [('Fresh feeds',a),('Delayed till sync',b),('Sellable return',c)]:
        print(label)
        for row in rows:
            print(row)
    print('Three scenario assertions passed.')
