import {missionQueueTick} from '../lib/mission-whatsapp-queue.mjs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loyaltyWindow,loyaltyProgress,loyaltyRewardError,loyaltyEligible,isLoyalty,loyaltyAfterAttendance} from '../lib/loyalty-mission.mjs';
import {claimMissionPopCredit} from '../lib/mission-pop-credit.mjs';
import {creditBalance} from '../lib/pop-bike.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,amount_cents INTEGER DEFAULT 0,currency_quantity INTEGER DEFAULT 0,payment_mode TEXT,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,redemption_type TEXT,reference_id TEXT,status TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT UNIQUE,requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,activity_name TEXT,id_activity_session TEXT,raw_json TEXT,synced_at TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,id_membership TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT);`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
const member={id:7,evo_member_id:'965062'};
const mission={id:'fid',type:'loyalty',name:'Missão Fidelidade',unit:'bike',status:'Ativo',start:'2026-11-10',end:'2027-12-31',period:'month',eligibility:'all',goals:[{id:'goal-1',value:4,rewards:[{type:'pop_credit',amount:1,days:30}]}]};
const att=(date,key)=>sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','965062',?,?)").run(key,date);

// Janela do mês: recorta início/fim da missão ao mês de hoje.
assert.ok(isLoyalty(mission));
assert.deepEqual((({start,end,month,period,requireDistinctDays})=>({start,end,month,period,requireDistinctDays}))(loyaltyWindow(mission,'2026-11-20')),{start:'2026-11-10',end:'2026-11-30',month:'2026-11',period:'month',requireDistinctDays:true});
assert.deepEqual([loyaltyWindow(mission,'2026-12-23').start,loyaltyWindow(mission,'2026-12-23').end],['2026-12-01','2026-12-31']);
assert.equal(loyaltyWindow(mission,'2027-02-03').end,'2027-02-28');
assert.equal(loyaltyRewardError(mission.goals[0]),null);
assert.equal(loyaltyRewardError({rewards:[{type:'fitcoins',amount:10}]}),'FIDELIDADE_ACEITA_POP_CREDITO_OU_UM_VOUCHER');
assert.equal(loyaltyRewardError({rewards:[{type:'pop_credit',amount:1},{type:'voucher',rewardId:'bike:1'}]}),'FIDELIDADE_ACEITA_POP_CREDITO_OU_UM_VOUCHER');

// Um carimbo por dia: duas aulas no mesmo dia contam 1; mês passado não conta.
att('2026-11-28T07:00:00','a0');att('2026-12-02T07:00:00','a1');att('2026-12-02T19:00:00','a2');att('2026-12-05T07:00:00','a3');att('2026-12-09T07:00:00','a4');
let p=await loyaltyProgress(DB,member,mission,'2026-12-23');
assert.deepEqual([p.month,p.stamps,p.need,p.completed,p.claimed],['2026-12',3,4,false,false]);

// Resgate antes da meta: recusado.
const today='2026-12-23',win=loyaltyWindow(mission,today),goal=mission.goals[0];
const progressFn=async()=>(await loyaltyProgress(DB,member,mission,today)).stamps;
assert.equal((await claimMissionPopCredit(DB,{member,mission:win,goal,today,progress:progressFn})).error,'META_AINDA_NAO_ATINGIDA');

// 4º dia: cartão completo, resgata 1 Pop Crédito; segundo toque não duplica.
att('2026-12-20T07:00:00','a5');
p=await loyaltyProgress(DB,member,mission,today);assert.equal(p.completed,true);
let r=await claimMissionPopCredit(DB,{member,mission:win,goal,today,progress:progressFn});
assert.equal(r.claimed,true);assert.equal((await creditBalance(DB,member,Date.parse('2026-12-23T12:00:00Z'))).balance,1);
r=await claimMissionPopCredit(DB,{member,mission:win,goal,today,progress:progressFn});assert.equal(r.alreadyClaimed,true);
p=await loyaltyProgress(DB,member,mission,today);assert.equal(p.claimed,true);

