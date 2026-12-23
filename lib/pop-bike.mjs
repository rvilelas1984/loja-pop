// Bike Pop online booking paid with Pop Credits.
// Credits come from services sold in the Club Pop store (Pix via Mercado Pago)
// whose catalog entry sets popCredits > 0. The EVO only receives the booking
// (no sale, no EVO credit): the Club Pop is the source of truth for credits.

export const BIKES_IN_ROOM = 34;
// Cancellation policy: 3h before on weekdays, 12h before on weekends and holidays.
export const CANCEL_HOURS_WEEKDAY = 3;
export const CANCEL_HOURS_WEEKEND = 12;
export const CANCEL_POLICY_TEXT = 'Cancelamentos devem ser feitos com ' + CANCEL_HOURS_WEEKDAY + ' horas de antecedência em dias de semana e ' + CANCEL_HOURS_WEEKEND + ' horas de antecedência em finais de semana ou feriados.';
// National holidays plus Carnaval (Mon/Tue), Good Friday and Corpus Christi.
const FIXED_HOLIDAYS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'];
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(y, month - 1, day);
}
export function isHoliday(date) {
  if (FIXED_HOLIDAYS.includes(String(date).slice(5, 10))) return true;
  const t = Date.parse(String(date).slice(0, 10) + 'T00:00:00Z'), e = easter(Number(String(date).slice(0, 4)));
  return [-48, -47, -2, 60].some(n => e + n * 86400000 === t);
}
export function cancelHoursFor(date) {
  const wd = new Date(String(date).slice(0, 10) + 'T12:00:00Z').getUTCDay();
  return wd === 0 || wd === 6 || isHoliday(date) ? CANCEL_HOURS_WEEKEND : CANCEL_HOURS_WEEKDAY;
}
export function cancelInfo(date, startsAtMs, now = Date.now()) {
  const hours = cancelHoursFor(date), until = Number(startsAtMs) - hours * 3600000;
  return { cancelHours: hours, cancelUntil: until, canCancel: Number.isFinite(until) && now < until, canCancelLate: Number(startsAtMs) > now && !(now < until) };
}
export const BOOK_DAYS_AHEAD = 7;
// A class stays bookable until this long after it starts, so a student running late can still book.
export const LATE_BOOK_MS = 30 * 60000;
const closed = (at, now) => !at || at + LATE_BOOK_MS <= now;
const UNIT = 'bike';
const ACTIVE = "('pending','booked')";
const err = (code, status = 409, extra = {}) => Object.assign(Error(code), { popBike: true, status, ...extra });

