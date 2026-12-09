import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {trialFunnel,trialFunnelSend,recordProgress} from '../lib/trial-funnel.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const db={prepare:stmt,batch:async l=>{const out=[];for(const s of l)out.push(await s.run());return out}};
sql.exec(`CREATE TABLE trial_leads(id TEXT PRIMARY KEY,cpf_hash TEXT,evo_member_id TEXT,evo_prospect_id TEXT,first_name TEXT,last_name TEXT,phone TEXT,verified_at TEXT,member_id INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE trial_holds(id TEXT,member_id INTEGER,id_configuration INTEGER,activity_date TEXT,bike INTEGER,state TEXT,created_at INTEGER);
CREATE TABLE club_pix_orders(id TEXT,member_id INTEGER,item_name TEXT,status TEXT,amount_cents INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE members(id INTEGER PRIMARY KEY,cpf_hash TEXT,evo_member_id INTEGER);
CREATE TABLE trial_lookups(cpf_hash TEXT,result TEXT,session_id TEXT,evo_member_id TEXT,evo_prospect_id TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE useful_link_sessions(link_slug TEXT,session_id TEXT,variant TEXT);
CREATE TABLE useful_link_tracking_v2(id INTEGER PRIMARY KEY,link_slug TEXT,session_id TEXT,event_type TEXT,step TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const lead=(id,cpf,name,verified,member)=>sql.prepare("INSERT INTO trial_leads(id,cpf_hash,first_name,last_name,phone,verified_at,member_id) VALUES(?,?,?,?,?,?,?)").run(id,cpf,name,'Silva','11987654321',verified?'2026-12-08 10:00:00':null,member);
// A: só pediu o código. B: confirmou e escolheu a aula. C: escolheu a bike (registrado pela página).
// D: gerou o Pix e não pagou. E: pagou (com um cadastro anterior não confirmado, contado uma vez).
lead('a','hA','Ana',false,null);
lead('b','hB','Bruno',true,2);
lead('c','hC','Carla',true,3);
lead('d','hD','Davi',true,4);
lead('e0','hE','Eva',false,null);lead('e','hE','Eva',true,5);
await recordProgress(db,2,{stage:'class',date:'2026-12-10',time:'18:30'});
await recordProgress(db,3,{stage:'bike',date:'2026-12-10',time:'19:30',bike:7});
assert.equal(await recordProgress(db,3,{stage:'hack'}),false);
sql.prepare("INSERT INTO trial_holds VALUES('h4',4,1,'2026-12-11',9,'waiting',?)").run(Date.now());
sql.prepare("INSERT INTO club_pix_orders(id,member_id,item_name,status,amount_cents) VALUES('o4',4,'Aula Experimental','expired',3000)").run();
sql.prepare("INSERT INTO trial_holds VALUES('h5',5,1,'2026-12-11',12,'booked',?)").run(Date.now());
sql.prepare("INSERT INTO club_pix_orders(id,member_id,item_name,status,amount_cents) VALUES('o5',5,'Aula Experimental','approved',3000)").run();
for(const s of ['s1','s2','s3','s4','s5','s6'])sql.prepare("INSERT INTO useful_link_sessions VALUES('aula-experimental',?,'v3')").run(s),sql.prepare("INSERT INTO useful_link_tracking_v2(link_slug,session_id,event_type,step) VALUES('aula-experimental',?,'page_view','')").run(s);
sql.prepare("INSERT INTO useful_link_sessions VALUES('aula-experimental','old','v1')").run();sql.prepare("INSERT INTO useful_link_tracking_v2(link_slug,session_id,event_type,step) VALUES('aula-experimental','old','page_view','')").run();
sql.prepare("INSERT INTO useful_link_tracking_v2(link_slug,session_id,event_type,step) VALUES('aula-experimental','s6','period_choice','morning_free')").run();
// s1 voltou mais duas vezes: 6 visitantes únicos, 8 aberturas.
for(let i=0;i<2;i++)sql.prepare("INSERT INTO useful_link_tracking_v2(link_slug,session_id,event_type,step) VALUES('aula-experimental','s1','page_view','')").run();

// CPFs digitados antes do cadastro. Fora do cadastro: um aluno ativo, um sem telefone (recepção) e um que
// voltou só para ver a aula já comprada (fora da conta).
const look=(h,r,sess=null)=>sql.prepare("INSERT INTO trial_lookups(cpf_hash,result,session_id,created_at) VALUES(?,?,?,datetime('now','-5 minutes'))").run(h,r,sess);
look('hA','new','s1');look('hB','new');look('hC','new');look('hD','found');look('hE','new');look('hE','new');look('hS','student');look('hN','no_phone');look('hR','returning');
let f=await trialFunnel(db,'30');
assert.deepEqual(f.counts,{opened:6,views:8,morning:1,cpf:7,started:5,signed:4,bike:3,pix:2,paid:1,booked:1,linked:1});
assert.deepEqual(f.exits,{cpf:{student:1,used:0,reception:1,stopped:0}});
assert.deepEqual(f.outside,{returning:1,before:0});
assert.deepEqual(Object.fromEntries(Object.entries(f.groups).map(([k,v])=>[k,v.map(p=>p.name)])),{started:['Ana Silva'],signed:['Bruno Silva'],bike:['Carla Silva'],pix:['Davi Silva'],rescue:[]});
assert.match(f.groups.signed[0].detail,/10\/12 · 18:30/);
assert.match(f.groups.bike[0].detail,/bike 07/);
assert.match(f.groups.pix[0].detail,/expirou/);
assert.equal(f.groups.started[0].verified,false);
assert.equal(f.groups.pix[0].phone,'(11) 98765-4321');
assert.ok(!JSON.stringify(f).includes('hA'),'no CPF hash in the answer');

// Envio: só quem está na etapa, texto com {nome} e {link}, sem repetir em seguida.
const sent=[];const deps={sendText:async(phone,text)=>{sent.push([phone,text])},now:()=>Date.now()};
await assert.rejects(trialFunnelSend(db,deps,{stage:'pix',ids:['d'],text:'Oi {nome}, volte: {link}'},'adm'),/CONFIRMACAO/);
let r=await trialFunnelSend(db,deps,{stage:'pix',ids:['d','b'],text:'Oi {nome}, volte: {link}',confirm:true},'adm');
assert.equal(r.sent,1);assert.equal(r.notInStage,1);
assert.match(sent[0][1],/^Oi Davi, volte: https:\/\/clubpopfit\.com\.br\/aula-experimental\?r=[a-z2-9]{10}$/);
// Resgatados: quem clica no link da mensagem; pagou depois do clique conta na conversão.
{
  const {recordRescueClick}=await import('../lib/trial-funnel.mjs');
  const ref=sent[0][1].split('?r=')[1];
  let g=await trialFunnel(db,'30');assert.deepEqual(g.rescued,{contacted:1,rescued:0,paid:0});
  assert.equal(await recordRescueClick(db,{ref:'invalido!'}),false);
  assert.equal(await recordRescueClick(db,{ref,session:'visit-1234'}),true);
  assert.equal(await recordRescueClick(db,{ref}),true,'second click keeps the first time');
  sql.prepare("INSERT INTO trial_contacts(id,cpf_hash,stage,status,actor,ref,clicked_at,created_at) VALUES('cE','hE','pix','sent','adm','eeeeeeeeee',datetime('now','-2 hours'),datetime('now','-3 hours'))").run();
  g=await trialFunnel(db,'30');assert.deepEqual(g.rescued,{contacted:2,rescued:2,paid:1});
  sql.prepare("DELETE FROM trial_contacts WHERE id='cE'").run();
}
r=await trialFunnelSend(db,deps,{stage:'pix',ids:['d'],text:'Oi {nome}, volte: {link}',confirm:true},'adm');
assert.equal(r.recent,1);assert.equal(sent.length,1);
f=await trialFunnel(db,'30');
assert.ok(f.groups.pix[0].contacted);
// Falha do WhatsApp fica registrada como falha e não bloqueia um novo envio.
r=await trialFunnelSend(db,{sendText:async()=>{throw Error('off')}},{stage:'signed',ids:['b'],text:'Oi {nome}!!!!',confirm:true},'adm');
assert.equal(r.failed,1);
assert.equal((await trialFunnel(db,'30')).groups.signed[0].contacted,null);

// Fluxo do ChatPro, sozinho ou depois do texto.
const calls=[];const fdeps={sendText:async(ph,t)=>calls.push(['text',t]),sendFlow:async(ph,f)=>calls.push(['flow',f]),now:()=>Date.now()};
await assert.rejects(trialFunnelSend(db,fdeps,{stage:'bike',ids:['c'],mode:'flow',flowId:'abc',confirm:true},'adm'),/FLUXO_INVALIDO/);
r=await trialFunnelSend(db,fdeps,{stage:'bike',ids:['c'],mode:'flow',flowId:'123',confirm:true},'adm');
assert.equal(r.sent,1);assert.deepEqual(calls,[['flow',123]]);
calls.length=0;
r=await trialFunnelSend(db,fdeps,{stage:'started',ids:['a'],mode:'both',flowId:'77',text:'Oi {nome}, bora?',confirm:true},'adm');
assert.deepEqual(calls,[['text','Oi Ana, bora?'],['flow',77]]);
f=await trialFunnel(db,'30');
assert.equal(f.groups.started[0].contacted.mode,'both');assert.equal(f.groups.started[0].contacted.flowId,'77');
// Texto entregue e fluxo com falha: conta como contato (não repete) e aparece como parcial.
const sql2=sql;sql2.prepare("DELETE FROM trial_contacts WHERE stage='signed'").run();
r=await trialFunnelSend(db,{sendText:async()=>{},sendFlow:async()=>{throw Error('x')}},{stage:'signed',ids:['b'],mode:'both',flowId:'5',text:'Oi {nome} tudo bem?',confirm:true},'adm');
assert.equal(r.partial,1);assert.equal(r.failed,0);
assert.ok((await trialFunnel(db,'30')).groups.signed[0].contacted);
console.log('trial-funnel ok');

const {saveRule,recordReply,saveRuleSteps,saveFollowupSettings,inWindow,FOLLOWUP_DEFAULTS}=await import('../lib/trial-followup.mjs');
const {tickTrialFollowup,LOST_STAGES,SEND_MODES}=await import('../lib/trial-funnel.mjs');
await saveRule(db,{stage:'started',enabled:true,mode:'text',text:'Teste de mensagem'},LOST_STAGES,SEND_MODES);
sql.exec("UPDATE trial_rules SET enabled_at=unixepoch()-7200");
lead('new','new','Nova',false,null);
sql.exec("UPDATE trial_leads SET created_at=datetime('now','-31 minutes'),evo_prospect_id='91' WHERE id='new'");
const due=()=>sql.exec("UPDATE trial_followup SET due=unixepoch()-1 WHERE cpf='new'");
const get=()=>sql.prepare("SELECT * FROM trial_followup WHERE cpf='new'").get();
// Sending window open all day for this test; the window itself is tested below.
await saveFollowupSettings(db,{firstMin:30,secondH:24,thirdH:48,rescueH:24,windowFrom:'00:00',windowTo:'23:59'},'adm');
// One message per attempt: text, text, ChatPro flow.
await saveRuleSteps(db,{stage:'started',enabled:true,steps:[{mode:'text',text:'Primeira {nome} mensagem'},{mode:'text',text:'Segunda {nome} mensagem'},{mode:'flow',flowId:'42'}]},LOST_STAGES,SEND_MODES);
await assert.rejects(saveRuleSteps(db,{stage:'started',enabled:true,steps:[{mode:'text',text:'Primeira mensagem'},{mode:'flow',flowId:''},{mode:'text',text:'Terceira mensagem'}]},LOST_STAGES,SEND_MODES),/FLUXO_INVALIDO_TENTATIVA_2/);
sql.exec("UPDATE trial_rules SET enabled_at=unixepoch()-7200");
let delivered=0;const got=[];const gap=()=>get().due-Math.floor(Date.now()/1000);
for(let i=1;i<=3;i++){
  due();await tickTrialFollowup(db,async(ph,text,name,flow)=>{delivered++;got.push(flow||text)});assert.equal(get().attempt,i);
  // 2ª tentativa 24h depois da 1ª; 3ª 48h depois da 2ª; resgate 24h depois da 3ª.
  const want=[0,24,48,24][i]*3600;assert.ok(Math.abs(gap()-want)<5,'attempt '+i+' next in '+gap());
  await tickTrialFollowup(db,async()=>{delivered++});assert.equal(delivered,i);
}
assert.deepEqual(got,['Primeira Nova mensagem','Segunda Nova mensagem',42]);
// Fora do horário de envio, espera a abertura da janela (horário de Brasília).
const at=(h,m)=>Date.UTC(2026,11,9,h+3,m)/1000;
assert.equal(inWindow(FOLLOWUP_DEFAULTS,at(10,0)),at(10,0));
assert.equal(inWindow(FOLLOWUP_DEFAULTS,at(6,30)),at(8,0));
assert.equal(inWindow(FOLLOWUP_DEFAULTS,at(22,15)),at(8,0)+86400);
await assert.rejects(saveFollowupSettings(db,{firstMin:10,secondH:24,thirdH:48,rescueH:24,windowFrom:'08:00',windowTo:'21:00'},'adm'),/INTERVALO/);
due();await tickTrialFollowup(db,async()=>{delivered++});assert.equal(get().state,'rescue');
const reception=(unit,date,status)=>sql.prepare("INSERT OR REPLACE INTO evo_prospect_reservations(unit,session_id,prospect_id,activity_date,start_time,status) VALUES(?,'session','91',?,'18:00',?)").run(unit,date,status);
const future='2099-01-01';
reception('gym',future,'');reception('bike','2020-01-01','');reception('bike',future,'cancelada');assert.equal(get().state,'rescue');
reception('bike',future,'');assert.equal(get().state,'booked');
f=await trialFunnel(db);assert.ok(f.completed.some(p=>p.id==='new'));assert.ok(!f.rescue.some(p=>p.id==='new'));
lead('resp','reply','Resposta',false,null);
await recordReply(db,'5511987654321');
assert.equal(sql.prepare("SELECT state FROM trial_followup WHERE cpf='reply'").get().state,'replied');
sql.exec("UPDATE trial_leads SET verified_at=CURRENT_TIMESTAMP,member_id=88 WHERE id='resp'");
assert.equal(sql.prepare("SELECT stage FROM trial_followup WHERE cpf='reply'").get().stage,'signed');
// Listas por tentativa e "enviar agora".
{
  const {trialFollowupSendNow}=await import('../lib/trial-funnel.mjs');
  lead('now1','now1','Agora',false,null);lead('now2','now2','Depois',false,null);
  sql.exec("UPDATE trial_leads SET created_at=datetime('now','-5 minutes') WHERE id IN ('now1','now2')");
  let f=await trialFunnel(db);
  const l0=f.lists.started['0'].map(x=>x.id);assert.ok(l0.includes('now1')&&l0.includes('now2'));
  assert.ok(f.lists.started['0'].every(x=>/•••••-\d{4}$/.test(x.phone)),'telefone mascarado');
  await assert.rejects(trialFollowupSendNow(db,async()=>{},{stage:'started',attempt:0},'adm'),/CONFIRMACAO/);
  await assert.rejects(trialFollowupSendNow(db,async()=>{},{stage:'signed',attempt:0,confirm:true},'adm'),/DISPARO_DESLIGADO/);
  // Envia a 1ª já, sem esperar os 30 minutos; a 2ª fica para 24h a partir de agora.
  const msgs=[];let r=await trialFollowupSendNow(db,async(ph,t)=>msgs.push(t),{stage:'started',attempt:0,confirm:true},'adm');
  assert.equal(r.sent,2);assert.ok(msgs.includes('Primeira Agora mensagem'));
  const row=sql.prepare("SELECT * FROM trial_followup WHERE cpf='now1'").get();
  assert.equal(row.attempt,1);assert.ok(Math.abs(row.due-Math.floor(Date.now()/1000)-24*3600)<5);
  f=await trialFunnel(db);assert.ok(f.lists.started['1'].some(x=>x.id==='now1'));assert.ok(!(f.lists.started['0']||[]).some(x=>x.id==='now1'));
  // A 2ª logo em seguida esbarra na proteção de 20h.
  r=await trialFollowupSendNow(db,async()=>msgs.push('x'),{stage:'started',attempt:1,confirm:true},'adm');
  assert.equal(r.sent,0);assert.equal(r.recent,2);
  // Quem aguarda o resgate vai para o Resgate na hora.
  sql.exec("UPDATE trial_followup SET attempt=3 WHERE cpf='now2'");
  r=await trialFollowupSendNow(db,async()=>{},{stage:'started',attempt:3,confirm:true},'adm');
  assert.equal(r.moved,1);assert.equal(sql.prepare("SELECT state FROM trial_followup WHERE cpf='now2'").get().state,'rescue');
  f=await trialFunnel(db);assert.ok(f.lists.started.rescue.some(x=>x.id==='now2'));
  // Cadastros sem CPF registrado antes ficam fora da conta do funil.
  assert.equal(f.counts.cpf,7);assert.equal(f.counts.started,5);assert.equal(f.outside.before,4);
}
console.log('trial-followup ok');
// Período mensal (horário de Brasília): começa no dia 1 às 00:00 BRT e termina no dia 1 do mês seguinte.
{
  const {funnelPeriod,currentMonth}=await import('../lib/trial-funnel.mjs');
  const dec=funnelPeriod('2026-12');
  assert.equal(dec.key,'2026-12');assert.equal(dec.from,Date.UTC(2026,11,1,3));assert.equal(dec.to,Date.UTC(2027,0,1,3));
  assert.equal(dec.where('x')," x>='2026-12-01 03:00:00' AND x<'2027-01-01 03:00:00'");
  // 30/11 às 23:30 em Brasília (01/12 02:30 UTC) ainda é novembro.
  assert.equal(currentMonth(Date.UTC(2026,11,1,2,30)),'2026-11');assert.equal(currentMonth(Date.UTC(2026,11,1,3,0)),'2026-12');
  assert.equal(funnelPeriod('lixo',Date.UTC(2026,11,9)).key,'2026-12','invalid → current month');
  assert.equal(funnelPeriod('',Date.UTC(2027,0,5)).key,'2027-01');
  const {trialFunnel}=await import('../lib/trial-funnel.mjs');
  const now=currentMonth(),[y,m]=now.split('-').map(Number),prev=m===1?(y-1)+'-12':y+'-'+String(m-1).padStart(2,'0');
  assert.ok((await trialFunnel(db,now)).counts.cpf>0,'this month has the test data');
  const old=await trialFunnel(db,prev);assert.equal(old.counts.cpf,0);assert.equal(old.counts.opened,0);assert.equal(old.counts.started,0);assert.equal(old.period,prev);
}
{
  const {monthsSince,trialFunnel,currentMonth}=await import('../lib/trial-funnel.mjs');
  assert.deepEqual(monthsSince('2026-12',Date.UTC(2027,1,10)),['2026-12','2027-01','2027-02']);
  assert.deepEqual(monthsSince('2026-12',Date.UTC(2026,10,10)),[]);
  // Gráfico: o mês atual tem os mesmos números do funil desse mês.
  const cur=currentMonth(),g=await trialFunnel(db,cur),row=g.monthly.find(x=>x.month===cur);
  if(row)assert.deepEqual(row,{month:cur,opened:g.counts.opened,cpf:g.counts.cpf,paid:g.counts.paid,contacted:g.rescued.contacted,rescued:g.rescued.rescued,rescuedPaid:g.rescued.paid});
}
console.log('trial-funnel month ok');
