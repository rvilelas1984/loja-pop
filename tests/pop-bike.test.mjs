import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {grantEvoServiceId,sellPrizeGrantsAtEvo,DEFAULT_PRIZE_EVO_SERVICE_ID,cancelHoursFor,cancelInfo,isHoliday,hhmm,syncGrants,grantForOrder,sellGrantAtEvo,listEvoSales,cancelEvoSale,markEvoSaleDeleted,creditOrders,adminCancelBooking,creditBalance,book,cancel,schedule,room,popBikeRoute,ensurePopBikeTables,serviceCredits,startsAt,bookingMessage} from '../lib/pop-bike.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,currency_quantity INTEGER DEFAULT 0,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const stmt=(query)=>{let params=[];return {readOnly:/^SELECT/i.test(query.trim()),bind(...p){params=p;return this},async first(){return sql.prepare(query).get(...params)||null},async all(){return {results:sql.prepare(query).all(...params)}},async run(){const r=sql.prepare(query).run(...params);return {meta:{changes:r.changes}}}}};
const DB={prepare:stmt,async batch(items){sql.exec('BEGIN');try{for(const i of items)await i.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}};
await ensurePopBikeTables(DB);await ensurePopBikeTables(DB);

// Fixed clock: 2026-12-08 10:00 in São Paulo.
const NOW=Date.parse('2026-12-08T10:00:00-03:00');
const member={id:7,evo_member_id:'965062',first_name:'Renato'};
const other={id:8,evo_member_id:'111',first_name:'Ana'};
const services=[{id:'svc-tp',name:'Check-in Adicional Totalpass',unit:'bike',status:'Ativo',price:18,paymentMethod:'pix',popCredits:1,validity:'30'},{id:'svc-pack',name:'Pacote 3',unit:'bike',status:'Ativo',price:90,paymentMethod:'pix',popCredits:3,validity:'0'},{id:'svc-massage',name:'Massagem',unit:'bike',status:'Ativo',price:20,paymentMethod:'pix'},{id:'svc-gym',name:'Gym',unit:'gym',status:'Ativo',price:10,paymentMethod:'pix',popCredits:1}];
assert.equal(serviceCredits(services[0]),1);assert.equal(serviceCredits(services[2]),0);assert.equal(serviceCredits({popCredits:500}),0);

// Fake EVO: a 21:15 class on 2026-12-08 with 33 online spots, bike 3 taken.
const cls={idConfiguration:455651,idActivitySession:20582377,name:'Bike Pop',startTime:'21:15',endTime:'22:00',instructor:'Will',area:'Sala de Bike',allowChoosingSpot:true,capacity:33};
let enrollments=[{idMember:999,slotNumber:3,removed:false}],calls=[],mode='ok';
const spots=()=>Array.from({length:33},(_,i)=>({number:i+1,available:!enrollments.some(e=>!e.removed&&e.slotNumber===i+1)}));
async function evo(path,method='GET'){
 calls.push(method+' '+path);const u=new URL('https://x'+path);
 if(path.startsWith('/api/v1/activities/schedule?'))return {ok:true,status:200,data:[{...cls,spots:spots()},{...cls,idConfiguration:1,startTime:'06:15',spots:spots()},{...cls,idConfiguration:2,name:'Funcional',area:'Sala 2',startTime:'19:00',spots:[]}]};
 if(path.startsWith('/api/v1/activities/schedule/detail'))return Number(u.searchParams.get('idConfiguration'))===cls.idConfiguration?{ok:true,status:200,data:{...cls,startTime:'09:15 PM',endTime:'10:00 PM',spots:spots(),enrollments:enrollments.map(e=>({...e}))}}:{ok:false,status:404,data:null};
 if(path.startsWith('/api/v1/activities/schedule/enroll')){
  if(mode==='refuse')return {ok:false,status:400,data:{mensagens:['Aluno sem permissão']}};
  enrollments.push({idMember:Number(u.searchParams.get('idMember')),slotNumber:Number(u.searchParams.get('slotNumber')),removed:false});
  if(mode==='throw-after')throw Error('timeout');
  return {ok:true,status:204,data:null};
 }
 if(mode==='throw')throw Error('timeout');
 if(path.startsWith('/api/v2/activities/booking')&&method==='DELETE'){enrollments=enrollments.filter(e=>String(e.idMember)!==u.searchParams.get('idMember'));return {ok:true,status:204,data:null}}
 throw Error('unexpected '+path);
}

// Schedule: bike classes only, not started, sorted.
{const list=await schedule(evo,'2026-12-08',NOW);assert.deepEqual(list.map(c=>c.time),['21:15']);assert.equal(list[0].free,32);
 await assert.rejects(schedule(evo,'2026-12-30',NOW),/DATA_INVALIDA/);await assert.rejects(schedule(evo,'2026-12-07',NOW),/DATA_INVALIDA/);}
assert.equal(startsAt('2026-12-08','21:15'),Date.parse('2026-12-09T00:15:00Z'));

// No paid order yet: no credits, booking is refused before touching the EVO enroll.
calls=[];
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:6,acceptedPolicy:true},{now:NOW}),/SEM_POP_CREDITOS/);
assert.ok(!calls.some(c=>c.includes('/enroll')));

