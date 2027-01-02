// Reception tasks from the Instagram Direct, in the same shared queue as the prizes of the roleta (club_tasks).
// One open task per conversation: a customer who wants to close a plan, or who needs a person. It closes by itself when
// the team answers in the conversation, or when the reception marks it as done.
// D1 cost: a partial index holds only the open ones, so looking for them reads a few rows.
const unitOf=db=>db.gym?'gym':'bike';
const OPEN="source='instagram' AND status<>'closed'";
const log=e=>console.error('INSTAGRAM_TASKS',String(e?.message||e));
export const TASK_KEY=/^ig:\d{1,30}:\d{10,16}$/;
// close: wants to buy. note: why the team was called. A failure here never stops the answer to the customer.
export async function openTask(db,contact,note,close,now){
 try{
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_club_tasks_instagram ON club_tasks(source_key) WHERE ${OPEN}`).run();
  const c=await db.prepare('SELECT name,username FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
  const who=[c?.name,c?.username?'@'+c.username:''].filter(Boolean).join(' · ').slice(0,120)||'Cliente do Instagram';
  const title=close?'Fechar plano ou pacote':'Atender no Instagram',problem=String(note||title).slice(0,400),priority=close?'urgent':'normal';
  const old=await db.prepare(`SELECT id FROM club_tasks WHERE ${OPEN} AND unit=? AND source_key LIKE ?`).bind(unitOf(db),`ig:${contact}:%`).first();
  if(old)await db.prepare(`UPDATE club_tasks SET problem=?,student_name=?${close?",title='Fechar plano ou pacote',priority='urgent'":''},updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(problem,who,old.id).run();
  else await db.prepare("INSERT OR IGNORE INTO club_tasks(unit,source,source_key,category,title,problem,student_name,status,priority) VALUES(?,'instagram',?,'instagram',?,?,?,'pending',?)").bind(unitOf(db),`ig:${contact}:${now}`,title,problem,who,priority).run();
 }catch(e){log(e)}
}
const finish=async(db,id,who)=>{
 const r=await db.prepare("UPDATE club_tasks SET status='closed',completed_name=?,completed_at=CURRENT_TIMESTAMP,last_action_by=?,last_action_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status<>'closed'").bind(who,who,id).run();
 if(r.meta?.changes)await db.prepare("INSERT INTO club_task_history(task_id,unit,actor_name,old_status,new_status) VALUES(?,?,?,'pending','closed')").bind(id,unitOf(db),who).run();
 return r.meta?.changes||0;
};
// The team answered (Popy's flag is gone from the conversation): the task closes with the name of who answered.
export async function syncInstagramTasks(db){
 try{
  for(const t of (await db.prepare(`SELECT id,source_key FROM club_tasks WHERE ${OPEN} AND unit=?`).bind(unitOf(db)).all()).results||[]){
   const [,contact,at]=t.source_key.split(':'),c=await db.prepare('SELECT popy,popy_note FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
   if(!c||c.popy===-2||c.popy_note)continue;
   const m=await db.prepare("SELECT actor FROM club_instagram_messages WHERE contact_id=? AND created_at>=? AND direction='out' AND actor IS NOT NULL AND actor NOT LIKE '🤖%' AND actor NOT LIKE '🧠%' ORDER BY created_at DESC LIMIT 1").bind(contact,Number(at)).first();
   await finish(db,t.id,m?.actor||'Equipe, pelo Instagram');
  }
 }catch(e){log(e)}
}
// For the notice on the reception pages.
export async function openTasks(db){
 await syncInstagramTasks(db);
 const r=await db.prepare(`SELECT COUNT(*) n,COALESCE(SUM(priority='urgent'),0) urgent FROM club_tasks WHERE ${OPEN} AND unit=?`).bind(unitOf(db)).first().catch(e=>{log(e);return null});
 return {open:r?.n||0,urgent:r?.urgent||0};
}
// Done by the reception, for instance on WhatsApp. Popy's flag leaves the conversation, which stays in the inbox.
export async function instagramTaskDone(db,key,who,now){
 const t=await db.prepare("SELECT id FROM club_tasks WHERE source='instagram' AND unit=? AND source_key=? AND status<>'closed'").bind(unitOf(db),key).first();if(!t)return 0;
 const n=await finish(db,t.id,who);
 if(n){
  await db.prepare('UPDATE club_instagram_contacts SET popy=CASE WHEN popy=-1 THEN -1 ELSE 0 END,popy_at=0,popy_try=0,popy_note=NULL,human_at=? WHERE contact_id=?').bind(now,key.split(':')[1]).run();
  await db.prepare("INSERT INTO club_instagram_state(name,at) VALUES('changed',?) ON CONFLICT(name) DO UPDATE SET at=excluded.at").bind(now).run();
 }
 return n;
}
