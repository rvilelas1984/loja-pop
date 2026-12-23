// Pop Crédito na Central do Aluno: saldo, origem de cada crédito, movimentação completa
// e ajustes manuais (adicionar / remover) registrados em pop_credit_adjustments.
import { ensurePopBikeTables } from './pop-bike.mjs';

const UNIT = 'bike';
const USED_STATUSES = ['pending', 'booked', 'late_cancelled'];
const USED = "(SELECT COUNT(*) FROM pop_bike_bookings b WHERE b.grant_id=g.id AND b.status IN ('pending','booked','late_cancelled'))";
// Removals made before this screen existed (sale cancelled, or adjusted by hand) carry no adjustment row.
const LEGACY = "COALESCE(s.cancel_note,'') NOT LIKE 'Pop Crédito removido na Central%'";
const err = (code, status = 400) => Object.assign(new Error(code), { status });

export async function ensurePopCreditAdminTables(db) {
  await ensurePopBikeTables(db);
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_credit_adjustments(id TEXT PRIMARY KEY,member_id INTEGER NOT NULL,unit TEXT NOT NULL,grant_id TEXT NOT NULL,delta INTEGER NOT NULL,reason TEXT NOT NULL,used_at_evo INTEGER NOT NULL DEFAULT 0,admin TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS pop_credit_adjustments_member ON pop_credit_adjustments(member_id,unit,created_at)").run();
}

const money = cents => 'R$ ' + (Number(cents || 0) / 100).toFixed(2).replace('.', ',');

function originOf(g) {
  if (String(g.id).startsWith('mission:')) return { kind: 'mission', label: String(g.service_name || 'Prêmio de missão'), detail: '' };
  if (String(g.id).startsWith('manual:')) return { kind: 'manual', label: 'Adicionado pela administração', detail: g.adj_reason || '' };
  if (g.order_id) {
    const coins = Number(g.currency_quantity || 0), cash = Number(g.amount_cents || 0);
    const how = coins && cash ? money(cash) + ' + ' + coins + ' Fitcoins' : coins ? coins + ' Fitcoins' : 'Pix ' + money(cash);
    const ok = g.order_status === 'approved';
    return { kind: coins ? 'fitcoins' : 'pix', label: 'Compra no Club Pop · ' + how, detail: ok ? '' : 'Pedido ' + (g.order_status || 'sem status') };
  }
  return { kind: 'other', label: 'Outra origem', detail: '' };
}

export async function popCreditLedger(db, memberId, now = Date.now()) {
  await ensurePopCreditAdminTables(db);
  const iso = new Date(now).toISOString();
  const grants = (await db.prepare("SELECT g.id,g.order_id,g.service_name,g.credits,g.expires_at,g.created_at," + USED + " used,o.status order_status,o.amount_cents,o.currency_quantity,o.payment_mode,(SELECT reason FROM pop_credit_adjustments a WHERE a.grant_id=g.id AND a.delta>0 ORDER BY a.created_at LIMIT 1) adj_reason,(SELECT COALESCE(SUM(-a.delta),0) FROM pop_credit_adjustments a WHERE a.grant_id=g.id AND a.delta<0) removed,(SELECT COUNT(*) FROM pop_bike_evo_sales s WHERE s.grant_id=g.id AND s.credit_removed=1 AND "+LEGACY+") removed_legacy FROM pop_credit_grants g LEFT JOIN club_pix_orders o ON o.id=g.order_id WHERE g.member_id=? AND g.unit=? ORDER BY g.created_at DESC LIMIT 200")
    .bind(memberId, UNIT).all()).results || [];
  const list = grants.map(g => {
    const valid = !g.order_id || g.order_status === 'approved';
    const expired = !!g.expires_at && g.expires_at <= iso;
    const remaining = Math.max(0, Number(g.credits) - Number(g.used));
    const removed = Number(g.removed || 0) + Number(g.removed_legacy || 0);
    const status = !valid ? 'invalid' : expired ? (remaining ? 'expired' : 'finished') : remaining ? 'active' : 'finished';
    return { id: g.id, origin: originOf(g), service: g.service_name || '', credits: Number(g.credits) + removed, removed, used: Number(g.used), remaining: status === 'active' ? remaining : 0, expiresAt: g.expires_at, createdAt: g.created_at, status };
  });
  const bookings = (await db.prepare("SELECT id,grant_id,activity_date,start_time,activity_name,instructor,slot,status,code,created_at,updated_at FROM pop_bike_bookings WHERE member_id=? AND unit=? ORDER BY created_at DESC LIMIT 200").bind(memberId, UNIT).all()).results || [];
  const adjustments = (await db.prepare("SELECT id,grant_id,delta,reason,used_at_evo,admin,created_at FROM pop_credit_adjustments WHERE member_id=? AND unit=? ORDER BY created_at DESC LIMIT 200").bind(memberId, UNIT).all()).results || [];
  const legacy = (await db.prepare("SELECT s.grant_id,s.cancel_note,s.updated_at FROM pop_bike_evo_sales s JOIN pop_credit_grants g ON g.id=s.grant_id WHERE g.member_id=? AND s.credit_removed=1 AND "+LEGACY+"").bind(memberId).all()).results || [];
  const byGrant = new Map(list.map(g => [g.id, g]));
  const movements = [];
  for (const g of list) {
    if (g.origin.kind !== 'manual') movements.push({ at: g.createdAt, type: 'credit', delta: g.credits, title: g.origin.label, detail: g.service, grantId: g.id });
    if (g.status === 'expired') movements.push({ at: g.expiresAt, type: 'expired', delta: -Math.max(0, Number(g.credits) - g.removed - g.used), title: 'Crédito expirado sem uso', detail: g.service, grantId: g.id });
  }
  for (const a of adjustments) movements.push({ at: a.created_at, type: a.delta > 0 ? 'manual_add' : 'manual_remove', delta: a.delta, title: a.delta > 0 ? 'Adicionado manualmente' : 'Removido manualmente' + (a.used_at_evo ? ' · aula lançada direto na EVO' : ''), detail: a.reason, by: a.admin || '', grantId: a.grant_id });
  for (const s of legacy) movements.push({ at: s.updated_at, type: 'manual_remove', delta: -1, title: 'Removido manualmente', detail: s.cancel_note || '', grantId: s.grant_id });
  const ST = { pending: 'Reserva em confirmação', booked: 'Reserva de aula', late_cancelled: 'Cancelada fora do prazo (crédito consumido)', cancelled: 'Reserva cancelada (crédito devolvido)', failed: 'Reserva não confirmada (crédito devolvido)' };
  for (const b of bookings) {
    const used = USED_STATUSES.includes(b.status);
    movements.push({ at: b.created_at, type: 'booking_' + b.status, delta: used ? -1 : 0, title: ST[b.status] || 'Reserva', detail: [b.activity_date ? b.activity_date.slice(8, 10) + '/' + b.activity_date.slice(5, 7) : '', b.start_time, b.activity_name, b.slot ? 'Bike ' + String(b.slot).padStart(2, '0') : '', b.instructor ? 'com ' + b.instructor : ''].filter(Boolean).join(' · '), grantId: b.grant_id, service: byGrant.get(b.grant_id)?.service || '' });
  }
  const ts = v => Date.parse(String(v || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:\d\d$/.test(String(v || '')) ? '' : 'Z')) || 0;
  movements.sort((a, b) => ts(b.at) - ts(a.at));
  return { balance: list.reduce((n, g) => n + g.remaining, 0), grants: list, movements };
}

const cleanReason = r => String(r || '').replace(/\s+/g, ' ').trim().slice(0, 240);

export async function addPopCredits(db, memberId, { credits, days, reason, admin }, { now = Date.now(), id = crypto.randomUUID() } = {}) {
  await ensurePopCreditAdminTables(db);
  const n = Number(credits), d = days === '' || days == null ? 0 : Number(days), why = cleanReason(reason);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw err('QUANTIDADE_INVALIDA');
  if (!Number.isInteger(d) || d < 0 || d > 365) throw err('VALIDADE_INVALIDA');
  if (why.length < 3) throw err('INFORME_O_MOTIVO');
  const gid = 'manual:' + id, expires = d ? new Date(now + d * 86400000).toISOString() : null;
  await db.batch([
    db.prepare("INSERT INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits,expires_at) VALUES(?,?,?,NULL,NULL,?,?,?)").bind(gid, memberId, UNIT, 'Pop Crédito (ajuste manual)', n, expires),
    db.prepare("INSERT INTO pop_credit_adjustments(id,member_id,unit,grant_id,delta,reason,admin) VALUES(?,?,?,?,?,?,?)").bind('adj:' + id, memberId, UNIT, gid, n, why, String(admin || '').slice(0, 80))
  ]);
  return { grantId: gid };
}

export async function removePopCredit(db, memberId, { grantId, reason, usedAtEvo, admin }, { now = Date.now(), id = crypto.randomUUID() } = {}) {
  await ensurePopCreditAdminTables(db);
  const why = cleanReason(reason);
  if (why.length < 3) throw err('INFORME_O_MOTIVO');
  const g = await db.prepare("SELECT g.id,g.expires_at,g.order_id,(SELECT status FROM club_pix_orders o WHERE o.id=g.order_id) order_status FROM pop_credit_grants g WHERE g.id=? AND g.member_id=? AND g.unit=?").bind(String(grantId || ''), memberId, UNIT).first();
  if (!g) throw err('CREDITO_NAO_ENCONTRADO', 404);
  if ((g.order_id && g.order_status !== 'approved') || (g.expires_at && g.expires_at <= new Date(now).toISOString())) throw err('CREDITO_SEM_SALDO', 409);
  const r = await db.prepare("UPDATE pop_credit_grants SET credits=credits-1 WHERE id=? AND credits>" + USED.replace('g.id', 'pop_credit_grants.id')).bind(g.id).run();
  if (!(Number(r.meta?.changes) > 0)) throw err('CREDITO_SEM_SALDO', 409);
  const adj = 'adj:' + id, evo = usedAtEvo === true;
  await db.prepare("INSERT INTO pop_credit_adjustments(id,member_id,unit,grant_id,delta,reason,used_at_evo,admin) VALUES(?,?,?,?,-1,?,?,?)").bind(adj, memberId, UNIT, g.id, why, evo ? 1 : 0, String(admin || '').slice(0, 80)).run();
  // The EVO sale that backs this paid credit: if the class went straight into EVO, that sale was
  // already used there, so no booking may take it again. Nothing is written to EVO.
  const sale = await db.prepare("SELECT id FROM pop_bike_evo_sales WHERE grant_id=? AND credit_removed=0 AND booking_id IS NULL ORDER BY created_at,id LIMIT 1").bind(g.id).first();
  if (sale) await db.prepare("UPDATE pop_bike_evo_sales SET credit_removed=1,booking_id=CASE WHEN ? THEN ? ELSE booking_id END,cancel_note=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(evo ? 1 : 0, 'evo:' + adj, 'Pop Crédito removido na Central do Aluno: ' + why, sale.id).run();
  return { grantId: g.id, sale: sale?.id || null };
}

export async function popCreditAdminRoute(request, db, url, json, { admin, canWrite }) {
  const evoId = String(url.searchParams.get('id') || '').trim();
  if (!/^\d{1,12}$/.test(evoId)) return json({ ok: false, error: 'ID_INVALIDO' }, 400);
  const m = await db.prepare("SELECT id FROM members WHERE CAST(evo_member_id AS TEXT)=? LIMIT 1").bind(evoId).first();
  if (!m) return json({ ok: false, error: 'ALUNO_SEM_CADASTRO_BIKE' }, 404);
  try {
    if (request.method === 'POST') {
      if (!canWrite) return json({ ok: false, error: 'SEM_PERMISSAO' }, 403);
      const b = await request.json().catch(() => ({}));
      if (b.action === 'add') await addPopCredits(db, m.id, { credits: b.credits, days: b.days, reason: b.reason, admin });
      else if (b.action === 'remove') await removePopCredit(db, m.id, { grantId: b.grantId, reason: b.reason, usedAtEvo: b.usedAtEvo === true, admin });
      else return json({ ok: false, error: 'ACAO_INVALIDA' }, 400);
    }
    return json({ ok: true, canWrite, ...(await popCreditLedger(db, m.id)) });
  } catch (e) {
    return json({ ok: false, error: e.message }, e.status || 500);
  }
}