// Paid orders become grants (credit services only, idempotent). Unpaid and other members are ignored.
sql.exec(`INSERT INTO club_pix_orders(id,member_id,unit,item_type,item_id,item_name,status,updated_at) VALUES
 ('o1',7,'bike','service','svc-tp','TP','approved','2026-12-08 12:00:00'),
 ('o2',7,'bike','service','svc-massage','Massagem','approved','2026-12-08 12:00:00'),
 ('o3',7,'bike','service','svc-tp','TP','pending','2026-12-08 12:00:00'),
 ('o4',8,'bike','service','svc-tp','TP','approved','2026-12-08 12:00:00'),
 ('o5',7,'bike','service','svc-pack','Pacote','approved','2026-12-08 12:00:00'),
 ('o6',7,'bike','service','svc-tp','TP','approved','2026-12-08 12:00:00')`);
sql.exec(`UPDATE club_pix_orders SET currency_quantity=5,external_state='review' WHERE id='o6'`);
assert.equal(await syncGrants(DB,member,services),2);
assert.equal(await syncGrants(DB,member,services),0);
assert.equal(await grantForOrder(DB,{id:'o1',member_id:7,unit:'bike',item_type:'service',item_id:'svc-tp',status:'approved'},services[0]),false);
let bal=await creditBalance(DB,member,NOW);assert.equal(bal.balance,4);
assert.equal(bal.grants[0].service,'Check-in Adicional Totalpass','expiring credits are used first');
assert.match(bal.grants[0].expiresAt,/^2027-01-07/);
assert.equal(bal.grants[1].expiresAt,null);

// Refunded order: its credits disappear.
sql.exec(`UPDATE club_pix_orders SET status='refunded' WHERE id='o5'`);
assert.equal((await creditBalance(DB,member,NOW)).balance,1);
sql.exec(`UPDATE club_pix_orders SET status='approved' WHERE id='o5'`);

// Room view.
{const r=await room(evo,member,455651,'2026-12-08',NOW);assert.equal(r.bikes.length,34);assert.equal(r.bikes[2].state,'taken');assert.equal(r.bikes[5].state,'free');assert.equal(r.bikes[33].state,'offline');assert.equal(r.alreadyBooked,false);}

// Taken and offline bikes are refused without spending credit.
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:3,acceptedPolicy:true},{now:NOW}),/BIKE_OCUPADA/);
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:34,acceptedPolicy:true},{now:NOW}),/BIKE_NAO_DISPONIVEL_ONLINE/);
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:0,acceptedPolicy:true},{now:NOW}),/PARAMETROS_INVALIDOS/);

// EVO refusal: booking failed, credit back.
mode='refuse';
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:6,acceptedPolicy:true},{now:NOW}),e=>e.message==='EVO_RECUSOU_RESERVA'&&e.detail==='Aluno sem permissão');
assert.equal((await creditBalance(DB,member,NOW)).balance,4);