// Janeiro: cartão recomeça e pode ganhar de novo.
const jan='2027-01-15',winJan=loyaltyWindow(mission,jan);
p=await loyaltyProgress(DB,member,mission,jan);assert.deepEqual([p.month,p.stamps,p.claimed],['2027-01',0,false]);
for(const [i,d] of ['2027-01-03','2027-01-05','2027-01-08','2027-01-12'].entries())att(d+'T07:00:00','j'+i);
r=await claimMissionPopCredit(DB,{member,mission:winJan,goal,today:jan,progress:async()=>(await loyaltyProgress(DB,member,mission,jan)).stamps});
assert.equal(r.claimed,true);assert.equal(sql.prepare("SELECT count(*) n FROM pop_credit_grants").get().n,2);

// Elegibilidade: "selected" exige um dos contratos escolhidos e ativo.
assert.equal(await loyaltyEligible(DB,member,mission,today),true);
const sel={...mission,eligibility:'selected',contracts:['bike:55']};
assert.equal(await loyaltyEligible(DB,member,sel,today),false);
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','965062','55','1','2026-01-01','2027-06-30',NULL)");
assert.equal(await loyaltyEligible(DB,member,sel,today),true);
assert.equal(await loyaltyEligible(DB,member,{...sel,contracts:['bike:99']},today),false);
assert.equal(await loyaltyEligible(DB,member,{...mission,eligibility:'active'},today),true);

