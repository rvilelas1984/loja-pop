import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {popCreditLedger,addPopCredits,removePopCredit,popCreditAdminRoute} from '../lib/pop-credit-admin.mjs';
import {creditBalance} from '../lib/pop-bike.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,amount_cents INTEGER DEFAULT 0,currency_quantity INTEGER DEFAULT 0,payment_mode TEXT,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id TEXT);INSERT INTO members VALUES(7,'965062');`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
const NOW=Date.parse('2026-12-09T20:30:00-03:00'),member={id:7,evo_member_id:'965062'};

await popCreditLedger(DB,7,NOW);
// A paid Pix credit, backed by an EVO "Check-in Adicional" sale.
sql.exec(`INSERT INTO club_pix_orders(id,member_id,unit,item_type,item_id,status,amount_cents) VALUES('o1',7,'bike','service','svc','approved',1800);
INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits,expires_at,created_at) VALUES('order:o1',7,'bike','o1','svc','Check-in Adicional',1,'2027-01-08T00:00:00Z','2026-12-09 23:14:00');
INSERT INTO pop_bike_evo_sales(id,member_id,evo_member_id,id_service,state,grant_id) VALUES('order:o1:0',7,'965062',25519,'sold','order:o1');`);
let l=await popCreditLedger(DB,7,NOW);
assert.equal(l.balance,1);assert.equal(l.grants[0].origin.label,'Compra no Club Pop · Pix R$ 18,00');assert.equal(l.grants[0].status,'active');

// Validation.
await assert.rejects(removePopCredit(DB,7,{grantId:'order:o1',reason:''},{now:NOW}),/INFORME_O_MOTIVO/);
await assert.rejects(addPopCredits(DB,7,{credits:0,days:30,reason:'cortesia'},{now:NOW}),/QUANTIDADE_INVALIDA/);
await assert.rejects(removePopCredit(DB,7,{grantId:'nope',reason:'erro'},{now:NOW}),/CREDITO_NAO_ENCONTRADO/);

// Remove: class was entered straight into EVO, so the sale is locked against any later booking.
await removePopCredit(DB,7,{grantId:'order:o1',reason:'Aula lançada direto na EVO',usedAtEvo:true,admin:'Renato'},{now:NOW,id:'r1'});
assert.equal((await creditBalance(DB,member,NOW)).balance,0);
const sale=sql.prepare("SELECT credit_removed,booking_id FROM pop_bike_evo_sales WHERE id='order:o1:0'").get();
assert.equal(sale.credit_removed,1);assert.equal(sale.booking_id,'evo:adj:r1');
await assert.rejects(removePopCredit(DB,7,{grantId:'order:o1',reason:'de novo'},{now:NOW}),/CREDITO_SEM_SALDO/);
l=await popCreditLedger(DB,7,NOW);
assert.deepEqual([l.grants[0].credits,l.grants[0].removed,l.grants[0].remaining,l.grants[0].status],[1,1,0,'finished']);
assert.ok(l.movements.some(m=>m.type==='manual_remove'&&m.delta===-1&&m.by==='Renato'&&/EVO/.test(m.title)));

// Add: a manual grant with expiry, usable by bookings (it is a valid grant with no order).
await addPopCredits(DB,7,{credits:2,days:30,reason:'Cortesia',admin:'Renato'},{now:NOW,id:'a1'});
assert.equal((await creditBalance(DB,member,NOW)).balance,2);
assert.equal((await creditBalance(DB,member,NOW+31*86400000)).balance,0,'expires after 30 days');
l=await popCreditLedger(DB,7,NOW);
const m=l.grants.find(g=>g.id==='manual:a1');assert.equal(m.origin.kind,'manual');assert.equal(m.origin.detail,'Cortesia');
assert.ok(l.movements.some(x=>x.type==='manual_add'&&x.delta===2));
// A booking that used a credit shows as a −1 movement; a cancelled one returns it.
sql.exec(`INSERT INTO pop_bike_bookings(id,member_id,unit,evo_member_id,grant_id,id_configuration,activity_date,start_time,slot,status,activity_name) VALUES('b1',7,'bike','965062','manual:a1',1,'2026-12-10','20:15',12,'booked','Bike Pop'),('b2',7,'bike','965062','manual:a1',2,'2026-12-11','07:00',3,'cancelled','Bike Pop');`);
l=await popCreditLedger(DB,7,NOW);assert.equal(l.balance,1);
assert.equal(l.movements.find(x=>x.type==='booking_booked').delta,-1);assert.equal(l.movements.find(x=>x.type==='booking_cancelled').delta,0);
// Removing without "used at EVO" leaves the EVO sale free for later use (no sale here: manual grant).
await removePopCredit(DB,7,{grantId:'manual:a1',reason:'Lançado em dobro'},{now:NOW,id:'r2'});
assert.equal((await creditBalance(DB,member,NOW)).balance,0);
await assert.rejects(removePopCredit(DB,7,{grantId:'manual:a1',reason:'sem saldo'},{now:NOW}),/CREDITO_SEM_SALDO/,'a booked credit is never removed');

// Route: reception reads, only admin writes.
const json=(d,s=200)=>({status:s,d});const url=new URL('https://x/admin/student-center-pop-credits?id=965062');
const req=(method,b)=>({method,json:async()=>b});
assert.equal((await popCreditAdminRoute(req('GET'),DB,url,json,{canWrite:false})).d.canWrite,false);
assert.equal((await popCreditAdminRoute(req('POST',{action:'add',credits:1,days:0,reason:'x y z'}),DB,url,json,{canWrite:false})).status,403);
const ok=await popCreditAdminRoute(req('POST',{action:'add',credits:1,days:0,reason:'Cortesia'}),DB,url,json,{canWrite:true,admin:'Renato'});
assert.equal(ok.status,200);assert.equal(ok.d.balance,1);
assert.equal((await popCreditAdminRoute(req('GET'),DB,new URL('https://x/?id=1'),json,{canWrite:true})).status,404);
console.log('pop-credit-admin tests passed');