// Success: enroll with the right parameters, the expiring credit is spent, WhatsApp is attempted.
mode='ok';calls=[];let sent=null;
const ok=await book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:6,acceptedPolicy:true},{now:NOW,id:'b1',notify:async b=>{sent=b;return 'sent'}});
assert.ok(calls.includes('POST /api/v1/activities/schedule/enroll?idConfiguration=455651&activityDate=2026-12-08&slotNumber=6&idMember=965062'));
assert.equal(ok.bike,6);assert.equal(ok.code,'BP-062115-0812');assert.equal(ok.whatsapp,'sent');assert.equal(ok.balance,3);assert.equal(ok.canCancel,true);
assert.equal(sent.instructor,'Will');
assert.equal(sql.prepare("SELECT grant_id,status,id_activity_session FROM pop_bike_bookings WHERE id='b1'").get().grant_id,'order:o1');
assert.equal(sql.prepare("SELECT id_activity_session FROM pop_bike_bookings WHERE id='b1'").get().id_activity_session,20582377);
assert.match(bookingMessage('Renato de Jesus',ok),/Oi, Renato!.*\n[\s\S]*Bike \*06\*/);

// Same class again: refused (already in the EVO list).
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:7,acceptedPolicy:true},{now:NOW}),/VOCE_JA_ESTA_NESTA_AULA/);
{const r=await room(evo,member,455651,'2026-12-08',NOW);assert.equal(r.alreadyBooked,6);assert.equal(r.bikes[5].state,'mine');}

// Cancel inside the 2 hour window is refused; outside it the EVO booking is removed and the credit returns.
await assert.rejects(cancel(DB,evo,member,'b1',{now:Date.parse('2026-12-08T19:30:00-03:00')}),/CANCELAMENTO_TARDIO/);
// Tuesday class: the window closes 3h before (18:15), so 18:30 is already too late.
await assert.rejects(cancel(DB,evo,member,'b1',{now:Date.parse('2026-12-08T18:30:00-03:00')}),/CANCELAMENTO_TARDIO/);
await assert.rejects(cancel(DB,evo,other,'b1',{now:NOW}),/RESERVA_NAO_ENCONTRADA/);
calls=[];
const c=await cancel(DB,evo,member,'b1',{now:NOW});
assert.ok(calls.includes('DELETE /api/v2/activities/booking?idMember=965062&idActivitySession=20582377'));
assert.equal(c.balance,4);await assert.rejects(cancel(DB,evo,member,'b1',{now:NOW}),/RESERVA_NAO_ATIVA/);

// Unknown EVO outcome: the EVO list decides.
mode='throw-after';
const amb=await book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:8,acceptedPolicy:true},{now:NOW,id:'b2'});
assert.equal(amb.bike,8);assert.equal(amb.whatsapp,'skipped');assert.equal(amb.balance,3);
mode='ok';enrollments=enrollments.filter(e=>e.idMember!==965062);sql.exec("UPDATE pop_bike_bookings SET status='cancelled' WHERE id='b2'");
mode='throw-enroll';
const evoThrow=async(p,m)=>{if(p.includes('/enroll'))throw Error('timeout');return evo(p,m)};
await assert.rejects(book(DB,evoThrow,member,{idConfiguration:455651,date:'2026-12-08',bike:9,acceptedPolicy:true},{now:NOW,id:'b3'}),/RESERVA_NAO_CONFIRMADA/);
assert.equal(sql.prepare("SELECT status FROM pop_bike_bookings WHERE id='b3'").get().status,'failed');
assert.equal((await creditBalance(DB,member,NOW)).balance,4);
mode='ok';

// Started classes and expired credits.
// A class stays bookable for 30 minutes after it starts (students running late), then closes.
{const late=Date.parse('2026-12-08T21:44:00-03:00'),list=await schedule(evo,'2026-12-08',late);assert.deepEqual(list.map(c=>[c.time,c.started]),[['21:15',true]]);
 const r=await room(evo,member,455651,'2026-12-08',late);assert.equal(r.past,false);assert.equal(r.started,true);
 assert.deepEqual(await schedule(evo,'2026-12-08',Date.parse('2026-12-08T21:45:00-03:00')),[]);}
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:10,acceptedPolicy:true},{now:Date.parse('2026-12-08T21:45:00-03:00')}),/AULA_JA_INICIADA/);
assert.equal((await creditBalance(DB,member,Date.parse('2027-02-01T10:00:00-03:00'))).balance,3,'30 day credit expired, pack has no expiry');

// A failing WhatsApp never undoes a confirmed booking.
const w=await book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:11,acceptedPolicy:true},{now:NOW,id:'b4',notify:async()=>{throw Error('chatpro down')}});
assert.equal(w.whatsapp,'failed');assert.equal(sql.prepare("SELECT status FROM pop_bike_bookings WHERE id='b4'").get().status,'booked');

