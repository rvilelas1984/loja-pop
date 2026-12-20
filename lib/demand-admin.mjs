// Agenda sob Demanda: admin (PR 2).
// Criar, confirmar e cancelar aulas; lista de interessados; "Lançar na EVO" (vincular a aula da grade,
// vender a pré-reserva Wellhub/TotalPass e reservar a bike); presença; taxa de falta via serviço da EVO.
// Custo de D1: leituras por índice e limitadas às aulas da janela da tela. Nenhuma varredura automática.
import { automationSettings, saveAutomation, saveAutomationFlow, VARS } from './demand-whatsapp.mjs';
import { buttonsConfig, saveButtons, lastReply, ensureDemandReplyColumns } from './demand-reply.mjs';
import { createDemandClass, editDemandClass, ensureDemandTables, startsAtMs, endTime, DEMAND_UNITS, BIKES_IN_ROOM } from './demand-classes.mjs';

const SETTING_KEYS = ['svc_wellhub', 'svc_totalpass', 'svc_fee'];
const AUTO_PAY = { wellhub: 'svc_wellhub', totalpass: 'svc_totalpass' };
const LAUNCH_BATCH = 4;
// Forma de pagamento enviada à EVO nas vendas (a mesma das vendas de crédito do Bike Pop).
export const EVO_SALE_PAYMENT = 13;

