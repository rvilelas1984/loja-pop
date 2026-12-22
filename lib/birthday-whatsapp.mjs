import {evoContacts} from './evo-contacts.mjs';
// Birthday WhatsApp with a small D1 read budget.
// The old version scanned every member with a CAST join each minute after the
// first send time. Now: a partial expression index finds today's birthdays
// directly, and each (unit, day, time) runs once, claimed in a small table.
const BIRTH_MD="substr(COALESCE(json_extract(personal_json,'$.birthDate'),json_extract(personal_json,'$.dateBirth'),json_extract(raw_json,'$.birthDate')),6,5)";

export async function ensureBirthdayTables(db){
 for(const sql of [
  "CREATE TABLE IF NOT EXISTS club_whatsapp_birthday_config(unit TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0,flow_id TEXT NOT NULL DEFAULT '',times_json TEXT NOT NULL DEFAULT '[]',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS club_whatsapp_birthday_dispatch(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,send_date TEXT NOT NULL,member_id INTEGER NOT NULL,scheduled_time TEXT NOT NULL,flow_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'reserved',sent_at TEXT,error TEXT,UNIQUE(unit,send_date,member_id))",
  "CREATE TABLE IF NOT EXISTS club_whatsapp_birthday_runs(unit TEXT NOT NULL,send_date TEXT NOT NULL,scheduled_time TEXT NOT NULL,found INTEGER NOT NULL DEFAULT 0,sent INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,send_date,scheduled_time))",
  `CREATE INDEX IF NOT EXISTS idx_evo_master_birth_md ON evo_member_master(unit,${BIRTH_MD}) WHERE is_current=1`
 ])await db.prepare(sql).run();
}

export const spParts=(now)=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)),g=k=>p.find(x=>x.type===k)?.value||'';return {date:g('year')+'-'+g('month')+'-'+g('day'),time:g('hour')+':'+g('minute')};};
export const cleanTimes=(json)=>{let t;try{t=JSON.parse(json||'[]')}catch{return []}return Array.isArray(t)?[...new Set(t.map(String).filter(x=>/^([01]\d|2[0-3]):[0-5]\d$/.test(x)))].sort():[];};
export function cellPhone(contactsJson){
 try{const c=evoContacts(contactsJson).find(x=>String(x.contactType||'').toLowerCase()==='cellphone');const p=(String(c?.ddi||'55')+String(c?.description||'')).replace(/\D/g,'');return p.length>=12&&p.length<=13?p:'';}catch{return '';}
}

// Today's birthday students with an active contract and an app account.
// Reads: the index rows for today (a handful) plus two indexed lookups each.
export async function birthdayPeople(db,unit,date){
 const rows=(await db.prepare(`SELECT evo_member_id,contacts_json FROM evo_member_master WHERE unit=? AND is_current=1 AND ${BIRTH_MD}=?`).bind(unit,date.slice(5,10)).all()).results||[];
 const out=[];
 for(const r of rows){
  const active=await db.prepare("SELECT 1 ok FROM evo_member_contracts WHERE unit=? AND evo_member_id=? AND lower(membership_status) IN ('active','1') AND (end_date IS NULL OR date(end_date)>=?) LIMIT 1").bind(unit,String(r.evo_member_id),date).first();
  if(!active)continue;
  const m=/^\d+$/.test(String(r.evo_member_id))?await db.prepare("SELECT id,first_name,last_name FROM members WHERE evo_member_id=? AND status='ACTIVE'").bind(Number(r.evo_member_id)).first():null;
  if(!m)continue;
  out.push({id:m.id,evoMemberId:String(r.evo_member_id),name:[m.first_name,m.last_name].filter(Boolean).join(' ').trim()||'Aluno sem nome',phone:cellPhone(r.contacts_json)});
 }
 return out.sort((a,b)=>a.name.localeCompare(b.name)||a.id-b.id);
}

// Called every minute. Before any send time, and once a time has run, it reads
// only the config (one row per unit) and one primary-key row per due time.
export async function birthdayTick(db,{now=Date.now(),sendFlow,allowUnit=async()=>true,onSkip=async()=>{}}={}){
 const configs=(await db.prepare("SELECT unit,flow_id,times_json FROM club_whatsapp_birthday_config WHERE enabled=1").all()).results||[];
 if(!configs.length)return {ran:0};
 const {date,time}=spParts(now);let ran=0;
 for(const cfg of configs){
  if(!/^\d+$/.test(String(cfg.flow_id)))continue;
  const times=cleanTimes(cfg.times_json);
  for(let index=0;index<times.length;index++){
   const at=times[index];if(at>time)continue;
   if(await db.prepare('SELECT 1 ok FROM club_whatsapp_birthday_runs WHERE unit=? AND send_date=? AND scheduled_time=?').bind(cfg.unit,date,at).first())continue;
   if(!await allowUnit(cfg.unit))continue;
   await ensureBirthdayTables(db);
   const claim=await db.prepare('INSERT OR IGNORE INTO club_whatsapp_birthday_runs(unit,send_date,scheduled_time) VALUES(?,?,?)').bind(cfg.unit,date,at).run();
   if(!claim.meta?.changes)continue;
   ran++;
   const people=(await birthdayPeople(db,cfg.unit,date)).filter((_,i)=>i%times.length===index);
   let sent=0,failed=0;
   for(const p of people){
    if(!p.phone){await onSkip(p,cfg.unit,'SEM_CELULAR');continue;}
    const c=await db.prepare("INSERT OR IGNORE INTO club_whatsapp_birthday_dispatch(unit,send_date,member_id,scheduled_time,flow_id,status) VALUES(?,?,?,?,?,'reserved')").bind(cfg.unit,date,p.id,at,String(cfg.flow_id)).run();
    if(!c.meta?.changes)continue;
    try{await sendFlow(p.phone,Number(cfg.flow_id),{unit:cfg.unit,id:p.id,name:p.name});sent++;await db.prepare("UPDATE club_whatsapp_birthday_dispatch SET status='sent',sent_at=CURRENT_TIMESTAMP WHERE unit=? AND send_date=? AND member_id=?").bind(cfg.unit,date,p.id).run();}
    catch(e){failed++;await db.prepare("UPDATE club_whatsapp_birthday_dispatch SET status='failed',error=? WHERE unit=? AND send_date=? AND member_id=?").bind(String(e?.message||e).slice(0,300),cfg.unit,date,p.id).run();}
   }
   await db.prepare('UPDATE club_whatsapp_birthday_runs SET found=?,sent=?,failed=? WHERE unit=? AND send_date=? AND scheduled_time=?').bind(people.length,sent,failed,cfg.unit,date,at).run();
  }
 }
 return {ran};
}

// Check-in screen 🎂: which of the class's students have a birthday today.
// One primary-key query per 90 ids (one round trip for a whole class), instead
// of one query per student, which ran past the check-in screen's timeout.
export async function birthdayFlagIds(db,unit,ids,date){
 const list=[...new Set(ids.map(String).filter(x=>/^\d+$/.test(x)))],found=[];
 for(let i=0;i<list.length;i+=90){
  const part=list.slice(i,i+90);
  const rows=(await db.prepare(`SELECT evo_member_id FROM evo_member_master WHERE unit=? AND evo_member_id IN (${part.map(()=>'?').join(',')}) AND ${BIRTH_MD}=?`).bind(unit,...part,date.slice(5,10)).all()).results||[];
  found.push(...rows.map(r=>String(r.evo_member_id)));
 }
 return [...new Set(found)];
}