// HTTP route: credits lists only eligible credit offers for the bike unit.
{const json=(d,s=200)=>({status:s,d});const req=(m,b)=>({method:m,json:async()=>b});
 const r=await popBikeRoute(req('GET'),DB,new URL('https://x/pop-bike/credits'),member,json,{evo,now:NOW,services:async()=>services,eligible:async s=>s.id!=='svc-pack'});
 assert.equal(r.status,200);assert.deepEqual(r.d.offers.map(o=>o.id),['svc-tp']);assert.equal(r.d.bookings.length,1);assert.equal(r.d.bikesInRoom,34);
 // Pix-only and Fitcoins-capable check-ins are both offered, flagged by how they can be paid.
 const pay=[...services,{id:'svc-40',name:'Check-in 40',unit:'bike',status:'Ativo',price:40,paymentMethod:'mixed',currencyPayment:{enabled:true,maxDiscountPercent:50},popCredits:1},{id:'svc-coins-off',name:'Moedas sem moeda ativa',unit:'bike',status:'Ativo',price:40,paymentMethod:'fitcoins',currencyPayment:{enabled:false},popCredits:1}];
 const o=(await popBikeRoute(req('GET'),DB,new URL('https://x/pop-bike/credits'),member,json,{evo,services:async()=>pay,eligible:async s=>s.id!=='svc-pack'})).d.offers;
 assert.deepEqual(o.map(x=>[x.id,x.pix,x.fitcoins]),[['svc-tp',true,false],['svc-40',true,true]]);
 assert.equal((await popBikeRoute(req('GET'),DB,new URL('https://x/pop-bike/credits'),null,json,{})).status,401);
 assert.equal((await popBikeRoute(req('GET'),DB,new URL('https://x/pop-bike/credits'),{id:9},json,{})).status,403);
 const bad=await popBikeRoute(req('POST',{idConfiguration:455651,date:'2026-12-08',bike:3,acceptedPolicy:true}),DB,new URL('https://x/pop-bike/book'),member,json,{evo,now:NOW});
 assert.equal(bad.status,409);assert.equal(bad.d.error,'VOCE_JA_ESTA_NESTA_AULA');}

console.log('pop-bike tests passed');

// EVO time formats (the class detail uses 12h with AM/PM).
assert.equal(hhmm('09:15 PM'),'21:15');assert.equal(hhmm('12:05 AM'),'00:05');assert.equal(hhmm('12:30 PM'),'12:30');assert.equal(hhmm('06:15:00'),'06:15');assert.equal(hhmm('2026-12-07T21:15:00'),'21:15');assert.equal(hhmm(''),'');
console.log('pop-bike time format tests passed');

// Booking requires the cancellation policy to be accepted.
await assert.rejects(book(DB,evo,member,{idConfiguration:455651,date:'2026-12-08',bike:12},{now:NOW}),/ACEITE_A_POLITICA_DE_CANCELAMENTO/);
// Cancellation policy: 3h on weekdays, 12h on weekends and holidays.
assert.equal(cancelHoursFor('2026-12-08'),3);assert.equal(cancelHoursFor('2026-12-12'),12);assert.equal(cancelHoursFor('2026-12-13'),12);
assert.equal(cancelHoursFor('2026-12-25'),12);assert.equal(cancelHoursFor('2026-11-20'),12);
assert.ok(isHoliday('2026-04-03'));assert.ok(isHoliday('2026-02-17'));assert.ok(isHoliday('2026-06-04'));assert.ok(!isHoliday('2026-12-08'));
const sat=Date.parse('2026-12-12T09:00:00-03:00');assert.equal(cancelInfo('2026-12-12',sat,sat-12*3600000-60000).canCancel,true);assert.equal(cancelInfo('2026-12-12',sat,sat-11*3600000).canCancel,false);
// Late cancellation: allowed until the class starts, only with acceptLate, and the credit stays consumed.
{const late=Date.parse('2026-12-08T19:30:00-03:00');
 const before=(await creditBalance(DB,member,late)).balance;let text='';
 const lc=await cancel(DB,evo,member,'b4',{now:late,acceptLate:true,notify:async t=>{text=t;return 'sent'}});
 assert.equal(lc.late,true);assert.equal(lc.creditConsumed,true);assert.equal(lc.balance,before);
 assert.equal(sql.prepare("SELECT status FROM pop_bike_bookings WHERE id='b4'").get().status,'late_cancelled');
 assert.match(text,/Pop Crédito foi consumido/);
 await assert.rejects(cancel(DB,evo,member,'b4',{now:late,acceptLate:true}),/RESERVA_NAO_ATIVA/);}
