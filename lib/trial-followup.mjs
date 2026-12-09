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
  await db.prepare(`INSERT INTO trial_rules(stage,enabled,mode,text,flow_id,enabled_at) VALUES(?,?,?,?,?,unixepoch()) ON CONFLICT(stage) DO UPDATE SET
    enabled_at=CASE WHEN excluded.enabled=1 AND trial_rules.enabled=0 THEN unixepoch() ELSE enabled_at END,
    enabled=excluded.enabled,mode=excluded.mode,text=excluded.text,flow_id=excluded.flow_id,steps_json=NULL`).bind(b.stage,+b.enabled,b.mode,text,flow).run();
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

// ——— Configuração dos disparos (página Links → Disparos automáticos) ———
// Quando sai cada tentativa e quando a pessoa vai para o resgate. Minutos e horas, horário de Brasília.
export const FOLLOWUP_DEFAULTS = { firstMin: 30, secondH: 24, thirdH: 48, rescueH: 24, windowFrom: '08:00', windowTo: '21:00' };
export const ATTEMPTS = 3;
export async function ensureFollowupConfig(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS trial_followup_settings(id INTEGER PRIMARY KEY CHECK(id=1),config_json TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,actor TEXT)").run();
  try { await db.prepare('ALTER TABLE trial_rules ADD COLUMN steps_json TEXT').run(); } catch {}
  // Link rastreado de cada WhatsApp (?r=ref): quem clica volta à página e conta como resgatado.
  for (const c of ['ref', 'clicked_at', 'click_session']) { try { await db.prepare('ALTER TABLE trial_contacts ADD COLUMN ' + c + ' TEXT').run(); } catch {} }
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS trial_contacts_ref ON trial_contacts(ref) WHERE ref IS NOT NULL').run();
}
export async function followupSettings(db) {
  let c = {};
  try { c = JSON.parse((await db.prepare('SELECT config_json FROM trial_followup_settings WHERE id=1').first())?.config_json || '{}'); } catch {}
  return { ...FOLLOWUP_DEFAULTS, ...c };
}
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function saveFollowupSettings(db, b, actor) {
  const n = (v, lo, hi) => { const x = Number(v); if (!Number.isInteger(x) || x < lo || x > hi) throw Error('INTERVALO_INVALIDO'); return x; };
  const c = { firstMin: n(b.firstMin, 30, 720), secondH: n(b.secondH, 1, 240), thirdH: n(b.thirdH, 1, 240), rescueH: n(b.rescueH, 1, 240), windowFrom: String(b.windowFrom || ''), windowTo: String(b.windowTo || '') };
  if (!HM.test(c.windowFrom) || !HM.test(c.windowTo) || c.windowFrom >= c.windowTo) throw Error('HORARIO_DE_ENVIO_INVALIDO');
  await db.prepare("INSERT INTO trial_followup_settings(id,config_json,actor) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json,actor=excluded.actor,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify(c), String(actor || 'admin').slice(0, 80)).run();
  return { ok: true, settings: c };
}
// Delay (seconds) before the next step, after attempt `done` was delivered (1, 2 or 3).
export function delayAfter(s, done) { return (done === 1 ? s.secondH : done === 2 ? s.thirdH : s.rescueH) * 3600; }
// Unix seconds: `t` when inside the sending window, otherwise the next window start (America/Sao_Paulo, UTC-3).
export function inWindow(s, t) {
  const local = new Date((t - 10800) * 1000), hm = local.toISOString().slice(11, 16);
  if (hm >= s.windowFrom && hm < s.windowTo) return t;
  const [h, m] = s.windowFrom.split(':').map(Number), day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m));
  let start = day.getTime() / 1000 + 10800;
  if (hm >= s.windowTo) start += 86400;
  return start;
}
// The message of each attempt; rules saved before this have one message for all three.
export function ruleSteps(rule) {
  let steps = [];
  try { steps = JSON.parse(rule?.steps_json || '[]'); } catch {}
  const legacy = { mode: rule?.mode || 'text', text: rule?.text || '', flowId: rule?.flow_id || '' };
  return Array.from({ length: ATTEMPTS }, (_, i) => ({ ...legacy, ...(steps[i] || {}) }));
}
export async function saveRuleSteps(db, b, stages, modes) {
  if (!stages.includes(b.stage) || typeof b.enabled !== 'boolean' || !Array.isArray(b.steps) || b.steps.length !== ATTEMPTS) throw Error('REGRA_INVALIDA');
  const steps = b.steps.map((x, i) => {
    const mode = String(x?.mode || ''), text = String(x?.text || '').replace(/\r/g, '').trim(), flowId = String(x?.flowId || '');
    if (!modes.includes(mode)) throw Error('REGRA_INVALIDA');
    if (b.enabled && mode !== 'flow' && (text.length < 10 || text.length > 1000)) throw Error('MENSAGEM_INVALIDA_TENTATIVA_' + (i + 1));
    if (b.enabled && mode !== 'text' && !/^[1-9]\d{0,14}$/.test(flowId)) throw Error('FLUXO_INVALIDO_TENTATIVA_' + (i + 1));
    return { mode, text, flowId: mode === 'text' ? '' : flowId };
  });
  await db.prepare(`INSERT INTO trial_rules(stage,enabled,mode,text,flow_id,enabled_at,steps_json) VALUES(?,?,?,?,?,unixepoch(),?) ON CONFLICT(stage) DO UPDATE SET
    enabled_at=CASE WHEN excluded.enabled=1 AND trial_rules.enabled=0 THEN unixepoch() ELSE enabled_at END,
    enabled=excluded.enabled,mode=excluded.mode,text=excluded.text,flow_id=excluded.flow_id,steps_json=excluded.steps_json`)
    .bind(b.stage, +b.enabled, steps[0].mode, steps[0].text, steps[0].flowId, JSON.stringify(steps)).run();
  return { ok: true };
}
