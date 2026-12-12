// Pop Live pre-registration: a student is never blocked from Pop Live. When first access cannot match the CPF
// with the EVO records (not found, data that do not match, or an incomplete record), the student creates a
// Pop Live account marked "aguardando validação". The admin later links it to the EVO student or keeps it as a
// visitor. While pending the account is a visitor: no EVO id, so it never reaches another student's data.

export const PENDING_PREFIX='pendente:';
export const REASONS={nao_encontrado:'Cadastro não encontrado na EVO',dados_nao_conferem:'E-mail ou nascimento não conferem com a EVO',cadastro_incompleto:'Cadastro incompleto na EVO'};

// Schema: three columns on pop_live_accounts and one small table for the EVO lookup cooldown.
export async function ensurePrecadastroSchema(db){
  const cols=new Set(((await db.prepare("SELECT name FROM pragma_table_info('pop_live_accounts')").all()).results||[]).map(c=>c.name));
  const added=[];
  for(const [name,type] of [['validation_status','TEXT'],['validation_reason','TEXT'],['validated_at','TEXT']]){
    if(cols.has(name))continue;
    try{await db.prepare('ALTER TABLE pop_live_accounts ADD COLUMN '+name+' '+type).run();added.push(name)}catch(e){if(!/duplicate column/i.test(String(e?.message||e)))throw e}
  }
  // Visitor accounts created before this change, with no EVO link, also go to the validation list.
  if(added.includes('validation_status'))await db.prepare("UPDATE pop_live_accounts SET validation_status='pending',validation_reason=COALESCE(validation_reason,'nao_encontrado') WHERE validation_status IS NULL AND member_id IN (SELECT id FROM members WHERE evo_member_id IS NULL AND gym_client_id IS NULL)").run();
  await db.batch([
    db.prepare('CREATE INDEX IF NOT EXISTS idx_pop_live_accounts_validation ON pop_live_accounts(validation_status)'),
    db.prepare('CREATE TABLE IF NOT EXISTS pop_live_evo_lookups(cpf_hash TEXT PRIMARY KEY,ip_hash TEXT,looked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_pop_live_evo_lookups_ip ON pop_live_evo_lookups(ip_hash,looked_at)')
  ]);
}

// EVO lookup cooldown: the same CPF once every 10 minutes, at most 6 different CPFs per IP per hour.
export async function claimEvoLookup(db,cpfHash,ipHash){
  const seen=await db.prepare("SELECT 1 FROM pop_live_evo_lookups WHERE cpf_hash=? AND looked_at>datetime('now','-10 minutes')").bind(cpfHash).first();
  if(seen)return {ok:false,reason:'cooldown'};
  const n=await db.prepare("SELECT COUNT(*) n FROM pop_live_evo_lookups WHERE ip_hash=? AND looked_at>datetime('now','-1 hour')").bind(ipHash).first();
  if(Number(n?.n||0)>=6)return {ok:false,reason:'ip'};
  await db.prepare("INSERT INTO pop_live_evo_lookups(cpf_hash,ip_hash,looked_at) VALUES(?,?,datetime('now')) ON CONFLICT(cpf_hash) DO UPDATE SET ip_hash=excluded.ip_hash,looked_at=excluded.looked_at").bind(cpfHash,ipHash).run();
  return {ok:true};
}

// The automation's student sync (2 EVO requests per unit bring every active student), queued for the next
// cron minute with reason "cadastro". Skipped when that unit already had a student sync in the last 15 minutes.
export function saoPauloMinute(date){
  const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date),g=t=>p.find(x=>x.type===t)?.value||'';
  return g('year')+'-'+g('month')+'-'+g('day')+'T'+g('hour')+':'+g('minute');
}
export async function queueSignupStudentSync(db,now=new Date()){
  await db.prepare("CREATE TABLE IF NOT EXISTS evo_sync_schedule_runs(unit TEXT NOT NULL,kind TEXT NOT NULL,scheduled_minute TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',detail TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,kind,scheduled_minute))").run();
  const key=saoPauloMinute(now)+'-cadastro',since=saoPauloMinute(new Date(now.getTime()-15*60000)),queued=[];
  for(const unit of ['bike','gym']){
    const recent=await db.prepare("SELECT 1 FROM evo_sync_schedule_runs WHERE unit=? AND kind='student' AND scheduled_minute>=? LIMIT 1").bind(unit,since).first();
    if(recent)continue;
    const r=await db.prepare("INSERT OR IGNORE INTO evo_sync_schedule_runs(unit,kind,scheduled_minute,status,detail) VALUES(?,'student',?,'retry',?)").bind(unit,key,JSON.stringify({reason:'cadastro',attempt:0,retryAt:now.toISOString(),history:[]})).run();
    if(r.meta?.changes)queued.push(unit);
  }
  return queued;
}