console.log('pop-bike cancel policy tests passed');
// Check-in sold at the EVO: each booking holds one zero-value sale of the configured service,
// a cancelled booking releases it for reuse, and a refused sale never books.
{sql.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits) VALUES('g-evo',?,'bike','o-evo','svc-ci','Check-in',3)").run(member.id);
 let sales=[],saleMode='ok';
 const evo2=async(path,method='GET',opts={})=>{
  if(path==='/api/v2/sales'&&method==='POST'){calls.push('POST /api/v2/sales');if(saleMode==='refuse')return {ok:false,status:400,data:{errors:[{message:'Serviço inativo'}]}};sales.push(opts.body);return {ok:true,status:200,data:{idVenda:7000+sales.length}}}
  return evo(path,method,opts);};
 const svcFor=async sid=>sid?25519:null; // every grant here comes from a configured check-in
 mode='ok';enrollments=enrollments.filter(e=>String(e.idMember)!=='965062');
 const b=await book(DB,evo2,member,{idConfiguration:455651,date:'2026-12-08',bike:20,acceptedPolicy:true},{now:NOW,id:'e1',evoServiceFor:svcFor});
 assert.equal(b.bike,20);assert.equal(sales.length,1);
 assert.deepEqual(sales[0],{idService:25519,serviceValue:0,memberData:{idMember:965062},payment:13,totalInstallments:1,sessionId:sales[0].sessionId});
 assert.match(sales[0].sessionId,/^clubpop-/);
 const enrollAt=calls.lastIndexOf('POST /api/v1/activities/schedule/enroll?idConfiguration=455651&activityDate=2026-12-08&slotNumber=20&idMember=965062');
 assert.ok(calls.lastIndexOf('POST /api/v2/sales')<enrollAt,'sale before enroll');
 let row=sql.prepare("SELECT state,evo_sale_id,booking_id FROM pop_bike_evo_sales").get();assert.deepEqual({...row},{state:'sold',evo_sale_id:7001,booking_id:'e1'});
 await cancel(DB,evo2,member,'e1',{now:NOW});
 assert.equal(sql.prepare("SELECT booking_id FROM pop_bike_evo_sales").get().booking_id,null);
 await book(DB,evo2,member,{idConfiguration:455651,date:'2026-12-08',bike:21,acceptedPolicy:true},{now:NOW,id:'e2',evoServiceFor:svcFor});
 assert.equal(sales.length,1,'released sale is reused, no new sale');
 assert.equal(sql.prepare("SELECT booking_id FROM pop_bike_evo_sales").get().booking_id,'e2');
 await cancel(DB,evo2,member,'e2',{now:NOW});
 // Credit without an EVO service (mission prize, manual credit): zero-value sale of the default 'Check-in adicional Alunos'.
 await book(DB,evo2,member,{idConfiguration:455651,date:'2026-12-08',bike:22,acceptedPolicy:true},{now:NOW,id:'e3',evoServiceFor:async()=>null});
 assert.equal(sales.length,2);assert.deepEqual([sales[1].idService,sales[1].serviceValue],[22416,0]);await cancel(DB,evo2,member,'e3',{now:NOW});
 // A refused sale fails the booking before the enroll and returns the credit.
 sql.prepare("UPDATE pop_bike_evo_sales SET booking_id='x'").run();saleMode='refuse';
 const enrollsBefore=calls.filter(c=>c.includes('/enroll')).length,bal=(await creditBalance(DB,member,NOW)).balance;
 await assert.rejects(book(DB,evo2,member,{idConfiguration:455651,date:'2026-12-08',bike:23,acceptedPolicy:true},{now:NOW,id:'e4',evoServiceFor:svcFor}),e=>e.message==='VENDA_EVO_RECUSADA'&&/inativo/.test(e.detail));
 assert.equal(calls.filter(c=>c.includes('/enroll')).length,enrollsBefore);
 assert.equal(sql.prepare("SELECT status FROM pop_bike_bookings WHERE id='e4'").get().status,'failed');
 assert.equal((await creditBalance(DB,member,NOW)).balance,bal);}
