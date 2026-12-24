// Missão Fidelidade no Gym Pop: Pop Crédito pedido pelo WhatsApp (botões) e lançado pela recepção.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loyaltyAfterAttendance,loyaltyProgress} from '../lib/loyalty-mission.mjs';
import {handleGymReply,parseGymReply,deliverGymRedeem,listGymRedeems,gymRedeemDaily,gymRedeemExpires,requestGymRedeemFromApp,createGymRedeem} from '../lib/gym-loyalty-redeem.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,evo_member_id TEXT,gym_client_id TEXT);
CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,redemption_type TEXT,reference_id TEXT,status TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT UNIQUE,requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
INSERT INTO members VALUES(1,'Ana','Silva',NULL,'77'),(2,'Bruno','Melo',NULL,'78');`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt};
const mission={id:'fg',type:'loyalty',name:'FIEL AO GYM',unit:'gym',status:'Ativo',start:'2026-12-01',eligibility:'all',gymRedeem:{flowId:11,fieldId:22,reminder:true,reminderDays:7},goals:[{id:'g1',value:2,rewards:[{type:'pop_credit',amount:1}]}]};
for(const [k,d] of [['a','2026-12-02'],['b','2026-12-05']])sql.prepare("INSERT INTO evo_member_attendance VALUES('gym','77',?,?,'07:00')").run(k,d);
const queue=()=>sql.prepare('SELECT rule_key,payload FROM club_whatsapp_mission_dispatch ORDER BY id').all().map(r=>({key:r.rule_key,...JSON.parse(r.payload)}));

assert.equal(gymRedeemExpires('2026-12'),'2027-01-31');assert.equal(gymRedeemExpires('2027-01'),'2027-02-28');

// Cartão completo: resgate "aguardando" + mensagem com a pergunta e os botões (código no campo do contato).
let r=await loyaltyAfterAttendance(DB,{unit:'gym',evoIds:['77'],missions:[mission],today:'2026-12-20',grant:()=>{throw Error('gym não lança crédito')}});
assert.equal(r.gymWaiting,1);
let row=sql.prepare('SELECT * FROM gym_loyalty_redeems').get();
assert.deepEqual([row.state,row.stamps,row.need,row.month,row.expires_on,row.credits],['waiting',2,2,'2026-12','2027-01-31',1]);
assert.match(row.reply_code,/^FG[0-9A-F]{24}$/);
let q=queue();assert.equal(q.length,1);
assert.ok(q[0].text.includes('Quer resgatar seu Pop Crédito agora?')&&q[0].text.includes('31/01')&&q[0].text.includes('Gym Pop'));
assert.deepEqual(q[0].buttons,{flow:11,field:22,code:row.reply_code});
assert.equal(q[0].unit,'gym');
// De novo: nada duplica.
await loyaltyAfterAttendance(DB,{unit:'gym',evoIds:['77'],missions:[mission],today:'2026-12-21',grant:()=>null});
assert.equal(sql.prepare('SELECT COUNT(*) n FROM gym_loyalty_redeems').get().n,1);assert.equal(queue().length,1);

// Cartão do app: aguardando, conta como prêmio do mês.
let p=await loyaltyProgress(DB,{id:1,gym_client_id:'77'},mission,'2026-12-21');
assert.deepEqual([p.gymRedeem.state,p.gymRedeem.expiresOn,p.gymRedeem.buttons,p.claimed],['waiting','2027-01-31',true,true]);

// Respostas do ChatPro.
assert.deepEqual(parseGymReply(JSON.stringify({codigo:row.reply_code,resposta:'Sim'})),{code:row.reply_code,resposta:'sim'});
assert.equal(parseGymReply(JSON.stringify({data:{codigo:row.reply_code.toLowerCase(),resposta:'depois'}})).resposta,'depois');
assert.equal((await handleGymReply(DB,'{"codigo":"FG000000000000000000000000","resposta":"sim"}')).resultado,'codigo_invalido');
assert.equal((await handleGymReply(DB,JSON.stringify({codigo:row.reply_code,resposta:'talvez'}))).resultado,'sem_resposta');
assert.equal((await handleGymReply(DB,JSON.stringify({codigo:row.reply_code,resposta:'depois'}))).resultado,'depois');
assert.ok(queue().at(-1).text.includes('fica guardado até 31/01'));
assert.equal((await handleGymReply(DB,JSON.stringify({codigo:row.reply_code,resposta:'sim'}))).resultado,'pedido');
assert.equal((await handleGymReply(DB,JSON.stringify({codigo:row.reply_code,resposta:'sim'}))).resultado,'ja_pediu');
row=sql.prepare('SELECT * FROM gym_loyalty_redeems').get();assert.deepEqual([row.state,row.requested_via],['requested','whatsapp']);
assert.ok(queue().at(-1).text.startsWith('Pedido recebido, Ana!'));

// Central: lista e entrega uma vez só.
let l=await listGymRedeems(DB);assert.equal(l.redeems[0].memberName,'Ana Silva');assert.equal(l.redeems[0].state,'requested');
assert.deepEqual(await deliverGymRedeem(DB,{id:row.id,by:'Júlia'}),{ok:true,delivered:true});
assert.equal((await deliverGymRedeem(DB,{id:row.id,by:'Júlia'})).error,'JA_ENTREGUE');
const red=sql.prepare('SELECT * FROM redemptions').all();assert.equal(red.length,1);assert.deepEqual([red[0].unit,red[0].status,red[0].redemption_type],['gym','COMPLETED','pop_credit']);
assert.ok(queue().at(-1).text.startsWith('✅ Pronto, Ana!'));
p=await loyaltyProgress(DB,{id:1,gym_client_id:'77'},mission,'2026-12-22');assert.deepEqual([p.gymRedeem.state,p.claimed],['delivered',true]);

// Lembrete 7 dias antes (só quem não pediu) e vencimento.
const m2=await createGymRedeem(DB,{member:{id:2},mission:{id:'fg',name:'FIEL AO GYM'},goal:mission.goals[0],month:'2026-11',stamps:2,need:2});
assert.equal(m2.expires_on,'2026-12-31');
assert.deepEqual(await gymRedeemDaily(DB,{missions:[mission],today:'2026-12-20'}),{reminded:0,expired:0});
assert.deepEqual(await gymRedeemDaily(DB,{missions:[mission],today:'2026-12-24'}),{reminded:1,expired:0});
const rem=queue().at(-1);assert.ok(rem.text.includes('Lembrete')&&rem.text.includes('31/12'));assert.deepEqual(rem.buttons,{flow:11,field:22,code:m2.reply_code});
assert.deepEqual(await gymRedeemDaily(DB,{missions:[mission],today:'2026-12-25'}),{reminded:0,expired:0});
// Pedido pelo app antes de vencer.
const app=await requestGymRedeemFromApp(DB,{id:2},{id:'fg'});assert.deepEqual([app.ok,app.resultado],[true,'pedido']);
assert.equal(sql.prepare('SELECT state FROM gym_loyalty_redeems WHERE id=?').get(m2.id).state,'requested');
// Pedido feito não vence; aguardando vence.
sql.prepare("UPDATE gym_loyalty_redeems SET state='waiting' WHERE id=?").run(m2.id);
assert.deepEqual(await gymRedeemDaily(DB,{missions:[mission],today:'2027-01-01'}),{reminded:0,expired:1});
assert.equal((await requestGymRedeemFromApp(DB,{id:2},{id:'fg'})).error,'NADA_PARA_RESGATAR');
assert.equal((await deliverGymRedeem(DB,{id:m2.id})).error,'RESGATE_EXPIRADO');

// Sem fluxo configurado: mensagem manda falar com a recepção, sem botões.
sql.exec("DELETE FROM gym_loyalty_redeems;DELETE FROM club_whatsapp_mission_dispatch;DELETE FROM redemptions");
await loyaltyAfterAttendance(DB,{unit:'gym',evoIds:['77'],missions:[{...mission,gymRedeem:{}}],today:'2026-12-20',grant:()=>null});
q=queue();assert.equal(q[0].buttons,null);assert.ok(q[0].text.includes('fale com a recepção do Gym Pop até 31/01'));

// Telas e servidor.
const w=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8'),adm=readFileSync(new URL('../admin-missoes.html',import.meta.url),'utf8'),cen=readFileSync(new URL('../admin-resgates.html',import.meta.url),'utf8'),card=readFileSync(new URL('../club-mission-card.js',import.meta.url),'utf8');
assert.ok(w.includes('url.pathname==="/loyalty-gym/reply"')&&w.includes('url.pathname==="/admin/gym-loyalty-redeems"')&&w.includes('b.confirm!==true'));
assert.ok(adm.includes('06.2 · Resgate pelo WhatsApp (Gym Pop)')&&adm.includes('data-gr="flowId"')&&adm.includes('data-gr="fieldId"')&&adm.includes('data-gr="reminderDays"'));
assert.ok(cen.includes('id="cpGymLoyalty"')&&cen.includes('Confirmo que adicionei na EVO'));
assert.ok(card.includes('QUERO RESGATAR MEU POP CRÉDITO'));
console.log('PASS gym-loyalty-redeem');
