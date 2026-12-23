import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {computeStreak,streakConfig,streakTiers,streakFirstMonth,addMonths} from '../lib/loyalty-streak.mjs';
import {loyaltyProgress,loyaltyStreakClaim,loyaltyAfterAttendance} from '../lib/loyalty-mission.mjs';
import {claimMissionPopCredit} from '../lib/mission-pop-credit.mjs';
import {creditBalance} from '../lib/pop-bike.mjs';

// Dias de teste: n dias com aula em cada mês.
const daysOf=(m,n)=>Array.from({length:n},(_,i)=>m+'-'+String(i+2).padStart(2,'0'));
assert.equal(addMonths('2026-12',1),'2027-01');assert.equal(addMonths('2027-01',-1),'2026-12');

// Ago–Nov completos, Dez em andamento: sequência 4 (dezembro incompleto não quebra).
let days=[...daysOf('2026-08',8),...daysOf('2026-09',8),...daysOf('2026-10',9),...daysOf('2026-11',8),...daysOf('2026-12',6)];
let s=computeStreak(days,8,'2026-01','2026-12-23',0);
assert.deepEqual([s.count,s.best,s.runStart,s.currentDays],[4,4,'2026-08',6]);
assert.deepEqual(s.months.map(m=>[m.month,m.completed]),[['2026-07',false],['2026-08',true],['2026-09',true],['2026-10',true],['2026-11',true],['2026-12',false]]);
// Dezembro completo: 5.
s=computeStreak([...days,...daysOf('2026-12',8)],8,'2026-01','2026-12-23',0);assert.equal(s.count,5);
// Falhou outubro: sem tolerância a sequência atual é 1 (novembro); com tolerância 1 continua (3 meses completos).
days=[...daysOf('2026-08',8),...daysOf('2026-09',8),...daysOf('2026-10',3),...daysOf('2026-11',8)];
assert.deepEqual([computeStreak(days,8,'2026-01','2026-12-10',0).count,computeStreak(days,8,'2026-01','2026-12-10',0).best],[1,2]);
assert.equal(computeStreak(days,8,'2026-01','2026-12-10',1).count,3);
// "Recomeçar sequências": só conta a partir de countFrom.
assert.equal(computeStreak(days,8,'2026-11','2026-12-10',1).count,1);
assert.equal(streakFirstMonth({start:'2026-03-10',streak:{enabled:true,countFrom:'2026-11'}},'2026-12-10'),'2026-11');
assert.equal(streakFirstMonth({start:'2026-03-10',streak:{enabled:true}},'2026-12-10'),'2026-03');

// Configuração e níveis.
const r=t=>({type:'pop_credit',amount:t,days:30});
let cfg=streakConfig({streak:{enabled:true,rewardsEnabled:true,tiers:[{months:12,rewards:[r(2)]},{months:6,rewards:[r(1)]},{months:1,rewards:[r(1)]},{months:18,rewards:[]}]}});
assert.deepEqual(cfg.tiers.map(t=>t.months),[6,12],'ordena e ignora inválidos');assert.equal(cfg.afterLast,'restart');
assert.equal(streakConfig({streak:{enabled:true,rewardsEnabled:false,tiers:cfg.tiers}}).rewardsEnabled,false);
assert.equal(streakConfig({streak:{enabled:false,rewardsEnabled:true,tiers:cfg.tiers}}).rewardsEnabled,false);
assert.equal(streakConfig({}).enabled,false,'missão antiga sem configuração: sem sequência');
let t=streakTiers(cfg,13);assert.deepEqual(t.reached.map(x=>[x.cycle,x.target]),[[0,6],[0,12]]);assert.equal(t.next.target,18,'recomeça: próximo é 6 do 2º ciclo');
t=streakTiers({...cfg,afterLast:'continue'},13);assert.equal(t.next,null);assert.equal(t.reached.length,2);
assert.deepEqual(streakTiers(cfg,5).next.target,6);

