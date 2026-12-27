const channels=new Set(['online','offline']);
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const timestamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&!Number.isNaN(Date.parse(v));
function validEvent(e,channel){return e&&e.channel===channel&&typeof e.id==='string'&&e.id.length<=80&&e.id.startsWith(channel+':')&&['sale','return'].includes(e.type)&&Number.isInteger(e.qty)&&e.qty>0&&e.qty<=1000&&timestamp(e.time)}
export default async function handler(req){
 const meta={name:'Stockline mock source API',version:'1',simulation:true,storage:'none',operations:['webhook','snapshot']};
 if(req.method==='GET')return json(meta);
 if(req.method!=='POST')return json({error:'Use GET for schema or POST for a mock response'},405);
 let body;try{const raw=await req.text();if(raw.length>250000)return json({error:'Demo payload too large'},413);body=JSON.parse(raw)}catch{return json({error:'Invalid JSON'},400)}
 if(!body||!channels.has(body.channel))return json({error:'Invalid channel'},400);
 const {channel,operation}=body;
 if(body.available!==true)return json({error:'Simulated source unavailable',channel},503);
 if(operation==='webhook'){
   if(!validEvent(body.event,channel))return json({error:'Invalid event'},400);
   return json({channel,event:body.event,simulation:true},200);
 }
 if(operation!=='snapshot'||!timestamp(body.cutoff)||!Number.isInteger(body.stock)||body.stock<0||!Array.isArray(body.events)||body.events.length>1000||body.events.some(e=>!validEvent(e,channel)||e.time>body.cutoff))return json({error:'Invalid snapshot payload'},400);
 // Completeness is a deliberate simulation assumption: caller supplies complete mock-source history.
 return json({channel,complete_through:body.cutoff,reported_stock:body.stock,events:body.events,simulation:true});
}
export const config={path:'/api/mock-source'};