console.log('pop-bike evo sale tests passed');
// At payment: the configured service is sold at the EVO with the Pix amount paid, one sale per
// credit (remainder cents on the first); bookings use those sales instead of a zero-value one.
{sql.exec("CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY,evo_member_id TEXT,first_name TEXT,last_name TEXT)");sql.prepare("INSERT OR IGNORE INTO members(id,evo_member_id) VALUES(9,'555')").run();
 const m9={id:9,evo_member_id:'555',first_name:'Bia'};
 let sales=[],fail=false,lost=false;
 const evo3=async(path,method='GET',opts={})=>{
  if(path==='/api/v2/sales'&&method==='POST'){if(lost)throw Error('timeout');if(fail)return {ok:false,status:500,data:{}};sales.push(opts.body);return {ok:true,status:200,data:{idVenda:8000+sales.length}}}
  if(path.startsWith('/api/v1/sales/by-session-id'))return {ok:true,status:200,data:null};
  return evo(path,method,opts);};
 const svc={id:'svc-tp3',name:'Check-in x3',unit:'bike',status:'Ativo',price:50,popCredits:3,evoServiceId:25519};
 const order={id:'p1',member_id:9,unit:'bike',item_type:'service',item_id:'svc-tp3',amount_cents:5000,status:'approved'};
 const paid=o=>sql.prepare("INSERT INTO club_pix_orders(id,member_id,unit,item_type,item_id,status) VALUES(?,9,'bike','service',?,'approved')").run(o.id,o.item_id);
 paid(order);await grantForOrder(DB,order,svc);
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,order,svc),['sold','sold','sold']);
 assert.deepEqual(sales.map(x=>x.serviceValue),[16.68,16.66,16.66]);
 assert.ok(sales.every(x=>x.idService===25519&&x.payment===13&&x.memberData.idMember===555));
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,order,svc),[],'idempotent: never sold twice');
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,{...order,id:'p0',status:'pending'},svc),[]);
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,{...order,id:'p9'},{...svc,evoServiceId:null}),[]);
 // The booking holds a paid sale; no zero-value sale is made.
 mode='ok';
 await book(DB,evo3,m9,{idConfiguration:455651,date:'2026-12-08',bike:25,acceptedPolicy:true},{now:NOW,id:'f1',evoServiceFor:async()=>25519});
 assert.equal(sales.length,3);assert.equal(sql.prepare("SELECT evo_sale_id FROM pop_bike_evo_sales WHERE booking_id='f1'").get().evo_sale_id,8001);
 // A sale that failed at payment is retried at the booking, with its paid value.
 const o2={...order,id:'p2',amount_cents:1600},s1={...svc,popCredits:1};
 paid(o2);await grantForOrder(DB,o2,s1);fail=true;
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,o2,s1),['failed:HTTP_500']);fail=false;
 await cancel(DB,evo3,m9,'f1',{now:NOW});
 sql.prepare("UPDATE pop_bike_evo_sales SET booking_id='busy' WHERE grant_id='order:p1' AND booking_id IS NULL").run();
 await book(DB,evo3,m9,{idConfiguration:455651,date:'2026-12-08',bike:26,acceptedPolicy:true},{now:NOW,id:'f2',evoServiceFor:async()=>25519});
 assert.equal(sales.at(-1).serviceValue,16);assert.equal(sql.prepare("SELECT grant_id FROM pop_bike_evo_sales WHERE booking_id='f2'").get().grant_id,'order:p2');
 // An unanswered sale is never resent blindly.
 const o3={...order,id:'p3',amount_cents:1800};paid(o3);await grantForOrder(DB,o3,s1);lost=true;
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,o3,s1),['uncertain']);lost=false;
 assert.deepEqual(await sellGrantAtEvo(DB,evo3,o3,s1),[]);assert.equal(sales.length,4);}