// Banco: progresso, entrega automática na sincronização e resgate manual.
const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,amount_cents INTEGER DEFAULT 0,currency_quantity INTEGER DEFAULT 0,payment_mode TEXT,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,redemption_type TEXT,reference_id TEXT,status TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT UNIQUE,requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);
CREATE TABLE vouchers(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,code TEXT,type TEXT,description TEXT,status TEXT,redemption_id INTEGER,source_type TEXT,source_id TEXT,title TEXT,metadata_json TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,evo_member_id TEXT,gym_client_id TEXT);INSERT INTO members VALUES(7,'Ana','T','965062',NULL);`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
const member={id:7,evo_member_id:'965062'};
const add=(m,n)=>{for(const d of daysOf(m,n))sql.prepare("INSERT OR IGNORE INTO evo_member_attendance VALUES('bike','965062',?,?)").run(d,d+'T07:00:00')};
const mission={id:'fid',type:'loyalty',name:'Missão Fidelidade',unit:'bike',status:'Ativo',start:'2026-06-01',end:'2028-12-31',eligibility:'all',
 goals:[{id:'goal-1',value:4,rewards:[{type:'pop_credit',amount:1,days:30}]}],
 streak:{enabled:true,rewardsEnabled:true,afterLast:'restart',grace:0,tiers:[{months:3,rewards:[{type:'service',rewardId:'svc-massagem',rewardName:'Massagem · Bike Pop'}],rewardName:'Massagem · Bike Pop'},{months:6,rewards:[{type:'pop_credit',amount:2,days:0}]}]}};
add('2026-09',4);add('2026-10',5);add('2026-11',2);
let p=await loyaltyProgress(DB,member,mission,'2026-11-20');
assert.deepEqual([p.stamps,p.streak.enabled,p.streak.count,p.streak.next.target,p.streak.next.remaining,p.streak.next.name],[2,true,2,3,1,'Massagem']);
assert.deepEqual(p.streak.due,[]);assert.equal(p.streak._due,undefined,'interno não vai para o app');
// Novembro completo pela sincronização: crédito do mês + Massagem da sequência (em conferência).
add('2026-11',4);
const grant=(m2,w,goal,n)=>claimMissionPopCredit(DB,{member:m2,mission:w,goal,today:'2026-11-25',now:Date.parse('2026-11-25T12:00:00Z'),progress:async()=>n});
let o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['965062'],missions:[mission],today:'2026-11-25',grant,sendFlow:async()=>'sent'});
assert.equal(o.granted,1);assert.equal(o.streakGranted,1);
let red=sql.prepare("SELECT redemption_type,status,source_type,source_id,title,details FROM redemptions WHERE dedupe_key LIKE 'STREAK:%'").all().map(x=>({...x}));
assert.deepEqual(red,[{redemption_type:'service',status:'PENDING',source_type:'MISSION',source_id:'streak:3',title:'Massagem',details:'Missão Fidelidade · sequência de 3 meses'}]);
assert.equal(sql.prepare("SELECT count(*) n FROM vouchers").get().n,1);
// Segunda sincronização: nada duplica.
o=await loyaltyAfterAttendance(DB,{unit:'bike',evoIds:['965062'],missions:[mission],today:'2026-11-26',grant,sendFlow:async()=>'sent'});
assert.equal(o.streakGranted||0,0);
p=await loyaltyProgress(DB,member,mission,'2026-11-26');assert.deepEqual(p.streak.granted.map(x=>x.target),[3]);assert.equal(p.streak.next.target,6);
// Dez, Jan, Fev completos -> 6 meses: 2 Pop Créditos sem validade, pelo resgate do app.
add('2026-12',4);add('2027-01',4);add('2027-02',4);
p=await loyaltyProgress(DB,member,mission,'2027-02-20');assert.equal(p.streak.count,6);assert.deepEqual(p.streak.due.map(x=>x.target),[6]);
let c=await loyaltyStreakClaim(DB,member,mission,'2027-02-20');
assert.deepEqual(c.granted,[{title:'2 Pop Créditos',type:'pop_credit',requiresReview:false}]);
assert.ok((await creditBalance(DB,member,Date.parse('2027-02-20T12:00:00Z'))).balance>=2);
c=await loyaltyStreakClaim(DB,member,mission,'2027-02-20');assert.equal(c.nothingDue,true);
// Recomeça: 3º mês do 2º ciclo (9 meses) dá a Massagem de novo.
p=await loyaltyProgress(DB,member,mission,'2027-02-20');assert.deepEqual([p.streak.next.target,p.streak.next.name],[9,'Massagem']);
// Sem prêmios: sequência só como histórico; resgate recusado.
const hist={...mission,streak:{...mission.streak,rewardsEnabled:false}};
p=await loyaltyProgress(DB,member,hist,'2027-02-20');assert.deepEqual([p.streak.enabled,p.streak.rewardsEnabled,p.streak.count,p.streak.next],[true,false,6,null]);
assert.equal((await loyaltyStreakClaim(DB,member,hist,'2027-02-20')).error,'SEQUENCIA_SEM_PREMIO');
// Sequência desligada: o app não recebe nada de sequência.
p=await loyaltyProgress(DB,member,{...mission,streak:{enabled:false}},'2027-02-20');assert.deepEqual(p.streak,{enabled:false});assert.equal(p.stamps,4);
console.log('PASS loyalty-streak');
