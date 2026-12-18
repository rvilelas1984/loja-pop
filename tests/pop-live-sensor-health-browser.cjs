// Central Pop Live → "Saúde dos sensores das bikes": carrega só ao abrir o bloco, mostra as bikes por
// gravidade com o que fazer, e funciona no celular.
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const root=path.join(__dirname,'..');
const REPORT={ok:true,days:14,classes:30,detailed_classes:2,failed_classes:1,unused:[34],limits:{battery:20,spikes:10,lost_s:120,rpm:200},bikes:[
 {bike:2,classes:20,problems:11,picos:11,sinal:0,sem_leitura:0,spikes:0,lost_s:0,rpm_top:250,detailed:0,status:'verificar',events:[{at:'2026-12-17T07:15:00',flags:['picos'],rpm_max:234,spikes:null,lost_s:null}]},
 {bike:7,classes:19,problems:10,picos:9,sinal:1,sem_leitura:1,spikes:14,lost_s:300,rpm_top:244,detailed:1,battery:85,battery_at:'2026-12-18T07:15:00',status:'verificar',events:[{at:'2026-12-18T07:15:00',flags:['picos','sinal'],rpm_max:160,spikes:14,lost_s:300}]},
 {bike:12,classes:15,problems:1,picos:0,sinal:0,sem_leitura:1,spikes:0,lost_s:0,rpm_top:173,detailed:0,status:'observar',events:[{at:'2026-12-17T19:15:00',flags:['sem_leitura'],rpm_max:null,spikes:null,lost_s:null}]},
 {bike:5,classes:18,problems:0,picos:0,sinal:0,sem_leitura:0,spikes:0,lost_s:0,rpm_top:198,detailed:1,battery:15,battery_at:'2026-12-18T07:15:00',status:'ok',events:[]}]};
(async()=>{const b=await chromium.launch();
 for(const vp of [{width:1280,height:900},{width:390,height:844}]){
  const p=await b.newPage({viewport:vp});const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(r=>{window.__calls=[];const R=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
   window.fetch=u=>{u=String(u);if(u.includes('action=sensors')){window.__calls.push(u);return R(r)}return R({ok:false,error:'NAO_AUTORIZADO'},401)}},REPORT);
  await p.goto('file://'+path.join(root,'admin-dispositivos-pop-live.html'));
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(()=>window.__calls.length),0,'fechado: não consulta');
  await p.click('#sensorPanel>summary');
  await p.waitForFunction(()=>document.querySelectorAll('.sh-bike').length===4);
  assert.match(await p.evaluate(()=>window.__calls[0]),/days=14/);
  const t=await p.textContent('#sensorPanel');
  assert.match(t,/30 aulas analisadas.*🔴 2 para verificar.*🟡 1 para observar.*🟢 1 OK/);
  assert.match(await p.textContent('.sh-bike.verificar'),/Bike 2.*Problema em 11 de 20 aulas: picos de RPM impossíveis \(11\).*Maior RPM: 250.*17\/12 07:15 · RPM 234 \(impossível\).*O que fazer: confira se o sensor está bem preso no pé de vela/);
  assert.match(await p.textContent('.sh-bike:nth-child(2)'),/Nas aulas com o app novo: 14 picos barrados, 5 min sem sinal.*Bateria: 85% \(18\/12 07:15\).*18\/12 07:15 · 14 picos barrados · 5 min sem sinal.*a pilha está boa \(85%\), então não é ela/);
  assert.match(await p.textContent('.sh-bike.observar'),/Bike 12.*sem nenhuma leitura \(1\).*17\/12 19:15 · sem leitura.*veja a bateria no card da bike.*só se estiver em 20% ou menos/);
  assert.doesNotMatch(await p.textContent('.sh-bike.observar'),/troque a pilha \(/,'sem bateria conhecida, não manda trocar');
  assert.match(await p.textContent('.sh-bike.ok'),/Bateria: 15%.*pilha fraca.*O que fazer: troque a pilha \(bateria em 15%\)\.$/);
  assert.doesNotMatch(await p.textContent('#sensorPanel'),/ímã/);
  assert.match(t,/Sem uso no período: bikes 34.*1 aula em que o tablet não salvou/);
  await p.selectOption('#shDays','30');await p.waitForFunction(()=>window.__calls.length===2);assert.match(await p.evaluate(()=>window.__calls[1]),/days=30/);
  const sw=await p.evaluate(()=>document.documentElement.scrollWidth);assert.ok(sw<=vp.width+1,'sem rolagem lateral');
  await p.locator('#sensorPanel').screenshot({path:path.join(root,'test-output','sensor-health-'+vp.width+'.png')}).catch(()=>{});
  assert.deepEqual(errors,[]);await p.close();
 }
 await b.close();console.log('PASS: Central Pop Live — saúde dos sensores das bikes (sob demanda, gravidade, o que fazer, celular)');
})().catch(e=>{console.error(e);process.exit(1)});
