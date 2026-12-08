// Times in this queue are Unix seconds. Each CPF has one active follow-up.
export const followupSchema = [
  `CREATE TABLE IF NOT EXISTS trial_rules(stage TEXT PRIMARY KEY, enabled INTEGER NOT NULL, mode TEXT NOT NULL, text TEXT NOT NULL, flow_id TEXT, enabled_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trial_followup(cpf TEXT PRIMARY KEY,stage TEXT,state TEXT NOT NULL DEFAULT 'waiting',attempt INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,token TEXT,phone TEXT)`,
  'CREATE INDEX IF NOT EXISTS trial_followup_due ON trial_followup(state,due)',
  'CREATE INDEX IF NOT EXISTS trial_followup_phone ON trial_followup(phone)',
  `CREATE TRIGGER IF NOT EXISTS trial_followup_signup AFTER INSERT ON trial_leads BEGIN
     INSERT INTO trial_followup(cpf,stage,due,phone) VALUES(NEW.cpf_hash,'started',unixepoch()+1800,NEW.phone)
     ON CONFLICT(cpf) DO UPDATE SET due=unixepoch()+1800,phone=excluded.phone WHERE trial_followup.state='waiting' AND trial_followup.attempt=0; END`,
  stageTrigger('verified','trial_leads','UPDATE OF verified_at','NEW.verified_at IS NOT NULL','NEW.cpf_hash','signed',"'started'"),
  stageTrigger('bike','trial_progress','INSERT',"NEW.stage='bike'",memberCpf(),'bike',"'started','signed'"),
  stageTrigger('hold','trial_holds','INSERT','1',memberCpf(),'bike',"'started','signed'")

];

function memberCpf(){
  return '(SELECT cpf_hash FROM trial_leads WHERE member_id=NEW.member_id ORDER BY created_at DESC LIMIT 1)';
}
function stageTrigger(name,table,event,condition,cpf,stage,earlier){
  return `CREATE TRIGGER IF NOT EXISTS trial_stage_${name} AFTER ${event} ON ${table} WHEN ${condition} BEGIN
    UPDATE trial_followup SET stage='${stage}',state='waiting',token=NULL,attempt=0,due=unixepoch()+1800
    WHERE cpf=${cpf} AND (stage IS NULL OR stage IN (${earlier})) AND state NOT IN ('booked','paid'); END`;
}
export const pixTrigger=stageTrigger('pix','club_pix_orders','INSERT',"lower(NEW.item_name) LIKE '%experimental%'",memberCpf(),'pix',"'started','signed','bike'");

export async function saveRule(db,b,stages,modes) {
  if (!stages.includes(b.stage) || !modes.includes(b.mode) || typeof b.enabled!=='boolean') throw Error('REGRA_INVALIDA');
  const text=String(b.text||'').trim(), flow=String(b.flowId||'');
  if(b.enabled && b.mode!=='flow' && (text.length<10 || text.length>1000)) throw Error('MENSAGEM_INVALIDA');
  if(b.enabled && b.mode!=='text' && !/^[1-9]\d{0,14}$/.test(flow)) throw Error('FLUXO_INVALIDO');
  await db.prepare(`INSERT INTO trial_rules VALUES(?,?,?,?,?,unixepoch()) ON CONFLICT(stage) DO UPDATE SET
    enabled_at=CASE WHEN excluded.enabled=1 AND trial_rules.enabled=0 THEN unixepoch() ELSE enabled_at END,
    enabled=excluded.enabled,mode=excluded.mode,text=excluded.text,flow_id=excluded.flow_id`).bind(b.stage,+b.enabled,b.mode,text,flow).run();
  return {ok:true};
}

