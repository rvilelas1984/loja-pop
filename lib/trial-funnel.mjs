import {ensureReservationSchema} from './reservation-sync.mjs';
import {ensurePopBikeTables} from './pop-bike.mjs';
import {followupSchema,pixTrigger,bookingSchema,reconcileBookings,hasReservation,ensureFollowupConfig,followupSettings,delayAfter,inWindow,ruleSteps} from './trial-followup.mjs';
// Funil da aula experimental pela página nova (/aula-experimental): quantas pessoas abriram a página, se
// cadastraram, escolheram a bike, geraram o Pix e pagaram; quem parou em cada etapa; e o envio de um
// WhatsApp para um grupo de quem parou.
// Pessoas vêm dos cadastros (trial_leads, agrupados pelo CPF em hash), das escolhas registradas pela página
// (trial_progress), das bikes guardadas para o Pix (trial_holds) e dos pedidos Pix da aula experimental.
export const TRIAL_PUBLIC_LINK = 'https://clubpopfit.com.br/aula-experimental';
// Cada mensagem leva o seu próprio link (?r=ref) para saber quem voltou por ela (resgatados).
export const newRef = () => { const a = crypto.getRandomValues(new Uint8Array(10)); return Array.from(a, x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join(''); };
export const trackedLink = ref => TRIAL_PUBLIC_LINK + '?r=' + ref;
// A página chama isto quando abre com ?r=: marca o primeiro clique daquela mensagem.
export async function recordRescueClick(db, b) {
  const ref = String(b?.ref || ''), session = /^[\w.-]{8,64}$/.test(String(b?.session || '')) ? String(b.session) : null;
  if (!/^[a-z2-9]{10}$/.test(ref)) return false;
  await ensureFunnelTables(db);
  const r = await db.prepare("UPDATE trial_contacts SET clicked_at=COALESCE(clicked_at,CURRENT_TIMESTAMP),click_session=COALESCE(click_session,?) WHERE ref=? AND status='sent'").bind(session, ref).run();
  return !!r.meta?.changes;
}
export const LOST_STAGES = ['started', 'signed', 'bike', 'pix'];
// Manual sends also reach the rescue group (three attempts and no answer).
export const MANUAL_STAGES = [...LOST_STAGES, 'rescue'];
const MAX_SEND = 50, RESEND_HOURS = 20, MAX_TEXT = 1000;
export const STAGE_LABEL = {
  started: 'Começou o cadastro e não confirmou o código',
  signed: 'Cadastrou e não escolheu a bike',
  bike: 'Escolheu a bike e não gerou o Pix',
  pix: 'Gerou o Pix e não pagou',
  rescue: 'Resgate: três tentativas sem avançar'
};
export const DEFAULT_TEXTS = {
  started: 'Oi, {nome}! 🚲 Vi que você começou o cadastro para a sua aula experimental na Bike Pop, mas não chegou a confirmar o código. Bora continuar? Leva 2 minutinhos: {link}',
  signed: 'Oi, {nome}! 🚲 Seu cadastro para a aula experimental na Bike Pop está pronto, só falta escolher o horário e a sua bike. Vamos lá? {link}',
  bike: 'Oi, {nome}! 🚲 Você já escolheu a sua bike para a aula experimental na Bike Pop. Falta só o pagamento para garantir o seu lugar: {link}',
  pix: 'Oi, {nome}! 🚲 Vi que o Pix da sua aula experimental na Bike Pop não foi pago. Quer garantir a sua bike? É só gerar um novo Pix por aqui: {link}',
  rescue: 'Oi, {nome}! 🚲 Ainda dá tempo de conhecer a Bike Pop. Separamos um horário especial para a sua aula experimental, é só escolher por aqui: {link}'
};
// Second and third attempts of the automatic follow-up (the first uses the stage text above).
export const FOLLOWUP_TEXTS = [null,
  'Oi, {nome}! Passando para lembrar que a sua aula experimental na Bike Pop está te esperando 🚲 Leva só uns minutinhos para concluir: {link}',
  'Oi, {nome}! Última chamada para a sua aula experimental na Bike Pop 🚲 É só continuar de onde parou: {link}'];

let ready = new WeakMap();
export function ensureFunnelTables(db) {
  if (!ready.has(db)) ready.set(db, db.batch([
    // What the page reports after the code is confirmed (first and last time of each stage).
    db.prepare("CREATE TABLE IF NOT EXISTS trial_progress(member_id INTEGER NOT NULL,stage TEXT NOT NULL,detail TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(member_id,stage))"),
    db.prepare("CREATE TABLE IF NOT EXISTS trial_contacts(id TEXT PRIMARY KEY,cpf_hash TEXT NOT NULL,stage TEXT NOT NULL,status TEXT NOT NULL,error TEXT,actor TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE INDEX IF NOT EXISTS trial_contacts_cpf ON trial_contacts(cpf_hash,created_at)")
  ]).then(async () => {
    const installed=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_followup_installed_v1'").first();
    if(installed){await ensureFollowupConfig(db);return;}
    await ensureReservationSchema(db);
    await ensurePopBikeTables(db);
    await db.batch([...followupSchema,...bookingSchema()].map(q=>db.prepare(q)));
    if(!await db.prepare("SELECT 1 FROM trial_followup LIMIT 1").first()) await db.prepare(`INSERT OR IGNORE INTO trial_followup(cpf,due,phone)
      SELECT cpf_hash,unixepoch(created_at)+1800,phone FROM trial_leads ORDER BY created_at DESC`).run();
    await reconcileBookings(db);
    if(await db.prepare("SELECT 1 FROM sqlite_master WHERE name='club_pix_orders'").first()) await db.prepare(pixTrigger).run();
    // How it was sent: free text, ChatPro flow or both.
    for (const c of ['mode', 'flow_id']) { try { await db.prepare('ALTER TABLE trial_contacts ADD COLUMN ' + c + ' TEXT').run(); } catch {} }
    await ensureFollowupConfig(db);
    await db.prepare('CREATE TABLE IF NOT EXISTS trial_followup_installed_v1(version INTEGER)').run();
  }).catch(e => { ready.delete(db); throw e; }));
  return ready.get(db);
}

const PROGRESS = new Set(['agenda', 'class', 'bike']);
const pad = n => String(n).padStart(2, '0');
const brDay = iso => { const [, m, d] = String(iso).split('-'); return d + '/' + m; };
// Page → server, with the trial session: the student saw the schedule, chose a class, chose a bike.
export async function recordProgress(db, memberId, b) {
  await ensureFunnelTables(db);
  const stage = String(b?.stage || '');
  if (!PROGRESS.has(stage)) return false;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : '', time = /^\d{2}:\d{2}$/.test(String(b.time || '')) ? String(b.time) : '';
  const bike = Number.isInteger(Number(b.bike)) && Number(b.bike) > 0 && Number(b.bike) < 100 ? Number(b.bike) : 0;
  const detail = stage === 'agenda' ? '' : [date ? brDay(date) : '', time, stage === 'bike' && bike ? 'bike ' + pad(bike) : ''].filter(Boolean).join(' · ');
  await db.prepare("INSERT INTO trial_progress(member_id,stage,detail) VALUES(?,?,?) ON CONFLICT(member_id,stage) DO UPDATE SET detail=excluded.detail,updated_at=CURRENT_TIMESTAMP").bind(memberId, stage, detail.slice(0, 80)).run();
  return true;
}

const rows = async q => (await q.all()).results || [];
// Período do funil: um mês do calendário em horário de Brasília ('2026-12'), o mês atual por padrão, ou os
// antigos 7/30/90 dias e 'all'. Devolve os limites em ms e no formato do D1 (UTC 'YYYY-MM-DD HH:MM:SS').
const sqlTime = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
export const currentMonth = (now = Date.now()) => new Date(now - 3 * 3600000).toISOString().slice(0, 7);
export function funnelPeriod(v, now = Date.now()) {
  v = String(v || '');
  if (v === 'all') return { key: 'all', from: null, to: null, where: () => '' };
  let from, to, key = v;
  if (['7', '30', '90'].includes(v)) { from = now - Number(v) * 86400000; to = null; }
  else {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) key = currentMonth(now);
    const [y, m] = key.split('-').map(Number);
    from = Date.UTC(y, m - 1, 1, 3); to = Date.UTC(y, m, 1, 3);
  }
  const where = col => ' ' + col + ">='" + sqlTime(from) + "'" + (to ? ' AND ' + col + "<'" + sqlTime(to) + "'" : '');
  return { key, from, to, where };
}
const ts = v => Date.parse(String(v || '').replace(' ', 'T') + (String(v || '').includes('Z') ? '' : 'Z'));
const fmtPhone = p => { const d = String(p || ''); return d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : d.length === 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6) : d; };
const PIX_STATUS = { pending: 'aguardando pagamento', expired: 'expirou', cancelled: 'cancelado', rejected: 'recusado', refunded: 'estornado' };

