import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {birthdayTick,birthdayPeople,ensureBirthdayTables,cellPhone,cleanTimes,birthdayFlagIds} from '../lib/birthday-whatsapp.mjs';

const sql=new DatabaseSync(':memory:');
const queries=[];
const stmt=(query)=>{let params=[];queries.push(query);return {bind(...p){params=p;return this},async first(){return sql.prepare(query).get(...params)||null},async all(){return {results:sql.prepare(query).all(...params)}},async run(){const r=sql.prepare(query).run(...params);return {meta:{changes:r.changes}}}}};
const DB={prepare:stmt};
sql.exec(`CREATE TABLE evo_member_master(unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,is_current INTEGER NOT NULL DEFAULT 1,personal_json TEXT NOT NULL DEFAULT '{}',contacts_json TEXT NOT NULL DEFAULT '[]',raw_json TEXT NOT NULL,PRIMARY KEY(unit,evo_member_id));
CREATE TABLE evo_member_contracts(unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,contract_key TEXT NOT NULL,membership_status TEXT,end_date TEXT,PRIMARY KEY(unit,evo_member_id,contract_key));
CREATE INDEX idx_evo_member_contracts_member ON evo_member_contracts(unit,evo_member_id);
CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id INTEGER UNIQUE,first_name TEXT,last_name TEXT,status TEXT NOT NULL DEFAULT 'ACTIVE');
CREATE TABLE club_chatpro_config(id INTEGER PRIMARY KEY,enabled INTEGER,enabled_units TEXT);`);
await ensureBirthdayTables(DB);await ensureBirthdayTables(DB);

const phone=n=>JSON.stringify([{contactType:'Cellphone',ddi:'55',description:'(11) 9'+String(n).padStart(4,'0')+'-0000'}]);
const add=(id,birth,{contract='active',end=null,member=true,current=1,tel=true}={})=>{
 sql.prepare('INSERT INTO evo_member_master(unit,evo_member_id,is_current,personal_json,contacts_json,raw_json) VALUES(?,?,?,?,?,?)').run('bike',String(id),current,JSON.stringify({birthDate:birth}),tel?phone(id):'[]','{}');
 if(contract)sql.prepare('INSERT INTO evo_member_contracts VALUES(?,?,?,?,?)').run('bike',String(id),'c'+id,contract,end);
 if(member)sql.prepare('INSERT INTO members(id,evo_member_id,first_name) VALUES(?,?,?)').run(id+1000,id,'Aluno '+id);
};
add(1,'1990-12-10T03:00:00');                 // birthday, active, app account
add(2,'1985-12-10T02:00:00');                 // birthday, active
add(3,'1990-12-11T03:00:00');                 // tomorrow
add(4,'1990-12-10T03:00:00',{contract:'inactive'});
add(5,'1990-12-10T03:00:00',{end:'2026-11-30'});
add(6,'1990-12-10T03:00:00',{member:false});
add(7,'1990-12-10T03:00:00',{current:0});
add(8,'1990-12-10T03:00:00',{tel:false});      // listed, never sent (no phone)

// Today's lookup uses the birth-day index, never a table scan.
const plan=sql.prepare("EXPLAIN QUERY PLAN SELECT evo_member_id,contacts_json FROM evo_member_master WHERE unit=? AND is_current=1 AND substr(COALESCE(json_extract(personal_json,'$.birthDate'),json_extract(personal_json,'$.dateBirth'),json_extract(raw_json,'$.birthDate')),6,5)=?").all('bike','12-10');
assert.match(plan.map(p=>p.detail).join(' '),/USING INDEX idx_evo_master_birth_md/);
for(const q of ["SELECT 1 ok FROM evo_member_contracts WHERE unit=? AND evo_member_id=? AND lower(membership_status) IN ('active','1') AND (end_date IS NULL OR date(end_date)>=?) LIMIT 1","SELECT 1 ok FROM club_whatsapp_birthday_runs WHERE unit=? AND send_date=? AND scheduled_time=?","SELECT id,first_name,last_name FROM members WHERE evo_member_id=? AND status='ACTIVE'"]){
 const d=sql.prepare('EXPLAIN QUERY PLAN '+q).all(...['bike','1','x'].slice(0,(q.match(/\?/g)||[]).length)).map(p=>p.detail).join(' ');
 assert.doesNotMatch(d,/^SCAN|\bSCAN \w+$/,q);assert.match(d,/USING (INDEX|PRIMARY KEY|COVERING INDEX)/,q);
}

