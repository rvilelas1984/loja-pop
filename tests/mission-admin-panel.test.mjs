import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {missionWinners,missionWhatsappList,loyaltyPending,loyaltyMessageText,LOYALTY_DEFAULT_TEXT} from '../lib/mission-admin-panel.mjs';
import {loyaltyAfterAttendance} from '../lib/loyalty-mission.mjs';
import {claimMissionPopCredit} from '../lib/mission-pop-credit.mjs';
import {missionQueueTick} from '../lib/mission-whatsapp-queue.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,amount_cents INTEGER DEFAULT 0,currency_quantity INTEGER DEFAULT 0,payment_mode TEXT,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,redemption_type TEXT,reference_id TEXT,status TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT UNIQUE,requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,evo_member_id TEXT,gym_client_id TEXT);
INSERT INTO members VALUES(1,'Ana Maria','Teste','100',NULL),(2,'Bia','Teste','200',NULL),(3,'Caio','Teste','300',NULL);`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
const add=(evo,n)=>{for(let i=1;i<=n;i++){const d='2026-12-'+String(i).padStart(2,'0');sql.prepare("INSERT OR IGNORE INTO evo_member_attendance VALUES('bike',?,?,?,'07:00')").run(evo,d+'a',d+'T07:00:00')}};
add('100',8);add('200',9);add('300',3);add('999',10); // 999 sem cadastro no Club Pop

const mission={id:'fid',type:'loyalty',name:'FIEL AO POP',unit:'bike',status:'Ativo',start:'2026-12-01',end:'2027-06-30',eligibility:'all',
 goals:[{id:'goal-1',value:8,rewards:[{type:'pop_credit',amount:1,days:15}]}],loyaltyMessage:{enabled:true,text:LOYALTY_DEFAULT_TEXT}};
const today='2026-12-23';

// Texto com variáveis.
assert.equal(loyaltyMessageText('Oi {nome}, {dias} aulas em {mes}: {premio} ({missao})',{member:{first_name:'Ana Maria'},mission,days:8,month:'2026-12'}),'Oi Ana, 8 aulas em dezembro: 1 Pop Crédito (FIEL AO POP)');

// Pendentes antes de entregar.
let p=await loyaltyPending(DB,{mission,today});
assert.deepEqual([p.total,p.pendingCredit,p.pendingMessage,p.noClub,p.need,p.month],[3,2,2,1,8,'2026-12']);
assert.deepEqual(p.rows.filter(r=>!r.noClub).map(r=>[r.name,r.days,r.credit,r.message]),[['Bia Teste',9,false,null],['Ana Maria Teste',8,false,null]]);

// Entrega (como o botão faz): crédito + texto de parabéns, uma vez só.
const sent=[];
const grant=(member,w,goal,n)=>claimMissionPopCredit(DB,{member,mission:w,goal,today,now:Date.parse('2026-12-23T12:00:00Z'),progress:async()=>n});
const sender=async(p)=>{sent.push({id:p.memberId,flow:p.flow,text:p.text});return 'sent'};
const drain=async()=>{let n=0;while(await missionQueueTick(DB,sender,new Date()))n++;return n};
let o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['100','200'],missions:[mission],today,grant});
assert.deepEqual([o.granted,o.queued,sent.length],[2,2,0]);
assert.equal((await missionWhatsappList(DB,{missions:[mission]}))[0].stateLabel,'Na fila');
{const q=JSON.parse(sql.prepare("SELECT payload FROM club_whatsapp_mission_dispatch WHERE member_id=1").get().payload);
 assert.equal(q.image.name,'Ana Maria');assert.ok(['a','b','c'].includes(q.image.design));assert.deepEqual([q.image.need,q.image.days,q.image.month,q.image.prize,q.image.unit],[8,8,'2026-12','1 Pop Crédito','bike']);}
assert.equal(await drain(),2);
assert.equal(sent[0].flow,null);assert.match(sent.find(x=>x.id===1).text,/^Parabéns, Ana! 🎉 .*dezembro com 8 aulas e ganhou 1 Pop Crédito!/);
o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['100','200'],missions:[mission],today,grant});await drain();
assert.deepEqual([o.granted,o.queued,sent.length],[0,0,2],'não repete');
assert.match(sent[0].text,/👉 https:\/\/clubpopfit\.com\.br\//,'link do Club Pop');
p=await loyaltyPending(DB,{mission,today});
assert.deepEqual([p.pendingCredit,p.pendingMessage],[0,0]);assert.ok(p.rows.filter(r=>!r.noClub).every(r=>r.credit&&r.message==='sent'));

// Mensagem desligada: crédito sai, texto não.
const off={...mission,id:'fid2',loyaltyMessage:{enabled:false,text:'x'}};
add('300',9);
o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['300'],missions:[off],today,grant});
assert.deepEqual([o.granted,o.queued],[1,0]);
// Últimos ganhadores e WhatsApp.
const w=await missionWinners(DB,{missions:[mission,off]});
assert.equal(w.length,3);assert.deepEqual(w.map(x=>[x.name,x.mission,x.prize,x.status]),[['Caio Teste','FIEL AO POP','1 Pop Crédito','COMPLETED'],['Bia Teste','FIEL AO POP','1 Pop Crédito','COMPLETED'],['Ana Maria Teste','FIEL AO POP','1 Pop Crédito','COMPLETED']].map((x,i)=>i===0?[x[0],'FIEL AO POP',x[2],x[3]]:x));
const wa=await missionWhatsappList(DB,{missions:[mission]});
assert.deepEqual(wa.map(x=>[x.kind,x.stateLabel,x.ok,x.mission]),[['text','Enviado',true,'FIEL AO POP'],['text','Enviado',true,'FIEL AO POP']]);
// Unidade do topo do admin: Bike Pop / Gym Pop filtram; vazio (Club Pop) mostra tudo.
assert.equal((await missionWinners(DB,{missions:[mission,off],unit:'bike'})).length,3);
assert.equal((await missionWinners(DB,{missions:[mission,off],unit:'gym'})).length,0);
assert.equal((await missionWhatsappList(DB,{missions:[mission],unit:'bike'})).length,2);
assert.equal((await missionWhatsappList(DB,{missions:[mission],unit:'gym'})).length,0);
assert.equal((await missionWhatsappList(DB,{missions:[mission],unit:'x'})).length,2);
assert.ok((await import('node:fs')).readFileSync(new URL('../admin-missoes.html',import.meta.url),'utf8').includes("window.addEventListener('cp:scopechange',()=>setTimeout(reloadMon,50))"));
// Missão criada antes da opção (sem loyaltyMessage): a mensagem fica ligada com o texto sugerido.
const old={...mission,id:'fid3'};delete old.loyaltyMessage;
o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['300'],missions:[old],today,grant});
assert.equal(o.queued,1);await drain();assert.match(sent.at(-1).text,/^Parabéns, Caio!/);

// Motor único: missões só entram na fila; quem envia é o motor, respeitando o minuto e o intervalo entre envios.
const {readFileSync}=await import('node:fs');
const eng=readFileSync(new URL('../lib/journey-engine.mjs',import.meta.url),'utf8'),wk=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
assert.match(eng,/missionQueueTick\(db,adapters\.missionSend,now,\{canSend:sends<MAX_SENDS_PER_TICK\}\)/);
assert.match(eng,/FROM club_whatsapp_mission_dispatch WHERE state IN \('sending','sent','send_uncertain'\)/);
const hook=wk.slice(wk.indexOf('async function loyaltyAttendanceHook'),wk.indexOf('// Imagem de parabéns da Missão Fidelidade (stories)'));
assert.ok(hook.length>100&&!/fetch\(|send_message|send_flow/.test(hook),'gancho da fidelidade não envia direto');
const ev=wk.slice(wk.indexOf('async function clubMissionWhatsappEvent'),wk.indexOf('async function clubContent'));
assert.ok(/queueMissionWhatsapp\(/.test(ev)&&!/send_flow/.test(ev),'missões de desafio também vão para a fila');
assert.match(wk,/missionSend:\(payload\)=>missionWhatsappSend\(env,payload\)/);
console.log('PASS mission-admin-panel');
