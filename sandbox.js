/* Browser sandbox: sql.js runs the same reconciliation SQL on a local SQLite DB. */
class StockLab {
  constructor(SQL, query, opening=10){this.SQL=SQL;this.query=query;this.reset(opening)}
  reset(opening){
    if(!Number.isInteger(opening)||opening<1||opening>1000)throw Error('Starting stock must be a whole number from 1 to 1,000.')
    if(this.db)this.db.close();
    this.db=new this.SQL.Database();this.minute=0;this.opening=opening;this.physical=opening;this.sequence=0;this.log=[];
    this.feeds={online:{stock:opening,available:true,events:[]},offline:{stock:opening,available:true,events:[]}};
    this.db.run(`CREATE TABLE opening_stock(product_id TEXT PRIMARY KEY,quantity INTEGER NOT NULL);
      CREATE TABLE movements(transaction_id TEXT PRIMARY KEY,product_id TEXT,channel TEXT,event_type TEXT,quantity INTEGER,occurred_at TEXT);
      CREATE TABLE stock_snapshots(product_id TEXT,channel TEXT,reported_stock INTEGER,snapshot_at TEXT,PRIMARY KEY(product_id,channel,snapshot_at));
      CREATE TABLE feed_status(channel TEXT PRIMARY KEY,complete_through TEXT);
      CREATE TABLE alerts(product_id TEXT,channel TEXT,state TEXT,variance INTEGER,last_verified_at TEXT,PRIMARY KEY(product_id,channel));
      CREATE TABLE alert_history(transition_id INTEGER PRIMARY KEY,product_id TEXT,channel TEXT,transition TEXT,cutoff TEXT,variance INTEGER);`);
    this.db.run('INSERT INTO opening_stock VALUES (?,?)',['DEMO-001',opening]);
    for(const c of Object.keys(this.feeds)){this.db.run('INSERT INTO feed_status VALUES (?,?)',[c,this.now()]);this.db.run('INSERT INTO stock_snapshots VALUES (?,?,?,?)',['DEMO-001',c,opening,this.now()])}
    this.note('Opening stock set to '+opening+' units. Both mock feeds agree.');
  }
  now(){return new Date(Date.UTC(2026,11,27,12,0)+this.minute*60000).toISOString()}
  note(text){this.log.unshift({time:this.now(),text})}
  rows(sql,bindings={}){const st=this.db.prepare(sql);try{st.bind(bindings);let out=[];while(st.step())out.push(st.getAsObject());return out}finally{st.free()}}
  ingest(e){const old=this.rows('SELECT * FROM movements WHERE transaction_id=?',[e.id])[0];
    if(old){if(old.quantity!==e.qty||old.event_type!==e.type||old.occurred_at!==e.time)throw Error('Conflicting event reference');return false}
    this.db.run('INSERT INTO movements VALUES (?,?,?,?,?,?)',[e.id,'DEMO-001',e.channel,e.type,e.qty,e.time]);return true}
  movement(channel,type,qty,miss=false){
    const f=this.feeds[channel];if(!f||!Number.isInteger(qty)||qty<1||qty>1000)throw Error('Enter a valid whole quantity.');
    if(type==='sale'&&(qty>this.physical||qty>f.stock))throw Error('Not enough physical or channel stock for this simulated sale.');
    if(type!=='sale'&&type!=='return')throw Error('Invalid movement.');
    this.minute++;const sign=type==='sale'?-1:1;this.physical+=sign*qty;f.stock+=sign*qty;
    const e={id:channel+':'+(++this.sequence),channel,type,qty,time:this.now()};f.events.push(e);
    if(miss||!f.available)this.note(e.id+' '+type+' ×'+qty+' · notification missed');
    else{this.ingest(e);this.note(e.id+' '+type+' ×'+qty+' · webhook received')}
  }
  changeReported(channel,count){if(!Number.isInteger(count)||count<0||count>1000000)throw Error('Reported stock must be a non-negative whole number.');this.minute++;this.feeds[channel].stock=count;this.note(channel+' mock reported count set to '+count+'. No real stock adjusted.')}
  setAvailable(channel,available){this.minute++;this.feeds[channel].available=available;this.note(channel+' mock API '+(available?'restored':'unavailable'))}
  reconcile(channel){
    let f=this.feeds[channel];if(!f.available){this.note(channel+' API unavailable; completeness unchanged');return}
    const cutoff=this.now();let recovered=0,replayed=0;
    this.db.run('BEGIN');try{
      for(const e of f.events){if(this.ingest(e))recovered++;else replayed++}
      this.db.run('INSERT OR REPLACE INTO stock_snapshots VALUES(?,?,?,?)',['DEMO-001',channel,f.stock,cutoff]);
      this.db.run('UPDATE feed_status SET complete_through=? WHERE channel=?',[cutoff,channel]);this.db.run('COMMIT')
    }catch(e){this.db.run('ROLLBACK');throw e}
    this.note(channel+' reconciled · '+recovered+' recovered, '+replayed+' duplicate(s) ignored')
  }
  async http(body){
    const res=await fetch('/api/mock-source',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok)throw Error('HTTP '+res.status);
    const data=await res.json();if(data.channel!==body.channel||data.simulation!==true)throw Error('Unexpected API response');return data;
  }
  async movementHttp(channel,type,qty,miss=false){
    this.movement(channel,type,qty,true);
    const f=this.feeds[channel],e=f.events.at(-1);
    if(miss||!f.available)return;
    try{const response=await this.http({operation:'webhook',channel,available:f.available,event:e});
      if(JSON.stringify(response.event)!==JSON.stringify(e))throw Error('Invalid webhook response');
      this.ingest(response.event);this.note(e.id+' · HTTP webhook accepted');
    }catch(error){this.note(e.id+' · HTTP delivery failed: '+error.message)}
  }
  async reconcileHttp(channel){
    const f=this.feeds[channel],cutoff=this.now();let response;
    try{response=await this.http({operation:'snapshot',channel,available:f.available,stock:f.stock,cutoff,events:f.events});
      if(response.complete_through!==cutoff||!Number.isInteger(response.reported_stock)||!Array.isArray(response.events))throw Error('Incomplete API response');
    }catch(error){this.note(channel+' HTTP snapshot failed: '+error.message+'; watermark unchanged');return}
    let recovered=0,replayed=0;
    this.db.run('BEGIN');try{
      for(const e of response.events){if(e.channel!==channel||e.time>cutoff)throw Error('Invalid source event');if(this.ingest(e))recovered++;else replayed++}
      this.db.run('INSERT OR REPLACE INTO stock_snapshots VALUES(?,?,?,?)',['DEMO-001',channel,response.reported_stock,cutoff]);
      this.db.run('UPDATE feed_status SET complete_through=? WHERE channel=?',[cutoff,channel]);this.db.run('COMMIT')
    }catch(error){this.db.run('ROLLBACK');throw error}
    this.note(channel+' HTTP snapshot · '+recovered+' recovered, '+replayed+' duplicate(s) ignored');
  }
  async runHttp(channel='both',advance=false){if(advance)this.minute+=5;for(const c of channel==='both'?['online','offline']:[channel])await this.reconcileHttp(c);this.evaluate()}
  check(){return this.rows(this.query,{':cutoff':this.now()})}
  evaluate(){
    const rs=this.check();if(rs.length!==2||rs.some(r=>!['MATCH','DISCREPANCY'].includes(r.status)))return;
    const both=rs.every(r=>r.status==='MATCH');
    for(const r of rs){
      const prior=this.rows('SELECT * FROM alerts WHERE product_id=? AND channel=?',[r.product_id,r.channel])[0];let transition=null;
      if(r.status==='DISCREPANCY'){
        transition=!prior?'OPENED':prior.state==='RESOLVED'?'REOPENED':null;
        this.db.run("INSERT OR REPLACE INTO alerts VALUES(?,?,'OPEN',?,?)",[r.product_id,r.channel,r.variance,this.now()])
      }else if(both&&prior?.state==='OPEN'){
        transition='RESOLVED';this.db.run("UPDATE alerts SET state='RESOLVED',variance=0,last_verified_at=? WHERE product_id=? AND channel=?",[this.now(),r.product_id,r.channel])
      }
      if(transition){this.db.run('INSERT INTO alert_history(product_id,channel,transition,cutoff,variance) VALUES(?,?,?,?,?)',[r.product_id,r.channel,transition,this.now(),r.variance]);this.note(r.channel+' alert '+transition.toLowerCase())}
    }
  }
  run(channel='both',advance=false){if(advance)this.minute+=5;for(const c of channel==='both'?['online','offline']:[channel])this.reconcile(c);this.evaluate()}
  snapshot(){return {time:this.now(),physical:this.physical,feeds:this.feeds,rows:this.check(),movements:this.rows('SELECT * FROM movements ORDER BY occurred_at DESC'),watermarks:this.rows('SELECT * FROM feed_status'),alerts:this.rows('SELECT * FROM alerts ORDER BY channel'),history:this.rows('SELECT * FROM alert_history ORDER BY transition_id DESC'),log:this.log}}
}
if(typeof module!=='undefined')module.exports=StockLab;else window.StockLab=StockLab;
