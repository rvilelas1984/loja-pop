import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {captureConquestEvents,scopedRanking} from '../lib/conquest-events.mjs';
import {rankingBase as bike} from '../lib/admin-bike-ranking.mjs';
import {rankingBase as gym} from '../lib/admin-gym-ranking.mjs';

// Real event triggers of production, only for the tables that change stars.
const migration=readFileSync(new URL('../migrations/20261027_event_center.sql',import.meta.url),'utf8');
const triggers=[...migration.matchAll(/CREATE TRIGGER IF NOT EXISTS "cp_evt_(members|evo_member_attendance|bike_evo_historical_baseline|evo_member_master)_(created|updated|deleted)_v1"[\s\S]*?;\s*END;/g)].map(m=>m[0]);
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY AUTOINCREMENT,evo_member_id INTEGER UNIQUE,gym_client_id TEXT UNIQUE,first_name TEXT,last_name TEXT,cpf_last4 TEXT,email TEXT,birth_date TEXT,status TEXT,presencas_legadas_bike INTEGER NOT NULL DEFAULT 0,presencas_legadas_gym INTEGER NOT NULL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,is_current INTEGER,contacts_json TEXT,address_json TEXT,access_json TEXT,financial_json TEXT,integrations_json TEXT,memberships_json TEXT,synced_at TEXT,PRIMARY KEY(unit,evo_member_id));
 CREATE TABLE evo_member_attendance(unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,attendance_key TEXT NOT NULL,attendance_date TEXT NOT NULL,start_time TEXT,activity_name TEXT,id_activity_session TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
 CREATE TABLE bike_evo_historical_baseline(evo_member_id TEXT PRIMARY KEY,baseline_count INTEGER,source TEXT);
 CREATE TABLE club_settings(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,actor_type TEXT NOT NULL,actor_id TEXT,action TEXT NOT NULL,entity_type TEXT,entity_id TEXT,metadata_json TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE INDEX idx_cp_events_action_id ON audit_log(action,id);CREATE INDEX idx_cp_events_identity ON audit_log(action,entity_type,entity_id);`);
 assert.equal(triggers.length,10);for(const t of triggers)sql.exec(t);
 const log=[];
 const db={log,prepare(q){let a=[];const o={bind(...x){a=x;return o},async first(){log.push(q);return sql.prepare(q).get(...a)??null},async all(){log.push(q);return {results:sql.prepare(q).all(...a)}},async run(){log.push(q);const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes)}}}};return o},async batch(l){const out=[];for(const s of l)out.push(await s.run());return out}};
 return {sql,db};
}
function rng(seed){return n=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed%n}}
let key=0;
const attend=(sql,unit,id,session=null,date='2026-12-01')=>sql.prepare('INSERT INTO evo_member_attendance VALUES(?,?,?,?,?,?,?)').run(unit,String(id),'k'+(++key),date,'07:00','Aula',session);
function populate(sql,r){
 for(let i=1;i<=60;i++){
  const evo=r(5)?100+i:null,gymId=r(3)===0?null:r(3)===0?String(100+(i%60)+1):String(500+i);
  try{sql.prepare('INSERT INTO members(evo_member_id,gym_client_id,first_name,presencas_legadas_bike,presencas_legadas_gym) VALUES(?,?,?,?,?)').run(evo,gymId,'Aluno '+i,r(4)?0:r(60),r(4)?0:r(60))}catch{}
  if(r(3))sql.prepare('INSERT OR IGNORE INTO evo_member_master(unit,evo_member_id,personal_json) VALUES(?,?,?)').run(r(2)?'bike':'gym',String((r(2)?100:500)+i),'{"name":"M"}');
  if(!r(5))sql.prepare('INSERT INTO bike_evo_historical_baseline VALUES(?,?,?)').run(String(100+i),r(40),'x');
  if(!r(9))sql.prepare('INSERT INTO club_settings VALUES(?,?)').run('manual_stars:'+(r(2)?'bike:':'gym:')+(100+i),JSON.stringify({stars:r(120)}));
  if(!r(9))sql.prepare('INSERT OR IGNORE INTO club_settings VALUES(?,?)').run('attendance_baseline_review:bike:'+(100+i),'{"status":"pending"}');
  for(let n=r(14);n>0;n--)attend(sql,'bike',100+i,null,r(2)?'2026-10-01':'2026-12-01');
  for(let n=r(14);n>0;n--)attend(sql,'gym',(r(2)?100:500)+i,r(2)?'s'+r(9):null);
 }
}
const totals=(sql,base,...a)=>sql.prepare(base+'SELECT evo_member_id,stars FROM totals WHERE stars>=0 ORDER BY evo_member_id').all(...a).map(x=>[x.evo_member_id,Number(x.stars)]);
const states=sql=>Object.fromEntries(sql.prepare("SELECT entity_id,json_extract(metadata_json,'$.stars') s FROM audit_log WHERE id IN(SELECT MAX(id) FROM audit_log WHERE action='_cp.conquest.baseline' GROUP BY entity_id)").all().map(x=>[x.entity_id,x.s]));
const awards=sql=>sql.prepare("SELECT action,entity_id FROM audit_log WHERE action LIKE 'cp.conquest.%' ORDER BY action,entity_id").all().map(x=>x.action+x.entity_id);
const drain=async(db,now)=>{for(let i=0;i<40;i++){const r=await captureConquestEvents(db,now);if(!r.initializing)return r}throw Error('did not finish')};
const day1=new Date('2026-12-20T15:00:00Z');

test('scoped ranking returns exactly the full ranking for the chosen students',()=>{
 for(let seed=1;seed<=25;seed++){
  const {sql}=fixture(),r=rng(seed);populate(sql,r);
  const links=sql.prepare('SELECT evo_member_id e,gym_client_id g FROM members').all();
  const fullBike=totals(sql,bike),fullGym=totals(sql,gym);
  for(let i=1;i<=60;i+=3){
   const one=JSON.stringify([String(100+i)]);
   assert.deepEqual(totals(sql,scopedRanking(bike,'bike'),one),fullBike.filter(x=>x[0]===String(100+i)));
   const all=new Set([String(500+i),String(100+i)]);let n=-1;while(n!==all.size){n=all.size;for(const l of links)if(all.has(String(l.e))||all.has(String(l.g)))for(const x of [l.e,l.g])if(x!=null)all.add(String(x))}
   assert.deepEqual(totals(sql,scopedRanking(gym,'gym'),JSON.stringify([...all])),fullGym.filter(x=>all.has(x[0])));
  }
  sql.close();
 }
});
test('incremental capture reaches the same stars and awards as recomputing everyone',async()=>{
 for(let seed=1;seed<=12;seed++){
  const a=fixture(),b=fixture(),start=key;populate(a.sql,rng(seed));key=start;populate(b.sql,rng(seed));
  await drain(a.db,day1);await drain(b.db,day1);
  const r=rng(seed+99);
  for(let step=0;step<12;step++){
   const kind=r(6),who=1+r(60),many=1+r(9),session=r(2)?'z'+r(5):null,stars=r(150);
   for(const {sql} of [a,b]){
    if(kind<=2)for(let n=0;n<many;n++)attend(sql,kind?'bike':'gym',100+who,session&&session+n);
    else if(kind===3)sql.prepare('UPDATE members SET presencas_legadas_bike=presencas_legadas_bike+?,presencas_legadas_gym=presencas_legadas_gym+? WHERE id=?').run(many,many,who);
    else if(kind===5)sql.prepare('INSERT OR IGNORE INTO evo_member_master(unit,evo_member_id,personal_json) VALUES(?,?,?)').run(many%2?'bike':'gym',String(700+step),'{}');
    else{sql.prepare('INSERT INTO club_settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('manual_stars:bike:'+(100+who),JSON.stringify({stars}));sql.prepare("INSERT INTO audit_log(actor_type,action,entity_type,entity_id,metadata_json) VALUES('ADMIN','MANUAL_STARS_UPDATE','MEMBER',?,?)").run(String(100+who),'{"unit":"bike"}');}
   }
   await drain(a.db,day1);
   // b: drop the checkpoint, which forces the old behaviour (compare everyone).
   b.sql.prepare("DELETE FROM audit_log WHERE action='_cp.conquest.checkpoint'").run();await drain(b.db,day1);
   assert.deepEqual(states(a.sql),states(b.sql),`seed ${seed} step ${step}`);assert.deepEqual(awards(a.sql),awards(b.sql));
  }
  a.sql.close();b.sql.close();
 }
});
test('a quiet minute does not reread the history; unrelated events never cause a recount',async()=>{
 const {sql,db}=fixture();populate(sql,rng(7));await drain(db,day1);
 const noise=sql.prepare("INSERT INTO audit_log(actor_type,action,entity_type) VALUES('SYSTEM','cp.club_app_page_sessions.created','x')");for(let i=0;i<5000;i++)noise.run();
 db.log.length=0;const before=sql.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
 assert.deepEqual(await captureConquestEvents(db,day1),{changed:0});
 assert.equal(db.log.length,2);assert.equal(sql.prepare('SELECT COUNT(*) n FROM audit_log').get().n,before);
 const plan=sql.prepare('EXPLAIN QUERY PLAN '+db.log[1]).all(...Array(12).fill(1)).map(x=>x.detail).join('|');
 assert.match(plan,/SEARCH audit_log USING INDEX idx_cp_events_action_id \(action=\? AND (id|rowid)>\?\)/);assert.doesNotMatch(plan,/SCAN audit_log/);
 sql.close();
});
test('only affected students are read, and everyone is compared once a day after 04:00',async()=>{
 const {sql,db}=fixture();populate(sql,rng(3));await drain(db,day1);
 attend(sql,'bike',101);db.log.length=0;await captureConquestEvents(db,day1);
 assert.ok(db.log.some(q=>q.includes('scoped_members')));assert.ok(!db.log.some(q=>q.startsWith(bike.slice(0,40))||q.startsWith(gym.slice(0,40))));
 const full=()=>db.log.some(q=>q.startsWith(bike.slice(0,40)));
 db.log.length=0;await captureConquestEvents(db,new Date('2026-12-21T06:30:00Z'));assert.equal(full(),false,'03:30 in São Paulo');
 db.log.length=0;await captureConquestEvents(db,new Date('2026-12-21T07:30:00Z'));assert.equal(full(),true,'04:30 in São Paulo');
 db.log.length=0;await captureConquestEvents(db,new Date('2026-12-21T07:31:00Z'));assert.equal(full(),false,'once a day');
 sql.close();
});
test('large import is split across minutes without losing anyone; no index disables the capture',async()=>{
 const {sql,db}=fixture();await drain(db,day1);
 for(let i=0;i<1300;i++){sql.prepare('INSERT OR IGNORE INTO evo_member_master(unit,evo_member_id,personal_json) VALUES(?,?,?)').run('bike',String(9000+i%450),'{}');attend(sql,'bike',9000+i%450);}
 for(let i=0;i<30;i++)await captureConquestEvents(db,day1);
 const s=states(sql);for(const [id,n] of totals(sql,bike))assert.equal(s[JSON.stringify(['bike',id])],n);
 sql.exec('DROP INDEX idx_cp_events_identity');assert.deepEqual(await captureConquestEvents(db,day1),{enabled:false});sql.close();
});
test('per-minute queries use the new indexes',()=>{
 const {sql}=fixture();sql.exec('CREATE TABLE evo_sync_schedule_runs(unit TEXT,kind TEXT,scheduled_minute TEXT,status TEXT,detail TEXT,updated_at TEXT,PRIMARY KEY(unit,kind,scheduled_minute));CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,unit TEXT,status TEXT,started_at INTEGER,rules_json TEXT)');
 sql.exec('CREATE TABLE checkin_snapshot_versions(unit TEXT,session_id TEXT,observed_at INTEGER,PRIMARY KEY(unit,session_id))');
 sql.exec(readFileSync(new URL('../migrations/20261225_hot_indexes.sql',import.meta.url),'utf8'));
 const plan=q=>sql.prepare('EXPLAIN QUERY PLAN '+q).all().map(x=>x.detail).join('|');
 for(const q of ["SELECT unit FROM evo_sync_schedule_runs WHERE status='pending' AND kind IN ('attendance','contract') AND updated_at<datetime('now','-45 minutes') LIMIT 60","SELECT unit FROM evo_sync_schedule_runs WHERE kind='student' AND status='retry' LIMIT 10","SELECT id FROM pop_live_sessions WHERE status='running' AND started_at IS NOT NULL AND started_at<9 LIMIT 50"])assert.match(plan(q),/^SEARCH/);
 sql.close();
});
