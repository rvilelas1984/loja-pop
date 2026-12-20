// Agenda sob Demanda: aulas extras que só acontecem quando a turma bate a meta de interessados.
// PR 1: tabelas, rotas do aluno (/demand/*) e confirmação automática ao bater a meta.
// Custo de D1: toda leitura usa índice (status+data, aluno, aula). Nada varre a base de alunos.

export const DEMAND_UNITS = ['bike', 'gym'];
export const PAY_METHODS = ['totalpass', 'wellhub', 'credits'];
export const BIKES_IN_ROOM = 34;
export const DEFAULT_FEE_CENTS = 2500;
const LIST_DAYS = 14;
const RULES_VERSION = 'v1';

let ensured = false;
export async function ensureDemandTables(db) {
  if (ensured) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS demand_classes(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit TEXT NOT NULL CHECK(unit IN ('bike','gym')),
      name TEXT NOT NULL,
      teacher TEXT,
      class_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 45,
      capacity INTEGER NOT NULL,
      goal INTEGER NOT NULL,
      deadline_hours INTEGER NOT NULL DEFAULT 12,
      deadline_at INTEGER NOT NULL,
      fee_cents INTEGER NOT NULL DEFAULT 2500,
      on_miss TEXT NOT NULL DEFAULT 'cancel' CHECK(on_miss IN ('cancel','manual')),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','confirmed','cancelled','done')),
      interested INTEGER NOT NULL DEFAULT 0,
      confirmed_at INTEGER,
      cancelled_at INTEGER,
      evo_activity_ref TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL)`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_demand_classes_unit_date ON demand_classes(unit,status,class_date)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_demand_classes_deadline ON demand_classes(status,deadline_at)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS demand_interests(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      pay_method TEXT NOT NULL CHECK(pay_method IN ('totalpass','wellhub','credits')),
      bike INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','withdrawn','cancelled')),
      rules_version TEXT NOT NULL,
      fee_cents INTEGER NOT NULL,
      accepted_at INTEGER NOT NULL,
      withdrawn_at INTEGER,
      evo_state TEXT,
      attendance TEXT,
      fee_state TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_member ON demand_interests(class_id,member_id) WHERE status='active'"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_bike ON demand_interests(class_id,bike) WHERE status='active' AND bike IS NOT NULL"),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_demand_interest_member ON demand_interests(member_id,status)')
  ]);
  ensured = true;
}
export function resetDemandForTests() { ensured = false; }

const spDay = (ms, plus = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms + plus * 864e5));
const validDate = s => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(s || ''));
const validTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ''));
// Horário de São Paulo (sem horário de verão desde 2019).
export const startsAtMs = (date, time) => Date.parse(date + 'T' + time + ':00-03:00');

function fail(error, status = 400) { const e = new Error(error); e.status = status; throw e; }
const int = v => { const n = Number(v); return Number.isInteger(n) ? n : NaN; };

// Usado pelo admin (PR 2) e pelos testes.
export async function createDemandClass(db, input, now = Date.now()) {
  await ensureDemandTables(db);
  const unit = String(input.unit || ''), name = String(input.name || '').trim().slice(0, 80), teacher = String(input.teacher || '').trim().slice(0, 60);
  const date = String(input.date || ''), time = String(input.time || '');
  const duration = int(input.duration ?? 45), capacity = int(input.capacity ?? (unit === 'bike' ? BIKES_IN_ROOM : 20)), goal = int(input.goal), hours = int(input.deadlineHours ?? 12);
  const fee = int(input.feeCents ?? DEFAULT_FEE_CENTS), onMiss = String(input.onMiss || 'cancel');
  if (!DEMAND_UNITS.includes(unit)) fail('UNIDADE_INVALIDA');
  if (!name) fail('NOME_OBRIGATORIO');
  if (!validDate(date) || !validTime(time)) fail('DATA_OU_HORA_INVALIDA');
  if (!(duration >= 15 && duration <= 180)) fail('DURACAO_INVALIDA');
  if (!(capacity >= 1 && capacity <= (unit === 'bike' ? BIKES_IN_ROOM : 200))) fail('VAGAS_INVALIDAS');
  if (!(goal >= 1 && goal <= capacity)) fail('META_INVALIDA');
  if (!(fee >= 0 && fee <= 100000)) fail('TAXA_INVALIDA');
  if (!['cancel', 'manual'].includes(onMiss)) fail('REGRA_SEM_META_INVALIDA');
  // Prazo: horário exato escolhido pelo admin (deadlineAt) ou "X horas antes da aula".
  const start = startsAtMs(date, time), custom = input.deadlineAt != null && input.deadlineAt !== '';
  let deadline, hrs = hours;
  if (custom) {
    deadline = int(input.deadlineAt);
    if (!Number.isSafeInteger(deadline)) fail('PRAZO_INVALIDO');
    if (deadline > start) fail('PRAZO_DEPOIS_DA_AULA');
    hrs = Math.max(0, Math.round((start - deadline) / 36e5));
  } else {
    if (!(hours >= 1 && hours <= 168)) fail('PRAZO_INVALIDO');
    deadline = start - hours * 36e5;
  }
  if (!(deadline > now)) fail('PRAZO_JA_PASSOU');
  const r = await db.prepare(`INSERT INTO demand_classes(unit,name,teacher,class_date,start_time,duration_min,capacity,goal,deadline_hours,deadline_at,fee_cents,on_miss,created_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(unit, name, teacher || null, date, time, duration, capacity, goal, hrs, deadline, fee, onMiss, String(input.createdBy || '') || null, now, now).run();
  return Number(r.meta?.last_row_id);
}

export const endTime = c => { const [h, m] = c.start_time.split(':').map(Number), t = h * 60 + m + Number(c.duration_min || 45); return String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
function view(c, mine, now) {
  const open = c.status === 'open' && now < c.deadline_at;
  return {
    id: c.id, unit: c.unit, name: c.name, teacher: c.teacher || '', date: c.class_date, time: c.start_time, end: endTime(c),
    goal: c.goal, capacity: c.capacity, interested: c.interested, deadlineAt: c.deadline_at, feeCents: c.fee_cents,
    status: c.status, open, full: c.interested >= c.capacity,
    mine: mine ? { payMethod: mine.pay_method, bike: mine.bike, acceptedAt: mine.accepted_at, canWithdraw: open } : null
  };
}

async function loadClass(db, id) {
  const c = await db.prepare('SELECT * FROM demand_classes WHERE id=?').bind(id).first();
  if (!c) fail('AULA_NAO_ENCONTRADA', 404);
  return c;
}

export async function demandRoute(request, db, url, member, json, deps = {}) {
  if (!member) return json({ ok: false, error: 'NAO_AUTORIZADO' }, 401);
  const path = url.pathname.replace(/^\/demand\/?/, '');
  const now = deps.now ?? Date.now();
  try {
    await ensureDemandTables(db);
    // Lista da agenda: aulas abertas ou confirmadas dos próximos dias + os interesses do aluno.
    if (path === 'classes' && request.method === 'GET') {
      const unit = String(url.searchParams.get('unit') || 'bike');
      if (!DEMAND_UNITS.includes(unit)) fail('UNIDADE_INVALIDA');
      const from = spDay(now), to = spDay(now, LIST_DAYS);
      const rows = (await db.prepare("SELECT * FROM demand_classes WHERE unit=? AND status IN ('open','confirmed') AND class_date BETWEEN ? AND ? ORDER BY class_date,start_time LIMIT 60").bind(unit, from, to).all()).results || [];
      // Só os interesses das aulas listadas (índice do aluno), para não reler o histórico inteiro.
      const ids = rows.map(c => Number(c.id));
      const mineRows = ids.length ? ((await db.prepare(`SELECT class_id,pay_method,bike,accepted_at FROM demand_interests WHERE member_id=? AND status='active' AND class_id IN (${ids.map(() => '?').join(',')})`).bind(member.id, ...ids).all()).results || []) : [];
      const mine = new Map(mineRows.map(r => [r.class_id, r]));
      const classes = rows.filter(c => mine.has(c.id) || c.status === 'confirmed' || now < c.deadline_at)
        .filter(c => startsAtMs(c.class_date, c.start_time) + Number(c.duration_min || 45) * 6e4 > now)
        .map(c => view(c, mine.get(c.id), now));
      return json({ ok: true, unit, classes, bikesInRoom: BIKES_IN_ROOM });
    }
    // Mapa da sala: bikes já escolhidas por outros interessados.
    if (path === 'room' && request.method === 'GET') {
      const id = int(url.searchParams.get('class_id'));
      if (!(id > 0)) fail('AULA_INVALIDA');
      const c = await loadClass(db, id);
      const rows = (await db.prepare("SELECT bike,member_id FROM demand_interests WHERE class_id=? AND status='active' AND bike IS NOT NULL").bind(id).all()).results || [];
      const myBike = rows.find(r => r.member_id === member.id)?.bike ?? null;
      return json({ ok: true, classId: id, unit: c.unit, bikesInRoom: BIKES_IN_ROOM, taken: rows.filter(r => r.member_id !== member.id).map(r => r.bike), myBike });
    }
    if (path === 'interest' && request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const id = int(b.class_id), pay = String(b.pay_method || ''), bike = b.bike == null || b.bike === '' ? null : int(b.bike);
      if (!(id > 0)) fail('AULA_INVALIDA');
      if (!PAY_METHODS.includes(pay)) fail('ESCOLHA_A_FORMA_DE_RESERVA');
      if (b.accept_rules !== true) fail('ACEITE_AS_REGRAS');
      const c = await loadClass(db, id);
      if (c.status === 'confirmed') fail('TURMA_JA_FECHOU', 409);
      if (c.status !== 'open') fail('AULA_INDISPONIVEL', 409);
      if (!(now < c.deadline_at)) fail('PRAZO_ENCERRADO', 409);
      if (c.unit === 'bike') { if (!(bike >= 1 && bike <= BIKES_IN_ROOM)) fail('ESCOLHA_A_BIKE'); }
      else if (bike != null) fail('AULA_SEM_BIKE');
      const already = await db.prepare("SELECT id FROM demand_interests WHERE class_id=? AND member_id=? AND status='active'").bind(id, member.id).first();
      if (already) fail('VOCE_JA_ESTA_NESTA_AULA', 409);
      // Reserva a vaga primeiro (condição atômica), depois grava o interesse; se a bike já foi pega, devolve a vaga.
      const seat = await db.prepare("UPDATE demand_classes SET interested=interested+1,updated_at=? WHERE id=? AND status='open' AND deadline_at>? AND interested<capacity").bind(now, id, now).run();
      if (!seat.meta?.changes) fail(c.interested >= c.capacity ? 'AULA_LOTADA' : 'AULA_INDISPONIVEL', 409);
      try {
        await db.prepare(`INSERT INTO demand_interests(class_id,member_id,pay_method,bike,rules_version,fee_cents,accepted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
          .bind(id, member.id, pay, bike, RULES_VERSION, c.fee_cents, now, now, now).run();
      } catch (e) {
        await db.prepare('UPDATE demand_classes SET interested=MAX(interested-1,0),updated_at=? WHERE id=?').bind(now, id).run();
        if (/UNIQUE/i.test(String(e?.message || e))) {
          const mineNow = await db.prepare("SELECT id FROM demand_interests WHERE class_id=? AND member_id=? AND status='active'").bind(id, member.id).first();
          fail(mineNow ? 'VOCE_JA_ESTA_NESTA_AULA' : 'BIKE_OCUPADA', 409);
        }
        throw e;
      }
      // Bateu a meta: confirma a aula na hora (o WhatsApp entra no PR 3).
      const conf = await db.prepare("UPDATE demand_classes SET status='confirmed',confirmed_at=?,updated_at=? WHERE id=? AND status='open' AND interested>=goal").bind(now, now, id).run();
      const confirmed = !!conf.meta?.changes;
      if (confirmed && deps.onConfirmed) { try { await deps.onConfirmed(id); } catch {} }
      else if (!confirmed && deps.onInterest) { try { await deps.onInterest(id); } catch {} }
      const fresh = await loadClass(db, id);
      return json({ ok: true, confirmed, class: view(fresh, { pay_method: pay, bike, accepted_at: now }, now) });
    }
    if (path === 'withdraw' && request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const id = int(b.class_id);
      if (!(id > 0)) fail('AULA_INVALIDA');
      const c = await loadClass(db, id);
      if (c.status === 'confirmed') fail('AULA_CONFIRMADA_NAO_PODE_DESISTIR', 409);
      if (c.status !== 'open' || !(now < c.deadline_at)) fail('PRAZO_ENCERRADO', 409);
      const r = await db.prepare("UPDATE demand_interests SET status='withdrawn',withdrawn_at=?,updated_at=? WHERE class_id=? AND member_id=? AND status='active'").bind(now, now, id, member.id).run();
      if (!r.meta?.changes) fail('VOCE_NAO_ESTA_NESTA_AULA', 404);
      await db.prepare('UPDATE demand_classes SET interested=MAX(interested-1,0),updated_at=? WHERE id=?').bind(now, id).run();
      return json({ ok: true, class: view(await loadClass(db, id), null, now) });
    }
    return json({ ok: false, error: 'ROTA_NAO_ENCONTRADA' }, 404);
  } catch (e) {
    return json({ ok: false, error: e.message || 'ERRO' }, e.status || 500);
  }
}

// Editar uma aula já publicada. O que o aluno aceitou não muda por baixo dele:
// - nome e professor: aula aberta ou confirmada que ainda não terminou;
// - meta e prazo de decisão: só enquanto a aula coleta interesse;
// - data, horário e duração: só enquanto ninguém marcou interesse.
export async function editDemandClass(db, id, input, now = Date.now()) {
  await ensureDemandTables(db);
  const c = await loadClass(db, Number(id));
  const start = startsAtMs(c.class_date, c.start_time), ended = now >= start + (Number(c.duration_min) || 45) * 60000;
  if (!['open', 'confirmed'].includes(c.status) || ended) fail('AULA_ENCERRADA_NAO_EDITA', 409);
  const has = k => input[k] !== undefined && input[k] !== null;
  const set = {};
  if (has('name')) { const v = String(input.name).trim().slice(0, 80); if (!v) fail('NOME_OBRIGATORIO'); if (v !== c.name) set.name = v; }
  if (has('teacher')) { const v = String(input.teacher).trim().slice(0, 60) || null; if (v !== (c.teacher || null)) set.teacher = v; }
  const open = c.status === 'open', fresh = open && Number(c.interested) === 0;
  let date = c.class_date, time = c.start_time, duration = Number(c.duration_min);
  if (has('date') && String(input.date) !== date) { if (!fresh) fail('DATA_SO_SEM_INTERESSADOS', 409); date = String(input.date); }
  if (has('time') && String(input.time) !== time) { if (!fresh) fail('DATA_SO_SEM_INTERESSADOS', 409); time = String(input.time); }
  if (has('duration') && int(input.duration) !== duration) { if (!fresh) fail('DATA_SO_SEM_INTERESSADOS', 409); duration = int(input.duration); }
  if (!validDate(date) || !validTime(time)) fail('DATA_OU_HORA_INVALIDA');
  if (!(duration >= 15 && duration <= 180)) fail('DURACAO_INVALIDA');
  if (date !== c.class_date) set.class_date = date;
  if (time !== c.start_time) set.start_time = time;
  if (duration !== Number(c.duration_min)) set.duration_min = duration;
  if (has('goal') && int(input.goal) !== Number(c.goal)) {
    if (!open) fail('META_SO_COM_AULA_ABERTA', 409);
    const g = int(input.goal); if (!(g >= 1 && g <= Number(c.capacity))) fail('META_INVALIDA');
    set.goal = g;
  }
  const newStart = startsAtMs(date, time);
  let deadline = Number(c.deadline_at);
  if (has('deadlineAt') && int(input.deadlineAt) !== deadline) {
    if (!open) fail('PRAZO_SO_COM_AULA_ABERTA', 409);
    deadline = int(input.deadlineAt); if (!Number.isSafeInteger(deadline)) fail('PRAZO_INVALIDO');
  } else if (newStart !== start && open) deadline = newStart - (start - Number(c.deadline_at)); // mudou a data: mantém a mesma antecedência
  if (deadline !== Number(c.deadline_at)) {
    if (deadline > newStart) fail('PRAZO_DEPOIS_DA_AULA');
    if (!(deadline > now)) fail('PRAZO_JA_PASSOU');
    set.deadline_at = deadline; set.deadline_hours = Math.max(0, Math.round((newStart - deadline) / 36e5));
  }
  const keys = Object.keys(set);
  if (!keys.length) return { changed: [] };
  await db.prepare(`UPDATE demand_classes SET ${keys.map(k => k + '=?').join(',')},updated_at=? WHERE id=? AND status=?`).bind(...keys.map(k => set[k]), now, c.id, c.status).run();
  return { changed: keys };
}
