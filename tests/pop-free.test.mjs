import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {freeBikes,freeStart,freeFinish,sensorName,FREE_RIDE_MS} from '../lib/pop-free.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const db={prepare:stmt};
sql.exec(`CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,device_type TEXT,bike_number INTEGER,ble_name TEXT,active INTEGER,unit_bike INTEGER);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,status TEXT);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT);`);
const dev=(id,ref,bn,name,type='cadence')=>sql.prepare("INSERT INTO pop_live_devices VALUES(?,?,?,?,?,1,1)").run(id,ref,type,bn,name);
dev(1,'1',1,'XOSS_VOR_C7938 • 62:CB');dev(2,'2',2,'XOSS_VOR_C2854 • B9:7F');dev(3,'21',null,'XOSS_VOR_C1199 • 88:B9');dev(4,'5',null,'',);dev(5,'9',null,'HR','heart_rate');
sql.exec("INSERT INTO pop_live_sessions VALUES(1,'running'),(2,'finished');INSERT INTO pop_live_session_devices VALUES(1,2,'x'),(2,1,'y');");

assert.equal(sensorName('XOSS_VOR_C2119 • 81:F7'),'XOSS_VOR_C2119');
const t0=Date.parse('2026-12-10T21:00:00Z');
let l=await freeBikes(db,10,t0);
assert.deepEqual(l.bikes.map(b=>[b.number,b.available,b.has_sensor]),[['1',true,true],['2',false,true],['5',true,false],['21',true,true]]);
assert.equal(l.active,null);
assert.equal(l.bikes[0].sensor_name,'XOSS_VOR_C7938');

assert.equal((await freeStart(db,10,{bike:'2'},t0)).error,'BIKE_EM_USO');
assert.equal((await freeStart(db,10,{bike:'5'},t0)).error,'BIKE_SEM_SENSOR');
assert.equal((await freeStart(db,10,{bike:'99'},t0)).error,'BIKE_INVALIDA');
const s=await freeStart(db,10,{bike:'21',weight:80},t0);
assert.equal(s.ride.sensor_name,'XOSS_VOR_C1199');
assert.equal(Date.parse(s.ride.ends_at)-Date.parse(s.ride.started_at),FREE_RIDE_MS);
assert.equal((await freeStart(db,10,{bike:'21'},t0+1000)).resumed,true);
assert.equal((await freeStart(db,11,{bike:'21'},t0+1000)).error,'BIKE_EM_USO');
l=await freeBikes(db,11,t0+1000);assert.equal(l.bikes.find(b=>b.number==='21').available,false);
l=await freeBikes(db,10,t0+1000);assert.equal(l.bikes.find(b=>b.number==='21').available,true);assert.equal(l.active.id,s.ride.id);

// Another member cannot finish it; time is capped by the real elapsed time.
assert.equal((await freeFinish(db,11,{ride:s.ride.id,metrics:{}},t0)).error,'PEDAL_INVALIDO');
const f=await freeFinish(db,10,{ride:s.ride.id,metrics:{seconds:99999,distance:12.345,calories:410.4,rpmAvg:82.4,rpmMax:131,speedAvg:20.4,speedMax:33.33}},t0+20*60e3);
assert.equal(f.saved,true);assert.equal(f.metrics.seconds,1200);assert.equal(f.metrics.distance,12.35);
const a=sql.prepare("SELECT * FROM pop_fit_manual_activities").get();
assert.equal(a.activity_name,'Bike Pop Free');assert.equal(a.activity_date,'2026-12-10');assert.equal(a.start_time,'18:00');assert.equal(a.calories,410);
assert.deepEqual(JSON.parse(a.extra_metrics),{unit:'bike',source:'bike-pop-free',bike:'21',distance:12.35,speedAvg:20.4,speedMax:33.3,duration:20,rpmAvg:82,rpmMax:131});
assert.equal((await freeFinish(db,10,{ride:s.ride.id,metrics:{seconds:5}},t0+21*60e3)).already,true);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM pop_fit_manual_activities").get().n,1);
assert.equal((await freeBikes(db,11,t0+21*60e3)).bikes.find(b=>b.number==='21').available,true);

// A forgotten ride frees the bike after 45 min (+ grace) and still saves up to 45:00.
const g=await freeStart(db,12,{bike:'1'},t0);
assert.equal((await freeBikes(db,13,t0+44*60e3)).bikes.find(b=>b.number==='1').available,false);
assert.equal((await freeBikes(db,13,t0+46*60e3)).bikes.find(b=>b.number==='1').available,true);
const late=await freeFinish(db,12,{ride:g.ride.id,metrics:{seconds:4000,rpmAvg:70,distance:15}},t0+60*60e3);
assert.equal(late.metrics.seconds,2700);
// Under a minute: frees the bike, nothing in Pop Fit.
const q=await freeStart(db,14,{bike:'21'},t0+2*3600e3);
assert.equal((await freeFinish(db,14,{ride:q.ride.id,metrics:{seconds:30,rpmAvg:60}},t0+2*3600e3+30e3)).saved,false);
console.log('pop-free ok');
