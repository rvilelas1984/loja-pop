// Teacher tablet: import a student from EVO when lookup does not find them (1 EVO request).
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../club-pop-worker.mjs';

const sha=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync('tests/currency-schema.sql','utf8'));
 sql.exec(`CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,contacts_json TEXT,raw_json TEXT,is_current INTEGER DEFAULT 1,synced_at TEXT);
CREATE TABLE gym_member_links(gym_client_id TEXT PRIMARY KEY,member_id INTEGER,link_source TEXT,status TEXT);
CREATE TABLE evo_unit_config(unit TEXT PRIMARY KEY,dns TEXT,token TEXT,expires_at TEXT,enabled INTEGER);
CREATE TABLE pop_live_app_tokens(token TEXT PRIMARY KEY,active INTEGER);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,unit TEXT,status TEXT);
INSERT INTO evo_unit_config VALUES('gym','dns','tok','2099-01-01',1),('bike','dns','tok','2099-01-01',1);
INSERT INTO pop_live_sessions VALUES(1,'gym','running'),(2,'gym','finished');
INSERT INTO pop_live_app_tokens VALUES('11111111-1111-1111-1111-111111111111',1);`);
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
 return {sql,env:{DB:{prepare:q=>st(q),batch:async l=>{for(const s of l)await s.run()}}}};
}
const call=(env,id,body)=>worker.fetch(new Request('https://w/pop-live/sessions/'+id+'/evo-sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer 11111111-1111-1111-1111-111111111111'},body:JSON.stringify(body)}),env);
async function withEvo(handler,fn){const saved=globalThis.fetch,seen=[];globalThis.fetch=async(u)=>{seen.push(String(u));return handler(String(u))};try{await fn(seen)}finally{globalThis.fetch=saved}}

test('imports by CPF with one EVO request, then member exists',async()=>{
 const {sql,env}=setup();
 await withEvo(()=>Response.json([{idMember:555,firstName:'Ana',lastName:'Lima',document:'11144477735',email:'A@x.com',birthDate:'1990-02-03'}]),async seen=>{
  const r=await call(env,1,{mode:'cpf',value:'111.444.777-35'});
  assert.equal(r.status,200);assert.equal((await r.json()).imported,true);
  assert.equal(seen.length,1);assert.match(seen[0],/members\/basic\?document=11144477735/);
 });
 const m=sql.prepare('SELECT * FROM members').get();
 assert.equal(m.gym_client_id,'555');assert.equal(m.cpf_hash,await sha('11144477735'));assert.equal(m.email,'a@x.com');
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM gym_member_links').get().n,1);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM evo_member_master').get().n,1);
});

test('imports by EVO id',async()=>{
 const {sql,env}=setup();
 await withEvo(()=>Response.json({idMember:777,name:'Bia Souza',document:'52998224725'}),async seen=>{
  const r=await call(env,1,{mode:'id',value:'777'});assert.equal(r.status,200);assert.match(seen[0],/\/api\/v2\/members\/777$/);
 });
 assert.equal(sql.prepare('SELECT gym_client_id g FROM members').get().g,'777');
});

test('EVO not found, conflict and invalid input are refused with codes',async()=>{
 const {sql,env}=setup();
 await withEvo(()=>Response.json([]),async()=>{const r=await call(env,1,{mode:'cpf',value:'11144477735'});assert.equal(r.status,404);assert.equal((await r.json()).error,'ALUNO_NAO_ENCONTRADO');});
 await withEvo(()=>new Response('x',{status:500}),async()=>{const r=await call(env,1,{mode:'id',value:'9'});assert.equal(r.status,502);});
 sql.prepare("INSERT INTO members(gym_client_id,cpf_hash,first_name) VALUES('1',?, 'Z')").run(await sha('11144477735'));
 await withEvo(()=>Response.json({idMember:2,name:'Z',document:'11144477735'}),async()=>{const r=await call(env,1,{mode:'id',value:'2'});assert.equal(r.status,409);assert.equal((await r.json()).error,'CPF_VINCULADO_A_OUTRO_EVO');});
 await withEvo(()=>assert.fail('no EVO call'),async()=>{const r=await call(env,1,{mode:'cpf',value:'123'});assert.equal(r.status,400);});
 await withEvo(()=>assert.fail('no EVO call'),async()=>{const r=await call(env,2,{mode:'id',value:'5'});assert.equal(r.status,409);});
});

test('rate limit: 20 syncs per class',async()=>{
 const {sql,env}=setup();
 await withEvo(()=>Response.json([]),async()=>{
  for(let i=0;i<20;i++)await call(env,1,{mode:'id',value:String(i+1)});
  const r=await call(env,1,{mode:'id',value:'99'});assert.equal(r.status,429);
 });
});
