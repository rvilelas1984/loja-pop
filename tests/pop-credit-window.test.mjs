import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bookingWindow,windowAllows,windowLabel,markOutsideWindow,book,ensurePopBikeTables,grantForOrder,popBikeRoute} from '../lib/pop-bike.mjs';

// Window rules.
const W={enabled:true,days:[1,2,3,4,5],from:'06:00',to:'11:59',noHolidays:true};
const w=bookingWindow({bookingWindow:W});
assert.deepEqual(w,{days:[1,2,3,4,5],from:'06:00',to:'11:59',noHolidays:true});
assert.equal(bookingWindow({bookingWindow:{...W,enabled:false}}),null);assert.equal(bookingWindow({}),null);
assert.equal(bookingWindow({bookingWindow:{...W,days:[]}}),null,'no day = no rule');assert.equal(bookingWindow({bookingWindow:{...W,from:'13:00',to:'12:00'}}),null);
assert.equal(windowAllows(w,'2026-12-09','07:00'),true,'Wednesday morning');assert.equal(windowAllows(w,'2026-12-09','11:59'),true,'end inclusive');
assert.equal(windowAllows(w,'2026-12-09','12:00'),false);assert.equal(windowAllows(w,'2026-12-09','05:59'),false);
assert.equal(windowAllows(w,'2026-12-12','08:00'),false,'Saturday');assert.equal(windowAllows(w,'2026-12-25','08:00'),false,'holiday');
assert.equal(windowAllows({...w,noHolidays:false},'2026-12-25','08:00'),true,'holiday box off');
assert.equal(windowAllows(null,'2026-12-12','21:00'),true);
assert.equal(windowLabel(w),'seg a sex, aulas das 06:00 às 11:59, exceto feriados');assert.equal(windowLabel({days:[0,6],from:'08:00',to:'10:00'}),'dom, sáb, aulas das 08:00 às 10:00');

// Booking: in-memory D1 and a fake EVO with a 07:00 and a 19:00 class on Wednesday 2026-12-09.
const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,currency_quantity INTEGER DEFAULT 0,external_state TEXT DEFAULT 'none',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const DB={prepare:stmt,async batch(items){for(const i of items)await i.run()}};
await ensurePopBikeTables(DB);
const NOW=Date.parse('2026-12-08T10:00:00-03:00');
const member={id:7,evo_member_id:'965062',first_name:'Ana'};
const services=[{id:'svc-morning',name:'Manhã',unit:'bike',popCredits:1,validity:'30',bookingWindow:W},{id:'svc-free',name:'Livre',unit:'bike',popCredits:1,validity:'30'}];
const classes={101:'07:00',102:'19:00'};let enroll=[];
async function evo(path){const u=new URL('https://x'+path);const id=Number(u.searchParams.get('idConfiguration'));
 if(path.startsWith('/api/v1/activities/schedule?'))return {ok:true,data:Object.entries(classes).map(([i,t])=>({idConfiguration:Number(i),name:'Bike Pop',area:'Sala de Bike',startTime:t,endTime:t,spots:[{number:1,available:true},{number:2,available:true}]}))};
 if(path.startsWith('/api/v1/activities/schedule/detail'))return {ok:true,data:{idConfiguration:id,idActivitySession:id,name:'Bike Pop',startTime:classes[id],spots:[{number:1,available:true},{number:2,available:true}],enrollments:enroll.filter(e=>e.c===id)}};
 if(path.startsWith('/api/v1/activities/schedule/enroll')){enroll.push({c:id,idMember:Number(u.searchParams.get('idMember')),slotNumber:Number(u.searchParams.get('slotNumber'))});return {ok:true,status:204,data:null}}
 throw Error('unexpected '+path)}
const windowFor=async sid=>bookingWindow(services.find(s=>s.id===sid));
const order=(id,item)=>{sql.prepare("INSERT INTO club_pix_orders(id,member_id,unit,item_type,item_id,item_name,status) VALUES(?,?,?,?,?,?,'approved')").run(id,7,'bike','service',item,item);return {id,member_id:7,unit:'bike',item_type:'service',item_id:item,status:'approved',created_at:'2026-12-08 09:00:00'}};
await grantForOrder(DB,order('o1','svc-morning'),services[0]);
const b=(idc)=>book(DB,evo,member,{idConfiguration:idc,date:'2026-12-09',bike:1,acceptedPolicy:true},{now:NOW,windowFor});
// Only a morning credit: the evening class is refused, schedule marks it.
await assert.rejects(b(102),/CREDITO_FORA_DO_HORARIO/);
const marked=await markOutsideWindow(DB,member,[{date:'2026-12-09',time:'07:00'},{date:'2026-12-09',time:'19:00'}],windowFor,NOW);
assert.deepEqual(marked.map(c=>!!c.outside),[false,true]);
// With a free credit too: evening uses the free one; morning uses the restricted one first.
await grantForOrder(DB,order('o2','svc-free'),services[1]);
assert.deepEqual((await markOutsideWindow(DB,member,[{date:'2026-12-09',time:'19:00'}],windowFor,NOW)).map(c=>!!c.outside),[false]);
await b(101);
assert.equal(sql.prepare("SELECT grant_id g FROM pop_bike_bookings WHERE id_configuration=101").get().g,'order:o1','restricted credit first');
await b(102);
assert.equal(sql.prepare("SELECT grant_id g FROM pop_bike_bookings WHERE id_configuration=102").get().g,'order:o2');
// Route: credits show the rule of each batch.
{const json=(d,s=200)=>({d,s});const r=await popBikeRoute({method:'GET'},DB,new URL('https://x/pop-bike/credits'),member,json,{evo,services:async()=>services,eligible:async()=>true});
 assert.equal(r.d.ok,true);}
// Admin: option only inside the Pop Credits box; saved only for pop_credits delivery.
const admin=fs.readFileSync(new URL('../admin-loja-v2.js',import.meta.url),'utf8');
assert.ok(admin.includes('id="svcWinOn"')&&admin.indexOf('id="svcWinOn"')>admin.indexOf('id="svcPopBox"')&&admin.indexOf('id="svcWinOn"')<admin.indexOf('id="svcVoucherBox"'));
assert.ok(admin.includes('bookingWindow:q("#svcDelivery").value==="pop_credits"&&q("#svcWinOn").checked?'));assert.ok(admin.includes('id="svcWinHoliday"'));
console.log('PASS pop credit booking window');
