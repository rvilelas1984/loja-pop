// Missão Fidelidade · "Próximos a ganhar": alunos a poucos carimbos de completar o cartão do mês
// (Bike Pop e Gym Pop). O admin escolhe quem recebe um WhatsApp de incentivo: só texto, texto +
// fluxo do ChatPro ou só o fluxo, como nos ex-alunos. Nada sai daqui: cada mensagem entra na fila do
// motor único do WhatsApp (1 por minuto). Um incentivo por aluno + missão por dia.
// Leituras D1: as presenças do mês da unidade (pelo índice unit,attendance_date), 1 linha de
// members por aluno listado e os incentivos já enviados da missão.
import { isLoyalty, loyaltyWindow } from './loyalty-mission.mjs';
import { loyaltyPrizeText, CLUB_LINK } from './loyalty-message.mjs';
import { queueMissionWhatsapp, setupMissionQueue } from './mission-whatsapp-queue.mjs';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const NEAR_DEFAULT_TEXT = 'Oi, {nome}! 💪 Faltam só {faltam} para você completar o Cartão Fidelidade de {mes} e ganhar {premio}! Você tem até {fim}. Bora? 🔥';
const nextDay = d => new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const ddmm = d => String(d).slice(8, 10) + '/' + String(d).slice(5, 7);
const units = mission => mission.unit === 'club' ? ['bike', 'gym'] : [mission.unit || 'bike'];

export function nearText(template, { name, stamps, need, mission, month, end }) {
  const missing = Math.max(0, need - stamps), mi = Number(String(month).slice(5, 7)) - 1;
  return String(template || NEAR_DEFAULT_TEXT).slice(0, 1000)
    .replace(/\{nome\}/g, String(name || '').trim().split(/\s+/)[0] || 'aluno')
    .replace(/\{faltam\}/g, missing === 1 ? '1 aula' : missing + ' aulas')
    .replace(/\{carimbos\}/g, String(stamps)).replace(/\{meta\}/g, String(need))
    .replace(/\{premio\}/g, loyaltyPrizeText(mission)).replace(/\{mes\}/g, MONTHS[mi] || 'este mês')
    .replace(/\{fim\}/g, ddmm(end)).replace(/\{missao\}/g, String(mission.name || 'Missão Fidelidade'))
    .replace(/\{link\}/g, CLUB_LINK);
}

// Contagem do mês por aluno (mesma regra de carimbos da missão) dos que faltam de 1 a maxMissing.
async function nearCounts(db, mission, m, need, maxMissing) {
  const L = m.stampLimit, out = [];
  for (const unit of units(mission)) {
    const r = await db.prepare(`SELECT id,n,last FROM (SELECT id,SUM(CASE WHEN n>? THEN ? ELSE n END) n,MAX(d) last FROM (SELECT evo_member_id id,substr(attendance_date,1,10) d,
      COUNT(DISTINCT COALESCE(start_time,attendance_key)) n FROM evo_member_attendance WHERE unit=? AND attendance_date>=? AND attendance_date<? GROUP BY evo_member_id,substr(attendance_date,1,10)) GROUP BY id)
      WHERE n<? AND n>=? ORDER BY n DESC LIMIT 300`).bind(L, L, unit, m.start, nextDay(m.end), need, Math.max(0, need - maxMissing)).all();
    for (const x of r.results || []) out.push({ unit, evoId: String(x.id), stamps: Number(x.n), lastDay: x.last });
  }
  return out;
}

