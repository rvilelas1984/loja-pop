// Agenda sob Demanda: motor de WhatsApp (PR 3).
// Reage a eventos (meta batida, cancelamento, taxa lançada, quase lá) e faz uma checagem de hora em hora
// só nas aulas perto do prazo ou do início, pelo índice (status,deadline_at). Nunca varre alunos.
// Cada envio é registrado em demand_notifications (único por aluno e tipo), então nada sai duas vezes.
import { ensureDemandTables, startsAtMs, endTime } from './demand-classes.mjs';

export const AUTOMATIONS = [
  { key: 'confirm', on: true, title: 'Turma fechou: confirmar reservas', when: 'Na hora em que a aula é confirmada', desc: 'Avisa todos os interessados que a reserva está confirmada.',
    tpl: '🎉 Oi, {nome}! A aula sob demanda *{aula}* vai acontecer!\n\nData: 👉 {dia}\n\nHora: ⏰ {hora}\n\nProfessor: {professor}\n\nBike: 🚲 {bike}\n\n✅ Sua reserva está confirmada.\n\nLembrete: depois de confirmada não dá para desistir e, se faltar, será cobrada a taxa de aula avulsa de {taxa}. 💜' },
  { key: 'miss', on: true, title: 'Não bateu a meta: cancelar e avisar', when: 'No prazo de decisão da aula', desc: 'Cancela a aula (quando a regra da aula é cancelar) e avisa que nada foi cobrado.',
    tpl: 'Oi, {nome}. A aula sob demanda *{aula}* não atingiu o mínimo de alunos e não vai acontecer.\n\nData: 👉 {dia}\n\nHora: ⏰ {hora}\n\nNada foi cobrado. Fique de olho na Agenda sob Demanda para as próximas! 💜' },
  { key: 'lastcall', on: true, title: 'Dia do prazo: lembrete de interesse', when: 'No dia do prazo, às 8h (às 20h da véspera se o prazo for antes das 10h)', desc: 'Lembra que o aluno está na lista e que pode retirar o interesse no Club Pop até o prazo.',
    tpl: '👋 Oi, {nome}! Você está na lista da aula sob demanda *{aula}*.\n\nData: 👉 {dia}\n\nHora: ⏰ {hora}\n\nBike: 🚲 {bike}\n\nA turma fecha {quando} às {prazo}.\n\nMudou de ideia? Retire seu interesse até lá, sem custo. 💜' },
  { key: 'remind', on: true, title: 'Lembrete antes da aula', when: 'Cerca de 3 h antes da aula confirmada', desc: 'Lembra o horário e a regra da taxa de falta.',
    tpl: '⏰ {nome}, sua aula *{aula}* é hoje!\n\nHora: ⏰ {hora}\n\nProfessor: {professor}\n\nBike: 🚲 {bike}\n\nChegue 10 minutos antes.\n\nLembrete: falta gera a taxa de {taxa}.' },
  { key: 'cancelled', on: true, title: 'Aula cancelada pela equipe', when: 'Quando a equipe cancela a aula', desc: 'Avisa os interessados que a aula foi cancelada e nada foi cobrado.',
    tpl: 'Oi, {nome}. A aula sob demanda *{aula}* foi cancelada pela equipe.\n\nData: 👉 {dia}\n\nHora: ⏰ {hora}\n\nNada foi cobrado. Desculpe o transtorno! 💜' },
  { key: 'almost', on: false, title: 'Quase lá: falta pouco para fechar', when: 'Quando faltarem 2 pessoas', desc: 'Pede aos interessados para chamar um amigo.',
    tpl: '🔥 {nome}, falta pouco!\n\nA aula *{aula}* precisa de mais {faltam} pessoa(s) para acontecer.\n\nData: 👉 {dia}\n\nHora: ⏰ {hora}\n\nChame alguém para treinar com você!' },
  { key: 'fee', on: false, title: 'Faltou: avisar a taxa', when: 'Quando a taxa é lançada na EVO', desc: 'Avisa o aluno que a taxa de aula avulsa foi lançada.',
    tpl: 'Oi, {nome}. Sentimos sua falta na aula *{aula}*.\n\nData: 👉 {dia}\n\nComo a reserva estava confirmada, foi lançada a taxa de aula avulsa de {taxa}.\n\nDúvidas? Fale com a recepção.' }
];
export const VARS = ['{nome}', '{aula}', '{dia}', '{hora}', '{professor}', '{bike}', '{prazo}', '{quando}', '{taxa}', '{faltam}'];
const LABEL = Object.fromEntries(AUTOMATIONS.map(a => [a.key, a.title]));
const REMIND_MS = 3 * 36e5;