// Stable EVO identifiers only. A reservation for another unit or before signup is excluded.
function reservationQuery(cpf,day,first){
  const valid="lower(trim(coalesce(status,''))) NOT IN ('cancelled','canceled','cancelado','cancelada')";
  return `WITH ids(member,prospect) AS (
    SELECT CAST(evo_member_id AS TEXT),evo_prospect_id FROM trial_leads WHERE cpf_hash=${cpf}
    UNION SELECT evo_member_id,evo_prospect_id FROM trial_lookups WHERE cpf_hash=${cpf}
    UNION SELECT CAST(evo_member_id AS TEXT),NULL FROM members WHERE cpf_hash=${cpf})
    SELECT 1 FROM checkin_reservation_snapshots WHERE unit='bike' AND removed=0 AND ${valid}
      AND evo_member_id IN (SELECT member FROM ids) AND activity_date>=${day} AND unixepoch(activity_date||' '||start_time,'+3 hours')>=${first}
    UNION ALL SELECT 1 FROM evo_prospect_reservations WHERE unit='bike' AND ${valid}
      AND prospect_id IN (SELECT prospect FROM ids) AND activity_date>=${day} AND unixepoch(activity_date||' '||start_time,'+3 hours')>=${first}
    UNION ALL SELECT 1 FROM pop_bike_bookings WHERE unit='bike' AND status='booked' AND activity_date>=${day}
      AND member_id IN (SELECT id FROM members WHERE cpf_hash=${cpf}) AND unixepoch(activity_date||' '||start_time,'+3 hours')>=${first} LIMIT 1`;
}
export async function hasReservation(db,cpf,firstAt){
  const day=new Date(firstAt-10800000).toISOString().slice(0,10);
  return !!await db.prepare(reservationQuery('?1','?2','?3')).bind(cpf,day,Math.floor(firstAt/1000)).first();
}
export function reconcileBookings(db){
  const first="(SELECT min(created_at) FROM trial_leads WHERE cpf_hash=trial_followup.cpf)";
  const exists=reservationQuery('trial_followup.cpf',"date("+first+",'-3 hours')","unixepoch("+first+")");
  return db.prepare("UPDATE trial_followup SET state='booked',token=NULL WHERE state!='booked' AND EXISTS ("+exists+")").run();
}

export async function recordReply(db,phone) {
  let digits=String(phone||'').replace(/\D/g,'');
  if(digits.length>11 && digits.startsWith('55')) digits=digits.slice(2);
  if(!/^\d{10,11}$/.test(digits)) throw Error('TELEFONE_INVALIDO');
  await db.prepare("UPDATE trial_followup SET state='replied',token=NULL WHERE phone=? AND state IN ('waiting','sending','rescue')").bind(digits).run();
  return {ok:true};
}

export function bookingSchema() {
  const statements=[
    'CREATE INDEX IF NOT EXISTS trial_snapshot_identity ON checkin_reservation_snapshots(unit,evo_member_id,activity_date)',
    'CREATE INDEX IF NOT EXISTS trial_prospect_identity ON evo_prospect_reservations(unit,prospect_id,activity_date)'
  ];
  for(const [table,key,column,valid] of [
    ['checkin_reservation_snapshots','evo_member_id','evo_member_id','NEW.removed=0'],
    ['evo_prospect_reservations','prospect_id','evo_prospect_id','1'],
    ['pop_bike_bookings','member_id','member_id',"NEW.status='booked'"]
  ]){
    statements.push('CREATE INDEX IF NOT EXISTS trial_lead_'+column+' ON trial_leads('+column+')');
    if(column!=='member_id') statements.push('CREATE INDEX IF NOT EXISTS trial_lookup_'+column+' ON trial_lookups('+column+')');
    const ids='SELECT cpf_hash FROM trial_leads WHERE '+column+'=NEW.'+key+
      (column==='member_id'?' UNION SELECT cpf_hash FROM members WHERE id=NEW.member_id':' UNION SELECT cpf_hash FROM trial_lookups WHERE '+column+'=NEW.'+key)+
      (column==='evo_member_id'?' UNION SELECT cpf_hash FROM members WHERE evo_member_id=NEW.evo_member_id':'');
    for(const event of ['INSERT','UPDATE']) statements.push(`CREATE TRIGGER IF NOT EXISTS trial_booked_${table}_${event} AFTER ${event} ON ${table}
      WHEN NEW.unit='bike' AND ${valid} AND lower(trim(coalesce(NEW.status,''))) NOT IN ('cancelled','canceled','cancelado','cancelada')
      BEGIN UPDATE trial_followup SET state='booked',token=NULL WHERE cpf IN (${ids}) AND state!='booked'
      AND unixepoch(NEW.activity_date||' '||NEW.start_time,'+3 hours') >= (SELECT unixepoch(min(created_at)) FROM trial_leads WHERE cpf_hash=cpf); END`);
  }
  return statements;
}