// Every person who started the signup, with the furthest stage reached.
async function people(db, cpfFilter=null) {
  await ensureFunnelTables(db);
  const leads = await rows(db.prepare("SELECT id,cpf_hash,first_name,last_name,phone,verified_at,member_id,created_at FROM trial_leads "+(cpfFilter?"WHERE cpf_hash=? ":"")+"ORDER BY created_at").bind(...(cpfFilter?[cpfFilter]:[])));
  const byCpf = new Map();
  for (const l of leads) {
    const p = byCpf.get(l.cpf_hash) || { cpf: l.cpf_hash, first: l.created_at, leads: [] };
    p.leads.push(l); p.last = l.created_at; byCpf.set(l.cpf_hash, p);
  }
  const memberIds = [...new Set(leads.filter(l => l.verified_at && l.member_id).map(l => Number(l.member_id)))];
  const progress = new Map(), holds = new Map(), orders = new Map();
  if (memberIds.length) {
    const inList = '(' + memberIds.join(',') + ')';
    for (const r of await rows(db.prepare('SELECT member_id,stage,detail,updated_at FROM trial_progress WHERE member_id IN ' + inList)))
      (progress.get(r.member_id) || progress.set(r.member_id, {}).get(r.member_id))[r.stage] = r;
    for (const r of await rows(db.prepare('SELECT member_id,id_configuration,activity_date,bike,state,created_at FROM trial_holds WHERE member_id IN ' + inList + ' ORDER BY created_at')))
      holds.set(r.member_id, r);
    try {
      for (const r of await rows(db.prepare("SELECT member_id,status,amount_cents,created_at,updated_at FROM club_pix_orders WHERE member_id IN " + inList + " AND lower(item_name) LIKE '%experimental%' ORDER BY created_at")))
        (orders.get(r.member_id) || orders.set(r.member_id, []).get(r.member_id)).push(r);
    } catch (e) { if (!/no such table/i.test(String(e.message))) throw e; }
  }
  const contacts = new Map();
  for (const r of await rows(db.prepare("SELECT cpf_hash,stage,status,mode,flow_id,created_at FROM trial_contacts WHERE status='sent' "+(cpfFilter?' AND cpf_hash=? ':'')+"ORDER BY created_at").bind(...(cpfFilter?[cpfFilter]:[]))))
    contacts.set(r.cpf_hash, r);
  const queues=new Map((await rows(db.prepare('SELECT * FROM trial_followup'+(cpfFilter?' WHERE cpf=?':'')).bind(...(cpfFilter?[cpfFilter]:[])))).map(q=>[q.cpf,q]));
  const out = [];
  for (const p of byCpf.values()) {
    const verified = [...p.leads].reverse().find(l => l.verified_at), lead = verified || p.leads[p.leads.length - 1];
    const mid = verified?.member_id ? Number(verified.member_id) : null;
    const pr = (mid && progress.get(mid)) || {}, hold = mid ? holds.get(mid) : null, ords = (mid && orders.get(mid)) || [];
    const paidOrder = ords.find(o => o.status === 'approved'), lastOrder = ords[ords.length - 1];
    const stage = paidOrder ? 'paid' : ords.length ? 'pix' : (pr.bike || hold) ? 'bike' : verified ? 'signed' : 'started';
    let detail = '';
    if (stage === 'started') detail = 'Pediu o código no WhatsApp e não confirmou';
    else if (stage === 'signed') detail = pr.class ? 'Escolheu a aula ' + pr.class.detail + ' e não escolheu a bike' : pr.agenda ? 'Viu os horários e não escolheu a aula' : 'Confirmou o código e não abriu os horários';
    else if (stage === 'bike') detail = hold ? 'Aula ' + brDay(hold.activity_date) + ' · bike ' + pad(hold.bike) : 'Aula ' + (pr.bike?.detail || '');
    else if (stage === 'pix') detail = 'Pix de ' + (Number(lastOrder.amount_cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' · ' + (PIX_STATUS[lastOrder.status] || lastOrder.status) + (hold ? ' · aula ' + brDay(hold.activity_date) + ', bike ' + pad(hold.bike) : '');
    else detail = hold?.state === 'booked' ? 'Pago e bike reservada (' + brDay(hold.activity_date) + ', bike ' + pad(hold.bike) + ')' : 'Pago';
    const lastAt = [p.last, verified?.verified_at, pr.agenda?.updated_at, pr.class?.updated_at, pr.bike?.updated_at, hold?.created_at ? new Date(Number(hold.created_at)).toISOString() : null, lastOrder?.updated_at].filter(Boolean).map(ts).filter(Number.isFinite);
    const c = contacts.get(p.cpf), queue=queues.get(p.cpf);
    const booked=queue?.state==='booked' || hold?.state==='booked' || (cpfFilter && await hasReservation(db,p.cpf,ts(p.first)));
    if(booked && queue?.state!=='booked') await db.prepare("UPDATE trial_followup SET state='booked',token=NULL WHERE cpf=?").bind(p.cpf).run();
    const disposition=booked?'booked':stage==='paid'?'paid':queue?.stage===stage?queue.state:'waiting';
    out.push({
      cpf: p.cpf, id: lead.id, name: (lead.first_name + ' ' + lead.last_name).trim(), firstName: lead.first_name, phone: lead.phone,
      verified: !!verified, stage, detail, booked:!!booked, disposition,
      firstAt: ts(p.first), lastAt: lastAt.length ? Math.max(...lastAt) : ts(p.last),
      contacted: c ? { at: ts(c.created_at), stage: c.stage, mode: c.mode || 'text', flowId: c.flow_id || null } : null
    });
  }
  return out;
}

const ORDER = ['started', 'signed', 'bike', 'pix', 'paid'];
const reached = (p, s) => ORDER.indexOf(p.stage) >= ORDER.indexOf(s);

// Who is in each list of the Disparos tab: per stage, waiting for the 1st, 2nd or 3rd attempt, waiting to
// move to the rescue, or already in the rescue. Masked phone; due is when the automation will act.
const maskPhone=p=>{const d=String(p||'');return d.length>=10?'('+d.slice(0,2)+') •••••-'+d.slice(-4):'';};
async function followupLists(db,all){
  const byCpf=new Map(all.map(p=>[p.cpf,p])),rules=new Map((await rows(db.prepare('SELECT stage,enabled_at FROM trial_rules WHERE enabled=1'))).map(r=>[r.stage,r.enabled_at]));
  const out={};
  for(const q of await rows(db.prepare("SELECT cpf,stage,state,attempt,due FROM trial_followup WHERE state IN ('waiting','rescue') ORDER BY due"))){
    const p=byCpf.get(q.cpf);
    if(!p || p.booked || p.stage==='paid' || p.stage!==q.stage || !LOST_STAGES.includes(q.stage))continue;
    const key=q.state==='rescue'?'rescue':String(Math.min(3,q.attempt));
    const before=rules.has(q.stage) && Math.floor(p.lastAt/1000)<rules.get(q.stage);
    ((out[q.stage]||={})[key]||=[]).push({id:p.id,name:p.name,phone:maskPhone(p.phone),detail:p.detail,lastAt:p.lastAt,due:Number(q.due)*1000,beforeActivation:before,contactedAt:p.contacted?.at||null});
  }
  return out;
}

// Números de um período (mês, dias ou tudo): visitas, base do CPF, etapas, saídas e resgatados.
async function periodNumbers(db, P, all) {
  const from = P.from;
  const inPeriod = t => from == null || (t >= from && (P.to == null || t < P.to));
  const list = all.filter(p => inPeriod(p.firstAt));
  const f = from == null ? '' : ' AND' + P.where('t.created_at');
  let opened = 0, views = 0, morning = 0;
  try {
    const r = await db.prepare("SELECT COUNT(DISTINCT CASE WHEN t.event_type='page_view' THEN t.session_id END) opened,COUNT(CASE WHEN t.event_type='page_view' THEN 1 END) views,COUNT(DISTINCT CASE WHEN t.event_type='period_choice' AND t.step='morning_free' THEN t.session_id END) morning FROM useful_link_tracking_v2 t JOIN useful_link_sessions i ON i.link_slug=t.link_slug AND i.session_id=t.session_id AND i.variant='v3' WHERE t.link_slug='aula-experimental'" + f).first();
    opened = Number(r?.opened) || 0; views = Number(r?.views) || 0; morning = Number(r?.morning) || 0;
  } catch (e) { if (!/no such table/i.test(String(e.message))) throw e; }
  // Base do funil: quem digitou o CPF no período. Cada etapa seguinte conta só quem veio dessa base, então
  // cada número é um pedaço do anterior. Fora da conta: quem voltou só para ver a aula já comprada e
  // cadastros feitos antes do primeiro CPF registrado (antes de o registro do CPF existir).
  let looks = [];
  try { looks = await rows(db.prepare("SELECT cpf_hash,result,created_at,session_id FROM trial_lookups" + (from == null ? '' : ' WHERE' + P.where('created_at')) + " ORDER BY created_at")); }
  catch (e) { if (!/no such table|no such column/i.test(String(e.message))) throw e; }
  const firstLook = new Map(), lastLook = new Map(), sessions = new Map();
  for (const l of looks) { if (!firstLook.has(l.cpf_hash)) firstLook.set(l.cpf_hash, l); lastLook.set(l.cpf_hash, l); if (l.session_id) sessions.set(l.cpf_hash, l.session_id); }
  const byCpf = new Map(all.map(p => [p.cpf, p]));
  const base = [], outside = { returning: 0, before: 0 };
  for (const [h, l] of firstLook) {
    const p = byCpf.get(h);
    if (l.result === 'returning') { outside.returning++; continue; }
    if (p && p.firstAt < ts(l.created_at) - 60000) { outside.before++; continue; }
    base.push({ cpf: h, person: p || null, result: lastLook.get(h).result });
  }
  outside.before += list.filter(p => !firstLook.has(p.cpf)).length;
  const cpf = base.length, inBase = base.filter(b => b.person).map(b => b.person);
  const count = s => inBase.filter(p => reached(p, s)).length;
  // Por que saiu entre o CPF e o cadastro.
  const exitCpf = { student: 0, used: 0, reception: 0, stopped: 0 };
  for (const b of base) if (!b.person) exitCpf[b.result === 'student' ? 'student' : b.result === 'used' ? 'used' : b.result === 'no_phone' ? 'reception' : 'stopped']++;
  const linked = base.filter(b => sessions.has(b.cpf)).length;
  // Resgatados: receberam WhatsApp no período e voltaram à página pelo link da mensagem. Pagaram: chegaram
  // ao pagamento aprovado depois do clique.
  const rescue = { contacted: 0, rescued: 0, paid: 0 };
  try {
    const cf = from == null ? '' : ' AND' + P.where('created_at');
    const cs = await rows(db.prepare("SELECT cpf_hash,MIN(CASE WHEN clicked_at IS NOT NULL THEN clicked_at END) clicked FROM trial_contacts WHERE status='sent'" + cf + " GROUP BY cpf_hash"));
    rescue.contacted = cs.length;
    for (const c of cs) {
      if (!c.clicked) continue;
      rescue.rescued++;
      const p = byCpf.get(c.cpf_hash);
      if (p?.stage === 'paid' && p.lastAt >= ts(c.clicked) - 60000) rescue.paid++;
    }
  } catch (e) { if (!/no such (table|column)/i.test(String(e.message))) throw e; }
  const counts = { opened, views, morning, cpf, started: count('started'), signed: count('signed'), bike: count('bike'), pix: count('pix'), paid: count('paid'), booked: inBase.filter(p => p.booked).length, linked };
  return { list, counts, exits: { cpf: exitCpf }, outside, rescue };
}

// Primeiro mês da página nova; o gráfico mensal começa aqui.
export const FIRST_MONTH = '2026-12';
export function monthsSince(first = FIRST_MONTH, now = Date.now()) {
  const out = [], cur = currentMonth(now);
  let [y, m] = first.split('-').map(Number);
  while (out.length < 36) { const k = y + '-' + String(m).padStart(2, '0'); if (k > cur) break; out.push(k); if (++m === 13) { m = 1; y++; } }
  return out;
}

export async function trialFunnel(db, period = '') {
  const P = funnelPeriod(period), all = await people(db);
  const { list, counts, exits, outside, rescue } = await periodNumbers(db, P, all);
  // Conversões mês a mês para o gráfico (contagens; a tela calcula os percentuais).
  const monthly = [];
  for (const k of monthsSince()) {
    const n = await periodNumbers(db, funnelPeriod(k), all);
    monthly.push({ month: k, opened: n.counts.opened, cpf: n.counts.cpf, paid: n.counts.paid, contacted: n.rescue.contacted, rescued: n.rescue.rescued, rescuedPaid: n.rescue.paid });
  }
  const strip = p => ({ id: p.id, name: p.name, phone: fmtPhone(p.phone), wa: p.phone ? '55' + p.phone : '', verified: p.verified, detail: p.detail, firstAt: p.firstAt, lastAt: p.lastAt, contacted: p.contacted });
  const groups = {};
  for (const s of LOST_STAGES) groups[s] = list.filter(p => p.stage === s && !['rescue','booked','replied'].includes(p.disposition)).sort((a, b) => b.lastAt - a.lastAt).map(strip);
  groups.rescue = list.filter(p => p.disposition === 'rescue' && p.stage !== 'paid').sort((a, b) => b.lastAt - a.lastAt).map(strip);
  return {
    ok: true, period: P.key, days: P.key,
    counts, exits, outside, rescued: rescue, monthly,
    paid: list.filter(p => p.stage === 'paid').sort((a, b) => b.lastAt - a.lastAt).map(strip),
    rules:(await rows(db.prepare('SELECT * FROM trial_rules'))).map(r=>({stage:r.stage,enabled:!!r.enabled,enabledAt:r.enabled_at,steps:ruleSteps(r)})),
    settings:await followupSettings(db),followupTexts:FOLLOWUP_TEXTS,
    queue:await rows(db.prepare("SELECT stage,state,attempt,COUNT(*) n,MIN(due) next FROM trial_followup WHERE state IN ('waiting','sending','rescue','replied') GROUP BY stage,state,attempt")),
    lists:await followupLists(db,all),
    completed:list.filter(p=>p.booked).map(strip),rescue:list.filter(p=>p.disposition==='rescue').map(strip),replied:list.filter(p=>p.disposition==='replied').map(strip),
    groups, labels: STAGE_LABEL, texts: DEFAULT_TEXTS, link: TRIAL_PUBLIC_LINK, maxSend: MAX_SEND, resendHours: RESEND_HOURS
  };
}

// WhatsApp para um grupo de quem parou numa etapa: texto livre, fluxo do ChatPro ou os dois (texto e depois
// o fluxo). Confere de novo a etapa de cada pessoa, não repete para quem recebeu mensagem nas últimas horas
// e registra cada envio.
// deps: { sendText(phone, text, name), sendFlow(phone, flowId, name), now }
export const SEND_MODES = ['text', 'flow', 'both'];
export async function trialFunnelSend(db, deps, b, actor) {
  await ensureFunnelTables(db);
  const stage = String(b?.stage || ''), ids = [...new Set((Array.isArray(b?.ids) ? b.ids : []).map(String))];
  const mode = SEND_MODES.includes(b?.mode) ? b.mode : 'text';
  if (!MANUAL_STAGES.includes(stage)) throw Error('ETAPA_INVALIDA');
  if (b.confirm !== true) throw Error('CONFIRMACAO_OBRIGATORIA');
  if (!ids.length) throw Error('NENHUM_ALUNO_SELECIONADO');
  if (ids.length > MAX_SEND) throw Error('LIMITE_' + MAX_SEND + '_POR_ENVIO');
  const useText = mode !== 'flow', useFlow = mode !== 'text';
  const text = useText ? String(b.text || '').replace(/\r/g, '').trim() : '';
  if (useText && (text.length < 10 || text.length > MAX_TEXT)) throw Error('MENSAGEM_INVALIDA');
  const flow = useFlow ? String(b.flowId || '') : '';
  if (useFlow && (!/^\d{1,15}$/.test(flow) || Number(flow) <= 0)) throw Error('FLUXO_INVALIDO');
  const now = deps.now ? deps.now() : Date.now(), all = await people(db), byId = new Map(all.map(p => [p.id, p]));
  const result = { sent: 0, skipped: 0, failed: 0, partial: 0, notInStage: 0, recent: 0 };
  for (const id of ids) {
    const p = byId.get(id);
    const inStage = stage === 'rescue' ? p?.disposition === 'rescue' : p?.stage === stage && !['booked','rescue','replied'].includes(p.disposition);
    if (!p || !inStage || !p.phone || p.stage === 'paid' || await hasReservation(db,p.cpf,p.firstAt)) { result.notInStage++; result.skipped++; continue; }
    if (p.contacted && now - p.contacted.at < RESEND_HOURS * 3600000) { result.recent++; result.skipped++; continue; }
    let status = 'sent', error = null, textSent = false;
    const ref = newRef();
    try {
      if (useText) { await deps.sendText(p.phone, text.replaceAll('{nome}', p.firstName || '').replaceAll('{link}', trackedLink(ref)), p.name); textSent = true; }
      if (useFlow) await deps.sendFlow(p.phone, Number(flow), p.name);
      result.sent++;
    } catch (e) {
      error = String(e.message || e).slice(0, 80);
      // Text delivered and the flow failed: counts as contacted (no repeat), reported apart.
      if (textSent) { status = 'sent'; error = 'FLUXO_FALHOU: ' + error; result.partial++; }
      else { status = 'failed'; result.failed++; }
    }
    await db.prepare('INSERT INTO trial_contacts(id,cpf_hash,stage,status,error,actor,mode,flow_id,ref) VALUES(?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(), p.cpf, stage, status, error, String(actor || 'admin').slice(0, 80), mode, flow || null, useText ? ref : null).run();
    p.contacted = status === 'sent' ? { at: now, stage, mode, flowId: flow || null } : p.contacted;
  }
  return { ok: true, ...result };
}

// Sends one attempt to one person in the queue: claims the row, checks again that the person is still
// stopped in the same stage, sends the attempt's message (text, ChatPro flow or both), records the
// contact and schedules the next attempt from now. Returns 'sent', 'failed', 'skipped' or 'busy'.
async function deliverAttempt(db,send,cfg,rule,q,p,actor,anyTime){
  const token=crypto.randomUUID();
  const claimed=await db.prepare("UPDATE trial_followup SET state='sending',token=? WHERE cpf=? AND state='waiting' AND stage=? AND attempt=?"+(anyTime?'':' AND due<=unixepoch()')).bind(token,p.cpf,p.stage,q.attempt).run();
  if(!claimed.meta.changes)return 'busy';
  const [fresh]=await people(db,p.cpf);
  if(!fresh || fresh.disposition!=='sending' || fresh.stage!==p.stage || fresh.lastAt!==p.lastAt){
    await db.prepare("UPDATE trial_followup SET state='waiting',token=NULL,due=unixepoch()+60 WHERE token=?").bind(token).run();return 'busy';
  }
  const allowed=async()=>!!await db.prepare("SELECT 1 FROM trial_followup f JOIN trial_rules r ON r.stage=f.stage WHERE token=? AND state='sending' AND r.enabled=1").bind(token).first() && !await hasReservation(db,p.cpf,p.firstAt);
  // Each attempt has its own message (text, ChatPro flow or both).
  const step=ruleSteps(rule)[q.attempt];
  let delivered=false,error=null;const ref=newRef();
  try{
    if(step.mode!=='flow' && await allowed()){await send(p.phone,step.text.replaceAll('{nome}',p.firstName).replaceAll('{link}',trackedLink(ref)),p.name);delivered=true;}
    if(step.mode!=='text' && await allowed()){await send(p.phone,'',p.name,Number(step.flowId));delivered=true;}
  }catch(e){error=String(e.message).slice(0,100);}
  await db.batch([
    db.prepare('INSERT INTO trial_contacts(id,cpf_hash,stage,status,error,actor,mode,flow_id,ref) VALUES(?,?,?,?,?,?,?,?,?)').bind(token,p.cpf,p.stage,delivered?'sent':error?'failed':'skipped',error,String(actor).slice(0,80),step.mode,step.flowId||null,step.mode!=='flow'?ref:null),
    db.prepare("UPDATE trial_followup SET state='waiting',attempt=attempt+?,due=unixepoch()+?,token=NULL WHERE token=?").bind(+delivered,delivered?delayAfter(cfg,q.attempt+1):1800,token)
  ]);
  return delivered?'sent':error?'failed':'skipped';
}

export async function tickTrialFollowup(db,send) {
  await ensureFunnelTables(db);
  const rules=new Map((await rows(db.prepare('SELECT * FROM trial_rules WHERE enabled=1'))).map(r=>[r.stage,r]));
  if(!rules.size)return;
  const cfg=await followupSettings(db),first=cfg.firstMin*60;
  const pending=await rows(db.prepare("SELECT * FROM trial_followup WHERE state='waiting' AND due<=unixepoch() ORDER BY due LIMIT 8"));
  for(const q of pending){
    const [p]=await people(db,q.cpf);
    if(!p || p.booked)continue;
    if(p.stage==='paid'){await db.prepare("UPDATE trial_followup SET state='paid' WHERE cpf=? AND state='waiting'").bind(q.cpf).run();continue;}
    const rule=rules.get(p.stage), last=Math.floor(p.lastAt/1000), now=Math.floor(Date.now()/1000);
    if(q.stage!==p.stage || !rule || last<rule.enabled_at || (q.attempt===0 && last+first>now)){
      await db.prepare(`UPDATE trial_followup SET attempt=CASE WHEN stage=? THEN attempt ELSE 0 END,stage=?,due=? WHERE cpf=? AND state='waiting'`)
        .bind(p.stage,p.stage,Math.max(last+first,now+(!rule||last<rule.enabled_at?3600:1)),p.cpf).run();
      continue;
    }
    // Outside the sending hours: wait for the window (the rescue move needs no window).
    if(q.attempt<3){const at=inWindow(cfg,now);if(at>now){await db.prepare("UPDATE trial_followup SET due=? WHERE cpf=? AND state='waiting'").bind(at,p.cpf).run();continue;}}
    if(q.attempt>=3){
      await db.prepare("UPDATE trial_followup SET state='rescue' WHERE cpf=? AND stage=? AND state='waiting' AND attempt>=3").bind(p.cpf,p.stage).run();continue;
    }
    await deliverAttempt(db,send,cfg,rule,q,p,'automacao:'+(q.attempt+1),false);
  }
}

// "Enviar agora" de uma lista da aba Disparos: manda a tentativa configurada (1ª, 2ª ou 3ª) para quem
// está aguardando essa tentativa naquela etapa, sem esperar o tempo nem o horário de envio. attempt 3
// move quem aguarda o resgate para o grupo Resgate. Mesmas proteções do envio manual: até 50 por vez e
// sem repetir para quem recebeu mensagem nas últimas horas.
export async function trialFollowupSendNow(db,send,b,actor,now=Date.now()){
  await ensureFunnelTables(db);
  const stage=String(b?.stage||''),attempt=Number(b?.attempt);
  if(!LOST_STAGES.includes(stage))throw Error('ETAPA_INVALIDA');
  if(![0,1,2,3].includes(attempt))throw Error('TENTATIVA_INVALIDA');
  if(b.confirm!==true)throw Error('CONFIRMACAO_OBRIGATORIA');
  const rule=await db.prepare('SELECT * FROM trial_rules WHERE stage=? AND enabled=1').bind(stage).first();
  if(!rule)throw Error('DISPARO_DESLIGADO_NESTA_ETAPA');
  const cfg=await followupSettings(db);
  const queue=await rows(db.prepare("SELECT * FROM trial_followup WHERE state='waiting' AND stage=? AND attempt=? ORDER BY due LIMIT ?").bind(stage,attempt,MAX_SEND));
  const result={sent:0,moved:0,skipped:0,failed:0,recent:0,notInStage:0,limit:MAX_SEND};
  for(const q of queue){
    const [p]=await people(db,q.cpf);
    if(!p || p.booked || p.stage!==stage || !p.phone || await hasReservation(db,p.cpf,p.firstAt)){result.notInStage++;result.skipped++;continue;}
    if(attempt===3){
      const r=await db.prepare("UPDATE trial_followup SET state='rescue' WHERE cpf=? AND stage=? AND state='waiting' AND attempt=3").bind(p.cpf,stage).run();
      if(r.meta.changes)result.moved++;else result.skipped++;
      continue;
    }
    if(p.contacted && now-p.contacted.at<RESEND_HOURS*3600000){result.recent++;result.skipped++;continue;}
    const r=await deliverAttempt(db,send,cfg,rule,q,p,'agora:'+(attempt+1)+':'+String(actor||'admin'),true);
    if(r==='sent')result.sent++;else if(r==='failed')result.failed++;else result.skipped++;
  }
  return {ok:true,...result};
}