console.log('pop-bike paid evo sale tests passed');
// Admin cancel: blocks the sale, takes back an unused credit, cancels receivables at the EVO
// until none is active (the EVO reopens one after the first cancel), then manual delete.
{let rec={},nextRec=100,cancels=[];
 const evo4=async(path,method='GET',opts={})=>{
  if(path.startsWith('/api/v1/receivables?')){const id=Number(new URL('https://x'+path).searchParams.get('idSale'));rec[id]??=[{idReceivable:nextRec++,idSale:id,status:{id:2,name:'received'}}];return {ok:true,status:200,data:rec[id]}}
  if(path.startsWith('/api/v1/receivables/cancel')){cancels.push(opts.body.idsReceivables);for(const list of Object.values(rec))for(const r of list)if(opts.body.idsReceivables.includes(r.idReceivable)&&!r.cancellationDate){r.cancellationDate='2026-12-08';r.status={id:3,name:'canceled'};if(!r.reopened){r.reopened=1;list.push({idReceivable:nextRec++,idSale:r.idSale,status:{id:1,name:'open'},reopened:1})}}return {ok:true,status:200,data:{success:true}}}
  return evo(path,method,opts);};
 const list=await listEvoSales(DB);assert.ok(list.length>=6);assert.ok(list.every(x=>!('cpf' in x)));
 // a sale held by an active booking cannot be cancelled
 const used=sql.prepare("SELECT s.id FROM pop_bike_evo_sales s JOIN pop_bike_bookings b ON b.id=s.booking_id WHERE b.status='booked' LIMIT 1").get();
 if(used)await assert.rejects(cancelEvoSale(DB,evo4,used.id),/VENDA_EM_USO_CANCELE_A_RESERVA/);
 // unused paid sale of grant p3-like: make one fresh
 const o5={id:'p5',member_id:9,unit:'bike',item_type:'service',item_id:'svc-tp1',amount_cents:1800,status:'approved'},s5={id:'svc-tp1',name:'Check-in',unit:'bike',status:'Ativo',price:18,popCredits:1,evoServiceId:25519};
 sql.prepare("INSERT INTO club_pix_orders(id,member_id,unit,item_type,item_id,status) VALUES('p5',9,'bike','service','svc-tp1','approved')").run();
 await grantForOrder(DB,o5,s5);
 const evo5=async(p,m,o)=>p==='/api/v2/sales'?{ok:true,status:200,data:{idVenda:9100}}:evo4(p,m,o);
 await sellGrantAtEvo(DB,evo5,o5,s5);
 const credits=()=>sql.prepare("SELECT credits FROM pop_credit_grants WHERE id='order:p5'").get().credits;
 assert.equal(credits(),1);
 const r=await cancelEvoSale(DB,evo4,'order:p5:0');
 assert.equal(r.state,'cancelled');assert.equal(r.evoSaleId,9100);assert.match(r.note,/Exclua a venda 9100/);
 assert.equal(cancels.length,2,'cancels the reopened receivable too');assert.ok(rec[9100].every(x=>x.cancellationDate));
 assert.equal(credits(),0,'unused credit taken back');
 assert.equal(sql.prepare("SELECT credit_removed FROM pop_bike_evo_sales WHERE id='order:p5:0'").get().credit_removed,1);
 // never taken by a booking afterwards, never resold
 assert.deepEqual(await sellGrantAtEvo(DB,evo5,o5,s5),[]);
 await assert.rejects(markEvoSaleDeleted(DB,'order:p3:0'),/CANCELE_A_VENDA_ANTES/);
 assert.equal((await markEvoSaleDeleted(DB,'order:p5:0')).state,'deleted');
 assert.equal((await cancelEvoSale(DB,evo4,'order:p5:0')).duplicate,true);
 // uncertain sale with nothing found at the EVO: stays pending for a manual check
 assert.equal((await cancelEvoSale(DB,evo4,'order:p3:0')).state,'cancel_pending');
 // EVO refuses the cancel: pending, retry allowed
 const evo6=async(p,m,o)=>p.startsWith('/api/v1/receivables/cancel')?{ok:true,status:200,data:{success:false,messageError:'Recebimento conciliado'}}:evo4(p,m,o);
 const s2=sql.prepare("SELECT id FROM pop_bike_evo_sales WHERE grant_id='order:p1' AND booking_id='busy' LIMIT 1").get().id;
 const r2=await cancelEvoSale(DB,evo6,s2);assert.equal(r2.state,'cancel_pending');assert.match(r2.note,/conciliado/);
 assert.equal((await cancelEvoSale(DB,evo4,s2)).state,'cancelled');
 await assert.rejects(cancelEvoSale(DB,evo4,'nao-existe'),/VENDA_NAO_ENCONTRADA/);}
