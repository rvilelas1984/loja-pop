import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../club-pop-worker.mjs';

function mk(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id INTEGER,gym_client_id TEXT,first_name TEXT,last_name TEXT);
 CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,redemption_type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING',requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT,source_type TEXT,title TEXT,details TEXT,unit TEXT,handled_by TEXT,handled_at TEXT);
 CREATE TABLE gym_loyalty_redeems(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,mission_name TEXT,credits INTEGER,state TEXT,delivered_at TEXT,delivered_by TEXT);
 INSERT INTO members VALUES(1,100,NULL,'Ana','Souza'),(2,NULL,'900','Bia','Lima');
 INSERT INTO redemptions(member_id,redemption_type,status,source_type,title,details,unit) VALUES(1,'PRODUCT','PENDING','ROLETA','Água mineral','Prêmio da Roleta Pop','club'),(1,'service','PENDING','PIX','Massagem','x','bike');
 INSERT INTO gym_loyalty_redeems(member_id,mission_name,credits,state) VALUES(2,'Fidelidade',4,'requested');`);
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
 return {sql,env:{DB:{prepare:q=>st(q)}}};
}
const call=(e,m,u,b)=>worker.fetch(new Request('https://w'+u,{method:m,headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:b?JSON.stringify(b):undefined}),e);

test('redemptions become a shared task for every receptionist and close with the name of who confirmed',async()=>{
 const {sql,env}=mk();const saved=globalThis.fetch;let actor={role:'reception',id:7,name:'Rita',units:['bike','gym']};
 globalThis.fetch=async()=>Response.json(actor);
 try{
  let d=await (await call(env,'GET','/admin/tasks?unit=bike')).json();
  let t=d.tasks.filter(x=>x.source==='redemption');assert.equal(t.length,1,JSON.stringify(d.tasks));assert.equal(t[0].source_key,'d1:1');assert.equal(t[0].status,'pending');assert.equal(t[0].student_name,'Ana Souza');assert.match(t[0].title,/Água mineral/);
  d=await (await call(env,'GET','/admin/tasks?unit=gym')).json();assert.equal(d.tasks.filter(x=>x.source==='redemption').length,1);assert.equal(d.tasks.find(x=>x.source==='redemption').source_key,'gym:1');
  actor={role:'reception',id:8,name:'Paula',units:['bike','gym']};
  d=await (await call(env,'GET','/admin/tasks?unit=bike')).json();assert.equal(d.tasks.filter(x=>x.source==='redemption').length,1,'other receptionist sees it too');
  // confirmed in the central (D1 sets handled_by) closes it with that name
  sql.exec("UPDATE redemptions SET status='COMPLETED',handled_by='Paula',handled_at='2026-12-30 17:00:00' WHERE id=1");
  d=await (await call(env,'GET','/admin/tasks?unit=bike')).json();t=d.tasks.find(x=>x.source_key==='d1:1');assert.equal(t.status,'closed');assert.equal(t.completed_name,'Paula');
  // gym loyalty delivery
  sql.exec("UPDATE gym_loyalty_redeems SET state='delivered',delivered_by='Rita',delivered_at='2026-12-30 18:00:00'");
  d=await (await call(env,'GET','/admin/tasks?unit=gym')).json();assert.equal(d.tasks.find(x=>x.source_key==='gym:1').completed_name,'Rita');
  // legacy store tasks: sync from the central + done by the actor
  let r=await (await call(env,'POST','/admin/tasks?unit=bike',{action:'redemption_sync',items:[{key:'store:abc1',title:'Camiseta',studentName:'Caio',evoId:55,unit:'bike'},{key:'bad key',title:'x'}]})).json();assert.equal(r.created,1);
  r=await (await call(env,'POST','/admin/tasks?unit=bike',{action:'redemption_done',key:'store:abc1'})).json();assert.equal(r.completedBy,'Paula');
  d=await (await call(env,'GET','/admin/tasks?unit=bike')).json();const s=d.tasks.find(x=>x.source_key==='store:abc1');assert.equal(s.status,'closed');assert.equal(s.completed_name,'Paula');
 }finally{globalThis.fetch=saved}
});
