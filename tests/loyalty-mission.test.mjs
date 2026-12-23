import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loyaltyWindow,loyaltyProgress,loyaltyRewardError,loyaltyEligible,isLoyalty} from '../lib/loyalty-mission.mjs';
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
assert.match(h,/CARTÃO FIDELIDADE · BIKE POP/);assert.match(h,/Faltam <b[^>]*>1<\/b>/);assert.equal((h.match(/🚲<\/div>/g)||[]).length,3);assert.doesNotMatch(h,/mc-claim/);
h=html({month:'2026-12',stamps:4,need:4,claimed:false});assert.match(h,/class="mc-claim" data-mission="fid" data-goal="goal-1"/);assert.match(h,/RESGATAR 1 POP CRÉDITO</);
h=html({month:'2026-12',stamps:4,need:4,claimed:true});assert.match(h,/recomeça em 1º de janeiro/);assert.doesNotMatch(h,/mc-claim/);
h=win2.ClubMissionCard.render(mission,{challengeProgress:{fid:{month:'2026-12',stamps:4,need:4}}},{},{});assert.match(h,/href="\/missoes.html"/);

// Worker: a fidelidade passa pela janela do mês, prêmio e elegibilidade antes do resgate.
const w=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
const at=k=>w.indexOf(k);
assert.ok(at('if(isLoyalty(mission)){')>0&&at('if(isLoyalty(mission)){')<at('if(missionPopCreditReward(goal)){'));
assert.ok(at('await loyaltyEligible(env.DB,member,mission,today)')>at('if(isLoyalty(mission)){'));
assert.ok(at('if(isLoyalty(mission))return json(await loyaltyProgress(')>0);
console.log('PASS loyalty-mission');