export async function loyaltyNear(db, { mission, today, maxMissing = 3 }) {
  if (!isLoyalty(mission)) return { ok: false, error: 'MISSAO_NAO_E_FIDELIDADE' };
  const goal = (mission.goals || [])[0];
  if (!goal) return { ok: false, error: 'MISSAO_SEM_META' };
  const m = loyaltyWindow(mission, today), need = Math.max(1, Number(goal.value || 1));
  const max = Math.max(1, Math.min(20, Math.floor(Number(maxMissing) || 3)));
  await setupMissionQueue(db);
  const sent = new Map(((await db.prepare("SELECT member_id,MAX(created_at) at,COUNT(*) n FROM club_whatsapp_mission_dispatch WHERE mission_id=? AND rule_key LIKE ? GROUP BY member_id")
    .bind(String(mission.id), 'near:' + m.month + '%').all()).results || []).map(x => [Number(x.member_id), { at: x.at, n: Number(x.n) }]));
  const rows = [];
  for (const x of await nearCounts(db, mission, m, need, max)) {
    const member = await db.prepare('SELECT id,first_name,last_name FROM members WHERE CAST(' + (x.unit === 'gym' ? 'gym_client_id' : 'evo_member_id') + ' AS TEXT)=? LIMIT 1').bind(x.evoId).first();
    const s = member ? sent.get(Number(member.id)) : null;
    rows.push({ ...x, need, missing: need - x.stamps, memberId: member?.id ?? null, name: member ? [member.first_name, member.last_name].filter(Boolean).join(' ') : null,
      noClub: !member, lastNudge: s?.at || null, nudges: s?.n || 0 });
  }
  return { ok: true, missionId: mission.id, unit: mission.unit, month: m.month, end: m.end, need, maxMissing: max, stampLimit: m.stampLimit,
    prize: loyaltyPrizeText(mission), rows };
}

// Envio escolhido pelo admin. mode: 'text' | 'text_flow' | 'flow'. Confere de novo quem ainda está perto.
export async function loyaltyNearSend(db, { mission, today, evoIds, mode, text, flow, maxMissing = 3 }) {
  if (!['text', 'text_flow', 'flow'].includes(mode)) return { ok: false, error: 'TIPO_DE_ENVIO_INVALIDO', status: 400 };
  const f = Number(flow), tpl = String(text || '').trim();
  if (mode !== 'text' && !(Number.isSafeInteger(f) && f > 0)) return { ok: false, error: 'ESCOLHA_O_FLUXO', status: 400 };
  if (mode !== 'flow' && !tpl) return { ok: false, error: 'ESCREVA_O_TEXTO', status: 400 };
  if (tpl.length > 1000) return { ok: false, error: 'TEXTO_LONGO_DEMAIS', status: 400 };
  const want = new Set((Array.isArray(evoIds) ? evoIds : []).map(String).filter(x => /^(bike|gym):\d{1,12}$/.test(x)));
  if (!want.size) return { ok: false, error: 'SELECIONE_ALUNOS', status: 400 };
  if (want.size > 200) return { ok: false, error: 'MAXIMO_200_POR_ENVIO', status: 400 };
  const near = await loyaltyNear(db, { mission, today, maxMissing });
  if (!near.ok) return { ...near, status: 409 };
  const out = { ok: true, queued: 0, already: 0, notNear: 0, noClub: 0 };
  const found = new Set();
  for (const r of near.rows) {
    const key = r.unit + ':' + r.evoId;
    if (!want.has(key)) continue;
    found.add(key);
    if (!r.memberId) { out.noClub++; continue; }
    const ok = await queueMissionWhatsapp(db, { memberId: r.memberId, missionId: mission.id, ruleKey: 'near:' + near.month + ':' + today, flow: mode === 'text' ? 0 : f, payload: {
      unit: r.unit, evoId: r.evoId, memberId: r.memberId, name: r.name, label: 'Fidelidade: incentivo (' + String(mission.name || mission.id).slice(0, 60) + ')',
      text: mode === 'flow' ? null : nearText(tpl, { name: r.name, stamps: r.stamps, need: r.need, mission, month: near.month, end: near.end }),
      flow: mode === 'flow' ? f : null, flowAfter: mode === 'text_flow' ? f : null } });
    if (ok) out.queued++; else out.already++;
  }
  out.notNear = [...want].filter(k => !found.has(k)).length;
  return out;
}
