// Reuse the exact ranking used by the Hall. Baselines are internal audit records,
// never historical awards or automation triggers. No attendance or stars are written.
import {rankingBase as bike} from './admin-bike-ranking.mjs';
import {rankingBase as gym} from './admin-gym-ranking.mjs';
import {milestones} from './hall-conquests.mjs';
const stateAction='_cp.conquest.baseline';
const checkpointAction='_cp.conquest.checkpoint';
export function conquestStatements(db,{unit,evoId,stars,previous}){
 const entity=JSON.stringify([unit,String(evoId)]),condition=previous==null?
 "NOT EXISTS(SELECT 1 FROM audit_log WHERE action=? AND entity_type='conquest_state' AND entity_id=?)":
 "(SELECT json_extract(metadata_json,'$.stars') FROM audit_log WHERE action=? AND entity_type='conquest_state' AND entity_id=? ORDER BY id DESC LIMIT 1)=?";
 const args=[stateAction,entity,...(previous==null?[]:[previous])];
 const stm=[];
 if(previous!=null&&stars>previous){
  for(const [i,[label,target]] of milestones.entries())if(previous<target&&stars>=target){
   const kinds=['medal',...((i+1)%4===0?['trophy']:[])];
   for(const kind of kinds){const key=`cp.conquest.${kind}.earned`,award=JSON.stringify([unit,String(evoId),target,kind]);
    stm.push(db.prepare(`INSERT INTO audit_log(actor_type,actor_id,action,entity_type,entity_id,metadata_json,created_at) SELECT 'SYSTEM',NULL,?,'conquest',?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE ${condition} AND NOT EXISTS(SELECT 1 FROM audit_log WHERE action=? AND entity_type='conquest' AND entity_id=?)`).bind(key,award,JSON.stringify({unit,evo_member_id:String(evoId),target,stars,previous_stars:previous,label,kind,occurred_at:null,time_basis:'detection'}),...args,key,award));
   }
  }
 }
 stm.push(db.prepare(`INSERT INTO audit_log(actor_type,actor_id,action,entity_type,entity_id,metadata_json,created_at) SELECT 'SYSTEM',NULL,?,'conquest_state',?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE ${condition}`).bind(stateAction,entity,JSON.stringify({unit,evo_member_id:String(evoId),stars}),...args));
 return stm;
}
// Everything that can change someone's stars. Exact actions (not LIKE) so (action,id) is an index seek.
const triggerActions=[...['evo_member_attendance','members','bike_evo_historical_baseline'].flatMap(t=>['created','updated','deleted'].map(op=>`cp.${t}.${op}`)),'cp.evo_member_master.created','MANUAL_STARS_UPDATE'];
const EVENTS_PER_TICK=500,MAX_CHANGES=200;
const localParts=now=>{const s=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).format(now);return {day:s.slice(0,10),hour:Number(s.slice(11,13))}};
const json=(v,f)=>{try{return JSON.parse(v)??f}catch{return f}};

