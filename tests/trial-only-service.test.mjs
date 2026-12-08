import assert from 'node:assert/strict';
import fs from 'node:fs';
import {trialOnlyItem,storeEligibility} from '../lib/checkout.mjs';
import {popBikeRoute,ensurePopBikeTables} from '../lib/pop-bike.mjs';
import {DatabaseSync} from 'node:sqlite';

const trial={id:'svc-trial',name:'Experimental (Horário Livre)',unit:'bike',status:'Ativo',eligibility:'any',paymentMethod:'pix',price:20,popCredits:1};
const pack={id:'svc-pack',name:'Pacote 8 Aulas',unit:'bike',status:'Ativo',eligibility:'any',paymentMethod:'pix',price:150,popCredits:8};
assert.equal(trialOnlyItem('service',trial),true);assert.equal(trialOnlyItem('service',pack),false);assert.equal(trialOnlyItem('product',trial),false);

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE app_content(content_key TEXT PRIMARY KEY,content_json TEXT);CREATE TABLE club_pix_orders(id TEXT PRIMARY KEY,member_id INTEGER,unit TEXT,item_type TEXT,item_id TEXT,item_name TEXT,status TEXT,currency_quantity INTEGER DEFAULT 0,external_state TEXT DEFAULT 'none',created_at TEXT,updated_at TEXT);`);
sql.prepare("INSERT INTO app_content VALUES('club-pop',?)").run(JSON.stringify({services:[trial,pack],products:[]}));
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const DB={prepare:stmt,async batch(items){for(const i of items)await i.run()}};
const student={id:7,evo_member_id:'1',session_scope:null},trialSession={id:8,evo_member_id:'2',session_scope:'trial'};
// Club store: the trial service is hidden from students; the trial link session sees only it.
assert.deepEqual((await storeEligibility(DB,student,'bike')).hidden,[{type:'service',id:'svc-trial'}]);
assert.deepEqual((await storeEligibility(DB,trialSession,'bike')).hidden,[{type:'service',id:'svc-pack'}]);
// Reservar bike "comprar": no trial offer.
await ensurePopBikeTables(DB);
const r=await popBikeRoute({method:'GET'},DB,new URL('https://x/pop-bike/credits'),student,(d,s=200)=>({d,s}),{evo:async()=>({ok:true,data:[]}),services:async()=>[trial,pack],eligible:async()=>true});
assert.deepEqual(r.d.offers.map(o=>o.id),['svc-pack']);
// Store page and home highlights filter it on the client too.
const loja=fs.readFileSync(new URL('../loja-v2.js',import.meta.url),'utf8'),home=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),checkout=fs.readFileSync(new URL('../lib/checkout.mjs',import.meta.url),'utf8');
assert.ok(loja.includes('!(mode==="services"&&/experimental/i.test(String(x.name||"")))'));
assert.ok(home.includes('x.featured===true&&!/experimental/i.test'));
// Purchase: refused outside the trial link (same rule in the server-side item lookup).
assert.ok(checkout.includes("if(!item||trialMismatch(member,type,item))throw err('ITEM_INDISPONIVEL',404)"));
console.log('PASS trial-only service');
