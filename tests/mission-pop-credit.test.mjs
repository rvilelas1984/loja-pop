import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {claimMissionPopCredit,missionPopCreditReward} from '../lib/mission-pop-credit.mjs';
import {creditBalance} from '../lib/pop-bike.mjs';
import {popCreditLedger} from '../lib/pop-credit-admin.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,amount_cents INTEGER DEFAULT 0,currency_quantity INTEGER DEFAULT 0,payment_mode TEXT,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,redemption_type TEXT,reference_id TEXT,status TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT UNIQUE,requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
const NOW=Date.parse('2026-12-23T15:00:00-03:00'),today='2026-12-23';
const member={id:7,evo_member_id:'965062'};
const mission={id:'m1',name:'Natal Pop',unit:'bike',status:'Ativo',start:'2026-12-01',end:'2026-12-31',type:'presence'};
const goal={id:'goal-1',value:8,rewardType:'pop_credit',rewards:[{type:'pop_credit',amount:2,days:30}]};
let calls=0;const progress=v=>async()=>{calls++;return v};

assert.deepEqual(missionPopCreditReward(goal),{credits:2,days:30,serviceId:null});
assert.equal(missionPopCreditReward({rewards:[{type:'pop_credit',amount:1,days:30,serviceId:'svc-x'}]}).serviceId,'svc-x');
assert.equal(missionPopCreditReward({rewards:[{type:'pop_credit',amount:1,days:30,evoServiceId:'30100'}]}).serviceId,'evo:30100');
assert.equal(missionPopCreditReward({rewards:[{type:'voucher',rewardId:'bike:1'}]}),null);
assert.equal(missionPopCreditReward({rewards:[{type:'pop_credit',amount:1},{type:'fitcoins',amount:10}]}).invalid,'POP_CREDITO_DEVE_SER_UNICO_PREMIO_DA_META');
assert.equal(missionPopCreditReward({rewards:[{type:'pop_credit',amount:21}]}).invalid,'POP_CREDITO_QUANTIDADE_INVALIDA');

// Meta ainda não atingida: nada é gravado.
let r=await claimMissionPopCredit(DB,{member,mission,goal,today,now:NOW,progress:progress(5)});
assert.equal(r.error,'META_AINDA_NAO_ATINGIDA');
// Outra unidade, fora do período, aluno sem vínculo.
assert.equal((await claimMissionPopCredit(DB,{member,mission:{...mission,unit:'gym'},goal,today,progress:progress(9)})).error,'POP_CREDITO_SO_NA_BIKE_POP');
assert.equal((await claimMissionPopCredit(DB,{member,mission,goal,today:'2027-01-02',progress:progress(9)})).error,'MISSAO_FORA_DO_PERIODO');
assert.equal((await claimMissionPopCredit(DB,{member:{id:8},mission,goal,today,progress:progress(9)})).error,'ALUNO_NAO_VINCULADO');

// Meta atingida: 2 créditos no saldo, válidos por 30 dias, usáveis na reserva.
r=await claimMissionPopCredit(DB,{member,mission,goal,today,now:NOW,progress:progress(8)});
assert.equal(r.ok,true);assert.equal(r.claimed,true);assert.equal(r.credits,2);assert.equal(r.evoRequestsMade,0);
assert.equal(r.expiresAt,new Date(NOW+30*864e5).toISOString());
assert.equal((await creditBalance(DB,member,NOW)).balance,2);
const red=sql.prepare("SELECT redemption_type,status,title,unit FROM redemptions").all();
assert.deepEqual(red.map(x=>({...x})),[{redemption_type:'pop_credit',status:'COMPLETED',title:'2 Pop Créditos',unit:'bike'}]);

// Segundo toque: não duplica e não consulta a meta de novo.
calls=0;r=await claimMissionPopCredit(DB,{member,mission,goal,today,now:NOW,progress:progress(8)});
assert.equal(r.alreadyClaimed,true);assert.equal(calls,0);
assert.equal((await creditBalance(DB,member,NOW)).balance,2);
assert.equal(sql.prepare('SELECT count(*) n FROM pop_credit_grants').get().n,1);

// Central do Aluno mostra a origem.
const l=await popCreditLedger(DB,7,NOW);
assert.equal(l.grants[0].origin.kind,'mission');assert.equal(l.grants[0].origin.label,'Prêmio de missão: Natal Pop');

// Sem validade (0 dias).
const r2=await claimMissionPopCredit(DB,{member,mission:{...mission,id:'m2'},goal:{...goal,rewards:[{type:'pop_credit',amount:1,days:0}]},today,now:NOW,progress:progress(8)});
assert.equal(r2.expiresAt,null);assert.equal((await creditBalance(DB,member,NOW)).balance,3);

// Worker usa o prêmio antes dos outros tipos.
const w=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
assert.ok(w.indexOf('if(missionPopCreditReward(goal))')>0&&w.indexOf('if(missionPopCreditReward(goal))')<w.indexOf('if(mission.type==="challenge"&&goal.rewardType==="fitcoins")'));
// O serviço escolhido na missão fica no crédito: na reserva ele é vendido zerado na EVO.
{const g2={...goal,id:'goal-svc',rewards:[{type:'pop_credit',amount:1,days:30,serviceId:'service-checkin'}]};
 const r2=await claimMissionPopCredit(DB,{member,mission,goal:g2,today,now:NOW,progress:progress(99)});assert.equal(r2.claimed,true);
 assert.equal(sql.prepare("SELECT service_id FROM pop_credit_grants WHERE id LIKE '%goal-svc%'").get().service_id,'service-checkin');}
console.log('PASS mission-pop-credit');
