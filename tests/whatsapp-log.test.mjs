// Central do WhatsApp: one record per WhatsApp sent or tried, masked phone, filters, daily counter, purge,
// and a guard that every ChatPro send in the worker is recorded.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {logWhatsapp,trackWhatsapp,whatsappLogList,whatsappLogSummary,purgeWhatsappLog,maskPhone,resetWhatsappLogForTests,KEEP_DAYS} from '../lib/whatsapp-log.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:r.changes}}}});
const db={prepare:q=>stmt(q)};
resetWhatsappLogForTests();

assert.equal(maskPhone('5521987654321'),'(21) •••••-4321');
assert.equal(maskPhone('21987654321'),'(21) •••••-4321');
assert.equal(maskPhone('(21) 3333-1234'),'(21) •••••-1234');
assert.equal(maskPhone(''),'');

const DAY=86400000,now=Date.parse('2026-12-11T15:00:00-03:00');
await logWhatsapp(db,{source:'birthday',unit:'bike',member:12,name:'Ana Paula',phone:'5521987654321',flow:123,label:'Parabéns de aniversário',status:'sent'},now-2*DAY);
await logWhatsapp(db,{source:'trial',unit:'bike',name:'Bruno Lima',phone:'21911112222',label:'Código de verificação',status:'sent'},now-3600000);
await logWhatsapp(db,{source:'new_students',unit:'gym',name:'Carla Dias',phone:'21933334444',flow:9,status:'failed',error:'CONTATO_NAO_CADASTRADO_NO_CHATPRO'},now-1800000);
await logWhatsapp(db,{source:'absence',unit:'bike',name:'Davi Reis',status:'skipped',error:'AUTOMACAO_PAUSADA'},now-60000);
await logWhatsapp(db,{source:'nao-existe',name:'Origem desconhecida',status:'weird'},now-30000);
await logWhatsapp(db,{source:'birthday',name:'Antigo',phone:'21900000000',status:'sent'},now-(KEEP_DAYS+5)*DAY);

// Stored masked; codes/PINs never stored (only the label).
const raw=sql.prepare('SELECT * FROM club_whatsapp_log ORDER BY id').all();
assert.ok(raw.every(r=>!/\d{8,}/.test(String(r.phone_mask||''))),'no full phone stored');
assert.equal(raw[1].label,'Código de verificação');
assert.deepEqual([raw[4].source,raw[4].status],['manual','sent'],'unknown values fall back');

// Filters.
const f={from:'2026-12-04',to:'2026-12-11'};
let l=await whatsappLogList(db,f,now);assert.deepEqual(l.items.map(x=>x.name),['Origem desconhecida','Davi Reis','Carla Dias','Bruno Lima','Ana Paula']);
assert.deepEqual((await whatsappLogList(db,{...f,source:'trial'},now)).items.map(x=>x.name),['Bruno Lima']);
assert.deepEqual((await whatsappLogList(db,{...f,status:'failed'},now)).items.map(x=>[x.name,x.error]),[['Carla Dias','CONTATO_NAO_CADASTRADO_NO_CHATPRO']]);
assert.deepEqual((await whatsappLogList(db,{...f,unit:'gym'},now)).items.map(x=>x.name),['Carla Dias']);
assert.deepEqual((await whatsappLogList(db,{...f,q:'ana'},now)).items.map(x=>x.name),['Ana Paula']);
assert.deepEqual((await whatsappLogList(db,{...f,q:'%'},now)).items,[],'LIKE wildcards are escaped');
assert.deepEqual((await whatsappLogList(db,{from:'2026-12-11',to:'2026-12-11'},now)).items.length,4,'today only');
// "Ver mais": pages of 2.
l=await whatsappLogList(db,{...f,limit:2},now);assert.equal(l.more,true);
const l2=await whatsappLogList(db,{...f,limit:2,before:l.next},now);assert.deepEqual(l2.items.map(x=>x.name),['Carla Dias','Bruno Lima']);
// The list reads through an index (no full scan of the log).
const plan=sql.prepare("EXPLAIN QUERY PLAN SELECT id FROM club_whatsapp_log WHERE created_at>=? AND created_at<? AND source=? ORDER BY id DESC LIMIT 51").all(0,1,'x').map(r=>r.detail).join(' ');
assert.match(plan,/USING (COVERING )?INDEX idx_whatsapp_log_(source|time)/,plan);

// Summary from the daily counter.
const s=await whatsappLogSummary(db,now);
assert.deepEqual([s.today.sent,s.today.failed,s.today.skipped],[2,1,1]);
assert.deepEqual([s.week.sent,s.week.failed,s.week.skipped],[3,1,1]);
assert.deepEqual(s.week.by_source.birthday,{sent:1,failed:0,skipped:0});

// trackWhatsapp: keeps the send result/error and records it.
assert.equal(await trackWhatsapp(db,{source:'pin',name:'Eva'},async()=>'ok'),'ok');
await assert.rejects(trackWhatsapp(db,{source:'pin',name:'Fabio'},async()=>{throw Error('CHATPRO_HTTP_500')}),/CHATPRO_HTTP_500/);
await assert.rejects(trackWhatsapp(db,{source:'journey',name:'Gabi'},async()=>{throw Object.assign(Error('ETAPA_MUDOU'),{skipped:true})}));
assert.deepEqual(sql.prepare("SELECT name,status,error FROM club_whatsapp_log WHERE source IN ('pin','journey') ORDER BY id").all().map(r=>[r.name,r.status,r.error]),
 [['Eva','sent',null],['Fabio','failed','CHATPRO_HTTP_500'],['Gabi','skipped','ETAPA_MUDOU']]);
// A broken database never breaks the send.
assert.equal(await logWhatsapp({prepare:()=>{throw Error('D1 fora')}},{source:'pin',status:'sent'}),false);
assert.equal(await trackWhatsapp({prepare:()=>{throw Error('D1 fora')}},{source:'pin'},async()=>42),42);

// Purge: older than 90 days goes away.
await purgeWhatsappLog(db,now);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM club_whatsapp_log WHERE name='Antigo'").get().n,0);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM club_whatsapp_log").get().n,8);

// Guard: every ChatPro send in the worker is recorded in the Central do WhatsApp.
const L=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8').split('\n');
const sends=L.map((l,i)=>[l,i]).filter(([l])=>/send_flow\/|send_message\//.test(l));
assert.ok(sends.length>=10,'found the send sites');
for(const [l,i] of sends){const ctx=L.slice(Math.max(0,i-40),i+6).join('\n');assert.ok(/trackWhatsapp|logWhatsapp|chatproSendTextRaw/.test(ctx),'WhatsApp send not recorded at line '+(i+1)+': '+l.trim().slice(0,80))}
// The admin test tool (Vercel) records its sends too.
assert.match(readFileSync(new URL('../api/promo-numbers.js',import.meta.url),'utf8'),/recordTest\(req,true[\s\S]*recordTest\(req,false/);
console.log('PASS Central do WhatsApp: masked record, filters, pages, daily summary, skipped/failed, purge, every send recorded');