let ensured = false;
export async function ensureDemandWhatsappTables(db) {
  await ensureDemandTables(db);
  if (ensured) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS demand_automations(key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, template TEXT, updated_by TEXT, updated_at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS demand_notifications(
      id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL, interest_id INTEGER NOT NULL, kind TEXT NOT NULL,
      state TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(class_id, interest_id, kind))`)
  ]);
  ensured = true;
}
export function resetDemandWhatsappForTests() { ensured = false; }

export async function automationSettings(db) {
  await ensureDemandWhatsappTables(db);
  const rows = (await db.prepare('SELECT key,enabled,template,updated_by,updated_at FROM demand_automations').all()).results || [];
  const by = Object.fromEntries(rows.map(r => [r.key, r]));
  return {
    engine: by.engine ? !!by.engine.enabled : true,
    automations: AUTOMATIONS.map(a => ({ key: a.key, title: a.title, when: a.when, desc: a.desc, defaultTemplate: a.tpl,
      enabled: by[a.key] ? !!by[a.key].enabled : a.on, template: by[a.key]?.template || a.tpl, updatedBy: by[a.key]?.updated_by || null, updatedAt: by[a.key]?.updated_at || null,
      ...flowOf(by['flow:' + a.key]) }))
  };
}
// Texto + fluxo: depois do texto, dispara um fluxo do ChatPro escolhido para a mensagem (guardado como 'flow:<chave>').
function flowOf(row) {
  if (!row?.enabled) return { flow: null, flowName: null };
  try { const j = JSON.parse(row.template || '{}'); return Number(j.flow) > 0 ? { flow: Number(j.flow), flowName: String(j.flowName || '') } : { flow: null, flowName: null }; }
  catch { return { flow: null, flowName: null }; }
}
export async function saveAutomationFlow(db, { key, flow, flowName }, by, now = Date.now()) {
  await ensureDemandWhatsappTables(db);
  if (!LABEL[key]) { const e = new Error('AUTOMACAO_INVALIDA'); e.status = 400; throw e; }
  const id = Number(flow) > 0 ? Number(flow) : 0;
  await db.prepare('INSERT INTO demand_automations(key,enabled,template,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled,template=excluded.template,updated_by=excluded.updated_by,updated_at=excluded.updated_at')
    .bind('flow:' + key, id ? 1 : 0, JSON.stringify(id ? { flow: id, flowName: String(flowName || '').slice(0, 120) } : {}), String(by || '').slice(0, 80), now).run();
  return automationSettings(db);
}
export async function saveAutomation(db, { key, enabled, template }, by, now = Date.now()) {
  await ensureDemandWhatsappTables(db);
  if (key !== 'engine' && !LABEL[key]) { const e = new Error('AUTOMACAO_INVALIDA'); e.status = 400; throw e; }
  const tpl = key === 'engine' ? null : String(template ?? '').trim().slice(0, 1000);
  if (key !== 'engine' && !tpl) { const e = new Error('MENSAGEM_VAZIA'); e.status = 400; throw e; }
  await db.prepare('INSERT INTO demand_automations(key,enabled,template,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled,template=excluded.template,updated_by=excluded.updated_by,updated_at=excluded.updated_at')
    .bind(key, enabled ? 1 : 0, tpl, String(by || '').slice(0, 80), now).run();
  return automationSettings(db);
}

const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pad = n => String(n).padStart(2, '0');
const spParts = ms => { const d = new Date(ms - 3 * 36e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
const spDayOf = ms => { const p = spParts(ms); return p.y + '-' + pad(p.m) + '-' + pad(p.d); };
const fmtDay = date => { const x = new Date(date + 'T12:00:00-03:00'); return WD[x.getUTCDay()] + ' ' + date.slice(8, 10) + '/' + date.slice(5, 7); };
const money = c => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
// Uma informação por linha. Linha cujo dado não existe sai inteira (sem bike na academia, sem professor definido),
// para a mensagem não ficar com campo vazio. {bike} é só o número (ex.: 07).
export function fillTemplate(tpl, c, p = {}, now = Date.now()) {
  const dl = spParts(c.deadline_at), first = String(p.first_name || '').trim().split(/\s+/)[0] || 'aluno';
  const sameDay = spDayOf(c.deadline_at) === spDayOf(now);
  const bike = c.unit === 'bike' && p.bike ? pad(p.bike) : '', teacher = String(c.teacher || '').trim();
  return String(tpl).replace(/ com \{professor\}/g, teacher ? ' com ' + teacher : '').split('\n')
    .filter(l => !(l.includes('{bike}') && !bike) && !(l.includes('{professor}') && !teacher)).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    .replace(/\{nome\}/g, first).replace(/\{aula\}/g, c.name).replace(/\{dia\}/g, fmtDay(c.class_date)).replace(/\{hora\}/g, c.start_time)
    .replace(/\{professor\}/g, teacher).replace(/\{bike\}/g, bike)
    .replace(/\{prazo\}/g, pad(dl.h) + ':' + pad(dl.mi)).replace(/\{quando\}/g, sameDay ? 'hoje' : 'amanhã')
    .replace(/\{taxa\}/g, money(c.fee_cents ?? p.fee_cents)).replace(/\{faltam\}/g, String(Math.max(0, c.goal - c.interested)))
    .replace(/\{fim\}/g, endTime(c));
}

// Quando sai o lembrete do prazo: 8h do dia do prazo; 20h da véspera se o prazo for antes das 10h.
export function lastcallAt(deadlineAt) {
  const p = spParts(deadlineAt), day = Date.parse(p.y + '-' + pad(p.m) + '-' + pad(p.d) + 'T00:00:00-03:00');
  return p.h < 10 ? day - 4 * 36e5 : day + 8 * 36e5;
}

async function classMarked(db, classId, kind) {
  return !!(await db.prepare('SELECT 1 FROM demand_notifications WHERE class_id=? AND interest_id=0 AND kind=?').bind(classId, kind).first());
}
async function markClass(db, classId, kind, now) {
  const r = await db.prepare("INSERT OR IGNORE INTO demand_notifications(class_id,interest_id,kind,state,created_at) VALUES(?,0,?,'done',?)").bind(classId, kind, now).run();
  return Number(r.meta?.changes) > 0;
}

// Envia uma automação para os alunos de uma aula. send({memberId,unit,text,label,name}) → 'sent' | outro estado.
// Destinatários: reservas ativas; em miss/cancelled, as canceladas junto com a aula; em fee, só a reserva indicada.
export async function notifyClass(db, send, classId, kind, { now = Date.now(), interestId = null, settings = null } = {}) {
  const s = settings || await automationSettings(db);
  const a = s.automations.find(x => x.key === kind);
  if (!s.engine || !a || !a.enabled || !send) return { skipped: 'desligado', sent: 0 };
  const c = await db.prepare('SELECT * FROM demand_classes WHERE id=?').bind(classId).first();
  if (!c) return { skipped: 'sem_aula', sent: 0 };
  const status = kind === 'miss' || kind === 'cancelled' ? 'cancelled' : 'active';
  const rows = (await db.prepare(`SELECT i.id,i.member_id,i.bike,i.fee_cents,m.first_name,m.last_name FROM demand_interests i JOIN members m ON m.id=i.member_id
    WHERE i.class_id=? AND i.status=? ${interestId ? 'AND i.id=?' : ''} ORDER BY i.id LIMIT 200`).bind(...[classId, status, ...(interestId ? [interestId] : [])]).all()).results || [];
  // Lembrete do prazo com botões (fluxo do ChatPro): cada reserva recebe um código para responder pelo WhatsApp.
  const reply = kind === 'lastcall' ? await import('./demand-reply.mjs') : null;
  const buttons = reply ? await reply.buttonsConfig(db) : null;
  let sent = 0, other = 0;
  for (const p of rows) {
    const claim = await db.prepare("INSERT OR IGNORE INTO demand_notifications(class_id,interest_id,kind,state,created_at) VALUES(?,?,?,'sending',?)").bind(classId, p.id, kind, now).run();
    if (!(Number(claim.meta?.changes) > 0)) continue;
    let state;
    try {
      const extra = buttons?.enabled ? { buttons: { flow: buttons.flow, field: buttons.field, code: await reply.issueReplyCode(db, p.id) } } : a.flow ? { flow: a.flow } : {};
      state = String(await send({ memberId: p.member_id, unit: c.unit, name: [p.first_name, p.last_name].filter(Boolean).join(' '), text: fillTemplate(a.template, c, p, now), label: a.title, ...extra }) || 'sent');
    }
    catch (e) { state = 'failed'; }
    await db.prepare('UPDATE demand_notifications SET state=? WHERE class_id=? AND interest_id=? AND kind=?').bind(state.slice(0, 40), classId, p.id, kind).run();
    if (state === 'sent') sent++; else other++;
  }
  return { sent, other };
}

// Eventos.
export async function onDemandConfirmed(db, send, classId, now = Date.now()) { return notifyClass(db, send, classId, 'confirm', { now }); }
export async function onDemandCancelled(db, send, classId, now = Date.now()) { return notifyClass(db, send, classId, 'cancelled', { now }); }
export async function onDemandFee(db, send, classId, interestId, now = Date.now()) { return notifyClass(db, send, classId, 'fee', { now, interestId }); }
export async function onDemandInterest(db, send, classId, now = Date.now()) {
  const c = await db.prepare('SELECT status,goal,interested FROM demand_classes WHERE id=?').bind(classId).first();
  if (!c || c.status !== 'open' || c.goal - c.interested !== 2) return { skipped: 'nao_se_aplica', sent: 0 };
  const s = await automationSettings(db);
  if (!s.engine || !s.automations.find(a => a.key === 'almost')?.enabled) return { skipped: 'desligado', sent: 0 };
  if (!(await markClass(db, classId, 'almost', now))) return { skipped: 'ja_enviado', sent: 0 };
  return notifyClass(db, send, classId, 'almost', { now, settings: s });
}

// Checagem a cada 10 minutos. Lê só aulas por (status,deadline_at): abertas com prazo vencido ou nas próximas 40 h,
// e confirmadas com prazo entre 8 dias atrás e 7 dias à frente (para o lembrete de 3 h antes).
export async function demandTick(db, send, now = Date.now()) {
  const s = await automationSettings(db);
  const out = { confirmed: 0, cancelled: 0, lastcall: 0, remind: 0 };
  if (!s.engine) return { ...out, skipped: 'motor_desligado' };
  const on = k => s.automations.find(a => a.key === k)?.enabled;
  const open = (await db.prepare("SELECT * FROM demand_classes WHERE status='open' AND deadline_at<=? ORDER BY deadline_at LIMIT 40").bind(now + 40 * 36e5).all()).results || [];
  for (const c of open) {
    if (c.deadline_at <= now) {
      if (c.interested >= c.goal) {
        const r = await db.prepare("UPDATE demand_classes SET status='confirmed',confirmed_at=?,updated_at=? WHERE id=? AND status='open'").bind(now, now, c.id).run();
        if (Number(r.meta?.changes) > 0) { out.confirmed++; await notifyClass(db, send, c.id, 'confirm', { now, settings: s }); }
      } else if (c.on_miss === 'cancel') {
        const r = await db.prepare("UPDATE demand_classes SET status='cancelled',cancelled_at=?,updated_at=? WHERE id=? AND status='open'").bind(now, now, c.id).run();
        if (Number(r.meta?.changes) > 0) {
          await db.prepare("UPDATE demand_interests SET status='cancelled',updated_at=? WHERE class_id=? AND status='active'").bind(now, c.id).run();
          out.cancelled++; await notifyClass(db, send, c.id, 'miss', { now, settings: s });
        }
      }
      // on_miss='manual': fica em "Prazo encerrado · decidir" na tela do admin.
      continue;
    }
    // Aula relâmpago (criada a menos de 12 h do prazo): sem lembrete de prazo, o aluno acabou de entrar.
    if (on('lastcall') && c.deadline_at - Number(c.created_at || 0) >= 12 * 36e5 && now >= lastcallAt(c.deadline_at) && c.interested > 0 && !(await classMarked(db, c.id, 'lastcall'))) {
      await markClass(db, c.id, 'lastcall', now);
      out.lastcall += (await notifyClass(db, send, c.id, 'lastcall', { now, settings: s })).sent;
    }
  }
  if (on('remind')) {
    const conf = (await db.prepare("SELECT * FROM demand_classes WHERE status='confirmed' AND deadline_at BETWEEN ? AND ? LIMIT 60").bind(now - 8 * 864e5, now + 7 * 864e5).all()).results || [];
    for (const c of conf) {
      const left = startsAtMs(c.class_date, c.start_time) - now;
      if (left > 0 && left <= REMIND_MS && !(await classMarked(db, c.id, 'remind'))) {
        await markClass(db, c.id, 'remind', now);
        out.remind += (await notifyClass(db, send, c.id, 'remind', { now, settings: s })).sent;
      }
    }
  }
  return out;
}
