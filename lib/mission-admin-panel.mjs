// Painel de acompanhamento das missões (admin): últimos ganhadores, disparos de WhatsApp e
// pendências da Missão Fidelidade (quem já completou o cartão e ainda não recebeu crédito/mensagem).
// Só lê o D1; nenhuma chamada à EVO. Custo: listas com LIMIT pelo id (tabelas pequenas) e, nas
// pendências, uma leitura por faixa de data no índice (unit, attendance_date) do mês da missão.
import { isLoyalty, loyaltyWindow, loyaltyClaimKeys, STAMP_COUNT_SQL } from './loyalty-mission.mjs';
export { LOYALTY_DEFAULT_TEXT, loyaltyMessageText } from './loyalty-message.mjs';

const fullName = m => [m?.first_name, m?.last_name].filter(Boolean).join(' ').trim() || 'Aluno #' + (m?.member_id ?? m?.id ?? '');

// unit: 'bike' | 'gym' filtra a unidade escolhida no topo do admin; vazio (Club Pop) mostra as duas.
const unitOf = u => (u === 'bike' || u === 'gym') ? u : '';
export async function missionWinners(db, { limit = 40, missions = [], unit = '' } = {}) {
  const u = unitOf(unit);
  const names = new Map((missions || []).map(m => [String(m.id), String(m.name || '')]));
  const r = await db.prepare(`SELECT r.id,r.member_id,r.redemption_type,r.reference_id,r.status,r.source_id,r.title,r.details,r.unit,r.requested_at,r.completed_at,m.first_name,m.last_name
    FROM redemptions r LEFT JOIN members m ON m.id=r.member_id WHERE r.source_type='MISSION' AND (?='' OR r.unit=?) ORDER BY r.id DESC LIMIT ?`).bind(u, u, Math.max(1, Math.min(100, Number(limit) || 40))).all();
  return (r.results || []).map(x => ({
    id: x.id, memberId: x.member_id, name: fullName(x), missionId: x.reference_id, mission: names.get(String(x.reference_id)) || x.details || 'Missão',
    prize: x.title || x.redemption_type, type: x.redemption_type, status: x.status, unit: x.unit,
    streak: String(x.source_id || '').startsWith('streak:'), at: x.completed_at || x.requested_at
  }));
}

export const DISPATCH_LABELS = {
  reserved: 'Enviando…', queued: 'Na fila', sending: 'Enviando…', sent: 'Enviado', expired: 'Não enviado (passou do prazo)', invalid: 'Não enviado', send_uncertain: 'Falha no envio', phone_missing: 'Sem celular cadastrado', phone_ambiguous: 'Mais de um celular',
  chatpro_off: 'WhatsApp desligado', lookup_failed: 'Contato não encontrado no ChatPro', contact_missing: 'Contato não encontrado no ChatPro'
};

export async function missionWhatsappList(db, { limit = 50, missions = [], unit = '' } = {}) {
  const u = unitOf(unit);
  const names = new Map((missions || []).map(m => [String(m.id), String(m.name || '')]));
  let rows = [];
  try {
    const r = await db.prepare(`SELECT d.id,d.member_id,d.mission_id,d.rule_key,d.flow_id,d.state,d.created_at,d.updated_at,json_extract(d.payload,'$.unit') unit,m.first_name,m.last_name
      FROM club_whatsapp_mission_dispatch d LEFT JOIN members m ON m.id=d.member_id WHERE (?='' OR json_extract(d.payload,'$.unit')=?) ORDER BY d.id DESC LIMIT ?`).bind(u, u, Math.max(1, Math.min(100, Number(limit) || 50))).all();
    rows = r.results || [];
  } catch (e) { if (!/no such table/i.test(String(e?.message))) throw e; }
  return rows.map(x => ({
    id: x.id, memberId: x.member_id, name: fullName(x), missionId: x.mission_id, mission: names.get(String(x.mission_id)) || 'Missão', unit: x.unit || null,
    kind: /:msg$/.test(String(x.rule_key)) ? 'text' : 'flow', flow: x.flow_id || null, state: x.state,
    stateLabel: DISPATCH_LABELS[x.state] || x.state, ok: x.state === 'sent', at: x.updated_at || x.created_at
  }));
}

// Quem já completou o cartão do mês (n >= meta) e a situação do crédito e da mensagem.
export async function loyaltyPending(db, { mission, today }) {
  if (!isLoyalty(mission)) return { ok: false, error: 'MISSAO_NAO_E_FIDELIDADE' };
  const m = loyaltyWindow(mission, today), goal = (mission.goals || [])[0];
  if (!goal) return { ok: false, error: 'MISSAO_SEM_META' };
  const need = Math.max(1, Number(goal.value || 1));
  const units = mission.unit === 'club' ? ['bike', 'gym'] : [mission.unit || 'bike'];
  const out = [];
  for (const unit of units) {
    const r = await db.prepare('SELECT * FROM (' + STAMP_COUNT_SQL('unit=? AND attendance_date>=? AND attendance_date<?') + ') WHERE n>=?')
      .bind(m.stampLimit, m.stampLimit, unit, m.start, nextDay(m.end), need).all();
    for (const x of r.results || []) out.push({ unit, evoId: String(x.id), days: Number(x.n) });
  }
  const rows = [];
  for (const x of out) {
    const member = await db.prepare('SELECT id,first_name,last_name FROM members WHERE CAST(' + (x.unit === 'gym' ? 'gym_client_id' : 'evo_member_id') + ' AS TEXT)=? LIMIT 1').bind(x.evoId).first();
    if (!member) { rows.push({ ...x, name: null, memberId: null, credit: false, message: null, noClub: true }); continue; }
    const [a, b] = loyaltyClaimKeys(member.id, m, goal);
    const credit = !!(await db.prepare('SELECT 1 FROM redemptions WHERE dedupe_key IN (?,?) LIMIT 1').bind(a, b).first());
    let message = null;
    try { message = (await db.prepare("SELECT state FROM club_whatsapp_mission_dispatch WHERE member_id=? AND mission_id=? AND rule_key LIKE ? ORDER BY id DESC LIMIT 1").bind(member.id, String(mission.id), 'loyalty:' + m.month + ':%').first())?.state || null; } catch {}
    rows.push({ ...x, name: fullName(member), memberId: member.id, credit, message });
  }
  rows.sort((p, q) => (p.credit === q.credit ? 0 : p.credit ? 1 : -1) || q.days - p.days);
  const club = rows.filter(r => !r.noClub);
  return {
    ok: true, month: m.month, need, missionId: String(mission.id), total: rows.length,
    pendingCredit: club.filter(r => !r.credit).length, pendingMessage: club.filter(r => !r.message).length,
    noClub: rows.length - club.length, rows
  };
}
function nextDay(d) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }

