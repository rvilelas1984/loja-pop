import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../club-pop-worker.mjs';

const sha=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
function mk(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY AUTOINCREMENT,evo_member_id INTEGER UNIQUE,gym_client_id TEXT UNIQUE,cpf_hash TEXT NOT NULL UNIQUE,cpf_last4 TEXT,first_name TEXT,last_name TEXT,email TEXT,birth_date TEXT,pin_hash TEXT,pin_salt TEXT,pin_created_at TEXT,status TEXT NOT NULL DEFAULT 'ACTIVE',failed_login_attempts INTEGER NOT NULL DEFAULT 0,locked_until TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,presencas_legadas_bike INTEGER NOT NULL DEFAULT 0,presencas_legadas_gym INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,raw_json TEXT,synced_at TEXT);
 CREATE TABLE gym_member_links(id INTEGER PRIMARY KEY AUTOINCREMENT,gym_client_id TEXT NOT NULL UNIQUE,member_id INTEGER NOT NULL,link_source TEXT,linked_at TEXT,status TEXT DEFAULT 'ACTIVE',FOREIGN KEY(member_id) REFERENCES members(id) ON DELETE CASCADE);
 CREATE TABLE vouchers(id INTEGER PRIMARY KEY,member_id INTEGER NOT NULL,code TEXT,FOREIGN KEY(member_id) REFERENCES members(id));
 CREATE TABLE mission_progress(id INTEGER PRIMARY KEY,member_id INTEGER NOT NULL,mission_key TEXT,reference_period TEXT,progress INTEGER,UNIQUE(member_id,mission_key,reference_period),FOREIGN KEY(member_id) REFERENCES members(id));
 CREATE TABLE club_currency_wallets(id INTEGER PRIMARY KEY,member_id INTEGER NOT NULL,currency_id INTEGER NOT NULL,unit TEXT NOT NULL,balance INTEGER NOT NULL DEFAULT 0,updated_at TEXT,UNIQUE(member_id,currency_id,unit));
 CREATE TABLE club_currency_transactions(id INTEGER PRIMARY KEY,wallet_id INTEGER NOT NULL,member_id INTEGER NOT NULL,amount INTEGER);`);
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}},_run(){return sql.prepare(q).run(...p)}});
 const DB={prepare:q=>st(q),async batch(list){sql.exec('BEGIN');try{for(const s of list)s._run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}return []}};
 return {sql,env:{DB}};
}
async function run(fn){const saved=globalThis.fetch;globalThis.fetch=async()=>Response.json({role:'admin',name:'t',units:['bike','gym']});try{await fn()}finally{globalThis.fetch=saved}}
const resolve=(e,body)=>worker.fetch(new Request('https://w/admin/member-conflict-resolve',{method:'POST',headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:JSON.stringify(body)}),e);

test('merge moves data, sums wallets and removes the duplicate',()=>run(async()=>{
 const {sql,env:e}=mk();
 sql.exec(`INSERT INTO members(id,evo_member_id,cpf_hash,first_name,pin_hash) VALUES(1,100,'h1','Ana','pin');INSERT INTO members(id,gym_client_id,cpf_hash,first_name,email,birth_date) VALUES(2,'200','h2','Ana','a@a.com','1990-01-01');
 INSERT INTO gym_member_links(gym_client_id,member_id) VALUES('200',2);INSERT INTO vouchers(member_id,code) VALUES(2,'X');
 INSERT INTO mission_progress(member_id,mission_key,reference_period,progress) VALUES(1,'m','2026-12',3),(2,'m','2026-12',9),(2,'n','2026-12',1);
 INSERT INTO club_currency_wallets(id,member_id,currency_id,unit,balance) VALUES(10,1,1,'bike',5),(11,2,1,'bike',7),(12,2,2,'gym',4);
 INSERT INTO club_currency_transactions(wallet_id,member_id,amount) VALUES(11,2,7),(12,2,4)`);
 const r=await resolve(e,{action:'merge',keepId:1,dropId:2});assert.equal(r.status,200,await r.clone().text());
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM members').get().n,1);
 const m=sql.prepare('SELECT * FROM members WHERE id=1').get();assert.equal(m.gym_client_id,'200');assert.equal(m.evo_member_id,100);assert.equal(m.email,'a@a.com');assert.equal(m.birth_date,'1990-01-01');
 assert.equal(sql.prepare('SELECT member_id FROM vouchers').get().member_id,1);
 assert.equal(sql.prepare('SELECT member_id FROM gym_member_links').get().member_id,1);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM mission_progress WHERE member_id=1").get().n,2);
 assert.equal(sql.prepare('SELECT balance FROM club_currency_wallets WHERE id=10').get().balance,12);
 assert.equal(sql.prepare('SELECT member_id,balance FROM club_currency_wallets WHERE id=12').get().member_id,1);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM club_currency_transactions WHERE member_id=1').get().n,2);
 assert.equal(sql.prepare('SELECT action FROM member_merge_log').get().action,'merge');
}));

test('merge refuses two different EVO ids of the same unit',()=>run(async()=>{
 const {sql,env:e}=mk();sql.exec("INSERT INTO members(id,evo_member_id,cpf_hash) VALUES(1,100,'a'),(2,101,'b')");
 const r=await resolve(e,{action:'merge',keepId:1,dropId:2});assert.equal(r.status,409);assert.equal((await r.json()).error,'DOIS_IDS_EVO_BIKE');assert.equal(sql.prepare('SELECT COUNT(*) n FROM members').get().n,2);
}));

test('delete is allowed only for an empty duplicate',()=>run(async()=>{
 const {sql,env:e}=mk();sql.exec("INSERT INTO members(id,cpf_hash) VALUES(1,'a'),(2,'b');INSERT INTO vouchers(member_id,code) VALUES(2,'X')");
 let r=await resolve(e,{action:'delete',dropId:2});assert.equal(r.status,409);assert.equal((await r.json()).error,'TEM_DADOS_VINCULADOS');
 r=await resolve(e,{action:'delete',dropId:1});assert.equal(r.status,200);assert.equal(sql.prepare('SELECT COUNT(*) n FROM members').get().n,1);
}));

test('sync-one conflict returns both cadastros so the screen can resolve it',()=>run(async()=>{
 const {sql,env:e}=mk();const h=await sha('48057027886');
 sql.exec(`INSERT INTO members(id,evo_member_id,cpf_hash,first_name) VALUES(618,2069738,'evo-placeholder:2069738','K');INSERT INTO members(id,evo_member_id,cpf_hash,first_name) VALUES(700,555,'${h}','Outra')`);
 const r=await worker.fetch(new Request('https://w/admin/evo-student-sync-one',{method:'POST',headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:JSON.stringify({unit:'bike',member:{idMember:2069738,name:'Kettlyn X',document:'48057027886'}})}),e);
 assert.equal(r.status,409);const d=await r.json();assert.equal(d.error,'CADASTROS_CONFLITANTES');assert.deepEqual(d.conflict.members.map(m=>m.id).sort(),[618,700]);assert.equal(d.conflict.evoCpf,'48057027886');
}));

test('set_cpf and relink fix the other conflict kinds',()=>run(async()=>{
 const {sql,env:e}=mk();sql.exec("INSERT INTO members(id,evo_member_id,cpf_hash) VALUES(1,100,'a'),(2,200,'b')");
 let r=await resolve(e,{action:'set_cpf',memberId:1,cpf:'48057027886'});assert.equal(r.status,200);assert.equal(sql.prepare('SELECT cpf_hash FROM members WHERE id=1').get().cpf_hash,await sha('48057027886'));
 r=await resolve(e,{action:'set_cpf',memberId:2,cpf:'48057027886'});assert.equal(r.status,409);
 r=await resolve(e,{action:'relink',memberId:1,unit:'bike',evoId:200});assert.equal(r.status,409);
 r=await resolve(e,{action:'relink',memberId:1,unit:'bike',evoId:300});assert.equal(r.status,200);assert.equal(sql.prepare('SELECT evo_member_id FROM members WHERE id=1').get().evo_member_id,300);
}));

test('merging two cadastros with different EVO ids records the legacy alias used by the aggregator screen',()=>run(async()=>{
 const {sql,env:e}=mk();sql.exec("CREATE TABLE aggregator_member_links(unit TEXT,origin TEXT,aggregator_id TEXT,evo_member_id TEXT,updated_at TEXT);INSERT INTO members(id,evo_member_id,cpf_hash) VALUES(1,985262,'a'),(2,2430853,'b');INSERT INTO evo_member_master(unit,evo_member_id,is_current) VALUES('bike','985262',1),('bike','2430853',1);INSERT INTO aggregator_member_links VALUES('bike','Wellhub','351','2430853',NULL)");
 const r=await resolve(e,{action:'merge',keepId:1,dropId:2,allowTwoEvoIds:true});assert.equal(r.status,200,await r.clone().text());
 const al=sql.prepare('SELECT * FROM evo_member_identity_aliases').get();assert.equal(al.legacy_evo_member_id,'2430853');assert.equal(al.principal_evo_member_id,'985262');
 assert.equal(sql.prepare("SELECT is_current c FROM evo_member_master WHERE evo_member_id='2430853'").get().c,0);
 assert.equal(sql.prepare('SELECT evo_member_id e FROM aggregator_member_links').get().e,'985262');
}));

test('sync-one in D1 mode reads the mirror, makes no EVO request and does not touch is_current',()=>run(async()=>{
 const {sql,env:e}=mk();
 sql.exec(`INSERT INTO evo_member_master(unit,evo_member_id,is_current,personal_json,raw_json,synced_at) VALUES('gym','2326735',0,'{"firstName":"Gabriela Penaforte","lastName":null,"document":""}','{}','2026-10-13'),('gym','2330246',1,'{"firstName":"Gabriela ","lastName":"Penaforte ","document":"32270986873"}','{}','2026-12-30')`);
 const call=id=>worker.fetch(new Request('https://w/admin/evo-student-sync-one',{method:'POST',headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:JSON.stringify({unit:'gym',idMember:id,fromD1:true})}),e);
 let r=await call(2326735);const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));assert.equal(d.source,'d1');
 assert.ok(d.matches.some(m=>String(m.evoMemberId)==='2330246'),'suggests the duplicate with CPF');
 const row=sql.prepare("SELECT is_current,synced_at FROM evo_member_master WHERE evo_member_id='2326735'").get();assert.equal(row.is_current,0);assert.equal(row.synced_at,'2026-10-13');
 r=await call(999);assert.equal(r.status,404);assert.equal((await r.json()).error,'NAO_ESTA_NO_D1');
}));
