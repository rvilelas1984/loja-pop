import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../club-pop-worker.mjs';

test('Wellhub ID that sits on a merged legacy EVO profile resolves to the principal (with CPF)',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,integrations_json TEXT,raw_json TEXT);
 CREATE TABLE members(evo_member_id INTEGER,first_name TEXT,last_name TEXT);
 CREATE TABLE aggregator_member_links(unit TEXT,origin TEXT,aggregator_id TEXT,evo_member_id TEXT);
 CREATE TABLE aggregator_member_rejections(unit TEXT,origin TEXT,aggregator_id TEXT,evo_member_id TEXT);
 CREATE TABLE evo_member_identity_aliases(unit TEXT,legacy_evo_member_id TEXT,principal_evo_member_id TEXT);
 INSERT INTO evo_member_master VALUES('bike','985262',1,'{"firstName":"Marina","lastName":"Almeida Ferraz","document":"42812405864"}','{"gympassId":"3406209315779"}','{}'),('bike','2430853',0,'{"firstName":"Marina","lastName":"Almeida Ferraz","document":""}','{"gympassId":"3511927171546"}','{}');`);
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {}}});
 const env={DB:{prepare:q=>st(q),async batch(){return []}}};
 const saved=globalThis.fetch;globalThis.fetch=async()=>Response.json({role:'admin',units:['bike','gym']});
 const call=async()=>{const r=await worker.fetch(new Request('https://w/admin/aggregator-sales-match',{method:'POST',headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:JSON.stringify({unit:'bike',rows:[{origin:'Wellhub',name:'Marina Almeida Ferraz',cpf:'',aggregatorId:'3511927171546',value:36.72,checkins:4}]})}),env);return r.json()};
 try{
  let d=await call();const before=d.rows?.[0]||d.audit?.rows?.[0];assert.equal(before.status,'missing_cpf');
  sql.exec("INSERT INTO evo_member_identity_aliases VALUES('bike','2430853','985262')");
  d=await call();const after=d.rows?.[0]||d.audit?.rows?.[0];assert.equal(after.status,'ready');assert.equal(after.evoMemberId,'985262');assert.equal(after.d1Cpf,'42812405864');
 }finally{globalThis.fetch=saved}
});
