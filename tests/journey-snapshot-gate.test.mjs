import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setupJourney,mutateJourney,journeyListing} from '../lib/journey-automations.mjs';
import {journeyAutomationTick} from '../lib/journey-engine.mjs';
import {snapshotUnchanged,snapshotSignature,MAX_AGE_MIN} from '../lib/journey-snapshot-gate.mjs';
const MIN=60000,start=Date.parse('2026-12-10T12:00:00Z');
async function fixture(capture=true){
 const raw=new DatabaseSync(':memory:'),counter={snapshots:0};
 const db={raw,counter,prepare(sql){let args=[];const q={bind(...v){args=v;return q},async first(){return raw.prepare(sql).get(...args)??null},async all(){if(/FROM evo_daily_registrations WHERE unit=\? AND category IN/.test(sql))counter.snapshots+=.5;return {results:raw.prepare(sql).all(...args)}},async run(){const r=raw.prepare(sql).run(...args);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}};return q},async batch(l){const o=[];for(const s of l)o.push(await s.run());return o}};
 await setupJourney(db);
 raw.exec(`CREATE TABLE evo_daily_registrations(unit TEXT,category TEXT,evo_id TEXT,register_day TEXT,register_at TEXT,display_name TEXT,payload_json TEXT);
 CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,contacts_json TEXT,integrations_json TEXT,is_current INTEGER,synced_at TEXT);
 CREATE TABLE evo_member_identity_aliases(unit TEXT,legacy_evo_member_id TEXT,principal_evo_member_id TEXT);
 CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_date TEXT,start_time TEXT,attendance_key TEXT,synced_at TEXT);
 CREATE TABLE checkin_reservation_snapshots(unit TEXT,evo_member_id TEXT,activity_date TEXT,start_time TEXT,session_id TEXT,status TEXT,checked_in INTEGER,removed INTEGER);
 CREATE TABLE checkin_snapshot_versions(unit TEXT,session_id TEXT,observed_at INTEGER,PRIMARY KEY(unit,session_id));
 CREATE TABLE evo_prospect_reservations(unit TEXT,prospect_id TEXT,activity_date TEXT,start_time TEXT,session_id TEXT,status TEXT);
 CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,category_id TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT);
 CREATE TABLE student_management_dispatches(unit TEXT,phone TEXT,flow INTEGER,status TEXT,created_at TEXT);
 CREATE TABLE club_whatsapp_mission_dispatch(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,mission_id TEXT,rule_key TEXT,flow_id INTEGER,state TEXT,created_at TEXT,updated_at TEXT,payload TEXT);
 CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,action TEXT,entity_type TEXT,entity_id TEXT);`);
 if(capture)raw.exec('CREATE INDEX idx_cp_events_action_id ON audit_log(action,id);CREATE INDEX idx_cp_events_identity ON audit_log(action,entity_type,entity_id)');
 return db;
}
const event=(db,action)=>db.raw.prepare('INSERT INTO audit_log(action) VALUES(?)').run(action);
const actions={
 register(db,id,at){const local=new Date(at-3*3600000).toISOString();db.raw.prepare('INSERT INTO evo_daily_registrations VALUES(?,?,?,?,?,?,?)').run('bike','client',id,local.slice(0,10),local.slice(0,19),'Pessoa '+id,JSON.stringify({email:id+'@example.invalid',document:'123456'+id.padStart(5,'0'),phone:'119'+id.padStart(8,'2')}));event(db,'cp.registration.client.detected')},
 book(db,id,at,inMin){const l=new Date(at+inMin*MIN-3*3600000).toISOString();db.raw.prepare('INSERT INTO checkin_reservation_snapshots VALUES(?,?,?,?,?,?,0,0)').run('bike',id,l.slice(0,10),l.slice(11,16),id+l,'0');db.raw.prepare('INSERT INTO checkin_snapshot_versions VALUES(?,?,?) ON CONFLICT DO UPDATE SET observed_at=excluded.observed_at').run('bike',id+l,at)},
 attend(db,id,at,inMin=-30){const l=new Date(at+inMin*MIN-3*3600000).toISOString();db.raw.prepare('INSERT INTO evo_member_attendance VALUES(?,?,?,?,?,?)').run('bike',id,l.slice(0,10),l.slice(11,16),'k'+l,new Date(at).toISOString());event(db,'cp.evo_member_attendance.created')},
 contract(db,id,at){db.raw.prepare('INSERT INTO evo_member_contracts VALUES(?,?,?,?,?,?,?,NULL)').run('bike',id,'1','Plano Mensal','active',new Date(at).toISOString().slice(0,10),'2027-12-31');event(db,'cp.evo_member_contracts.created')}
};
// minute, action, student, extra
const script=[[3,'register','1'],[7,'register','2'],[12,'book','1',200],[33,'register','3'],[41,'book','2',95],[52,'attend','3'],[240,'attend','1'],[300,'register','4'],[301,'book','4',1500],[700,'attend','3'],[705,'contract','3'],[1500,'register','5'],[2900,'attend','2'],[2950,'attend','5',90],[4000,'contract','2']];
const adapters=now=>({clock:()=>new Date(now),async send(b,before){await before();return {contactCreated:true}},async recordContact(){return {contactRecorded:true}},missionSend:async()=>({})});
async function play(db,force,minutes,step=5){
 await mutateJourney(db,'bike',{action:'save',name:'Cadastro',rule:'new',flowId:'123',delay:0,triggerMode:'instant',authorizeAll:true},{role:'admin'},{},new Date(start-10*MIN));
 const id=(await journeyListing(db,'bike')).automations[0].id;await mutateJourney(db,'bike',{action:'enable',id},{role:'admin'},{},new Date(start-9*MIN));
 const todo=[...script];
 for(let m=0;m<=minutes;m+=step){
  while(todo.length&&todo[0][0]<=m){const [,a,who,x]=todo.shift();actions[a](db,who,start+m*MIN-MIN,x)}
  const now=new Date(start+m*MIN),r=await journeyAutomationTick({DB:db},adapters(now),{now,forceSnapshot:force});assert.equal(r.ok,true,JSON.stringify(r));
 }
}
const result=db=>({events:db.raw.prepare('SELECT unit,person_id,event_key,event_at FROM club_journey_events ORDER BY 2,3').all(),details:db.raw.prepare('SELECT person_id,event_key,rule,detected_at FROM club_journey_event_details ORDER BY 1,2').all(),sent:db.raw.prepare('SELECT student_id,event_key,status FROM club_journey_deliveries ORDER BY 1,2').all()});
test('11 days: same stages, same detection times and same WhatsApps with a fraction of the reads',async()=>{
 const gated=await fixture(),always=await fixture(),minutes=11*1440;
 await play(gated,false,minutes);await play(always,true,minutes);
 const a=result(gated),b=result(always);
 assert.deepEqual(a,b);
 for(const rule of ['new','awaiting_attendance','no_show','attended','returned','converted','inactive'])assert.ok(b.details.some(d=>d.rule===rule),'scenario covers '+rule);
 assert.ok(b.sent.length>=4&&b.sent.every(d=>d.status==='accepted'));
 console.log('snapshots',gated.counter.snapshots,'of',always.counter.snapshots);
 assert.ok(gated.counter.snapshots<always.counter.snapshots/4);
});
test('without the event center the snapshot is rebuilt every time, as before',async()=>{
 const db=await fixture(false);assert.equal(await snapshotSignature(db),null);
 for(let m=0;m<60;m+=5){const now=new Date(start+m*MIN);await journeyAutomationTick({DB:db},adapters(now),{now})}
 assert.equal(db.counter.snapshots,12);
});
test('gate reopens on new data, on the next stage change and by age',()=>{
 const s={settled:true,signature:'x',next_at:new Date(start+20*MIN).toISOString(),built_at:new Date(start).toISOString()},at=m=>new Date(start+m*MIN);
 assert.equal(snapshotUnchanged(s,'x',at(5)),true);assert.equal(snapshotUnchanged(s,'y',at(5)),false);assert.equal(snapshotUnchanged(s,'x',at(20)),false);
 assert.equal(snapshotUnchanged({...s,next_at:at(900).toISOString()},'x',at(MAX_AGE_MIN)),false);
 assert.equal(snapshotUnchanged({...s,settled:false},'x',at(5)),false);assert.equal(snapshotUnchanged(null,'x',at(5)),false);assert.equal(snapshotUnchanged(s,null,at(5)),false);
});
