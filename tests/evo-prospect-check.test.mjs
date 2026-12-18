import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {prospectInfo} from '../lib/evo-prospect-check.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,is_current INTEGER);
CREATE TABLE evo_prospect_reservations(unit TEXT NOT NULL,session_id TEXT NOT NULL,prospect_id TEXT NOT NULL,activity_date TEXT NOT NULL,start_time TEXT NOT NULL,activity_name TEXT,member_name TEXT,status TEXT,PRIMARY KEY(unit,session_id,prospect_id));
INSERT INTO evo_member_master VALUES('bike','2468702','{}',1);
INSERT INTO evo_prospect_reservations VALUES('bike','1','2066423','2026-12-17','07:00:00','Bike','Visitante Antigo','0');
INSERT INTO evo_prospect_reservations VALUES('bike','2','2066423','2026-12-18','18:15:00','Bike Pop','Visitante Teste','0');
INSERT INTO evo_prospect_reservations VALUES('bike','3','2468702','2026-12-18','18:15:00','Bike Pop','Mesmo número','0');`);
const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null}});
const db={prepare:q=>st(q)};
test('visitante: devolve a reserva mais recente',async()=>{
 assert.deepEqual(await prospectInfo(db,'bike','2066423'),{prospect:true,name:'Visitante Teste',date:'2026-12-18',time:'18:15',activity:'Bike Pop'});
});
test('aluno conhecido nunca é tratado como visitante',async()=>{
 assert.deepEqual(await prospectInfo(db,'bike','2468702'),{prospect:false});
});
test('outra unidade, número desconhecido ou inválido',async()=>{
 assert.equal((await prospectInfo(db,'gym','2066423')).prospect,false);
 assert.equal((await prospectInfo(db,'bike','999')).prospect,false);
 assert.equal((await prospectInfo(db,'xx','2066423')).prospect,false);
 assert.equal((await prospectInfo(db,'bike','')).prospect,false);
});
