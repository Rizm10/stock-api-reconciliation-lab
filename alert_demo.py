"""Alert lifecycle over the same mocked five-minute API/SQL replay."""
from ingestion_demo import (MockFeed,new_database,handle_event,reconcile,check,
                            event,SKU,T1,T2,T5)
import json
T10='2026-12-27T12:10:00Z'
T15='2026-12-27T12:15:00Z'

def setup_alerts(db):
    db.executescript("""
    CREATE TABLE alerts (
        product_id TEXT NOT NULL, channel TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('OPEN','RESOLVED')),
        variance INTEGER NOT NULL,
        last_verified_at TEXT NOT NULL,
        PRIMARY KEY(product_id, channel)
    );
    CREATE TABLE alert_history (
        transition_id INTEGER PRIMARY KEY,
        product_id TEXT NOT NULL, channel TEXT NOT NULL,
        transition TEXT NOT NULL, cutoff TEXT NOT NULL,
        variance INTEGER NOT NULL
    );
    """)

def evaluate(db,cutoff):
    rows=check(db,cutoff)
    by_product={}
    changes=[]
    for row in rows:
        by_product.setdefault(row['product_id'],[]).append(row)
    with db:
        for product,rs in by_product.items():
            # Never use incomplete/stale/missing records as evidence of resolution.
            if len(rs)!=2 or any(r['status'] not in ('MATCH','DISCREPANCY') for r in rs):
                continue
            globally_matched=all(r['status']=='MATCH' for r in rs)
            for r in rs:
                channel=r['channel']
                prior=db.execute('SELECT state, last_verified_at FROM alerts WHERE product_id=? AND channel=?',(product,channel)).fetchone()
                if prior and cutoff < prior['last_verified_at']:
                    continue
                transition=None
                if r['status']=='DISCREPANCY':
                    transition='OPENED' if not prior else 'REOPENED' if prior['state']=='RESOLVED' else None
                    db.execute("""INSERT INTO alerts VALUES (?,?, 'OPEN',?,?)
                                  ON CONFLICT(product_id,channel) DO UPDATE SET state='OPEN',variance=excluded.variance,last_verified_at=excluded.last_verified_at""",
                               (product,channel,r['variance'],cutoff))
                elif globally_matched and prior and prior['state']=='OPEN':
                    transition='RESOLVED'
                    db.execute("UPDATE alerts SET state='RESOLVED', variance=0, last_verified_at=? WHERE product_id=? AND channel=?",
                               (cutoff,product,channel))
                if transition:
                    db.execute('INSERT INTO alert_history(product_id,channel,transition,cutoff,variance) VALUES (?,?,?,?,?)',
                               (product,channel,transition,cutoff,r['variance']))
                    changes.append(transition)
    return changes

def states(db):
    return [dict(r) for r in db.execute('SELECT * FROM alerts ORDER BY product_id,channel')]

def demo():
    db=new_database()
    setup_alerts(db)
    online=MockFeed('online',(event('online','A',T1),),{T5:1,T10:0,T15:1})
    offline=MockFeed('offline',(event('offline','B',T2),),{T5:0,T10:0,T15:0})
    handle_event(db,online.events[0])
    reconcile(db,online,T5)
    reconcile(db,offline,T5)
    assert evaluate(db,T5)==['OPENED']
    assert states(db)[0]['state']=='OPEN'
    assert evaluate(db,T5)==[]  # same alert, not a second ticket
    first=states(db)[0].copy()
    reconcile(db,online,T10)
    assert evaluate(db,T10)==[]  # offline watermark not current
    assert states(db)[0]==first
    reconcile(db,offline,T10)
    assert evaluate(db,T10)==['RESOLVED']
    assert states(db)[0]['state']=='RESOLVED'
    assert evaluate(db,T10)==[]
    reconcile(db,online,T15)
    reconcile(db,offline,T15)
    assert evaluate(db,T15)==['REOPENED']
    assert states(db)[0]['state']=='OPEN'
    audit=[dict(r) for r in db.execute('SELECT channel,transition,cutoff,variance FROM alert_history ORDER BY transition_id')]
    assert [r['transition'] for r in audit]==['OPENED','RESOLVED','REOPENED']
    assert len(states(db))==1
    return {'history':audit,'stale_check':'remained open','duplicate_reconciliation':'no duplicate alert','active_alerts':states(db)}

if __name__=='__main__':
    print(json.dumps(demo(),indent=2))