let ensured = false;
export async function ensureDemandAdminTables(db) {
  await ensureDemandTables(db);
  if (ensured) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS demand_settings(
    unit TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, label TEXT, updated_by TEXT, updated_at INTEGER NOT NULL,
    PRIMARY KEY(unit,key))`).run();
  const cols = new Set(((await db.prepare("SELECT name FROM pragma_table_info('demand_interests')").all()).results || []).map(r => r.name));
  for (const [c, t] of [['evo_sale_id', 'INTEGER'], ['evo_error', 'TEXT'], ['attendance_by', 'TEXT'], ['fee_sale_id', 'INTEGER'], ['fee_error', 'TEXT'], ['fee_by', 'TEXT']])
    if (!cols.has(c)) { try { await db.prepare(`ALTER TABLE demand_interests ADD COLUMN ${c} ${t}`).run(); } catch {} }
  ensured = true;
}
export function resetDemandAdminForTests() { ensured = false; }

function fail(error, status = 400, extra) { const e = new Error(error); e.status = status; e.extra = extra; throw e; }
const spDay = (ms, plus = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms + plus * 864e5));
const hhmm = t => { const m = String(t || '').match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, '0') + ':' + m[2] : ''; };
// A EVO devolve o motivo em formatos diferentes: lista "mensagens"/"messages"/"errors", objeto de validação ou texto.
const evoMessage = d => {
  const list = d?.mensagens || d?.messages || d?.errors;
  let first = Array.isArray(list) ? list[0] : (list && typeof list === 'object' ? Object.values(list).flat()[0] : null);
  if (first && typeof first === 'object') first = first.mensagem || first.message || first.description || '';
  const err = typeof d?.error === 'string' ? d.error : d?.error?.message;
  return String(first || err || d?.message || d?.title || d?.raw || (typeof d === 'string' ? d : '')).slice(0, 200);
};
const memberName = r => [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || 'Aluno #' + r.member_id;
const evoIdOf = (unit, r) => { const v = unit === 'gym' ? r.gym_client_id : r.evo_member_id; const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };

async function loadClass(db, id) {
  const c = await db.prepare('SELECT * FROM demand_classes WHERE id=?').bind(Number(id) || 0).first();
  if (!c) fail('AULA_NAO_ENCONTRADA', 404);
  return c;
}
function classView(c, now) {
  const starts = startsAtMs(c.class_date, c.start_time);
  return { id: c.id, unit: c.unit, name: c.name, teacher: c.teacher || '', date: c.class_date, time: c.start_time, end: endTime(c), duration: c.duration_min,
    goal: c.goal, capacity: c.capacity, interested: c.interested, deadlineAt: c.deadline_at, deadlineHours: c.deadline_hours, feeCents: c.fee_cents, onMiss: c.on_miss,
    status: c.status, started: now >= starts, deadlinePassed: now >= c.deadline_at, evoRef: c.evo_activity_ref ? JSON.parse(c.evo_activity_ref) : null };
}

export async function demandSettings(db, unit) {
  const rows = (await db.prepare('SELECT key,value,label FROM demand_settings WHERE unit=?').bind(unit).all()).results || [];
  const out = {};
  for (const r of rows) out[r.key] = { id: Number(r.value), name: r.label || '' };
  return out;
}
// Sugestão inicial pelos nomes do catálogo já sincronizado (sem chamar a EVO).
async function suggestServices(db, unit) {
  const rows = (await db.prepare("SELECT evo_service_id id,service_name name,price FROM evo_service_catalog WHERE unit=? AND is_active=1 AND (service_name LIKE '%reserva%' OR service_name LIKE '%falta%' OR service_name LIKE '%demanda%') ORDER BY lower(service_name) LIMIT 40").bind(unit).all().catch(() => ({ results: [] }))).results || [];
  const pick = re => rows.find(r => re.test(r.name) && !/massagem/i.test(r.name));
  const s = {};
  const w = pick(/pr[eé].?reserva.*(wellhub|gympass)/i), t = pick(/pr[eé].?reserva.*totalpass/i), f = pick(/falta.*demanda|demanda.*falta/i);
  if (w) s.svc_wellhub = { id: Number(w.id), name: w.name, suggested: true };
  if (t) s.svc_totalpass = { id: Number(t.id), name: t.name, suggested: true };
  if (f) s.svc_fee = { id: Number(f.id), name: f.name, suggested: true };
  return s;
}
async function effectiveSettings(db, unit) { return { ...(await suggestServices(db, unit)), ...(await demandSettings(db, unit)) }; }

// Uma venda na EVO. Nunca reenvia uma venda de resultado incerto: confere pelo sessionId.
export async function sellAtEvo(evo, { idService, value, idMember, sessionId }) {
  const payload = { idService: Number(idService), serviceValue: Number(value || 0), memberData: { idMember: Number(idMember) }, payment: EVO_SALE_PAYMENT, totalInstallments: 1, sessionId };
  let r;
  try { r = await evo('/api/v2/sales', 'POST', { body: payload }); }
  catch { return await findSale(evo, sessionId); }
  const idSale = Number(r?.data?.idVenda);
  if (r?.ok && Number.isSafeInteger(idSale) && idSale > 0) return { state: 'sold', idSale };
  if (!r || r.status >= 500) return await findSale(evo, sessionId);
  return { state: 'failed', error: evoMessage(r.data) || 'HTTP_' + r.status };
}
async function findSale(evo, sessionId) {
  try {
    const l = await evo('/api/v1/sales/by-session-id?sessionId=' + encodeURIComponent(sessionId), 'GET');
    const found = typeof l?.data === 'number' ? l.data : Number(l?.data?.idVenda);
    if (l?.ok && Number.isSafeInteger(found) && found > 0) return { state: 'sold', idSale: found };
  } catch {}
  return { state: 'uncertain', error: 'SEM_RESPOSTA_DA_EVO' };
}

async function detail(evo, ref) {
  const r = await evo('/api/v1/activities/schedule/detail?' + new URLSearchParams({ idConfiguration: String(ref.idConfiguration), activityDate: ref.date }), 'GET');
  if (!r?.ok) fail('EVO_INDISPONIVEL', 502, { detail: evoMessage(r?.data) });
  const d = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!d || Number(d.idConfiguration) !== Number(ref.idConfiguration)) fail('AULA_NAO_ENCONTRADA_NA_EVO', 404);
  return d;
}
const enrolledOf = d => (d.enrollments || []).filter(e => !e.removed);

// "Atualizar grade": busca as aulas da EVO no dia e liga sozinha quando só uma bate o horário.
async function evoSchedule(db, evo, c) {
  const r = await evo('/api/v1/activities/schedule?' + new URLSearchParams({ date: c.class_date, showFullWeek: 'false', take: '100' }), 'GET');
  if (!r?.ok) fail('EVO_INDISPONIVEL', 502, { detail: evoMessage(r?.data) });
  const isBike = a => /bike/i.test(String(a?.area || '') + ' ' + String(a?.name || ''));
  const list = (Array.isArray(r.data) ? r.data : []).filter(a => a?.idConfiguration && (c.unit === 'bike' ? isBike(a) : !isBike(a)))
    .map(a => ({ idConfiguration: Number(a.idConfiguration), date: c.class_date, name: String(a.name || ''), time: hhmm(a.startTime), end: hhmm(a.endTime), instructor: String(a.instructor || ''), capacity: Number(a.capacity || 0) }))
    .sort((a, b) => a.time.localeCompare(b.time));
  const same = list.filter(a => a.time === c.start_time);
  let linked = null;
  if (same.length === 1) { linked = same[0]; await saveLink(db, c, linked); }
  return { candidates: list, linked };
}
async function saveLink(db, c, a) {
  const ref = { idConfiguration: Number(a.idConfiguration), date: c.class_date, name: String(a.name || '').slice(0, 80), time: hhmm(a.time), instructor: String(a.instructor || '').slice(0, 60) };
  // Sem professor na criação: passa a usar o instrutor da aula da grade (tela do aluno e lembretes).
  await db.prepare("UPDATE demand_classes SET evo_activity_ref=?,teacher=CASE WHEN COALESCE(teacher,'')='' AND ?<>'' THEN ? ELSE teacher END,updated_at=? WHERE id=?")
    .bind(JSON.stringify(ref), ref.instructor, ref.instructor, Date.now(), c.id).run();
  return ref;
}

// "Adicionar Wellhub e TotalPass": vende a pré-reserva gratuita e reserva a bike escolhida, em lotes.
async function evoLaunch(db, evo, c, settings, now) {
  if (c.status !== 'confirmed') fail('AULA_NAO_CONFIRMADA', 409);
  const ref = c.evo_activity_ref ? JSON.parse(c.evo_activity_ref) : null;
  if (!ref) fail('ATUALIZE_A_GRADE_PRIMEIRO', 409);
  for (const k of Object.values(AUTO_PAY)) if (!settings[k]?.id) fail('CONFIGURE_OS_SERVICOS_DE_PRE_RESERVA', 409);
  const rows = (await db.prepare(`SELECT i.*,m.evo_member_id,m.gym_client_id,m.first_name,m.last_name FROM demand_interests i JOIN members m ON m.id=i.member_id
    WHERE i.class_id=? AND i.status='active' AND i.pay_method IN ('wellhub','totalpass') AND COALESCE(i.evo_state,'') NOT IN ('booked','manual','uncertain')
    ORDER BY i.id LIMIT ?`).bind(c.id, LAUNCH_BATCH + 1).all()).results || [];
  const batch = rows.slice(0, LAUNCH_BATCH);
  const results = [];
  if (!batch.length) return { results, remaining: false };
  const d = await detail(evo, ref);
  const inEvo = new Map(enrolledOf(d).map(e => [String(e.idMember), Number(e.slotNumber) || null]));
  const set = (id, state, extra = {}) => db.prepare('UPDATE demand_interests SET evo_state=?,evo_error=?,evo_sale_id=COALESCE(?,evo_sale_id),updated_at=? WHERE id=?')
    .bind(state, extra.error ?? null, extra.idSale ?? null, now, id).run();
  for (const p of batch) {
    const name = memberName(p), idMember = evoIdOf(c.unit, p);
    if (!idMember) { await set(p.id, 'failed', { error: 'ALUNO_SEM_CADASTRO_NA_EVO' }); results.push({ id: p.id, name, state: 'failed', error: 'ALUNO_SEM_CADASTRO_NA_EVO' }); continue; }
    if (inEvo.has(String(idMember))) { await set(p.id, 'booked'); results.push({ id: p.id, name, state: 'booked', already: true }); continue; }
    // Venda: só se ainda não houver uma desta reserva.
    if (!p.evo_sale_id) {
      const claim = await db.prepare("UPDATE demand_interests SET evo_state='selling',updated_at=? WHERE id=? AND COALESCE(evo_state,'') IN ('','failed') AND evo_sale_id IS NULL").bind(now, p.id).run();
      if (!(Number(claim.meta?.changes) > 0)) { results.push({ id: p.id, name, state: 'busy' }); continue; }
      const s = await sellAtEvo(evo, { idService: settings[AUTO_PAY[p.pay_method]].id, value: 0, idMember, sessionId: 'clubpop-demand-' + p.id });
      if (s.state !== 'sold') { await set(p.id, s.state, { error: s.error }); results.push({ id: p.id, name, state: s.state, error: s.error }); continue; }
      await set(p.id, 'sold', { idSale: s.idSale });
    }
    const q = { idConfiguration: String(ref.idConfiguration), activityDate: ref.date, ...(c.unit === 'bike' && p.bike ? { slotNumber: String(p.bike) } : {}), idMember: String(idMember) };
    let r, ambiguous = false;
    try { r = await evo('/api/v1/activities/schedule/enroll?' + new URLSearchParams(q), 'POST'); } catch { ambiguous = true; }
    let ok = !ambiguous && r?.ok;
    if (ambiguous || r?.status >= 500) { try { ok = enrolledOf(await detail(evo, ref)).some(e => String(e.idMember) === String(idMember)); } catch {} }
    if (ok) { await set(p.id, 'booked'); results.push({ id: p.id, name, state: 'booked' }); }
    else { const error = ambiguous ? 'EVO_SEM_CONFIRMACAO' : (evoMessage(r?.data) || 'HTTP_' + r?.status); await set(p.id, 'failed', { error }); results.push({ id: p.id, name, state: 'failed', error }); }
  }
  return { results, remaining: rows.length > LAUNCH_BATCH };
}

async function chargeFee(db, evo, c, p, settings, actor, now) {
  if (p.attendance !== 'absent') fail('MARQUE_A_FALTA_PRIMEIRO', 409);
  if (!settings.svc_fee?.id || settings.svc_fee.suggested) fail('CONFIGURE_O_SERVICO_DA_TAXA', 409);
  if (['sold', 'waived', 'uncertain', 'selling'].includes(p.fee_state)) fail('TAXA_JA_TRATADA', 409);
  const m = await db.prepare('SELECT evo_member_id,gym_client_id FROM members WHERE id=?').bind(p.member_id).first();
  const idMember = m && evoIdOf(c.unit, m);
  if (!idMember) fail('ALUNO_SEM_CADASTRO_NA_EVO', 409);
  const claim = await db.prepare("UPDATE demand_interests SET fee_state='selling',fee_by=?,updated_at=? WHERE id=? AND COALESCE(fee_state,'') IN ('','failed')").bind(actor, now, p.id).run();
  if (!(Number(claim.meta?.changes) > 0)) fail('TAXA_JA_TRATADA', 409);
  const s = await sellAtEvo(evo, { idService: settings.svc_fee.id, value: Number(p.fee_cents) / 100, idMember, sessionId: 'clubpop-demand-fee-' + p.id });
  await db.prepare('UPDATE demand_interests SET fee_state=?,fee_sale_id=?,fee_error=?,updated_at=? WHERE id=?').bind(s.state, s.idSale ?? null, s.error ?? null, now, p.id).run();
  return s;
}

async function interestRow(db, id) {
  const p = await db.prepare('SELECT * FROM demand_interests WHERE id=?').bind(Number(id) || 0).first();
  if (!p) fail('RESERVA_NAO_ENCONTRADA', 404);
  return p;
}
const personView = p => ({ id: p.id, name: memberName(p), payMethod: p.pay_method, bike: p.bike, status: p.status, acceptedAt: p.accepted_at, withdrawnAt: p.withdrawn_at,
  waReply: p.wa_reply || null, waReplyAt: p.wa_reply_at || null, waAsked: !!p.reply_code, waSent: p.wa_sent || null, evoState: p.evo_state || null, evoError: p.evo_error || null, attendance: p.attendance || null, feeState: p.fee_state || null, feeError: p.fee_error || null, feeCents: p.fee_cents });

// deps: { evo(unit, ref) → função de chamada à EVO, now }. actor: { name, units }.
const spDate = ms => new Date(ms - 3 * 36e5).toISOString().slice(0, 10);
export async function teacherNames(db, unit, now = Date.now()) {
  try {
    const r = await db.prepare("SELECT DISTINCT TRIM(instructor_name) name FROM evo_attendance_sessions WHERE unit=? AND activity_date>=? AND TRIM(COALESCE(instructor_name,''))<>'' ORDER BY 1")
      .bind(unit, spDate(now - 90 * 864e5)).all();
    return (r.results || []).map(x => x.name);
  } catch { return []; }
}
export async function demandAdminRoute(request, db, url, actor, json, deps = {}) {
  const now = deps.now ?? Date.now();
  const by = String(actor?.name || 'admin').slice(0, 80);
  const units = Array.isArray(actor?.units) && actor.units.length ? actor.units.filter(u => DEMAND_UNITS.includes(u)) : DEMAND_UNITS;
  const allowed = u => units.includes(u);
  try {
    await ensureDemandAdminTables(db);
    await ensureDemandReplyColumns(db);
    if (request.method === 'GET') {
      // Professores para o cadastro: os nomes que aparecem na grade da EVO (últimos 90 dias), por unidade.
      // Só carrega quando a tela de nova aula abre (lê a faixa de datas pelo índice unit,activity_date).
      if (url.searchParams.get('teachers')) {
        const teachers = {};
        for (const u of units) teachers[u] = await teacherNames(db, u, now);
        return json({ ok: true, teachers });
      }
      const classId = Number(url.searchParams.get('class_id') || 0);
      if (classId) {
        const c = await loadClass(db, classId);
        if (!allowed(c.unit)) fail('SEM_PERMISSAO', 403);
        const people = (await db.prepare(`SELECT i.*,m.first_name,m.last_name,(SELECT n.state FROM demand_notifications n WHERE n.class_id=i.class_id AND n.interest_id=i.id AND n.kind='lastcall') wa_sent FROM demand_interests i JOIN members m ON m.id=i.member_id WHERE i.class_id=? ORDER BY i.status='active' DESC,i.bike,i.id LIMIT 300`).bind(c.id).all()).results || [];
        return json({ ok: true, class: classView(c, now), people: people.map(personView) });
      }
      // Janela da tela: 14 dias para trás (presença e taxas) até 60 dias à frente.
      const from = spDay(now, -14), to = spDay(now, 60);
      const rows = (await db.prepare(`SELECT * FROM demand_classes WHERE class_date BETWEEN ? AND ? AND unit IN (${units.map(() => '?').join(',')}) ORDER BY class_date,start_time LIMIT 150`).bind(from, to, ...units).all()).results || [];
      const ids = rows.map(c => c.id);
      const agg = ids.length ? ((await db.prepare(`SELECT class_id,pay_method,COALESCE(evo_state,'') evo,COALESCE(attendance,'') att,COALESCE(fee_state,'') fee,COUNT(*) n FROM demand_interests WHERE status='active' AND class_id IN (${ids.map(() => '?').join(',')}) GROUP BY 1,2,3,4,5`).bind(...ids).all()).results || []) : [];
      // Confirmação pelo WhatsApp (botões): quantos receberam, confirmaram e desistiram, por aula.
      const wa = ids.length ? ((await db.prepare(`SELECT class_id,SUM(reply_code IS NOT NULL) asked,SUM(wa_reply='vou' AND status='active') yes,SUM(wa_reply='nao_vou') no FROM demand_interests WHERE class_id IN (${ids.map(() => '?').join(',')}) GROUP BY class_id`).bind(...ids).all()).results || []) : [];
      const fees = ids.length ? ((await db.prepare(`SELECT i.*,m.first_name,m.last_name FROM demand_interests i JOIN members m ON m.id=i.member_id WHERE i.status='active' AND i.attendance='absent' AND i.class_id IN (${ids.map(() => '?').join(',')}) ORDER BY i.class_id DESC,i.id LIMIT 200`).bind(...ids).all()).results || []) : [];
      const settings = {};
      for (const u of units) settings[u] = await effectiveSettings(db, u);
      return json({ ok: true, units, classes: rows.map(c => ({ ...classView(c, now), stats: agg.filter(a => a.class_id === c.id).map(a => ({ pay: a.pay_method, evo: a.evo, att: a.att, fee: a.fee, n: a.n })),
        wa: (w => ({ asked: Number(w?.asked || 0), yes: Number(w?.yes || 0), no: Number(w?.no || 0) }))(wa.find(w => w.class_id === c.id)) })),
        fees: fees.map(p => ({ ...personView(p), classId: p.class_id })), settings, whatsapp: { ...(await automationSettings(db)), vars: VARS, canEdit: actor?.role === 'admin', buttons: await buttonsConfig(db), lastReply: actor?.role === 'admin' ? await lastReply(db) : null } });
    }
    if (request.method !== 'POST') fail('METODO_INVALIDO', 405);
    let b; try { b = await request.json(); } catch { fail('JSON_INVALIDO'); }
    const action = String(b?.action || '');
    if (action === 'create') {
      if (!allowed(String(b.unit || ''))) fail('SEM_PERMISSAO', 403);
      const teacher = String(b.teacher || '').trim();
      if (teacher && !(await teacherNames(db, String(b.unit), now)).includes(teacher)) fail('PROFESSOR_INVALIDO', 400);
      const id = await createDemandClass(db, { ...b, createdBy: by }, now);
      return json({ ok: true, id, class: classView(await loadClass(db, id), now) });
    }
    if (action === 'edit') {
      const c = await loadClass(db, b.class_id);
      if (!allowed(c.unit)) fail('SEM_PERMISSAO', 403);
      const teacher = b.teacher == null ? null : String(b.teacher).trim();
      if (teacher && teacher !== (c.teacher || '') && !(await teacherNames(db, c.unit, now)).includes(teacher)) fail('PROFESSOR_INVALIDO', 400);
      const r = await editDemandClass(db, c.id, { name: b.name, teacher: b.teacher, goal: b.goal, deadlineAt: b.deadlineAt, date: b.date, time: b.time, duration: b.duration }, now);
      return json({ ok: true, changed: r.changed, class: classView(await loadClass(db, c.id), now) });
    }
    if (action === 'automation') {
      if (actor?.role !== 'admin') fail('SO_ADMIN_ALTERA_AUTOMACOES', 403);
      return json({ ok: true, whatsapp: { ...(await saveAutomation(db, { key: String(b.key || ''), enabled: b.enabled === true, template: b.template }, by, now)), vars: VARS, canEdit: true, buttons: await buttonsConfig(db) } });
    }
    if (action === 'automation_flow') {
      if (actor?.role !== 'admin') fail('SO_ADMIN_ALTERA_AUTOMACOES', 403);
      return json({ ok: true, whatsapp: { ...(await saveAutomationFlow(db, { key: String(b.key || ''), flow: b.flow, flowName: b.flowName }, by, now)), vars: VARS, canEdit: true, buttons: await buttonsConfig(db) } });
    }
    if (action === 'buttons') {
      if (actor?.role !== 'admin') fail('SO_ADMIN_ALTERA_AUTOMACOES', 403);
      return json({ ok: true, buttons: await saveButtons(db, { enabled: b.enabled === true, flow: b.flow, flowName: b.flowName, field: b.field, fieldName: b.fieldName }, by, now) });
    }
    if (action === 'chatpro_options') {
      if (actor?.role !== 'admin') fail('SO_ADMIN_ALTERA_AUTOMACOES', 403);
      if (!deps.chatproOptions) fail('WHATSAPP_NAO_CONFIGURADO', 409);
      let o; try { o = await deps.chatproOptions(); } catch (e) { fail(e.message === 'WHATSAPP_NAO_CONFIGURADO' ? e.message : 'CHATPRO_INDISPONIVEL', e.message === 'WHATSAPP_NAO_CONFIGURADO' ? 409 : 502); }
      return json({ ok: true, ...o, lastReply: await lastReply(db) });
    }
    if (action === 'settings') {
      const unit = String(b.unit || '');
      if (!allowed(unit)) fail('SEM_PERMISSAO', 403);
      const key = String(b.key || ''), id = String(b.serviceId || '');
      if (!SETTING_KEYS.includes(key)) fail('CONFIGURACAO_INVALIDA');
      if (!/^\d{1,12}$/.test(id)) fail('SERVICO_INVALIDO');
      const svc = await db.prepare('SELECT service_name name FROM evo_service_catalog WHERE unit=? AND evo_service_id=? AND is_active=1').bind(unit, id).first();
      if (!svc) fail('SERVICO_NAO_ENCONTRADO_ATUALIZE_OS_SERVICOS', 404);
      await db.prepare('INSERT INTO demand_settings(unit,key,value,label,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(unit,key) DO UPDATE SET value=excluded.value,label=excluded.label,updated_by=excluded.updated_by,updated_at=excluded.updated_at')
        .bind(unit, key, id, svc.name, by, now).run();
      return json({ ok: true, settings: await effectiveSettings(db, unit) });
    }
    // Ações sobre uma aula.
    if (['confirm', 'cancel', 'evo_schedule', 'evo_link', 'evo_launch', 'ask_confirm'].includes(action)) {
      const c = await loadClass(db, b.class_id);
      if (!allowed(c.unit)) fail('SEM_PERMISSAO', 403);
      // Pedir confirmação agora: manda o lembrete com os botões a quem ainda não recebeu (só antes do prazo).
      if (action === 'ask_confirm') {
        if (c.status !== 'open' || !(now < c.deadline_at)) fail('SO_ANTES_DO_PRAZO', 409);
        if (!(await buttonsConfig(db)).enabled) fail('BOTOES_DESLIGADOS', 409);
        const ws = await automationSettings(db);
        if (!ws.engine || !ws.automations.find(a => a.key === 'lastcall')?.enabled) fail('LEMBRETE_DESLIGADO', 409);
        if (!deps.onAskConfirm) fail('WHATSAPP_NAO_CONFIGURADO', 409);
        const pending = Number((await db.prepare("SELECT COUNT(*) n FROM demand_interests i WHERE i.class_id=? AND i.status='active' AND NOT EXISTS(SELECT 1 FROM demand_notifications n WHERE n.class_id=i.class_id AND n.interest_id=i.id AND n.kind='lastcall')").bind(c.id).first())?.n || 0);
        if (!pending) fail('TODOS_JA_RECEBERAM', 409);
        try { await deps.onAskConfirm(c.id); } catch {}
        return json({ ok: true, sending: pending });
      }
      if (action === 'confirm') {
        const r = await db.prepare("UPDATE demand_classes SET status='confirmed',confirmed_at=?,updated_at=? WHERE id=? AND status='open' AND interested>0").bind(now, now, c.id).run();
        if (!(Number(r.meta?.changes) > 0)) fail(c.status === 'open' ? 'SEM_INTERESSADOS' : 'AULA_NAO_ESTA_ABERTA', 409);
        if (deps.onConfirmed) { try { await deps.onConfirmed(c.id); } catch {} }
        return json({ ok: true, class: classView(await loadClass(db, c.id), now) });
      }
      if (action === 'cancel') {
        if (!['open', 'confirmed'].includes(c.status)) fail('AULA_JA_ENCERRADA', 409);
        const booked = Number((await db.prepare("SELECT COUNT(*) n FROM demand_interests WHERE class_id=? AND status='active' AND evo_state IN ('booked','manual')").bind(c.id).first())?.n || 0);
        await db.batch([
          db.prepare("UPDATE demand_classes SET status='cancelled',cancelled_at=?,updated_at=? WHERE id=?").bind(now, now, c.id),
          db.prepare("UPDATE demand_interests SET status='cancelled',updated_at=? WHERE class_id=? AND status='active'").bind(now, c.id)
        ]);
        if (deps.onCancelled) { try { await deps.onCancelled(c.id); } catch {} }
        return json({ ok: true, class: classView(await loadClass(db, c.id), now), bookedInEvo: booked });
      }
      if (c.status !== 'confirmed') fail('AULA_NAO_CONFIRMADA', 409);
      if (!deps.evo) fail('EVO_INDISPONIVEL', 502);
      const evo = deps.evo(c.unit, 'demand:' + c.id);
      if (action === 'evo_schedule') return json({ ok: true, ...(await evoSchedule(db, evo, c)) });
      if (action === 'evo_link') {
        const a = b.activity || {};
        if (!(Number.isSafeInteger(Number(a.idConfiguration)) && Number(a.idConfiguration) > 0)) fail('AULA_EVO_INVALIDA');
        return json({ ok: true, linked: await saveLink(db, c, a) });
      }
      const out = await evoLaunch(db, evo, c, await effectiveSettings(db, c.unit), now);
      return json({ ok: true, ...out });
    }
    // Ações sobre uma reserva.
    if (['evo_manual', 'evo_reset', 'attendance', 'fee', 'fee_waive'].includes(action)) {
      const p = await interestRow(db, b.interest_id), c = await loadClass(db, p.class_id);
      if (!allowed(c.unit)) fail('SEM_PERMISSAO', 403);
      if (p.status !== 'active') fail('RESERVA_INATIVA', 409);
      if (action === 'evo_manual') {
        const done = b.done === true;
        if (done && p.evo_state === 'booked') fail('JA_LANCADO_NA_EVO', 409);
        await db.prepare('UPDATE demand_interests SET evo_state=?,evo_error=NULL,updated_at=? WHERE id=?').bind(done ? 'manual' : null, now, p.id).run();
        return json({ ok: true, evoState: done ? 'manual' : null });
      }
      if (action === 'evo_reset') {
        // Depois de conferir na EVO uma venda incerta: libera nova tentativa (a venda é procurada pelo mesmo código antes de repetir).
        if (p.evo_state !== 'uncertain') fail('NADA_A_LIBERAR', 409);
        await db.prepare("UPDATE demand_interests SET evo_state='failed',updated_at=? WHERE id=? AND evo_state='uncertain'").bind(now, p.id).run();
        return json({ ok: true });
      }
      if (action === 'attendance') {
        const v = b.value === null ? null : String(b.value || '');
        if (v !== null && !['present', 'absent'].includes(v)) fail('PRESENCA_INVALIDA');
        if (c.status !== 'confirmed') fail('AULA_NAO_CONFIRMADA', 409);
        if (now < startsAtMs(c.class_date, c.start_time)) fail('AULA_AINDA_NAO_COMECOU', 409);
        if (['sold', 'selling', 'uncertain'].includes(p.fee_state)) fail('TAXA_JA_LANCADA', 409);
        await db.prepare('UPDATE demand_interests SET attendance=?,attendance_by=?,updated_at=? WHERE id=?').bind(v, by, now, p.id).run();
        return json({ ok: true });
      }
      if (action === 'fee_waive') {
        if (p.attendance !== 'absent') fail('MARQUE_A_FALTA_PRIMEIRO', 409);
        const r = await db.prepare("UPDATE demand_interests SET fee_state='waived',fee_by=?,updated_at=? WHERE id=? AND COALESCE(fee_state,'') IN ('','failed')").bind(by, now, p.id).run();
        if (!(Number(r.meta?.changes) > 0)) fail('TAXA_JA_TRATADA', 409);
        return json({ ok: true });
      }
      if (!deps.evo) fail('EVO_INDISPONIVEL', 502);
      const s = await chargeFee(db, deps.evo(c.unit, 'demand-fee:' + p.id), c, p, await effectiveSettings(db, c.unit), by, now);
      if (s.state === 'sold' && deps.onFee) { try { await deps.onFee(c.id, p.id); } catch {} }
      return json({ ok: true, fee: s });
    }
    fail('ACAO_INVALIDA');
  } catch (e) {
    if (e.status) return json({ ok: false, error: e.message, ...(e.extra || {}) }, e.status);
    throw e;
  }
}
