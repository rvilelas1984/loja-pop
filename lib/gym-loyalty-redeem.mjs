// Missão Fidelidade no Gym Pop: o Pop Crédito não entra sozinho (a EVO do Gym Pop tem limite de
// requisições). Quando o aluno completa o cartão, o prêmio fica "aguardando" e o WhatsApp pergunta se
// ele quer resgatar (fluxo do ChatPro com botões). "Sim" vira pedido na Central de Resgates; a
// recepção lança o crédito na EVO e confirma aqui. Nada desta parte chama a EVO.
//
// Estados: waiting (aguardando resposta) → requested (pediu) → delivered (entregue).
// waiting sem pedido até o fim do mês seguinte ao do cartão → expired. Um pedido feito nunca expira.
// Mensagens: só entram na fila do motor único do WhatsApp (mission-whatsapp-queue.mjs).
import { queueMissionWhatsapp } from './mission-whatsapp-queue.mjs';
import { loyaltyClaimKeys } from './loyalty-mission.mjs';

export const GYM_CODE_RE = /FG[0-9A-F]{24}/;
export const GYM_REDEEM_DEFAULT_TEXT = 'Parabéns, {nome}! 🎉 Você completou o Cartão Fidelidade de {mes} com {dias} aulas e ganhou {premio} no Gym Pop! 🎁';
const DAY = 86400000;

