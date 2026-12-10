import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {switchBike} from '../lib/pop-live-switch.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes}}}}};
const DB={prepare:stmt};
sql.exec(`CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,source TEXT,source_class_id TEXT,unit TEXT,status TEXT);
CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,device_type TEXT,bike_number INTEGER,active INTEGER DEFAULT 1,unit_bike INTEGER DEFAULT 1);
CREATE TABLE pop_live_session_devices(session_id INTEGER NOT NULL,device_id INTEGER NOT NULL,member_id TEXT,connected_at TEXT,result_json TEXT,PRIMARY KEY(session_id,device_id));
CREATE UNIQUE INDEX pop_live_member_session ON pop_live_session_devices(session_id,member_id) WHERE member_id IS NOT NULL;
INSERT INTO pop_live_sessions VALUES(1,'d1','555','bike','running'),(2,'manual',NULL,'bike','planned'),(3,'d1','777','bike','finished'),(4,'d1','888','gym','running');
INSERT INTO pop_live_devices(id,reference_number,device_type,bike_number) VALUES(20,'20','cadence',20),(18,'18','cadence',18),(17,'17','cadence',17),(90,'90','heart_rate',NULL);
INSERT INTO pop_live_devices(id,reference_number,device_type,bike_number,active) VALUES(16,'16','cadence',16,0);
INSERT INTO pop_live_session_devices(session_id,device_id,member_id) VALUES(1,20,'111'),(1,17,'222'),(2,18,'333'),(3,20,'444');`);
const dev=(s,m)=>sql.prepare('SELECT device_id FROM pop_live_session_devices WHERE session_id=? AND member_id=?').get(s,m)?.device_id;

// Bike 20 broke: student 111 moves to the free bike 18 in the running class.
let r=await switchBike(DB,{unit:'bike',memberId:'111',classId:'555',number:'18'});
assert.deepEqual([r.ok,r.bike,r.previous_bike],[true,'18','20']);
assert.equal(dev(1,'111'),18);
// Bike 20 is free again; another student's bike is not.
r=await switchBike(DB,{unit:'bike',memberId:'111',classId:'555',number:'17'});
assert.deepEqual([r.status,r.error],[409,'BIKE_OCUPADA']);assert.equal(dev(1,'111'),18);
// Same bike again: nothing changes.
r=await switchBike(DB,{unit:'bike',memberId:'111',classId:'555',number:'18'});
assert.equal(r.unchanged,true);
// Bike 18 is used in another session (2), but free in session 1: student 222 can switch back to 20.
r=await switchBike(DB,{unit:'bike',memberId:'222',classId:'555',number:'20'});
assert.equal(r.ok,true);assert.equal(dev(1,'222'),20);
// Manual class.
r=await switchBike(DB,{unit:'bike',memberId:'333',classId:'manual-2',number:'20'});
assert.equal(r.ok,true);assert.equal(dev(2,'333'),20);
// Refusals: no check-in, finished class, other unit, inactive or heart-rate device, bad input.
assert.equal((await switchBike(DB,{unit:'bike',memberId:'999',classId:'555',number:'20'})).error,'CHECKIN_NAO_ENCONTRADO');
assert.equal((await switchBike(DB,{unit:'bike',memberId:'444',classId:'777',number:'18'})).error,'CHECKIN_NAO_ENCONTRADO');
assert.equal((await switchBike(DB,{unit:'gym',memberId:'111',classId:'888',number:'18'})).error,'TROCA_EXCLUSIVA_BIKE');
assert.equal((await switchBike(DB,{unit:'bike',memberId:'111',classId:'555',number:'16'})).error,'DISPOSITIVO_NAO_CADASTRADO');
assert.equal((await switchBike(DB,{unit:'bike',memberId:'111',classId:'555',number:'90'})).error,'DISPOSITIVO_NAO_CADASTRADO');
assert.equal((await switchBike(DB,{unit:'bike',memberId:'111',classId:'x',number:'18'})).error,'DADOS_INVALIDOS');
console.log('pop-live switch bike ok');
