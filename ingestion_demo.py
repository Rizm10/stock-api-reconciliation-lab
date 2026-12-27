"""Mock API responses and a simulated webhook + five-minute reconciliation cycle.
No actual TikTok Shop/POS endpoints, network calls or production credentials.
"""
import sqlite3
from pathlib import Path
from dataclasses import dataclass

SQL = (Path(__file__).parent / 'check.sql').read_text()
SKU='shirt-blue-M'
T0='2026-12-27T12:00:00Z'
T1='2026-12-27T12:01:00Z'
T2='2026-12-27T12:02:00Z'
T5='2026-12-27T12:05:00Z'

@dataclass(frozen=True)
class MockFeed:
    channel: str
    events: tuple
    snapshots: dict

    def fetch(self, since, until):
        # Inclusive cursor intentionally replays boundary events; IDs make this safe.
        return {
            'channel': self.channel,
            'complete_through': until,
            'movements': [e for e in self.events if since <= e['occurred_at'] <= until],
            'stock': self.snapshots[until]
        }

def new_database():
    db=sqlite3.connect(':memory:')
    db.row_factory=sqlite3.Row
    db.executescript("""
    CREATE TABLE opening_stock(product_id TEXT PRIMARY KEY, quantity INTEGER NOT NULL);
    CREATE TABLE movements(transaction_id TEXT PRIMARY KEY, product_id TEXT NOT NULL, channel TEXT NOT NULL, event_type TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0), occurred_at TEXT NOT NULL);
    CREATE TABLE stock_snapshots(product_id TEXT NOT NULL, channel TEXT NOT NULL, reported_stock INTEGER NOT NULL CHECK(reported_stock>=0), snapshot_at TEXT NOT NULL, PRIMARY KEY(product_id,channel,snapshot_at));
    CREATE TABLE feed_status(channel TEXT PRIMARY KEY, complete_through TEXT NOT NULL);
    """)
    db.execute('INSERT INTO opening_stock VALUES (?,?)',(SKU,2))
    for channel in ('online','offline'):
        db.execute('INSERT INTO feed_status VALUES (?,?)',(channel,T0))
        db.execute('INSERT INTO stock_snapshots VALUES (?,?,?,?)',(SKU,channel,2,T0))
    db.commit()
    return db

def event(channel, external_id, when):
    return {'external_id':external_id,'product_id':SKU,'channel':channel,'event_type':'sale','quantity':1,'occurred_at':when}

def ingest(db,e):
    # Use channel namespace + native immutable event ID to prevent cross-channel collisions.
    key=f"{e['channel']}:{e['external_id']}"
    values=(key,e['product_id'],e['channel'],e['event_type'],e['quantity'],e['occurred_at'])
    prior=db.execute('SELECT * FROM movements WHERE transaction_id=?',(key,)).fetchone()
    if prior:
        if tuple(prior)!=values:
            raise ValueError(f'Conflicting transaction payload: {key}')
        return 'duplicate'
    db.execute('INSERT INTO movements VALUES (?,?,?,?,?,?)',values)
    return 'inserted'

def handle_event(db,e):
    # A single event is NOT proof we have every event through its timestamp.
    # The completeness watermark is advanced only after successful reconciliation.
    with db:
        return ingest(db,e)

def reconcile(db,feed,until):
    since=db.execute('SELECT complete_through FROM feed_status WHERE channel=?',(feed.channel,)).fetchone()[0]
    if until < since:
        raise ValueError('Reconciliation cutoff cannot move backwards')
    response=feed.fetch(since,until)
    if response['complete_through'] != until or response['channel'] != feed.channel:
        raise ValueError('Mock API did not attest completeness')
    results=[]
    with db:
        for e in response['movements']:
            if e['channel'] != feed.channel:
                raise ValueError('Event source mismatch')
            results.append((e['external_id'],ingest(db,e)))
        db.execute('INSERT OR REPLACE INTO stock_snapshots VALUES (?,?,?,?)',(SKU,feed.channel,response['stock'],until))
        db.execute('UPDATE feed_status SET complete_through=? WHERE channel=?',(until,feed.channel))
    return results

def check(db,until):
    return [dict(r) for r in db.execute(SQL,{'cutoff':until})]

def demo():
    db=new_database()
    online=MockFeed('online',(event('online','A',T1),),{T5:1})
    offline=MockFeed('offline',(event('offline','B',T2),),{T5:0})
    trace={}
    trace['12:01 webhook']=handle_event(db,online.events[0])
    # Offline event B occurred at 12:02 but is deliberately not delivered to handle_event.
    trace['before periodic check']=check(db,T2)
    trace['12:05 online API']=reconcile(db,online,T5)
    trace['12:05 offline API']=reconcile(db,offline,T5)
    trace['after periodic check']=check(db,T5)
    assert trace['12:01 webhook']=='inserted'
    assert trace['12:05 online API']==[('A','duplicate')]
    assert trace['12:05 offline API']==[('B','inserted')]
    assert all(r['status']=='SYNC PENDING' for r in trace['before periodic check'])
    assert trace['after periodic check'][0]['status']=='MATCH'
    assert trace['after periodic check'][1]['variance']==1
    assert trace['after periodic check'][1]['status']=='DISCREPANCY'
    assert db.execute('SELECT COUNT(*) FROM movements').fetchone()[0]==2
    return trace

if __name__=='__main__':
    import json
    print(json.dumps(demo(),indent=2))