// The Hall ranking restricted to some students: same SQL, reading only their rows.
// `ids` must hold every linked ID of each student (see linkedGymIds).
export function scopedRanking(base,unit){
 const ids='(SELECT value FROM json_each(?1))',nums='(SELECT CAST(value AS INTEGER) FROM json_each(?1))';
 const body=base.replace(/^WITH /,'').replace(/\b(FROM|JOIN) (evo_member_attendance|evo_member_master|bike_evo_historical_baseline|members)\b/g,'$1 scoped_$2');
 return `WITH scoped_evo_member_attendance AS (SELECT * FROM evo_member_attendance WHERE unit='${unit}' AND evo_member_id IN ${ids}),
 scoped_evo_member_master AS (SELECT * FROM evo_member_master WHERE unit='${unit}' AND evo_member_id IN ${ids}),
 ${unit==='bike'?`scoped_bike_evo_historical_baseline AS (SELECT * FROM bike_evo_historical_baseline WHERE evo_member_id IN ${ids}),
 scoped_members AS (SELECT * FROM members WHERE evo_member_id IN ${nums})`:`scoped_members AS (SELECT * FROM members WHERE evo_member_id IN ${nums} UNION SELECT * FROM members WHERE gym_client_id IN ${ids})`},
 ${body}`;
}
// Gym totals are shared by linked IDs (evo_member_id <-> gym_client_id): follow the links to the end.
export async function linkedGymIds(db,seed){
 const all=new Set(seed);let size=-1;
 while(size!==all.size){
  size=all.size;
  for(const r of (await db.prepare('SELECT evo_member_id,gym_client_id FROM members WHERE evo_member_id IN (SELECT CAST(value AS INTEGER) FROM json_each(?1)) UNION SELECT evo_member_id,gym_client_id FROM members WHERE gym_client_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify([...all])).all()).results||[])
   for(const id of [r.evo_member_id,r.gym_client_id])if(id!=null&&id!=='')all.add(String(id));
 }
 return all;
}
async function affectedStudents(db,events){
 const bike=new Set(),gym=new Set(),memberIds=new Set(),add=(set,id)=>{if(id!=null&&id!=='')set.add(String(id))};
 for(const e of events){
  const m=json(e.metadata_json,{})||{};
  if(e.action.startsWith('cp.members.')){add(bike,m.evo_member_id);add(gym,m.evo_member_id);add(memberIds,m.member_id);}
  else if(e.action.startsWith('cp.bike_evo_historical_baseline.'))add(bike,m.evo_member_id);
  else add(m.unit==='gym'?gym:bike,e.action==='MANUAL_STARS_UPDATE'?e.entity_id:m.evo_member_id);
 }
 if(memberIds.size)for(const r of (await db.prepare('SELECT evo_member_id,gym_client_id FROM members WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(?1))').bind(JSON.stringify([...memberIds])).all()).results||[]){add(bike,r.evo_member_id);add(gym,r.evo_member_id);add(gym,r.gym_client_id);}
 return {bike,gym:gym.size?await linkedGymIds(db,gym):gym};
}
// `ids` null = everyone (daily check); otherwise only those students are read.
async function recordChanges(db,unit,base,ids,budget){
 let rows,states;
 if(ids){
  const list=JSON.stringify([...ids]);
  rows=(await db.prepare(scopedRanking(base,unit)+'SELECT evo_member_id,stars FROM totals WHERE stars>=0').bind(list).all()).results||[];
  states=(await db.prepare("SELECT a.entity_id,json_extract(a.metadata_json,'$.stars') stars FROM audit_log a WHERE a.id IN (SELECT MAX(id) FROM audit_log WHERE action=?1 AND entity_type='conquest_state' AND entity_id IN (SELECT value FROM json_each(?2)) GROUP BY entity_id)").bind(stateAction,JSON.stringify(rows.map(r=>JSON.stringify([unit,String(r.evo_member_id)])))).all()).results||[];
 }else{
  rows=(await db.prepare(base+'SELECT evo_member_id,stars FROM totals WHERE stars>=0').all()).results||[];
  states=(await db.prepare("SELECT a.entity_id,json_extract(a.metadata_json,'$.stars') stars FROM audit_log a WHERE a.id IN (SELECT MAX(id) FROM audit_log WHERE action=? AND json_extract(metadata_json,'$.unit')=? GROUP BY entity_id)").bind(stateAction,unit).all()).results||[];
 }
 const known=new Map(states.map(s=>[s.entity_id,Number(s.stars)]));let pending=[],changed=0,full=true;
 for(const row of rows){const stars=Number(row.stars),previous=known.get(JSON.stringify([unit,String(row.evo_member_id)]));if(previous===stars)continue;
  if(changed>=budget){full=false;break;}
  pending.push(...conquestStatements(db,{unit,evoId:row.evo_member_id,stars,previous}));changed++;
  if(pending.length>=40){await db.batch(pending);pending=[];}
 }
 if(pending.length)await db.batch(pending);
 return {changed,full};
}
// D1 read cost: a quiet minute costs a few index seeks. New events recompute only the students in them.
// Once a day (from 04:00 São Paulo) everyone is compared, which also covers changes that raise no event.
export async function captureConquestEvents(db,now=new Date()){
 // idx_cp_events_identity marks the event center as active (its rollback drops it).
 let checkpoint;
 try{checkpoint=await db.prepare("SELECT metadata_json FROM audit_log INDEXED BY idx_cp_events_identity WHERE action=? AND entity_type='conquest_state' AND entity_id='scan' ORDER BY id DESC LIMIT 1").bind(checkpointAction).first();}
 catch(e){if(/no such index/i.test(String(e?.message||e)))return {enabled:false};throw e;}
 const state=checkpoint?json(checkpoint.metadata_json,{}):{},after=Number(state.after)||0,{day,hour}=localParts(now);
 const everyone=!checkpoint||!state.full||(state.full<day&&hour>=4);
 let top,full=state.full,scope={bike:null,gym:null};
 if(everyone){top=Number((await db.prepare('SELECT MAX(id) id FROM audit_log').first())?.id||0);full=day;}
 else{
  const events=(await db.prepare(`SELECT id,action,entity_id,metadata_json FROM audit_log INDEXED BY idx_cp_events_action_id WHERE action IN (${triggerActions.map(()=>'?').join(',')}) AND id>? ORDER BY id LIMIT ${EVENTS_PER_TICK}`).bind(...triggerActions,after).all()).results||[];
  if(!events.length)return {changed:0};
  top=Number(events.at(-1).id);scope=await affectedStudents(db,events);
 }
 let changed=0;
 for(const [unit,base] of [['bike',bike],['gym',gym]]){
  if(scope[unit]&&!scope[unit].size)continue;
  const r=await recordChanges(db,unit,base,scope[unit],MAX_CHANGES-changed);changed+=r.changed;
  // Too many for one minute: keep the checkpoint, so the next minute continues from the recorded states.
  if(!r.full)return {changed,initializing:true};
 }
 await db.prepare("INSERT INTO audit_log(actor_type,actor_id,action,entity_type,entity_id,metadata_json) VALUES('SYSTEM',NULL,?,'conquest_state','scan',?)").bind(checkpointAction,JSON.stringify({after:top,full})).run();
 return {changed};
}
