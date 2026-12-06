// "Atualizar vendas agora": the same incremental window as the scheduled
// Sincronização de Vendas (last finished day up to today), paged by 100.
// Shared by Central de Automação and Vendas.
(function(){
 "use strict";
 const FRESH_MINUTES=30;
 async function call(unit,body){
  const r=await fetch('/api/evo-config?route=service-sales-sync&unit='+encodeURIComponent(unit),{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||!d.ok)throw Error(d.error||('HTTP '+r.status));
  return d;
 }
 const stamp=t=>t?Date.parse(String(t).replace(' ','T')+(/[zZ]|[+-]\d\d:\d\d$/.test(String(t))?'':'Z')):NaN;
 // Minutes since the last finished run that already covers today (null if none).
 function minutesFresh(s){
  if(!s?.lastDone||s.lastDone.date_to!==s.today)return null;
  const t=stamp(s.lastDone.updated_at);return Number.isFinite(t)?Math.max(0,Math.round((Date.now()-t)/60000)):null;
 }
 async function run(unit,{from,to,runId,onProgress=()=>{}}){
  let skip=0,requests=0,saved=0,contracts=0,receivables=0;
  for(let page=0;page<40;page++){
   let d;
   for(let tries=0;;tries++){
    try{d=await call(unit,{action:'page',from,to,skip,runId});break}
    catch(e){
     if(!/429/.test(e.message)||tries>=5)throw e;
     for(let w=60;w>0;w--){onProgress({waiting:w,tries:tries+1,skip,requests,saved});await new Promise(ok=>setTimeout(ok,1000))}
    }
   }
   requests++;saved+=d.saved||0;contracts+=d.contracts||0;receivables+=d.receivables||0;skip=d.nextSkip;
   onProgress({requests,skip,saved,contracts,receivables,done:!!d.done});
   if(d.done)return {requests,saved,contracts,receivables,done:true};
  }
  return {requests,saved,contracts,receivables,done:false};
 }
 // ask(message) decides whether to go on when the data is already fresh.
 async function runNow(unit,{onProgress,ask=m=>confirm(m)}={}){
  const s=await call(unit);
  if(s.running)throw Error('Já existe uma sincronização de vendas em andamento. Aguarde alguns minutos.');
  const fresh=minutesFresh(s);
  if(fresh!=null&&fresh<FRESH_MINUTES&&!ask('As vendas foram atualizadas há '+(fresh<1?'menos de 1 minuto':fresh+(fresh===1?' minuto':' minutos'))+'. Atualizar de novo mesmo assim? Isso consome requisições da EVO.'))return {skipped:true,status:s};
  const w=s.window,runId='manual-now-'+unit+'-'+w.to+'-'+Date.now().toString(36);
  const result=await run(unit,{from:w.from,to:w.to,runId,onProgress});
  return {...result,from:w.from,to:w.to};
 }
 window.cpSalesSync={status:unit=>call(unit),run,runNow,minutesFresh,stamp};
})();