let ready = false;
export async function setupGymRedeem(db) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS gym_loyalty_redeems(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,
    mission_id TEXT NOT NULL,goal_id TEXT NOT NULL,month TEXT NOT NULL,mission_name TEXT,credits INTEGER NOT NULL,stamps INTEGER NOT NULL,
    need INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',reply_code TEXT NOT NULL,expires_on TEXT NOT NULL,requested_at TEXT,
    requested_via TEXT,delivered_at TEXT,delivered_by TEXT,reminder_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
    UNIQUE(member_id,mission_id,month))`).run();
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS uq_gym_redeem_code ON gym_loyalty_redeems(reply_code)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_gym_redeem_state ON gym_loyalty_redeems(state,expires_on)').run();
  ready = true;
}
export function resetGymRedeemForTests() { ready = false; }

// Só missões do Gym Pop com Pop Crédito usam este resgate.
export function isGymRedeem(mission, goal) {
  if (String(mission?.unit || '') !== 'gym') return false;
  const rewards = Array.isArray(goal?.rewards) ? goal.rewards.filter(x => x && x.type) : [];
  return rewards.length === 1 && rewards[0].type === 'pop_credit';
}
// Configuração dos botões na missão: fluxo do ChatPro + campo personalizado que recebe o código.
export function gymRedeemConfig(mission) {
  const c = mission?.gymRedeem || {};
  const flow = Number(c.flowId), field = Number(c.fieldId), days = Math.floor(Number(c.reminderDays));
  return {
    buttons: Number.isSafeInteger(flow) && flow > 0 && Number.isSafeInteger(field) && field > 0 ? { flow, field } : null,
    reminder: c.reminder !== false,
    reminderDays: Number.isInteger(days) && days >= 1 && days <= 20 ? days : 7,
  };
}
// Vale até o último dia do mês seguinte ao do cartão (AAAA-MM → AAAA-MM-DD).
export function gymRedeemExpires(month) {
  const [y, m] = String(month).split('-').map(Number);
  return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
}
export function newGymCode() {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return 'FG' + [...b].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
const ddmm = d => String(d).slice(8, 10) + '/' + String(d).slice(5, 7);
const first = n => String(n || '').trim().split(/\s+/)[0] || 'aluno';
const nowIso = now => new Date(now).toISOString();

// Linha que o sistema acrescenta à mensagem de parabéns.
export function gymRedeemQuestion(expiresOn, hasButtons) {
  return hasButtons ? `\n\n*Quer resgatar seu Pop Crédito agora?* Você pode pedir até ${ddmm(expiresOn)}.`
    : `\n\nPara resgatar seu Pop Crédito, fale com a recepção do Gym Pop até ${ddmm(expiresOn)}.`;
}

// Registra o prêmio do mês (uma vez por aluno + missão + mês). Devolve a linha.
export async function createGymRedeem(db, { member, mission, goal, month, stamps, need, now = Date.now() }) {
  await setupGymRedeem(db);
  const credits = Math.max(1, Math.min(20, Number(goal?.rewards?.[0]?.amount) || 1)), at = nowIso(now);
  await db.prepare(`INSERT OR IGNORE INTO gym_loyalty_redeems(member_id,mission_id,goal_id,month,mission_name,credits,stamps,need,state,reply_code,expires_on,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,'waiting',?,?,?,?)`).bind(member.id, String(mission.id), String(goal?.id ?? ''), month, String(mission.name || '').slice(0, 120),
    credits, stamps, need, newGymCode(), gymRedeemExpires(month), at, at).run();
  return db.prepare('SELECT * FROM gym_loyalty_redeems WHERE member_id=? AND mission_id=? AND month=?').bind(member.id, String(mission.id), month).first();
}
// Resgate mais recente do aluno nesta missão (ainda em aberto, ou o último entregue/vencido).
export async function gymRedeemLatest(db, memberId, missionId) {
  await setupGymRedeem(db);
  return db.prepare("SELECT id,state,month,expires_on FROM gym_loyalty_redeems WHERE member_id=? AND mission_id=? ORDER BY CASE WHEN state IN ('waiting','requested') THEN 0 ELSE 1 END,id DESC LIMIT 1").bind(memberId, String(missionId)).first();
}
// Pedido pelo app (botão do cartão): só o próprio aluno, só um resgate aguardando.
export async function requestGymRedeemFromApp(db, member, mission, now = Date.now()) {
  await setupGymRedeem(db);
  const row = await db.prepare("SELECT * FROM gym_loyalty_redeems WHERE member_id=? AND mission_id=? AND state IN ('waiting','requested') ORDER BY id LIMIT 1").bind(member.id, String(mission.id)).first();
  if (!row) return { ok: false, error: 'NADA_PARA_RESGATAR', status: 409 };
  const r = await requestGymRedeem(db, row, 'app', now);
  return { ok: r.ok, rewardType: 'gym_redeem', resultado: r.resultado };
}

// Mensagem para o aluno pela fila do motor único (rule_key único: cada aviso sai uma vez só).
async function tell(db, row, key, text, extra = {}) {
  const m = await db.prepare('SELECT id,first_name,last_name,gym_client_id FROM members WHERE id=?').bind(row.member_id).first();
  if (!m?.gym_client_id) return false;
  return queueMissionWhatsapp(db, { memberId: m.id, missionId: row.mission_id, ruleKey: 'gymredeem:' + row.id + ':' + key, payload: {
    unit: 'gym', evoId: String(m.gym_client_id), memberId: m.id, name: [m.first_name, m.last_name].filter(Boolean).join(' '),
    text: text.replace(/\{nome\}/g, first(m.first_name)), label: 'Resgate Pop Crédito Gym Pop', ...extra } });
}

// Pedido do aluno (botão "Sim" do WhatsApp ou botão do app). Idempotente.
export async function requestGymRedeem(db, row, via, now = Date.now()) {
  if (!row) return { ok: false, resultado: 'nao_encontrado' };
  if (row.state === 'requested') return { ok: true, resultado: 'ja_pediu' };
  if (row.state === 'delivered') return { ok: true, resultado: 'ja_entregue' };
  if (row.state !== 'waiting') return { ok: false, resultado: 'expirado' };
  const at = nowIso(now);
  const r = await db.prepare("UPDATE gym_loyalty_redeems SET state='requested',requested_at=?,requested_via=?,updated_at=? WHERE id=? AND state='waiting'").bind(at, via, at, row.id).run();
  if (!Number(r.meta?.changes || 0)) return { ok: true, resultado: 'ja_pediu' };
  await tell(db, row, 'pedido', 'Pedido recebido, {nome}! 💜 A recepção do Gym Pop vai conferir e adicionar seu Pop Crédito. Você recebe uma mensagem quando estiver pronto.');
  return { ok: true, resultado: 'pedido' };
}

export function parseGymReply(raw) {
  let body = null; try { body = JSON.parse(raw); } catch {}
  const flat = [];
  const walk = (v, k = '') => { if (v && typeof v === 'object') { for (const [kk, vv] of Object.entries(v)) walk(vv, kk); } else if (v != null) flat.push([String(k).toLowerCase(), String(v)]); };
  walk(body ?? {});
  const code = flat.map(([, v]) => v.toUpperCase().match(GYM_CODE_RE)?.[0]).find(Boolean) || String(raw || '').toUpperCase().match(GYM_CODE_RE)?.[0] || null;
  const ans = (flat.find(([k]) => /resposta|answer|acao|action/.test(k))?.[1] || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z_ ]/g, '').trim();
  const resposta = /^(sim|quero|resgatar|sim_quero|quero_resgatar|yes)$/.test(ans) ? 'sim' : /^(depois|nao|agora_nao|later|no)$/.test(ans) ? 'depois' : null;
  return { code, resposta };
}

// Webhook do fluxo do ChatPro: {"codigo": <campo>, "resposta": "sim" | "depois"}. O código é a credencial.
export async function handleGymReply(db, raw, now = Date.now()) {
  await setupGymRedeem(db);
  const { code, resposta } = parseGymReply(raw);
  if (!code) return { ok: false, resultado: 'sem_codigo' };
  if (!resposta) return { ok: false, resultado: 'sem_resposta' };
  const row = await db.prepare('SELECT * FROM gym_loyalty_redeems WHERE reply_code=?').bind(code).first();
  if (!row) return { ok: false, resultado: 'codigo_invalido' };
  if (resposta === 'depois') {
    if (row.state === 'waiting') await tell(db, row, 'depois', `Tudo bem, {nome}! Seu Pop Crédito fica guardado até ${ddmm(row.expires_on)}. Quando quiser, é só pedir na recepção do Gym Pop. 💜`);
    return { ok: true, resultado: 'depois' };
  }
  return requestGymRedeem(db, row, 'whatsapp', now);
}

// Central de Resgates: lista por estado (os entregues e expirados só dos últimos 60 dias).
export async function listGymRedeems(db, { now = Date.now() } = {}) {
  await setupGymRedeem(db);
  const since = nowIso(now - 60 * DAY);
  const r = await db.prepare(`SELECT g.id,g.member_id memberId,TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')) memberName,m.gym_client_id gymId,
    g.mission_name missionName,g.month,g.credits,g.stamps,g.need,g.state,g.expires_on expiresOn,g.requested_at requestedAt,g.requested_via requestedVia,
    g.delivered_at deliveredAt,g.delivered_by deliveredBy,g.reminder_at reminderAt,g.created_at createdAt
    FROM gym_loyalty_redeems g LEFT JOIN members m ON m.id=g.member_id
    WHERE g.state IN ('waiting','requested') OR g.updated_at>=? ORDER BY g.id DESC LIMIT 300`).bind(since).all();
  return { ok: true, redeems: r.results || [] };
}

// Recepção confirma que lançou o crédito na EVO. Uma entrega só (UPDATE condicional).
export async function deliverGymRedeem(db, { id, by, now = Date.now() }) {
  await setupGymRedeem(db);
  const row = await db.prepare('SELECT * FROM gym_loyalty_redeems WHERE id=?').bind(Number(id)).first();
  if (!row) return { ok: false, error: 'RESGATE_NAO_ENCONTRADO', status: 404 };
  if (row.state === 'delivered') return { ok: false, error: 'JA_ENTREGUE', status: 409 };
  if (!['waiting', 'requested'].includes(row.state)) return { ok: false, error: 'RESGATE_EXPIRADO', status: 409 };
  const at = nowIso(now), who = String(by || 'recepcao').slice(0, 80);
  const r = await db.prepare("UPDATE gym_loyalty_redeems SET state='delivered',delivered_at=?,delivered_by=?,requested_at=COALESCE(requested_at,?),requested_via=COALESCE(requested_via,'recepcao'),updated_at=? WHERE id=? AND state IN ('waiting','requested')")
    .bind(at, who, at, at, row.id).run();
  if (!Number(r.meta?.changes || 0)) return { ok: false, error: 'JA_ENTREGUE', status: 409 };
  // Registro do prêmio (Últimos ganhadores e lista de pendentes da missão).
  const [key] = loyaltyClaimKeys(row.member_id, { id: row.mission_id, month: row.month }, { id: row.goal_id });
  const title = (Number(row.credits) === 1 ? '1 Pop Crédito' : row.credits + ' Pop Créditos') + ' · Gym Pop';
  await db.prepare("INSERT OR IGNORE INTO redemptions(member_id,redemption_type,reference_id,status,source_type,source_id,title,details,unit,dedupe_key,completed_at) VALUES(?,'pop_credit',?,'COMPLETED','MISSION',?,?,?,'gym',?,CURRENT_TIMESTAMP)")
    .bind(row.member_id, 'gymredeem:' + row.id, row.mission_id, title, 'Fidelidade ' + row.month + ' · lançado na EVO por ' + who, key).run();
  await tell(db, row, 'entregue', '✅ Pronto, {nome}! Seu Pop Crédito já está na sua conta do Gym Pop. Agende pelo app da EVO ou na recepção. 💜');
  return { ok: true, delivered: true };
}

// Tarefa diária: lembrete N dias antes de vencer (só para quem não pediu) e vencimento.
// Leituras: pelo índice (state,expires_on), só as linhas que vencem ou precisam de lembrete.
export async function gymRedeemDaily(db, { missions, today, now = Date.now() }) {
  await setupGymRedeem(db);
  const out = { reminded: 0, expired: 0 };
  const at = nowIso(now);
  const ex = await db.prepare("UPDATE gym_loyalty_redeems SET state='expired',updated_at=? WHERE state='waiting' AND expires_on<?").bind(at, today).run();
  out.expired = Number(ex.meta?.changes || 0);
  const byId = new Map((missions || []).map(m => [String(m.id), m]));
  const horizon = new Date(Date.parse(today + 'T12:00:00Z') + 20 * DAY).toISOString().slice(0, 10);
  const rows = (await db.prepare("SELECT * FROM gym_loyalty_redeems WHERE state='waiting' AND expires_on<=? AND reminder_at IS NULL LIMIT 100").bind(horizon).all()).results || [];
  for (const row of rows) {
    const cfg = gymRedeemConfig(byId.get(String(row.mission_id)));
    if (!cfg.reminder) continue;
    const daysLeft = Math.round((Date.parse(row.expires_on + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / DAY);
    if (daysLeft > cfg.reminderDays) continue;
    const mark = await db.prepare('UPDATE gym_loyalty_redeems SET reminder_at=?,updated_at=? WHERE id=? AND reminder_at IS NULL').bind(at, at, row.id).run();
    if (!Number(mark.meta?.changes || 0)) continue;
    const prize = Number(row.credits) === 1 ? 'seu Pop Crédito' : 'seus ' + row.credits + ' Pop Créditos';
    const text = `Oi, {nome}! ⏳ Lembrete: ${prize} do Cartão Fidelidade vale até ${ddmm(row.expires_on)}.` + (cfg.buttons ? '\n\n*Quer resgatar agora?*' : '\n\nPeça na recepção do Gym Pop. 💜');
    if (await tell(db, row, 'lembrete', text, cfg.buttons ? { buttons: { ...cfg.buttons, code: row.reply_code } } : {})) out.reminded++;
  }
  return out;
}