const people=await birthdayPeople(DB,'bike','2026-12-10');
assert.deepEqual(people.map(p=>p.evoMemberId),['1','2','8']);
assert.equal(people.find(p=>p.evoMemberId==='8').phone,'');
assert.equal(cellPhone(phone(1)),'5511900010000');
assert.deepEqual(cleanTimes('["10:00","9:00","10:00","13:20"]'),['10:00','13:20']);

sql.prepare("INSERT INTO club_whatsapp_birthday_config(unit,enabled,flow_id,times_json) VALUES('bike',1,'7814777','[\"10:00\",\"15:00\"]')").run();
const sent=[];const sendFlow=async(p,f)=>{sent.push([p,f]);};
const at=t=>Date.parse('2026-12-10T'+t+':00-03:00');

// Before 10:00: only the config is read.
queries.length=0;
assert.deepEqual(await birthdayTick(DB,{now:at('09:59'),sendFlow}),{ran:0});
assert.equal(queries.length,1);assert.equal(sent.length,0);

// 10:00 runs once; people are split between the two send times.
assert.deepEqual(await birthdayTick(DB,{now:at('10:00'),sendFlow}),{ran:1});
assert.deepEqual(sent,[['5511900010000',7814777]]);
// Every later minute: config + one primary-key check, no birthday lookup.
queries.length=0;
assert.deepEqual(await birthdayTick(DB,{now:at('10:01'),sendFlow}),{ran:0});
assert.equal(queries.length,2);assert.equal(queries.some(q=>/evo_member_master/.test(q)),false);

// 15:00 sends the other half (student 8 has no phone).
await birthdayTick(DB,{now:at('15:00'),sendFlow});
assert.deepEqual(sent.map(s=>s[0]),['5511900010000','5511900020000']);
await birthdayTick(DB,{now:at('23:59'),sendFlow});assert.equal(sent.length,2);
const runs=sql.prepare("SELECT scheduled_time,found,sent FROM club_whatsapp_birthday_runs ORDER BY scheduled_time").all();
assert.deepEqual(runs.map(r=>[r.scheduled_time,r.found,r.sent]),[['10:00',2,1],['15:00',1,1]]);

// Units not released in ChatPro never run; a failure is recorded, not retried.
sql.prepare("INSERT INTO club_whatsapp_birthday_config(unit,enabled,flow_id,times_json) VALUES('gym',1,'1','[\"10:00\"]')").run();
let asked=[];
await birthdayTick(DB,{now:at('16:00'),sendFlow,allowUnit:async u=>{asked.push(u);return false}});
assert.deepEqual(asked,['gym']);
sql.prepare("UPDATE club_whatsapp_birthday_config SET enabled=0 WHERE unit='gym'").run();

// Next day: one new birthday, ChatPro failure is logged.
add(9,'1990-12-11T03:00:00');
sql.prepare("UPDATE club_whatsapp_birthday_config SET times_json='[\"10:00\"]' WHERE unit='bike'").run();
await birthdayTick(DB,{now:Date.parse('2026-12-11T10:00:00-03:00'),sendFlow:async()=>{throw Error('CONTATO_NAO_ENCONTRADO')}});
const fails=sql.prepare("SELECT member_id,status,error FROM club_whatsapp_birthday_dispatch WHERE send_date='2026-12-11' ORDER BY member_id").all();
assert.deepEqual(fails.map(f=>[f.member_id,f.status,f.error]),[[1003,'failed','CONTATO_NAO_ENCONTRADO'],[1009,'failed','CONTATO_NAO_ENCONTRADO']]);
// Check-in 🎂: any student of the class with a birthday today (contract or app
// account not required), in one query per 90 ids.
queries.length=0;
const classIds=[...Array.from({length:150},(_,i)=>String(5000+i)),'1','3','4','6','7','x',1];
assert.deepEqual((await birthdayFlagIds(DB,'bike',classIds,'2026-12-10')).sort(),['1','4','6','7']);
assert.equal(queries.length,2);
assert.deepEqual(await birthdayFlagIds(DB,'gym',['1'],'2026-12-10'),[]);
console.log('birthday-whatsapp ok');
