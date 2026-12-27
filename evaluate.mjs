/* Reproducible scenario evaluation; uses production mock HTTP handler and SQLite query locally.
   Ground truth is calculated from independently specified event quantities and source snapshots. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import init from './sql-wasm.js';
import StockLab from './sandbox.js';
import handler from './netlify/functions/mock-api.mjs';
const root = new URL('./',import.meta.url);
const SQL = await init({wasmBinary:fs.readFileSync(new URL('sql-wasm.wasm',root))});
const query = fs.readFileSync(new URL('check.sql',root),'utf8');
const channels=['online','offline'];
let seed=27122026;
function rand(lo,hi){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return lo+Math.floor(seed/4294967296*(hi-lo+1))}
const specs=[];
function add(category,positive,plan){for(let repeat=1;repeat<=10;repeat++){
  const opening=rand(20,100),a=rand(1,8),b=rand(1,6),delta=rand(1,5),c=channels[(repeat-1)%2],other=c==='online'?'offline':'online';
  const base={opening,a,b,delta,c,other};
  specs.push({id:category+'-'+String(repeat).padStart(2,'0'),category,positive,opening,...plan(base)});
}}
const sale=(channel,qty,miss=false)=>({channel,type:'sale',qty,miss});
const ret=(channel,qty,miss=false)=>({channel,type:'return',qty,miss});
function plan(x,events,errors={},extra={}){
  // Test fixture calculates independent signed movement balance, not SQL output.
  const balance=x.opening+events.reduce((n,e)=>n+(e.type==='sale'?-e.qty:e.qty),0);
  return {events,balance,reported:{online:balance+(errors.online||0),offline:balance+(errors.offline||0)},stale:null,repeat:false,...extra};
}
add('over_reported',true,x=>plan(x,[sale(x.other,x.a)],{[x.c]:x.delta}));
add('under_reported',true,x=>plan(x,[sale(x.other,x.a)],{[x.c]:-x.delta}));
add('missed_sale_recovered_mismatch',true,x=>plan(x,[sale(x.other,x.a,true)],{[x.c]:x.delta}));
add('return_not_reflected',true,x=>plan(x,[sale(x.c,x.a),ret(x.other,x.b)],{[x.c]:-x.b}));
add('two_channel_mismatch',true,x=>plan(x,[sale('online',x.a),sale('offline',x.b,true),ret(x.c,1)],{online:x.delta,offline:-x.delta}));
add('matching_sales',false,x=>plan(x,[sale(x.c,x.a),sale(x.other,x.b)]));
add('duplicate_replay',false,x=>plan(x,[sale(x.c,x.a),sale(x.other,x.b)],{},{repeat:true}));
add('matching_return',false,x=>plan(x,[sale(x.c,x.a),ret(x.other,x.b)]));
add('missed_sale_recovered_match',false,x=>plan(x,[sale(x.c,x.a,true),sale(x.other,x.b)]));
add('stale_feed',false,x=>plan(x,[sale(x.c,x.a)],{[x.c]:x.delta},{stale:x.other}));
assert.equal(specs.length,100);
const results=[];
const original=global.fetch;
let requests=0;
global.fetch=(url,options)=>{requests++;return handler(new Request('https://evaluation.local'+url,options));};
try{
  for(const spec of specs){
    const lab=new StockLab(SQL,query,spec.opening);
    for(const e of spec.events)await lab.movementHttp(e.channel,e.type,e.qty,e.miss);
    // Model source snapshots explicitly rather than inferring them from the application's check.
    for(const c of channels)lab.changeReported(c,spec.reported[c]);
    if(spec.stale)lab.setAvailable(spec.stale,false);
    await lab.runHttp('both',true);
    if(spec.repeat){await lab.runHttp();await lab.runHttp();}
    const snap=lab.snapshot(),rows=Object.fromEntries(snap.rows.map(r=>[r.channel,r]));
    const expectedChannels=spec.stale?[]:channels.filter(c=>spec.reported[c]!==spec.balance);
    const detectedChannels=snap.alerts.filter(a=>a.state==='OPEN').map(a=>a.channel);
    const statusMatch=channels.every(c=>rows[c].status===(spec.stale?'SYNC PENDING':expectedChannels.includes(c)?'DISCREPANCY':'MATCH'));
    const varianceMatch=channels.every(c=>rows[c].variance===(spec.stale?null:spec.reported[c]-spec.balance));
    const ledgerMatch=snap.rows.every(r=>r.expected_stock===spec.balance)&&snap.movements.length===spec.events.length;
    const alertMatch=expectedChannels.every(c=>detectedChannels.includes(c))&&detectedChannels.every(c=>expectedChannels.includes(c));
    const expectedAlertTransitions=expectedChannels.length;
    const historyMatch=snap.history.length===expectedAlertTransitions&&snap.history.every(h=>h.transition==='OPENED');
    const errors=[...(!statusMatch?['status']:[]),...(!varianceMatch?['variance']:[]),...(!ledgerMatch?['ledger']:[]),...(!alertMatch?['alert']:[]),...(!historyMatch?['history']:[])];
    const missedWebhooks=spec.events.filter(e=>e.miss).length;
    const recovered=snap.log.filter(x=>x.text.includes('HTTP snapshot')).reduce((n,l)=>n+Number(l.text.match(/(\d+) recovered/)?.[1]||0),0);
    if(recovered!==missedWebhooks)errors.push('webhook_recovery');
    results.push({id:spec.id,category:spec.category,planted_discrepancy:spec.positive,opening:spec.opening,events:spec.events,expected_balance:spec.balance,online_reported:spec.reported.online,till_reported:spec.reported.offline,stale_channel:spec.stale||'',expected_alert_channels:expectedChannels,actual_alert_channels:detectedChannels,online_status:rows.online.status,till_status:rows.offline.status,online_variance:rows.online.variance,till_variance:rows.offline.variance,ledger_rows:snap.movements.length,expected_ledger_rows:spec.events.length,missed_webhooks:missedWebhooks,recovered_webhooks:recovered,pass:errors.length===0,errors});
    lab.db.close();
  }
  // Explicit non-scored limitation: a sale never recorded by either source cannot be inferred.
  const blind=new StockLab(SQL,query,12);blind.physical=11;await blind.runHttp('both',true);
  const blindSnap=blind.snapshot();
  assert.equal(blindSnap.rows[0].expected_stock,12);
  assert(blindSnap.rows.every(r=>r.status==='MATCH'));
  assert.equal(blindSnap.alerts.length,0);
  blind.db.close();
}finally{global.fetch=original}
const tp=results.filter(r=>r.planted_discrepancy&&r.actual_alert_channels.length>0).length;
const fn=results.filter(r=>r.planted_discrepancy&&r.actual_alert_channels.length===0).length;
const confirmedNeg=results.filter(r=>!r.planted_discrepancy&&!r.stale_channel);
const stale=results.filter(r=>r.stale_channel);
const fp=confirmedNeg.filter(r=>r.actual_alert_channels.length>0).length;
const tn=confirmedNeg.length-fp;
const summary={seed:27122026,scenarios:results.length,passed:results.filter(r=>r.pass).length,confirmed_positive:50,confirmed_negative:confirmedNeg.length,deferred_stale:stale.length,tp,fn,fp,tn,stale_properly_deferred:stale.filter(r=>r.online_status==='SYNC PENDING'&&r.till_status==='SYNC PENDING'&&!r.actual_alert_channels.length).length,stale_false_alerts:stale.filter(r=>r.actual_alert_channels.length>0).length,expected_channel_alerts:results.reduce((n,r)=>n+r.expected_alert_channels.length,0),correct_channel_alerts:results.reduce((n,r)=>n+r.actual_alert_channels.filter(c=>r.expected_alert_channels.includes(c)).length,0),unexpected_channel_alerts:results.reduce((n,r)=>n+r.actual_alert_channels.filter(c=>!r.expected_alert_channels.includes(c)).length,0),missed_webhooks:results.reduce((n,r)=>n+r.missed_webhooks,0),recovered_webhooks:results.reduce((n,r)=>n+r.recovered_webhooks,0),local_http_handler_requests:requests,blind_spot_check:'Unrecorded sale: observed MATCH and zero alerts despite physical truth of 11 versus recorded 12; excluded from functional benchmark.',category_results:Object.fromEntries([...new Set(results.map(r=>r.category))].map(c=>[c,{total:results.filter(r=>r.category===c).length,passed:results.filter(r=>r.category===c&&r.pass).length}]))};
fs.writeFileSync(new URL('evaluation_results.json',root),JSON.stringify({summary,results},null,2)+'\n');
const columns=['id','category','planted_discrepancy','opening','expected_balance','online_reported','till_reported','stale_channel','expected_alert_channels','actual_alert_channels','online_status','till_status','online_variance','till_variance','ledger_rows','expected_ledger_rows','missed_webhooks','recovered_webhooks','pass','errors'];
function csv(v){if(Array.isArray(v))v=v.join('|');if(v==null)v='';return '"'+String(v).replaceAll('"','""')+'"'}
fs.writeFileSync(new URL('evaluation_results.csv',root),columns.join(',')+'\n'+results.map(r=>columns.map(k=>csv(r[k])).join(',')).join('\n')+'\n');
console.log(JSON.stringify(summary,null,2));
if(summary.passed!==100)process.exitCode=1;
