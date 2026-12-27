import handler from './netlify/functions/mock-api.mjs';import assert from 'node:assert/strict';
const req=body=>new Request('https://example.com/api/mock-source',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const cutoff='2026-12-27T12:05:00.000Z',event={id:'offline:1',channel:'offline',type:'sale',qty:3,time:'2026-12-27T12:01:00.000Z'};
let r=await handler(req({channel:'offline',operation:'snapshot',available:true,stock:7,cutoff,events:[event]}));assert.equal(r.status,200);let out=await r.json();assert.equal(out.complete_through,cutoff);assert.equal(out.events[0].qty,3);
r=await handler(req({channel:'offline',operation:'snapshot',available:false,stock:7,cutoff,events:[]}));assert.equal(r.status,503);
r=await handler(req({channel:'online',operation:'webhook',available:true,event}));assert.equal(r.status,400);
r=await handler(req({channel:'offline',operation:'webhook',available:true,event}));assert.equal(r.status,200);assert.equal((await r.json()).event.id,'offline:1');
r=await handler(req({channel:'offline',operation:'snapshot',available:true,stock:7,cutoff,events:[{...event,time:'2026-12-27T12:10:00.000Z'}]}));assert.equal(r.status,400);
console.log('PASS: HTTP mock snapshot, unavailable source, channel validation, webhook and future-event rejection.');
import StockLab from './sandbox.js';import init from './sql-wasm.js';import fs from 'node:fs';
const SQL=await init({wasmBinary:fs.readFileSync(new URL('./sql-wasm.wasm',import.meta.url))});const lab=new StockLab(SQL,fs.readFileSync(new URL('./check.sql',import.meta.url),'utf8'),10);
const realFetch=global.fetch;global.fetch=(url,options)=>handler(new Request('https://test.local'+url,options));
try{
 await lab.movementHttp('offline','sale',3,true);assert.equal(lab.snapshot().movements.length,0);
 await lab.runHttp('both',true);assert.equal(lab.snapshot().movements.length,1);assert.equal(lab.check().find(r=>r.channel==='online').variance,3);
 await lab.runHttp();assert.equal(lab.snapshot().movements.length,1);assert.equal(lab.snapshot().history.length,1);
 lab.changeReported('online',7);lab.setAvailable('offline',false);await lab.runHttp();assert.equal(lab.snapshot().alerts[0].state,'OPEN');
 lab.setAvailable('offline',true);await lab.runHttp();assert.equal(lab.snapshot().alerts[0].state,'RESOLVED');
 console.log('PASS: HTTP handler to SQLite integration, recovery, replay, stale feed and automatic resolution.');
}finally{global.fetch=realFetch}