console.log('pop-bike evo sale cancel tests passed');
// Central: credit orders with active bookings, admin booking cancel, closing a pending cancel by hand.
{const list=await listEvoSales(DB);assert.ok(list.some(x=>x.orderId==='p5'));
 sql.prepare("UPDATE pop_bike_evo_sales SET state='sold',booking_id=NULL WHERE id='order:p1:0'").run();
 await cancel(DB,evo,{id:9,evo_member_id:'555',first_name:'Bia'},'f2',{now:NOW});
 mode='ok';await book(DB,evo,{id:9,evo_member_id:'555',first_name:'Bia'},{idConfiguration:455651,date:'2026-12-08',bike:30,acceptedPolicy:true},{now:NOW,id:'adm1'});
 const gid=sql.prepare("SELECT grant_id FROM pop_bike_bookings WHERE id='adm1'").get().grant_id;
 let co=(await creditOrders(DB,NOW)).find(c=>'order:'+c.orderId===gid);
 assert.ok(co);assert.deepEqual(co.activeBookings.map(b=>[b.id,b.bike]),[['adm1',30]]);
 const r=await adminCancelBooking(DB,evo,'adm1',{now:NOW});assert.equal(r.cancelled,'adm1');
 co=(await creditOrders(DB,NOW)).find(c=>'order:'+c.orderId===gid);assert.equal(co.activeBookings.length,0);
 await assert.rejects(adminCancelBooking(DB,evo,'nao-existe',{now:NOW}),/RESERVA_NAO_ENCONTRADA/);
 sql.prepare("UPDATE pop_bike_evo_sales SET state='cancel_pending' WHERE id='order:p1:1'").run();
 assert.equal((await markEvoSaleDeleted(DB,'order:p1:1')).state,'deleted');}
// Pop Crédito de prêmio: venda zerada lançada na EVO logo depois da entrega, uma por crédito, só uma vez.
{sql.prepare("INSERT OR IGNORE INTO members(id,evo_member_id) VALUES(10,'777')").run();
 const sold=[];const evo4=async(path,method='GET',opts={})=>{if(path==='/api/v2/sales'&&method==='POST'){sold.push(opts.body);return {ok:true,status:200,data:{idVenda:9000+sold.length}}}return {ok:true,status:200,data:null}};
 sql.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits) VALUES('mission:10:x:g:2026-12',10,'bike',NULL,NULL,'Prêmio de missão',2)").run();
 sql.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits) VALUES('mission:10:y:g:2026-12',10,'bike',NULL,'svc-am','Prêmio de missão',1)").run();
 sql.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits) VALUES('adj:manual',10,'bike',NULL,NULL,'Ajuste',1)").run();
 const r=await sellPrizeGrantsAtEvo(DB,evo4,async sid=>sid==='svc-am'?30047:null,{now:NOW});
 assert.deepEqual(r,['sold','sold','sold']);
 assert.deepEqual(sold.map(x=>[x.idService,x.serviceValue,x.memberData.idMember]),[[DEFAULT_PRIZE_EVO_SERVICE_ID,0,777],[DEFAULT_PRIZE_EVO_SERVICE_ID,0,777],[30047,0,777]]);
 // Serviço escolhido direto do catálogo da EVO ('evo:<id>').
 sql.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits) VALUES('mission:10:z:g:2026-12',10,'bike',NULL,'evo:30100','Prêmio de missão',1)").run();
 assert.deepEqual(await sellPrizeGrantsAtEvo(DB,evo4,async()=>null,{now:NOW}),['sold']);assert.equal(sold.at(-1).idService,30100);
 assert.equal(await grantEvoServiceId('evo:22416',null),22416);assert.equal(await grantEvoServiceId('svc-am',async s=>s==='svc-am'?30047:null),30047);
 assert.deepEqual(await sellPrizeGrantsAtEvo(DB,evo4,async()=>null,{now:NOW}),[],'never sold twice');
 assert.equal(sql.prepare("SELECT count(*) n FROM pop_bike_evo_sales WHERE grant_id LIKE 'mission:10:%' AND state='sold'").get().n,4);}
console.log('pop-bike central tests passed');