// Pre-registrations waiting for the admin, with the number of Pop Live classes already recorded.
export async function listPending(db){
  const rows=(await db.prepare(`SELECT a.member_id,a.phone,a.validation_reason reason,a.created_at,m.first_name,m.last_name,m.cpf_last4,m.cpf_hash,
     (SELECT COUNT(*) FROM pop_live_member_performance p WHERE p.member_id=a.member_id) classes
   FROM pop_live_accounts a JOIN members m ON m.id=a.member_id
   WHERE a.validation_status='pending' AND m.status='ACTIVE' ORDER BY a.created_at DESC LIMIT 100`).all()).results||[];
  const out=[];
  for(const r of rows){
    // "Dados não conferem" on a student already in the Club: suggest that student (same CPF) for the link.
    let suggestion=null;
    if(String(r.cpf_hash||'').startsWith(PENDING_PREFIX)){
      const s=await db.prepare('SELECT id,evo_member_id,gym_client_id,first_name,last_name FROM members WHERE cpf_hash=?').bind(String(r.cpf_hash).slice(PENDING_PREFIX.length)).first();
      if(s)suggestion={unit:s.evo_member_id?'bike':'gym',evo_id:String(s.evo_member_id||s.gym_client_id||''),name:[s.first_name,s.last_name].filter(Boolean).join(' ')};
      if(suggestion&&!suggestion.evo_id)suggestion=null;
    }
    out.push({member_id:r.member_id,name:[r.first_name,r.last_name].filter(Boolean).join(' '),cpf_last4:r.cpf_last4||'',phone:r.phone||'',reason:r.reason||'nao_encontrado',reason_text:REASONS[r.reason]||REASONS.nao_encontrado,created_at:r.created_at,classes:Number(r.classes||0),suggestion});
  }
  return out;
}

export async function keepVisitor(db,memberId){
  const r=await db.prepare("UPDATE pop_live_accounts SET validation_status='visitor',validated_at=CURRENT_TIMESTAMP WHERE member_id=? AND validation_status='pending'").bind(memberId).run();
  return r.meta?.changes?{ok:true}:{ok:false,error:'PRE_CADASTRO_NAO_ENCONTRADO',status:404};
}

// The pre-registration P becomes the Club student T (the row that holds the EVO id). Everything Pop Live
// recorded while pending moves to T: classes, devices, marks, weight and sex. P keeps no CPF and cannot log in.
export async function mergeInto(db,pId,tId){
  const T=await db.prepare('SELECT id,evo_member_id,gym_client_id,pin_hash FROM members WHERE id=?').bind(tId).first();
  const P=await db.prepare('SELECT id,pin_hash,pin_salt,pin_created_at FROM members WHERE id=?').bind(pId).first();
  if(!T||!P)return {ok:false,error:'ALUNO_NAO_ENCONTRADO',status:404};
  const cross=String(800000000000+Number(pId)),tCross=String(800000000000+Number(tId));
  const unitRef="CASE (SELECT s.unit FROM pop_live_sessions s WHERE s.id=session_id) WHEN 'gym' THEN ? ELSE ? END";
  const tGym=T.gym_client_id?String(T.gym_client_id):tCross,tBike=T.evo_member_id?String(T.evo_member_id):tCross;
  const keepPin=!T.pin_hash&&P.pin_hash;
  await db.batch([
    ...(keepPin?[db.prepare('UPDATE members SET pin_hash=?,pin_salt=?,pin_created_at=?,failed_login_attempts=0,locked_until=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND pin_hash IS NULL').bind(P.pin_hash,P.pin_salt,P.pin_created_at,tId)]:[]),
    db.prepare("UPDATE members SET status='MERGED',cpf_hash='merged:'||id,pin_hash=NULL,pin_salt=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(pId),
    db.prepare("UPDATE auth_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE member_id=?").bind(new Date().toISOString(),pId),
    db.prepare('UPDATE OR IGNORE pop_live_member_performance SET member_id=? WHERE member_id=?').bind(tId,pId),
    db.prepare('UPDATE pop_live_session_devices SET member_id='+unitRef+' WHERE member_id=?').bind(tGym,tBike,cross),
    db.prepare('UPDATE pop_live_records SET member_ref='+unitRef+' WHERE member_ref=?').bind(tGym,tBike,cross),
    db.prepare('UPDATE pop_fit_weight_history SET member_id=? WHERE member_id=?').bind(tId,pId),
    db.prepare('UPDATE OR IGNORE pop_fit_entries SET member_id=? WHERE member_id=?').bind(tId,pId),
    db.prepare('INSERT OR IGNORE INTO pop_fit_profile(member_id,height,initial_weight,updated_at) SELECT ?,height,initial_weight,updated_at FROM pop_fit_profile WHERE member_id=?').bind(tId,pId),
    db.prepare('INSERT OR IGNORE INTO pop_live_health_overrides(member_id,sex,updated_at) SELECT ?,sex,updated_at FROM pop_live_health_overrides WHERE member_id=?').bind(tId,pId),
    // The account (phone) moves too; when T already had a Pop Live account it keeps its own.
    db.prepare("INSERT OR IGNORE INTO pop_live_accounts(member_id,phone,source,created_at) SELECT ?,phone,source,created_at FROM pop_live_accounts WHERE member_id=?").bind(tId,pId),
    db.prepare("UPDATE pop_live_accounts SET validation_status='validated',validation_reason=COALESCE(validation_reason,(SELECT validation_reason FROM pop_live_accounts WHERE member_id=?)),validated_at=CURRENT_TIMESTAMP WHERE member_id=?").bind(pId,tId),
    db.prepare('DELETE FROM pop_live_accounts WHERE member_id=?').bind(pId)
  ]);
  return {ok:true,member_id:tId,merged:true,kept_pin:!!keepPin};
}