// Cartão de carimbos no app (club-mission-card.js).
const win2={};vm.runInNewContext(readFileSync(new URL('../club-mission-card.js',import.meta.url),'utf8'),{window:win2,document:{addEventListener(){}},console});
const html=st=>win2.ClubMissionCard.render(mission,{challengeProgress:{fid:st}},{},{allowClaim:true});
let h=html({month:'2026-12',stamps:3,need:4,claimed:false});
assert.match(h,/★ CARTÃO FIDELIDADE ★/);assert.match(h,/Faltam <b[^>]*>1<\/b>/);assert.equal((h.match(/🚲<\/div>/g)||[]).length,3);assert.doesNotMatch(h,/mc-claim/);
h=html({month:'2026-12',stamps:4,need:4,claimed:false});assert.match(h,/class="mc-claim" data-mission="fid" data-goal="goal-1"/);assert.match(h,/RESGATAR 1 POP CRÉDITO</);
h=html({month:'2026-12',stamps:4,need:4,claimed:true});assert.match(h,/recomeça em 1º de janeiro/);
// Compartilhar: só com o cartão completo, com os dados do cartão.
assert.match(h,/class="mc-loy-share" data-share="\{&quot;days&quot;:4,&quot;need&quot;:4,&quot;mi&quot;:11,/);
assert.doesNotMatch(html({month:'2026-12',stamps:3,need:4,claimed:false}),/mc-loy-share/);
assert.match(html({month:'2026-12',stamps:4,need:4,claimed:false}),/class="mc-claim" data-mission="fid" data-goal="goal-1" data-share="/);
assert.doesNotMatch(h,/mc-claim/);
h=win2.ClubMissionCard.render(mission,{challengeProgress:{fid:{month:'2026-12',stamps:4,need:4}}},{},{});assert.match(h,/href="\/missoes.html"/);

// Worker: a fidelidade passa pela janela do mês, prêmio e elegibilidade antes do resgate.
const w=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
const at=k=>w.indexOf(k);
assert.ok(at('if(isLoyalty(mission)){')>0&&at('if(isLoyalty(mission)){')<at('if(missionPopCreditReward(goal)){'));
assert.ok(at('await loyaltyEligible(env.DB,member,mission,today)')>at('if(isLoyalty(mission)){'));
assert.ok(at('if(isLoyalty(mission))return json(await loyaltyProgress(')>0);
// Depois da sincronização de presenças: crédito automático + WhatsApp uma vez por mês.
sql.exec("CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,evo_member_id TEXT,gym_client_id TEXT)");
sql.exec("INSERT INTO members VALUES(20,'Ana','Teste','777',NULL)");
const ana={id:20,evo_member_id:'777'};
const fev={...mission,id:'fid2',goals:[{id:'goal-1',value:3,rewards:[{type:'pop_credit',amount:1,days:30}]}],whatsappRules:[{enabled:true,event:'presence',threshold:3,flowId:'55'}],loyaltyMessage:{enabled:false}};
// O gancho só põe na fila; o motor único do WhatsApp envia (aqui: drain).
const sent=[];let sendResult='sent';const sender=async(p)=>{sent.push([p.memberId,p.evoId,p.flow]);return sendResult};
const drain=async()=>{let n=0;while(await missionQueueTick(DB,sender,new Date()))n++;return n};
const grant=(member,w,goal,n)=>claimMissionPopCredit(DB,{member,mission:w,goal,today:w.start,now:Date.parse(w.start+'T12:00:00Z'),progress:async()=>n});
const tick=(ids,day='2027-02-10',missions=[fev])=>loyaltyAfterAttendance(DB,{unit:'bike',evoIds:ids,missions,today:day,grant});
const a2=(d,k)=>sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','777',?,?)").run(k,d);
a2('2027-02-02T07:00:00','f1');a2('2027-02-05T07:00:00','f2');
let t=await tick(['777']);assert.deepEqual(t,{granted:0,queued:0,skipped:0});await drain();assert.equal(sent.length,0);
a2('2027-02-10T07:00:00','f3');a2('2027-02-10T19:00:00','f4'); // 3º dia (duas aulas no mesmo dia = 1 carimbo)
t=await tick(['777','999999']);
assert.deepEqual(t,{granted:1,queued:1,skipped:0});assert.equal(sent.length,0,'nada sai direto do gancho');
assert.equal(sql.prepare("SELECT state FROM club_whatsapp_mission_dispatch WHERE mission_id='fid2'").get().state,'queued');
assert.equal(await drain(),1);assert.deepEqual(sent,[[20,'777',55]]);
assert.equal((await creditBalance(DB,ana,Date.parse('2027-02-10T12:00:00Z'))).balance,1,'crédito já no saldo antes da mensagem');
assert.equal((await loyaltyProgress(DB,ana,fev,'2027-02-10')).claimed,true);
// Próxima sincronização no mesmo mês: não manda de novo nem duplica o crédito.
a2('2027-02-12T07:00:00','f5');t=await tick(['777'],'2027-02-12');assert.deepEqual(t,{granted:0,queued:0,skipped:0});await drain();assert.equal(sent.length,1);
assert.equal((await creditBalance(DB,ana,Date.parse('2027-02-12T12:00:00Z'))).balance,1);
// Março: novo cartão, nova mensagem.
for(const [i,d] of ['2027-03-01','2027-03-03','2027-03-04'].entries())a2(d+'T07:00:00','m'+i);
t=await tick(['777'],'2027-03-04');assert.deepEqual(t,{granted:1,queued:1,skipped:0});await drain();assert.equal(sent.length,2);
// Sem fluxo configurado: o crédito entra mesmo assim, sem mensagem.
sql.exec("INSERT INTO members VALUES(21,'Bia','Teste','778',NULL)");
for(const [i,d] of ['2027-03-01','2027-03-02','2027-03-03'].entries())sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','778',?,?)").run('b'+i,d+'T07:00:00');
t=await tick(['778'],'2027-03-04',[{...fev,id:'fid3',whatsappRules:[]}]);assert.deepEqual(t,{granted:1,queued:0,skipped:0});await drain();assert.equal(sent.length,2);
// Não elegível: nem crédito nem mensagem.
t=await tick(['778'],'2027-03-04',[{...fev,id:'fid4',eligibility:'selected',contracts:['bike:1']}]);assert.deepEqual(t,{granted:0,queued:0,skipped:1});
// Prêmio voucher: só a mensagem (o voucher continua sendo resgatado no app).
t=await tick(['778'],'2027-03-04',[{...fev,id:'fid5',goals:[{id:'goal-1',value:3,rewards:[{type:'voucher',rewardId:'bike:9'}]}]}]);assert.deepEqual(t,{granted:0,queued:1,skipped:0});await drain();
// Falha no envio fica registrada e não repete.
sendResult='lookup_failed';
t=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['778'],missions:[{...fev,id:'fid6'}],today:'2027-03-04',grant});assert.equal(t.queued,1);
assert.equal(await drain(),0,'falha antes do ChatPro não ocupa o minuto');sendResult='sent';
assert.equal(sql.prepare("SELECT state FROM club_whatsapp_mission_dispatch WHERE mission_id='fid6'").get().state,'lookup_failed');
// Worker chama o gancho depois de gravar as presenças da sincronização.
assert.ok(w.indexOf('diagnostic.loyalty=await loyaltyAttendanceHook(env,unit,[...presentIds])')>w.indexOf('presentIds.add(mid)'));
h=html({month:'2026-12',stamps:4,need:4,claimed:true});assert.match(h,/Pop Crédito liberado/);assert.match(h,/reservar-bike.html/);
console.log('PASS loyalty-mission');
