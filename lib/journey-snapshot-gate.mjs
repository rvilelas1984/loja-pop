// Decides whether the student snapshot (tens of thousands of D1 rows) must be read again.
// Three things can change a stage, and each one is covered:
//  1. new data      -> signature: newest event of each source table + newest reservation list;
//  2. the clock     -> next_at: the next class start, no-show limit, 7 days without training or midnight;
//  3. anything else -> MAX_AGE_MIN: changes that raise no event (deletions, contact data) wait at most this long.
import {localParts} from './journey-data.mjs';
export const MAX_AGE_MIN=30;
const HOUR=3600000,DAY=24*HOUR;
const watched=['cp.registration.client.detected','cp.registration.opportunity.detected','cp.evo_daily_registrations.updated',
 ...['evo_member_master','evo_member_identity_aliases','evo_member_attendance','evo_member_contracts','club_new_student_interventions'].flatMap(t=>[`cp.${t}.created`,`cp.${t}.updated`]),
 'cp.club_new_student_interventions.deleted'];
// One index seek per source: no history is read. `active` fails when the event center was rolled back.
const signatureSQL=`SELECT ${watched.map((a,i)=>`(SELECT MAX(id) FROM audit_log INDEXED BY idx_cp_events_action_id WHERE action='${a}') e${i}`).join(',')},(SELECT id FROM audit_log INDEXED BY idx_cp_events_identity WHERE action='' LIMIT 1) active,(SELECT MAX(observed_at) FROM checkin_snapshot_versions) reservations`;

export async function snapshotState(db){
 try{return JSON.parse((await db.prepare('SELECT snapshot_json FROM club_journey_engine WHERE id=1').first())?.snapshot_json||'null')}
 catch{try{await db.prepare('ALTER TABLE club_journey_engine ADD COLUMN snapshot_json TEXT').run()}catch{}return null}
}
// null = cannot tell (event capture not installed): the snapshot is always rebuilt, as before.
export async function snapshotSignature(db,autos=[]){
 try{
  const row=await db.prepare(signatureSQL).first(),values=Object.values(row||{});
  if(values.slice(0,watched.length).every(v=>v==null))return null;
  return JSON.stringify([values,autos.map(a=>[a.id,a.unit,a.rule,a.revision,a.activated_at])]);
 }catch{return null}
}
// Two equal readings in a row are required: a sync may still have been writing during the first one.
export function snapshotUnchanged(state,signature,now=new Date()){
 const at=+new Date(now);
 return !!(signature&&state?.settled&&state.signature===signature&&at<Date.parse(state.next_at)&&at-Date.parse(state.built_at)>=0&&at-Date.parse(state.built_at)<MAX_AGE_MIN*60000);
}
export function nextStageChange(snapshots,now=new Date()){
 const at=+new Date(now);let next=Date.parse(localParts(now).day+'T00:00:00-03:00')+DAY;
 const consider=t=>{const v=typeof t==='number'?t:Date.parse(t);if(v>at&&v<next)next=v};
 for(const {people,facts} of snapshots.values())for(const p of people){
  const f=facts.get(p.id);if(!f)continue;
  consider(p.registeredAt);if(f.upcomingPresence)consider(f.upcomingPresence);
  const last=f.present.at(-1);if(last)consider(Date.parse(last.at)+7*DAY);
  for(const b of f.bookings){consider(b.at);if(!last&&!f.converted)consider(Date.parse(b.at)+3*HOUR)}
 }
 return new Date(next).toISOString();
}
export async function saveSnapshotState(db,previous,signature,snapshots,now=new Date()){
 const state={signature,settled:!!signature&&previous?.signature===signature,next_at:nextStageChange(snapshots,now),built_at:new Date(now).toISOString()};
 await db.prepare('UPDATE club_journey_engine SET snapshot_json=? WHERE id=1').bind(JSON.stringify(state)).run().catch(()=>{});
}
