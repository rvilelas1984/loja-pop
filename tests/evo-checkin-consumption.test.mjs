// Requisições EVO: requests of the Pop Credit check-in flow carry the transaction that made them,
// so the page shows what one purchase, booking or cancel costs (no member data in the ref).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {ensurePopBikeTables} from '../lib/pop-bike.mjs';
const src=fs.readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
const cut=(a,b)=>{const i=src.indexOf(a);assert.ok(i>=0,a);return src.slice(i,src.indexOf(b,i+a.length))};
const sql=new DatabaseSync(':memory:');
sql.exec("CREATE TABLE evo_request_log(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
const stmt=(t,a=[])=>({bind:(...v)=>stmt(t,v),first:async()=>sql.prepare(t).get(...a)||null,all:async()=>({results:sql.prepare(t).all(...a).map(r=>({...r}))}),run:async()=>{const r=sql.prepare(t).run(...a);return {meta:{changes:r.changes}}}});
const DB={prepare:t=>stmt(t),batch:async l=>{for(const s of l)await s.run()}};
const ctx={URL,String,Number,Math,console:{error(){},log(){}},crypto:{randomUUID:()=>'abcdef12-0000'},localToday:()=>'2026-12-08',ensurePopBikeTables};
vm.createContext(ctx);
vm.runInContext(cut('let evoLogRefReady','async function checkoutEvo')+cut('async function checkinTransactions','// Bike booking EVO transport')+cut('function popBikeRef','function popBikeEvo')+';this.log=logEvoRequest;this.tx=checkinTransactions;this.ref=popBikeRef;this.evoRef=evoRef',ctx);
const req=m=>({method:m});
assert.equal(ctx.ref(new URL('https://x/pop-bike/book'),req('POST')),'book:abcdef12');
assert.equal(ctx.ref(new URL('https://x/pop-bike/cancel'),req('POST')),'cancel:abcdef12');
assert.equal(ctx.ref(new URL('https://x/pop-bike/schedule?date=2026-12-09'),req('GET')),'view:2026-12-08');
assert.equal(ctx.ref(new URL('https://x/pop-bike/credits'),req('GET')),null,'credits never call EVO');
await ensurePopBikeTables(DB);
sql.exec("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,credits) VALUES('g1',1,'bike','o1',1)");
// Old rows without ref stay out; a Fitcoins order that is not Pop Credit stays out.
await ctx.log(DB,'bike','schedule','GET','/api/v1/activities/schedule?date=x',200,true);
for(const [p,m,e,ok] of [['fitcoins','GET','/api/v2/members/1/fitcoins',1],['fitcoins','PUT','/api/v2/members/1/fitcoins',1],['pop_bike','POST','/api/v2/sales',1]])await ctx.log(DB,'bike',p,m,e,200,ok,'order:o1');
await ctx.log(DB,'bike','fitcoins','PUT','/api/v2/members/2/fitcoins',200,true,'order:o2');
for(const e of ['/api/v1/activities/schedule/detail','/api/v1/activities/schedule/enroll'])await ctx.log(DB,'bike','pop_bike','GET',e+'?a=1',e.endsWith('enroll')?500:200,!e.endsWith('enroll'),'book:abcdef12');
await ctx.log(DB,'bike','pop_bike','GET','/api/v1/activities/schedule',200,true,'view:2026-12-08');
await ctx.log(DB,'bike','pop_bike','GET','/api/v1/activities/schedule/detail',200,true,'view:2026-12-08');
const tx=await ctx.tx(DB,'bike',60),by=Object.fromEntries(tx.map(x=>[x.ref,x]));
assert.deepEqual(Object.keys(by).sort(),['book:abcdef12','order:o1','view:2026-12-08']);
assert.equal(by['order:o1'].total,3);assert.equal(by['order:o1'].kind,'order');
assert.deepEqual([...by['order:o1'].steps],['GET /api/v2/members/1/fitcoins','PUT /api/v2/members/1/fitcoins','POST /api/v2/sales'],'steps in call order, no query string');
assert.equal(by['book:abcdef12'].errors,1);
assert.equal(by['view:2026-12-08'].total,2);
assert.equal((await ctx.tx(DB,'gym',60)).length,0);
// The page block exists and reads the new field.
const page=fs.readFileSync(new URL('../admin-requisicoes.html',import.meta.url),'utf8');
assert.ok(page.includes('id="checkinPanel"')&&page.includes('checkinTransactions')&&page.includes('paintCheckin()'));
console.log('PASS EVO check-in consumption: requests grouped per Pop Credit transaction');