export function serviceCredits(item) {
  const n = Math.floor(Number(item?.popCredits || 0));
  return n > 0 && n <= 50 ? n : 0;
}
const isoDay = d => /^20\d{2}-\d{2}-\d{2}$/.test(String(d || ''));
export function spDate(now = Date.now(), plusDays = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now + plusDays * 86400000));
}
// EVO sends times as "21:15", "21:15:00", "09:15 PM" or an ISO date-time; always return 24h "HH:MM".
export function hhmm(t) {
  const m = String(t || '').trim().match(/(?:^|T)(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (!m) return '';
  let h = Number(m[1]);
  if (m[3]) h = h % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0);
  return String(h).padStart(2, '0') + ':' + m[2];
}
// Booking window of a Pop Credit service (set in the service settings): weekdays (0=Sun..6=Sat),
// class start time between "from" and "to" (both inclusive) and, optionally, never on holidays.
// null = no restriction (any class of the schedule).
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function bookingWindow(service) {
  const w = service?.bookingWindow;
  if (!w || w.enabled !== true) return null;
  const days = [...new Set((Array.isArray(w.days) ? w.days : []).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (!days.length || !HM_RE.test(String(w.from)) || !HM_RE.test(String(w.to)) || w.from > w.to) return null;
  return { days, from: w.from, to: w.to, noHolidays: w.noHolidays === true };
}
export function windowAllows(w, date, time) {
  if (!w) return true;
  if (!w.days.includes(new Date(date + 'T12:00:00Z').getUTCDay())) return false;
  if (w.noHolidays && isHoliday(date)) return false;
  const t = hhmm(time);
  return !!t && t >= w.from && t <= w.to;
}
const DAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export function windowLabel(w) {
  if (!w) return '';
  const d = w.days, run = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  return (run ? DAY_SHORT[d[0]] + ' a ' + DAY_SHORT[d[d.length - 1]] : d.map(x => DAY_SHORT[x]).join(', ')) + ', aulas das ' + w.from + ' às ' + w.to + (w.noHolidays ? ', exceto feriados' : '');
}
// Member's usable credit batches with the booking window of the service each came from.
async function usableGrants(db, member, windowFor, now) {
  const rows = (await db.prepare("SELECT g.id,g.service_id,g.expires_at,g.created_at,g.credits-" + USED + " remaining FROM pop_credit_grants g WHERE " + VALID_GRANT + " ORDER BY COALESCE(g.expires_at,'9999-12-31'),g.created_at")
    .bind(member.id, UNIT, new Date(now).toISOString()).all()).results || [];
  const out = [];
  for (const r of rows) if (Number(r.remaining) > 0) out.push({ id: r.id, w: windowFor ? await windowFor(r.service_id) : null });
  return out;
}
// Marks classes outside every window of the member's credits (only when all credits are restricted).
export async function markOutsideWindow(db, member, classes, windowFor, now = Date.now()) {
  const grants = await usableGrants(db, member, windowFor, now);
  if (!grants.length || grants.some(g => !g.w)) return classes;
  return classes.map(c => grants.some(g => windowAllows(g.w, c.date, c.time)) ? c : { ...c, outside: true });
}

export function startsAt(date, time) {
  const t = String(hhmm(time)).match(/^(\d{1,2}):(\d{2})/);
  if (!isoDay(date) || !t) return null;
  return Date.parse(date + 'T' + t[1].padStart(2, '0') + ':' + t[2] + ':00-03:00');
}

const evoMessage = data => {
  const list = data?.mensagens || data?.messages || data?.errors;
  const first = Array.isArray(list) ? list[0] : null;
  const text = x => x == null ? '' : typeof x === 'object' ? (x.mensagem || x.message || x.value || x.error || JSON.stringify(x)) : x;
  return String(text(first) || text(data?.message) || text(data?.error) || text(data?.raw) || (data && typeof data === 'object' && Object.keys(data).length ? JSON.stringify(data) : '')).slice(0, 240);
};

export async function ensurePopBikeTables(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS pop_credit_grants(id TEXT PRIMARY KEY,member_id INTEGER NOT NULL,unit TEXT NOT NULL,order_id TEXT UNIQUE,service_id TEXT,service_name TEXT,credits INTEGER NOT NULL,expires_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE INDEX IF NOT EXISTS pop_credit_grants_member ON pop_credit_grants(member_id,unit)"),
    db.prepare("CREATE TABLE IF NOT EXISTS pop_bike_bookings(id TEXT PRIMARY KEY,member_id INTEGER NOT NULL,unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,grant_id TEXT NOT NULL,id_configuration INTEGER NOT NULL,id_activity_session INTEGER,activity_date TEXT NOT NULL,start_time TEXT,starts_at INTEGER,activity_name TEXT,instructor TEXT,slot INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',code TEXT,evo_error TEXT,whatsapp_state TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS pop_bike_bookings_active ON pop_bike_bookings(member_id,id_configuration,activity_date) WHERE status IN " + ACTIVE),
    db.prepare("CREATE INDEX IF NOT EXISTS pop_bike_bookings_grant ON pop_bike_bookings(grant_id,status)")
  ]);
  try { await db.prepare("ALTER TABLE pop_bike_bookings ADD COLUMN policy_accepted_at TEXT").run(); } catch {}
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_bike_evo_sales(id TEXT PRIMARY KEY,member_id INTEGER NOT NULL,evo_member_id TEXT NOT NULL,id_service INTEGER NOT NULL,state TEXT NOT NULL,evo_sale_id INTEGER,booking_id TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS pop_bike_evo_sales_free ON pop_bike_evo_sales(member_id,id_service,state,booking_id)").run();
  try { await db.prepare("ALTER TABLE pop_bike_evo_sales ADD COLUMN value_cents INTEGER NOT NULL DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE pop_bike_evo_sales ADD COLUMN grant_id TEXT").run(); } catch {}
  try { await db.prepare("ALTER TABLE pop_bike_evo_sales ADD COLUMN credit_removed INTEGER NOT NULL DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE pop_bike_evo_sales ADD COLUMN cancel_note TEXT").run(); } catch {}
}

const grantExpiry = (service, fromIso) => {
  const days = Number(service?.validity);
  if (!Number.isFinite(days) || days <= 0) return null;
  const base = Date.parse(String(fromIso || '').replace(' ', 'T') + (String(fromIso || '').includes('Z') || String(fromIso || '').includes('+') ? '' : 'Z'));
  return new Date((Number.isFinite(base) ? base : Date.now()) + days * 86400000).toISOString();
};

// Grants one credit batch per paid order of a credit service. Idempotent (order_id is unique).
export async function grantForOrder(db, order, service) {
  const credits = serviceCredits(service);
  if (!credits || order?.item_type !== 'service' || order.status !== 'approved') return false;
  const r = await db.prepare("INSERT OR IGNORE INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits,expires_at) VALUES(?,?,?,?,?,?,?,?)")
    .bind('order:' + order.id, order.member_id, order.unit, order.id, String(order.item_id), String(service.name || order.item_name || ''), credits, grantExpiry(service, order.updated_at || order.created_at)).run();
  return Number(r.meta?.changes || 0) > 0;
}

// Catch-all: credits any paid credit-service order that was not granted yet.
export async function syncGrants(db, member, services) {
  const credit = (services || []).filter(s => String(s.unit || 'bike') === UNIT && serviceCredits(s));
  if (!credit.length) return 0;
  const ids = credit.map(s => String(s.id));
  const rows = (await db.prepare("SELECT * FROM club_pix_orders o WHERE member_id=? AND unit=? AND item_type='service' AND status='approved' AND (COALESCE(currency_quantity,0)=0 OR external_state IN ('confirmed','alternate_paid')) AND item_id IN (" + ids.map(() => '?').join(',') + ") AND NOT EXISTS(SELECT 1 FROM pop_credit_grants g WHERE g.order_id=o.id)")
    .bind(member.id, UNIT, ...ids).all()).results || [];
  let n = 0;
  for (const o of rows) if (await grantForOrder(db, o, credit.find(s => String(s.id) === String(o.item_id)))) n++;
  return n;
}

const VALID_GRANT = "g.member_id=? AND g.unit=? AND (g.order_id IS NULL OR EXISTS(SELECT 1 FROM club_pix_orders o WHERE o.id=g.order_id AND o.status='approved')) AND (g.expires_at IS NULL OR g.expires_at>?)";
// A late cancellation (after the policy deadline) still consumes the Pop Credit.
const USED = "(SELECT COUNT(*) FROM pop_bike_bookings b WHERE b.grant_id=g.id AND b.status IN ('pending','booked','late_cancelled'))";

export async function creditBalance(db, member, now = Date.now()) {
  const rows = (await db.prepare("SELECT g.id,g.service_id,g.service_name,g.credits,g.expires_at," + USED + " used FROM pop_credit_grants g WHERE " + VALID_GRANT + " ORDER BY COALESCE(g.expires_at,'9999-12-31'),g.created_at")
    .bind(member.id, UNIT, new Date(now).toISOString()).all()).results || [];
  const grants = rows.map(r => ({ id: r.id, serviceId: r.service_id, service: r.service_name, credits: r.credits, remaining: Math.max(0, r.credits - r.used), expiresAt: r.expires_at })).filter(g => g.remaining > 0);
  return { balance: grants.reduce((a, g) => a + g.remaining, 0), grants };
}

export async function myBookings(db, member, now = Date.now()) {
  const rows = (await db.prepare("SELECT id,id_configuration,activity_date,start_time,starts_at,activity_name,instructor,slot,status,code FROM pop_bike_bookings WHERE member_id=? AND unit=? AND status='booked' AND starts_at>? ORDER BY starts_at LIMIT 20")
    .bind(member.id, UNIT, now - 3600000).all()).results || [];
  return rows.map(r => ({ id: r.id, idConfiguration: r.id_configuration, date: r.activity_date, time: r.start_time, startsAt: r.starts_at, activity: r.activity_name, instructor: r.instructor, bike: r.slot, code: r.code, ...cancelInfo(r.activity_date, r.starts_at, now) }));
}

const isBikeClass = a => /bike/i.test(String(a?.area || '') + ' ' + String(a?.name || '')) && a?.allowChoosingSpot !== false;

export async function schedule(evo, date, now = Date.now()) {
  if (!isoDay(date) || date < spDate(now) || date > spDate(now, BOOK_DAYS_AHEAD)) throw err('DATA_INVALIDA', 400);
  const r = await evo('/api/v1/activities/schedule?' + new URLSearchParams({ date, showFullWeek: 'false', take: '100' }), 'GET', { cacheSeconds: 120 });
  if (!r.ok) throw err('AGENDA_INDISPONIVEL', 502);
  const list = Array.isArray(r.data) ? r.data : [];
  return list.filter(isBikeClass).map(a => {
    const time = hhmm(a.startTime), at = startsAt(date, time), spots = Array.isArray(a.spots) ? a.spots : [];
    return { idConfiguration: a.idConfiguration, date, time, endTime: hhmm(a.endTime), name: a.name || 'Bike Pop', instructor: a.instructor || '', capacity: Number(a.capacity || 0), free: spots.filter(s => s.available).length, startsAt: at, started: !!at && at <= now, past: closed(at, now) };
  }).filter(c => c.idConfiguration && !c.past).sort((a, b) => a.startsAt - b.startsAt);
}

async function detail(evo, idConfiguration, date, cacheSeconds) {
  const r = await evo('/api/v1/activities/schedule/detail?' + new URLSearchParams({ idConfiguration: String(idConfiguration), activityDate: date }), 'GET', { cacheSeconds });
  if (!r.ok) throw err('AULA_INDISPONIVEL', r.status === 404 ? 404 : 502);
  const d = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!d || Number(d.idConfiguration) !== Number(idConfiguration)) throw err('AULA_INDISPONIVEL', 404);
  return d;
}
const enrolled = d => (d.enrollments || []).filter(e => !e.removed);

export async function room(evo, member, idConfiguration, date, now = Date.now()) {
  if (!Number.isInteger(idConfiguration) || idConfiguration < 1 || !isoDay(date)) throw err('PARAMETROS_INVALIDOS', 400);
  const d = await detail(evo, idConfiguration, date, 10);
  const time = hhmm(d.startTime), at = startsAt(date, time);
  const online = new Map((d.spots || []).map(s => [Number(s.number), !!s.available]));
  const taken = new Set(enrolled(d).map(e => Number(e.slotNumber)));
  const mine = enrolled(d).find(e => String(e.idMember) === String(member.evo_member_id));
  const bikes = [];
  for (let n = 1; n <= BIKES_IN_ROOM; n++) bikes.push({ n, state: mine && Number(mine.slotNumber) === n ? 'mine' : online.has(n) ? (online.get(n) && !taken.has(n) ? 'free' : 'taken') : 'offline' });
  return { idConfiguration, date, time, name: d.name || 'Bike Pop', instructor: d.instructor || '', startsAt: at, started: !!at && at <= now, past: closed(at, now), bikes, alreadyBooked: mine ? Number(mine.slotNumber) || true : false };
}

const code = (date, time, slot) => 'BP-' + String(slot).padStart(2, '0') + time.replace(':', '') + '-' + date.slice(8, 10) + date.slice(5, 7);

// The EVO consumes, for a booking, a service the member holds before the member's plan
// (validated live with a "Check-in Adicional" service). Each Pop Credit is backed by one
// EVO sale of the configured service: sold at payment time with the Pix amount actually
// paid (the EVO issues the invoice from it), Pix code 15 so it is recorded as received.
// A booking holds one such sale; a cancelled booking releases it for the next one.
// Credits bought before this existed get a zero-value sale at booking time.
// Pop Crédito sem serviço próprio (prêmio de missão antigo ou ajuste manual): a reserva vende zerado o
// "Check-in adicional Alunos" na EVO, como pede a regra do Pop Crédito (sem venda a EVO recusa a reserva).
export const DEFAULT_PRIZE_EVO_SERVICE_ID = 22416;
// Serviço EVO de um crédito: 'evo:<id>' direto (prêmio de missão) ou pelo serviço do Club Pop.
export async function grantEvoServiceId(sid, evoServiceFor) {
  const m = /^evo:(\d{1,9})$/.exec(String(sid || ''));
  if (m) return Number(m[1]);
  return evoServiceFor ? await evoServiceFor(sid) : null;
}
const evoServiceIdOf = service => { const n = Number(service?.evoServiceId); return Number.isSafeInteger(n) && n > 0 ? n : null; };

// Sends one recorded sale. Never resends a sale whose outcome is unknown.
async function sendEvoSale(db, evo, id) {
  const claim = await db.prepare("UPDATE pop_bike_evo_sales SET state='sending',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN ('pending','failed')").bind(id).run();
  if (!(Number(claim.meta?.changes) > 0)) return (await db.prepare("SELECT state FROM pop_bike_evo_sales WHERE id=?").bind(id).first())?.state;
  const row = await db.prepare("SELECT * FROM pop_bike_evo_sales WHERE id=?").bind(id).first();
  const mark = (state, idSale, error) => db.prepare("UPDATE pop_bike_evo_sales SET state=?,evo_sale_id=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(state, idSale ?? null, error ?? null, id).run();
  const payload = { idService: Number(row.id_service), serviceValue: Number(row.value_cents || 0) / 100, memberData: { idMember: Number(row.evo_member_id) }, payment: 13, totalInstallments: 1, sessionId: 'clubpop-' + id };
  let r;
  try { r = await evo('/api/v2/sales', 'POST', { body: payload }); }
  catch {
    try {
      const l = await evo('/api/v1/sales/by-session-id?sessionId=' + encodeURIComponent(payload.sessionId), 'GET');
      const found = typeof l?.data === 'number' ? l.data : Number(l?.data?.idVenda);
      if (l?.ok && Number.isSafeInteger(found) && found > 0) { await mark('sold', found); return 'sold'; }
    } catch {}
    await mark('uncertain', null, 'SEM_RESPOSTA');
    return 'uncertain';
  }
  const idSale = Number(r.data?.idVenda);
  if (!r.ok || !Number.isSafeInteger(idSale) || idSale <= 0) { const msg = evoMessage(r.data) || 'HTTP_' + r.status; await mark('failed', null, msg); return 'failed:' + msg; }
  await mark('sold', idSale);
  return 'sold';
}

// At payment: one EVO sale per credit, splitting the Pix amount (remainder cents on the first).
export async function sellGrantAtEvo(db, evo, order, service) {
  const idService = evoServiceIdOf(service), credits = serviceCredits(service);
  if (!idService || !credits || order?.status !== 'approved') return [];
  await ensurePopBikeTables(db);
  const m = await db.prepare("SELECT evo_member_id FROM members WHERE id=?").bind(order.member_id).first();
  if (!m?.evo_member_id) return [];
  const total = Math.max(0, Math.round(Number(order.amount_cents) || 0)), base = Math.floor(total / credits), grantId = 'order:' + order.id;
  for (let i = 0; i < credits; i++)
    await db.prepare("INSERT OR IGNORE INTO pop_bike_evo_sales(id,member_id,evo_member_id,id_service,state,value_cents,grant_id) VALUES(?,?,?,?,'pending',?,?)")
      .bind(grantId + ':' + i, order.member_id, String(m.evo_member_id), idService, base + (i === 0 ? total - base * credits : 0), grantId).run();
  const rows = (await db.prepare("SELECT id FROM pop_bike_evo_sales WHERE grant_id=? AND state='pending' ORDER BY id").bind(grantId).all()).results || [];
  const out = [];
  for (const r of rows) out.push(await sendEvoSale(db, evo, r.id));
  return out;
}

// Pop Crédito de prêmio (missão, sequência): logo depois de entregue, uma venda de valor zero por crédito ainda
// não usado, do serviço escolhido na missão (ou o padrão), fica lançada na EVO ligada ao crédito. A reserva
// depois usa essa venda. Só créditos de prêmio ainda válidos e sem nenhuma venda; poucos por vez.
export async function sellPrizeGrantsAtEvo(db, evo, evoServiceFor, { now = Date.now(), limit = 5 } = {}) {
  await ensurePopBikeTables(db);
  const rows = (await db.prepare("SELECT g.id,g.member_id,g.service_id,g.credits-" + USED + " free,m.evo_member_id FROM pop_credit_grants g JOIN members m ON m.id=g.member_id WHERE g.order_id IS NULL AND g.id LIKE 'mission:%' AND (g.expires_at IS NULL OR g.expires_at>?) AND m.evo_member_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pop_bike_evo_sales s WHERE s.grant_id=g.id) ORDER BY g.created_at LIMIT ?")
    .bind(new Date(now).toISOString(), limit).all()).results || [];
  const out = [];
  for (const g of rows) {
    const free = Math.max(0, Math.min(20, Number(g.free) || 0)); if (!free) continue;
    const idService = (await grantEvoServiceId(g.service_id, evoServiceFor)) || DEFAULT_PRIZE_EVO_SERVICE_ID;
    for (let i = 0; i < free; i++)
      await db.prepare("INSERT OR IGNORE INTO pop_bike_evo_sales(id,member_id,evo_member_id,id_service,state,value_cents,grant_id) VALUES(?,?,?,?,'pending',0,?)")
        .bind(g.id + ':evo:' + i, g.member_id, String(g.evo_member_id), idService, g.id).run();
    for (let i = 0; i < free; i++) out.push(await sendEvoSale(db, evo, g.id + ':evo:' + i));
  }
  return out;
}

export async function holdEvoSale(db, evo, member, bookingId, idService) {
  const take = () => db.prepare("UPDATE pop_bike_evo_sales SET booking_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=(SELECT id FROM pop_bike_evo_sales WHERE member_id=? AND id_service=? AND state='sold' AND booking_id IS NULL ORDER BY created_at,id LIMIT 1) AND booking_id IS NULL")
    .bind(bookingId, member.id, idService).run();
  if (Number((await take()).meta?.changes) > 0) return 'reused';
  // A paid sale that failed at payment time is retried now, so the invoice is not lost.
  const retry = await db.prepare("SELECT id FROM pop_bike_evo_sales WHERE member_id=? AND id_service=? AND state IN ('pending','failed') AND booking_id IS NULL ORDER BY created_at,id LIMIT 1").bind(member.id, idService).first();
  if (retry) { await sendEvoSale(db, evo, retry.id); if (Number((await take()).meta?.changes) > 0) return 'retried'; }
  const saleId = crypto.randomUUID();
  await db.prepare("INSERT INTO pop_bike_evo_sales(id,member_id,evo_member_id,id_service,state,value_cents,booking_id) VALUES(?,?,?,?,'pending',0,?)").bind(saleId, member.id, String(member.evo_member_id), idService, bookingId).run();
  const st = await sendEvoSale(db, evo, saleId);
  if (st === 'sold') return 'sold';
  await db.prepare("UPDATE pop_bike_evo_sales SET booking_id=NULL WHERE id=?").bind(saleId).run();
  if (st === 'uncertain') throw err('VENDA_EVO_NAO_CONFIRMADA', 502);
  throw err('VENDA_EVO_RECUSADA', 502, { detail: String(st).replace(/^failed:/, '') });
}
// Admin: the EVO API cannot delete a sale. "Cancelar venda" blocks it in the Club Pop, takes back
// the unused credit it backs, and cancels its receivables at the EVO (the EVO reopens a new one
// after the first cancel, so it repeats until none is active). The sale itself is then deleted by
// hand at the EVO and marked here as deleted.
const EVO_BRANCH_BIKE = 8347;
const ACTIVE_BOOKING = "SELECT 1 FROM pop_bike_bookings b WHERE b.id=s.booking_id AND b.status IN ('pending','booked')";
export async function listEvoSales(db, { limit = 200 } = {}) {
  await ensurePopBikeTables(db);
  const rows = (await db.prepare("SELECT s.id,s.member_id,s.evo_member_id,s.id_service,s.state,s.evo_sale_id,s.booking_id,s.error,s.value_cents,s.grant_id,s.credit_removed,s.cancel_note,s.created_at,s.updated_at,m.first_name,m.last_name,b.status booking_status,b.activity_date,b.start_time,b.slot,CASE WHEN s.grant_id LIKE 'order:%' THEN substr(s.grant_id,7) WHEN b.grant_id LIKE 'order:%' THEN substr(b.grant_id,7) END order_id FROM pop_bike_evo_sales s LEFT JOIN members m ON m.id=s.member_id LEFT JOIN pop_bike_bookings b ON b.id=s.booking_id ORDER BY s.created_at DESC,s.id LIMIT ?").bind(Math.min(500, Math.max(1, Number(limit) || 200))).all()).results || [];
  return rows.map(r => ({ id: r.id, orderId: r.order_id || null, member: [r.first_name, r.last_name].filter(Boolean).join(' ') || ('#' + r.member_id), evoMemberId: r.evo_member_id, idService: r.id_service, state: r.state, evoSaleId: r.evo_sale_id, value: Number(r.value_cents || 0) / 100, paid: !!r.grant_id, error: r.error, creditRemoved: !!r.credit_removed, cancelNote: r.cancel_note, createdAt: r.created_at, updatedAt: r.updated_at,
    booking: r.booking_id ? { id: r.booking_id, status: r.booking_status, date: r.activity_date, time: r.start_time, bike: r.slot } : null }));
}

const receivableActive = r => !r?.cancellationDate && !/cancel/i.test(String(r?.status?.name || ''));
export async function cancelEvoSale(db, evo, id, { reason = 'Cancelado pelo Club Pop' } = {}) {
  await ensurePopBikeTables(db);
  const row = await db.prepare("SELECT s.*,EXISTS(" + ACTIVE_BOOKING + ") in_use FROM pop_bike_evo_sales s WHERE s.id=?").bind(id).first();
  if (!row) throw err('VENDA_NAO_ENCONTRADA', 404);
  if (row.state === 'deleted') return { state: 'deleted', duplicate: true };
  if (row.in_use) throw err('VENDA_EM_USO_CANCELE_A_RESERVA');
  if (row.state === 'sending') throw err('VENDA_SENDO_ENVIADA');
  // Blocks any booking from taking it from now on (bookings only take state 'sold').
  await db.prepare("UPDATE pop_bike_evo_sales SET state='cancelling',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id).run();
  // Takes back the credit this paid sale backs, if no booking ever used it.
  if (row.grant_id && !row.booking_id && !row.credit_removed) {
    const r = await db.prepare("UPDATE pop_credit_grants SET credits=credits-1 WHERE id=? AND credits>(SELECT COUNT(*) FROM pop_bike_bookings b WHERE b.grant_id=pop_credit_grants.id AND b.status IN ('pending','booked','late_cancelled'))").bind(row.grant_id).run();
    if (Number(r.meta?.changes) > 0) await db.prepare("UPDATE pop_bike_evo_sales SET credit_removed=1 WHERE id=?").bind(id).run();
  }
  let idSale = Number(row.evo_sale_id) || null;
  if (!idSale) {
    try { const l = await evo('/api/v1/sales/by-session-id?sessionId=' + encodeURIComponent('clubpop-' + id), 'GET'); const f = typeof l?.data === 'number' ? l.data : Number(l?.data?.idVenda); if (l?.ok && Number.isSafeInteger(f) && f > 0) idSale = f; } catch {}
    if (idSale) await db.prepare("UPDATE pop_bike_evo_sales SET evo_sale_id=? WHERE id=?").bind(idSale, id).run();
  }
  const done = async (state, note) => { await db.prepare("UPDATE pop_bike_evo_sales SET state=?,cancel_note=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(state, note, id).run(); return { state, evoSaleId: idSale, note }; };
  if (!idSale) return done(row.state === 'uncertain' ? 'cancel_pending' : 'cancelled', row.state === 'uncertain' ? 'Venda sem resposta da EVO: confira na EVO se ela existe e tente de novo.' : 'Não existe venda na EVO.');
  for (let round = 0; round < 4; round++) {
    let list;
    try { list = await evo('/api/v1/receivables?idSale=' + idSale + '&take=50', 'GET'); } catch { return done('cancel_pending', 'EVO indisponível ao consultar os recebimentos. Tente de novo.'); }
    if (!list?.ok) return done('cancel_pending', 'EVO recusou a consulta dos recebimentos (HTTP ' + list?.status + '). Tente de novo.');
    const items = Array.isArray(list.data) ? list.data : (list.data?.list || list.data?.lista || []);
    const open = items.filter(r => Number(r?.idSale || idSale) === idSale && receivableActive(r)).map(r => Number(r.idReceivable)).filter(n => n > 0);
    if (!open.length) return done('cancelled', 'Recebimentos cancelados. Exclua a venda ' + idSale + ' na EVO.');
    let c;
    try { c = await evo('/api/v1/receivables/cancel?idBranch=' + EVO_BRANCH_BIKE, 'POST', { body: { idsReceivables: open, reason } }); } catch { return done('cancel_pending', 'EVO indisponível ao cancelar os recebimentos. Tente de novo.'); }
    if (!c?.ok || c.data?.success === false) return done('cancel_pending', 'EVO recusou o cancelamento do recebimento: ' + (c?.data?.messageError || evoMessage(c?.data) || 'HTTP ' + c?.status));
  }
  return done('cancel_pending', 'A EVO continua reabrindo o recebimento. Confira na EVO.');
}

// Admin: Pop Credit orders with what they still hold (credits used, bookings still active),
// so the Central can tell what a cancellation must undo first.
export async function creditOrders(db, now = Date.now()) {
  await ensurePopBikeTables(db);
  const grants = (await db.prepare("SELECT g.id,g.order_id,g.credits," + USED + " used FROM pop_credit_grants g WHERE g.order_id IS NOT NULL AND g.created_at>=datetime('now','-120 days')").all()).results || [];
  const active = (await db.prepare("SELECT b.id,b.grant_id,b.activity_date,b.start_time,b.slot,b.starts_at FROM pop_bike_bookings b JOIN pop_credit_grants g ON g.id=b.grant_id WHERE b.status IN ('pending','booked') AND b.starts_at>? AND g.order_id IS NOT NULL").bind(now - 3600000).all()).results || [];
  return grants.map(g => ({ orderId: g.order_id, credits: Number(g.credits), used: Number(g.used),
    activeBookings: active.filter(b => b.grant_id === g.id).map(b => ({ id: b.id, date: b.activity_date, time: b.start_time, bike: b.slot, started: Number(b.starts_at) <= now })) }));
}

// Admin: cancels a student's booking from the Central (first step of a refund).
export async function adminCancelBooking(db, evo, bookingId, { now = Date.now(), acceptLate = false } = {}) {
  const row = await db.prepare("SELECT member_id FROM pop_bike_bookings WHERE id=?").bind(String(bookingId || '')).first();
  if (!row) throw err('RESERVA_NAO_ENCONTRADA', 404);
  const member = await db.prepare("SELECT id,evo_member_id,first_name FROM members WHERE id=?").bind(row.member_id).first();
  if (!member) throw err('ALUNO_NAO_ENCONTRADO', 404);
  return cancel(db, evo, member, bookingId, { now, acceptLate });
}

export async function markEvoSaleDeleted(db, id) {
  await ensurePopBikeTables(db);
  const r = await db.prepare("UPDATE pop_bike_evo_sales SET state='deleted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN ('cancelled','cancel_pending')").bind(id).run();
  if (!(Number(r.meta?.changes) > 0)) throw err('CANCELE_A_VENDA_ANTES');
  return { state: 'deleted' };
}

const releaseEvoSale = (db, bookingId) => db.prepare("UPDATE pop_bike_evo_sales SET booking_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE booking_id=?").bind(bookingId).run();

export async function book(db, evo, member, b, { now = Date.now(), notify, id, evoServiceFor = null, windowFor = null } = {}) {
  const idConfiguration = Number(b.idConfiguration), date = String(b.date || ''), slot = Number(b.bike);
  if (!member?.evo_member_id) throw err('ALUNO_NAO_VINCULADO_A_UNIDADE', 403);
  if (!Number.isInteger(idConfiguration) || idConfiguration < 1 || !isoDay(date) || !Number.isInteger(slot) || slot < 1 || slot > BIKES_IN_ROOM) throw err('PARAMETROS_INVALIDOS', 400);
  if (date < spDate(now) || date > spDate(now, BOOK_DAYS_AHEAD)) throw err('DATA_INVALIDA', 400);
  if (b.acceptedPolicy !== true) throw err('ACEITE_A_POLITICA_DE_CANCELAMENTO', 400);
  const d = await detail(evo, idConfiguration, date, 0);
  const time = hhmm(d.startTime), at = startsAt(date, time);
  if (closed(at, now)) throw err('AULA_JA_INICIADA');
  if (enrolled(d).some(e => String(e.idMember) === String(member.evo_member_id))) throw err('VOCE_JA_ESTA_NESTA_AULA');
  const spot = (d.spots || []).find(s => Number(s.number) === slot);
  if (!spot) throw err('BIKE_NAO_DISPONIVEL_ONLINE');
  if (!spot.available || enrolled(d).some(e => Number(e.slotNumber) === slot)) throw err('BIKE_OCUPADA');
  const bookingId = id || crypto.randomUUID(), bookingCode = code(date, time, slot);
  // Credits whose service limits days/times only book classes inside that window; the most restricted
  // credit that fits goes first, so an unrestricted credit stays for the classes only it covers.
  let pick = [null];
  if (windowFor) {
    const grants = await usableGrants(db, member, windowFor, now);
    const fit = grants.filter(g => windowAllows(g.w, date, time));
    if (grants.length && !fit.length) throw err('CREDITO_FORA_DO_HORARIO', 403);
    pick = [...fit.filter(g => g.w), ...fit.filter(g => !g.w)].map(g => g.id);
    if (!pick.length) pick = [null];
  }
  let claim;
  for (const gid of pick) {
    try {
      claim = await db.prepare("INSERT INTO pop_bike_bookings(id,member_id,unit,evo_member_id,grant_id,id_configuration,id_activity_session,activity_date,start_time,starts_at,activity_name,instructor,slot,status,code,policy_accepted_at) SELECT ?,?,?,?,g.id,?,?,?,?,?,?,?,?,'pending',?,? FROM pop_credit_grants g WHERE " + VALID_GRANT + " AND g.credits>" + USED + (gid ? " AND g.id=?" : "") + " ORDER BY COALESCE(g.expires_at,'9999-12-31'),g.created_at LIMIT 1")
        .bind(bookingId, member.id, UNIT, String(member.evo_member_id), idConfiguration, Number(d.idActivitySession) || null, date, time, at, d.name || 'Bike Pop', d.instructor || '', slot, bookingCode, new Date(now).toISOString(), member.id, UNIT, new Date(now).toISOString(), ...(gid ? [gid] : [])).run();
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) throw err('VOCE_JA_ESTA_NESTA_AULA'); throw e; }
    if (Number(claim.meta?.changes)) break;
  }
  if (!Number(claim?.meta?.changes)) throw err('SEM_POP_CREDITOS', 402);
  const fail = async msg => { await db.prepare("UPDATE pop_bike_bookings SET status='failed',evo_error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(msg, bookingId).run(); await releaseEvoSale(db, bookingId); };
  if (evoServiceFor) {
    const g = await db.prepare("SELECT g.service_id FROM pop_bike_bookings b JOIN pop_credit_grants g ON g.id=b.grant_id WHERE b.id=?").bind(bookingId).first();
    const idService = (await grantEvoServiceId(g?.service_id, evoServiceFor)) || DEFAULT_PRIZE_EVO_SERVICE_ID;
    if (idService) {
      try { await holdEvoSale(db, evo, member, bookingId, idService); }
      catch (e) { await fail(e.message); throw e; }
    }
  }
  let r, ambiguous = false;
  try { r = await evo('/api/v1/activities/schedule/enroll?' + new URLSearchParams({ idConfiguration: String(idConfiguration), activityDate: date, slotNumber: String(slot), idMember: String(member.evo_member_id) }), 'POST'); }
  catch { ambiguous = true; }
  if (ambiguous || (r && r.status >= 500)) {
    // Unknown outcome: the EVO list is the truth.
    let ok = false;
    try { ok = enrolled(await detail(evo, idConfiguration, date, 0)).some(e => String(e.idMember) === String(member.evo_member_id) && Number(e.slotNumber) === slot); } catch {}
    if (!ok) { await fail('EVO_SEM_CONFIRMACAO'); throw err('RESERVA_NAO_CONFIRMADA_TENTE_NOVAMENTE', 502); }
  } else if (!r.ok) {
    const msg = evoMessage(r.data) || 'HTTP_' + r.status;
    await fail(msg);
    throw err('EVO_RECUSOU_RESERVA', 409, { detail: msg });
  }
  await db.prepare("UPDATE pop_bike_bookings SET status='booked',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(bookingId).run();
  const booking = { id: bookingId, idConfiguration, date, time, startsAt: at, activity: d.name || 'Bike Pop', instructor: d.instructor || '', bike: slot, code: bookingCode, ...cancelInfo(date, at, now) };
  let whatsapp = 'skipped';
  if (notify) { try { whatsapp = (await notify(booking)) || 'sent'; } catch (e) { whatsapp = 'failed:' + String(e.message || '').slice(0, 60); } }
  await db.prepare("UPDATE pop_bike_bookings SET whatsapp_state=? WHERE id=?").bind(whatsapp, bookingId).run();
  return { ...booking, whatsapp: whatsapp === 'sent' ? 'sent' : whatsapp === 'skipped' ? 'skipped' : 'failed', ...(await creditBalance(db, member, now)) };
}

export async function cancel(db, evo, member, bookingId, { now = Date.now(), acceptLate = false, notify = null } = {}) {
  const row = await db.prepare("SELECT * FROM pop_bike_bookings WHERE id=? AND member_id=? AND unit=?").bind(String(bookingId || ''), member.id, UNIT).first();
  if (!row) throw err('RESERVA_NAO_ENCONTRADA', 404);
  if (row.status !== 'booked') throw err('RESERVA_NAO_ATIVA');
  if (Number(row.starts_at) <= now) throw err('AULA_JA_INICIADA');
  const late = !cancelInfo(row.activity_date, row.starts_at, now).canCancel;
  if (late && acceptLate !== true) throw err('CANCELAMENTO_TARDIO', 409);
  const q = new URLSearchParams({ idMember: row.evo_member_id });
  if (row.id_activity_session) q.set('idActivitySession', String(row.id_activity_session)); else { q.set('idConfiguration', String(row.id_configuration)); q.set('activityDate', row.activity_date); }
  let r; try { r = await evo('/api/v2/activities/booking?' + q, 'DELETE'); } catch { throw err('EVO_INDISPONIVEL', 502); }
  if (!r.ok) {
    // Already gone at the EVO (removed by the reception, for example) still releases the credit.
    let still = true;
    try { still = enrolled(await detail(evo, row.id_configuration, row.activity_date, 0)).some(e => String(e.idMember) === String(row.evo_member_id)); } catch {}
    if (still) throw err('EVO_RECUSOU_CANCELAMENTO', 409, { detail: evoMessage(r.data) });
  }
  await db.prepare("UPDATE pop_bike_bookings SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='booked'").bind(late ? 'late_cancelled' : 'cancelled', row.id).run();
  // The EVO returns the session to the service on cancellation: the next booking reuses this sale.
  await releaseEvoSale(db, row.id);
  let whatsapp = 'skipped';
  if (notify) { try { whatsapp = (await notify(cancelMessage(member.first_name, row, late))) || 'sent'; } catch { whatsapp = 'failed'; } }
  return { ok: true, cancelled: row.id, late, creditConsumed: late, whatsapp, ...(await creditBalance(db, member, now)) };
}

export function cancelMessage(name, row, late) {
  const d = new Date(row.activity_date + 'T12:00:00-03:00');
  const day = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit' }).format(d);
  const hours = cancelHoursFor(row.activity_date);
  return ['🚴 *BIKE POP | Reserva cancelada*', '', 'Oi, ' + (String(name || '').trim().split(/\s+/)[0] || 'aluno') + '! Cancelamos a sua reserva:', '', '📅 ' + day, '⏰ ' + row.start_time, '🚲 Bike *' + String(row.slot).padStart(2, '0') + '*', '',
    late ? '⚠️ O cancelamento foi feito com menos de ' + hours + ' horas de antecedência. Pela política de cancelamento tardio, o seu Pop Crédito foi consumido.' : '✅ Seu Pop Crédito voltou para a sua conta.', '', '*Equipe Bike Pop* 💜'].join('\n');
}

export function bookingMessage(name, b) {
  const d = new Date(b.date + 'T12:00:00-03:00');
  const day = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit' }).format(d);
  return ['🚴 *BIKE POP | Reserva confirmada*', '', 'Oi, ' + (String(name || '').trim().split(/\s+/)[0] || 'aluno') + '! Sua bike está garantida:', '', '📅 ' + day, '⏰ ' + b.time + (b.instructor ? ' com ' + b.instructor : ''), '🚲 Bike *' + String(b.bike).padStart(2, '0') + '*', '🔖 ' + b.code, '', 'Chegue 10 minutos antes para ajustar a bike.', 'Precisa cancelar? Faça pelo Club Pop até ' + cancelHoursFor(b.date) + ' horas antes da aula e o Pop Crédito volta para você. Depois desse prazo, o cancelamento consome o crédito.', '', '*Equipe Bike Pop* 💜'].join('\n');
}

// HTTP entry point. deps: {evo(path,method,opts), services(), eligible(item), notify(member,booking)}
async function windowsOf(deps) {
  const services = typeof deps.services === 'function' ? await deps.services() : [];
  return async sid => bookingWindow((services || []).find(x => String(x.id) === String(sid)));
}
export async function popBikeRoute(request, db, url, member, json, deps) {
  if (!member) return json({ ok: false, error: 'NAO_AUTORIZADO' }, 401);
  if (!member.evo_member_id) return json({ ok: false, error: 'ALUNO_NAO_VINCULADO_A_UNIDADE' }, 403);
  const path = url.pathname.replace(/^\/pop-bike\/?/, '');
  const now = deps?.now ?? Date.now();
  try {
    await ensurePopBikeTables(db);
    if (path === 'credits' && request.method === 'GET') {
      const services = await deps.services();
      await syncGrants(db, member, services);
      const offers = [];
      for (const s of services) {
        const pay = String(s.paymentMethod || 'fitcoins');
        const pix = ['pix', 'both', 'mixed'].includes(pay);
        const fitcoins = s.currencyPayment?.enabled === true && ['fitcoins', 'both', 'mixed'].includes(pay);
        if (String(s.unit || 'bike') !== UNIT || s.status !== 'Ativo' || !serviceCredits(s) || !(pix || fitcoins)) continue;
        // The trial class is sold only on the /aula-experimental link.
        if (/experimental/i.test(String(s.name || ''))) continue;
        if (!(await deps.eligible(s))) continue;
        offers.push({ id: String(s.id), name: s.name, description: s.description || '', price: Number(s.price) || 0, credits: serviceCredits(s), validityDays: Number(s.validity) || 0, imageUrl: s.imageUrl || '', pix, fitcoins });
      }
      const bal = await creditBalance(db, member, now), wf = await windowsOf(deps);
      for (const g of bal.grants) { const w = await wf(g.serviceId); if (w) g.rule = windowLabel(w); delete g.serviceId; }
      return json({ ok: true, ...bal, bookings: await myBookings(db, member, now), offers, cancelPolicy: { weekdayHours: CANCEL_HOURS_WEEKDAY, weekendHours: CANCEL_HOURS_WEEKEND, text: CANCEL_POLICY_TEXT }, bikesInRoom: BIKES_IN_ROOM });
    }
    if (path === 'schedule' && request.method === 'GET') return json({ ok: true, classes: await markOutsideWindow(db, member, await schedule(deps.evo, String(url.searchParams.get('date') || ''), now), await windowsOf(deps), now) });
    if (path === 'room' && request.method === 'GET') {
      const r = await room(deps.evo, member, Number(url.searchParams.get('idConfiguration')), String(url.searchParams.get('date') || ''), now);
      const mine = (await myBookings(db, member)).find(x => Number(x.idConfiguration) === Number(r.idConfiguration) && x.date === r.date) || null;
      return json({ ok: true, ...r, ...(r.startsAt ? cancelInfo(r.date, r.startsAt) : {}), myBooking: mine });
    }
    if (path === 'book' && request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const evoServiceFor = async sid => {
        return evoServiceIdOf((await deps.services()).find(x => String(x.id) === String(sid)));
      };
      return json({ ok: true, booking: await book(db, deps.evo, member, b, { now, notify: deps.notify ? bk => deps.notify(member, bk) : null, evoServiceFor, windowFor: await windowsOf(deps) }) });
    }
    if (path === 'cancel' && request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      return json(await cancel(db, deps.evo, member, b.bookingId, { now, acceptLate: b.acceptLate === true, notify: deps.notifyText ? text => deps.notifyText(member, text) : null }));
    }
    return json({ ok: false, error: 'ROTA_INVALIDA' }, 404);
  } catch (e) {
    if (e.popBike) return json({ ok: false, error: e.message, ...(e.detail ? { detail: e.detail } : {}) }, e.status);
    if (e.name === 'EvoConfigError') return json({ ok: false, error: 'EVO_INDISPONIVEL' }, 503);
    throw e;
  }
}
