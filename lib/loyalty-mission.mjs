import { missionPopCreditReward } from './mission-pop-credit.mjs';
import { loyaltyMessageText } from './loyalty-message.mjs';
import { streakConfig, streakFirstMonth, streakState, grantDueStreak } from './loyalty-streak.mjs';
// Missão Fidelidade: cartão de carimbos que recomeça todo mês. Cada dia com aula registrada (D1,
// evo_member_attendance) vale um carimbo; ao completar a meta do mês o aluno resgata o prêmio uma vez
// naquele mês. A missão é criada uma vez e vale entre start e end (fim opcional).
export const isLoyalty = m => m?.type === 'loyalty';

const lastDay = month => { const [y, mo] = month.split('-').map(Number); return month + '-' + String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0'); };

// A missão "deste mês": início e fim recortados ao mês de hoje, período mensal e um carimbo por dia.
export function loyaltyWindow(mission, today) {
  const month = String(today).slice(0, 7), first = month + '-01', last = lastDay(month);
  const start = mission.start && mission.start > first ? mission.start : first;
  const end = mission.end && mission.end < last ? mission.end : last;
  return { ...mission, start, end, period: 'month', requireDistinctDays: true, month };
}

// Prêmios aceitos: Pop Crédito (Bike Pop) ou um voucher da EVO.
export function loyaltyRewardError(goal) {
  const rewards = Array.isArray(goal?.rewards) ? goal.rewards.filter(x => x && x.type) : [];
  const types = rewards.length ? rewards.map(x => x.type) : [goal?.rewardType];
  if (types.length !== 1 || !['pop_credit', 'voucher'].includes(types[0])) return 'FIDELIDADE_ACEITA_POP_CREDITO_OU_UM_VOUCHER';
  return null;
}

export function loyaltyClaimKeys(memberId, mission, goal) {
  const tail = memberId + ':' + mission.id + ':' + goal.id + ':' + mission.month;
  return ['POPCREDIT-MISSION:' + tail, 'MISSION:' + tail];
}

async function memberDays(db, member, mission) {
  const units = mission.unit === 'club' ? ['bike', 'gym'] : [mission.unit || 'bike'], days = new Set();
  for (const unit of units) {
    const id = unit === 'gym' ? member.gym_client_id : member.evo_member_id;
    if (!id) continue;
    const r = await db.prepare('SELECT DISTINCT substr(attendance_date,1,10) d FROM evo_member_attendance WHERE unit=? AND evo_member_id=? AND substr(attendance_date,1,10) BETWEEN ? AND ?')
      .bind(unit, String(id), mission.start, mission.end).all();
    for (const x of r.results || []) days.add(x.d);
  }
  return [...days].sort();
}

// Estado do cartão do mês para o painel do aluno.
export async function loyaltyProgress(db, member, mission, today) {
  const m = loyaltyWindow(mission, today), goal = (mission.goals || [])[0] || null;
  const need = Math.max(1, Number(goal?.value || 1));
  const active = mission.status === 'Ativo' && (!mission.start || mission.start <= today) && (!mission.end || mission.end >= today);
  const cfg = streakConfig(mission);
  // Com sequência ligada, uma leitura só traz o histórico (para a sequência) e o mês atual.
  const all = active ? await memberDays(db, member, cfg.enabled ? { ...m, start: streakFirstMonth(mission, today) + '-01', end: today } : m) : [];
  const days = all.filter(d => d >= m.start && d <= m.end);
  let claimed = false;
  if (goal) {
    const [a, b] = loyaltyClaimKeys(member.id, m, goal);
    claimed = !!(await db.prepare('SELECT 1 FROM redemptions WHERE dedupe_key IN (?,?) LIMIT 1').bind(a, b).first());
  }
  let streak = { enabled: false };
  if (cfg.enabled && active) { const { _due, ...st } = await streakState(db, member, mission, all, need, today); streak = st; }
  return { ok: true, loyalty: true, month: m.month, start: m.start, end: m.end, stamps: days.length, days, need, completed: days.length >= need, claimed, goalId: goal ? String(goal.id) : null, streak };
}

// Resgate pelo app dos níveis de sequência já alcançados e ainda não entregues (normalmente a
// sincronização de presenças já entrega sozinha).
export async function loyaltyStreakClaim(db, member, mission, today) {
  const cfg = streakConfig(mission);
  if (!cfg.rewardsEnabled) return { ok: false, error: 'SEQUENCIA_SEM_PREMIO', status: 409 };
  if (mission.status !== 'Ativo' || (mission.start && mission.start > today) || (mission.end && mission.end < today)) return { ok: false, error: 'MISSAO_FORA_DO_PERIODO', status: 409 };
  if (!(await loyaltyEligible(db, member, mission, today))) return { ok: false, error: 'ALUNO_NAO_ELEGIVEL', status: 403 };
  const need = Math.max(1, Number((mission.goals || [])[0]?.value || 1));
  const all = await memberDays(db, member, { unit: mission.unit, start: streakFirstMonth(mission, today) + '-01', end: today });
  const st = await streakState(db, member, mission, all, need, today);
  if (!st._due?.length) return { ok: true, rewardType: 'streak', granted: [], nothingDue: true };
  const res = await grantDueStreak(db, member, mission, st);
  return { ok: true, rewardType: 'streak', claimed: true, granted: res.filter(x => x.granted).map(x => ({ title: x.title, type: x.type, requiresReview: !!x.requiresReview })) };
}

// Elegibilidade (mesma regra das missões com moeda): "active" = qualquer contrato ativo da unidade;
// "selected" = um dos contratos escolhidos na missão. "all" libera todos.
export async function loyaltyEligible(db, member, mission, today) {
  if (mission.eligibility !== 'selected' && mission.eligibility !== 'active') return true;
  const units = mission.unit === 'club' ? ['bike', 'gym'] : [mission.unit || 'bike'];
  const allowed = new Set((mission.contracts || []).map(String));
  for (const unit of units) {
    const id = unit === 'gym' ? member.gym_client_id : member.evo_member_id;
    if (!id) continue;
    const r = await db.prepare("SELECT id_membership FROM evo_member_contracts WHERE unit=? AND evo_member_id=? AND (cancel_date IS NULL OR cancel_date='') AND (start_date IS NULL OR start_date='' OR substr(start_date,1,10)<=?) AND (end_date IS NULL OR end_date='' OR substr(end_date,1,10)>=?) AND lower(COALESCE(membership_status,'')) IN ('1','active','ativo')")
      .bind(unit, String(id), today, today).all();
    if ((r.results || []).some(x => mission.eligibility === 'active' || allowed.has(unit + ':' + x.id_membership) || allowed.has(String(x.id_membership)))) return true;
  }
  return false;
}

// Depois da sincronização de presenças: para quem acabou de completar o cartão do mês, entrega o
// Pop Crédito (quando é o prêmio) e dispara o fluxo de WhatsApp configurado na missão, uma vez por mês.
// sendFlow(member, evoId, mission, flowId) faz o envio pelo ChatPro e devolve o estado ('sent', ...).
export async function loyaltyAfterAttendance(db, { unit, evoIds, missions, today, grant, sendFlow, maxSends = 25 }) {
  const ids = [...new Set((evoIds || []).map(String).filter(x => /^\d{1,12}$/.test(x)))];
  const list = (missions || []).filter(m => isLoyalty(m) && m.status === 'Ativo' && (m.unit === unit || m.unit === 'club') && (!m.start || m.start <= today) && (!m.end || m.end >= today) && (m.goals || [])[0]);
  const out = { granted: 0, sent: 0, skipped: 0 };
  if (!ids.length || !list.length) return out;
  await db.prepare("CREATE TABLE IF NOT EXISTS club_whatsapp_mission_dispatch(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,mission_id TEXT NOT NULL,rule_key TEXT NOT NULL,flow_id INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'reserved',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(member_id,mission_id,rule_key))").run();
  let sends = 0;
  for (const mission of list) {
    const m = loyaltyWindow(mission, today), goal = mission.goals[0], need = Math.max(1, Number(goal.value || 1));
    const rules = (Array.isArray(mission.whatsappRules) ? mission.whatsappRules : []).map((r, ri) => ({ ri, enabled: r?.enabled === true, event: String(r?.event || 'presence'), threshold: Number(r?.threshold || need), flow: Number(r?.flowId) }))
      .filter(r => r.enabled && r.event === 'presence' && Number.isSafeInteger(r.threshold) && r.threshold >= 1 && Number.isSafeInteger(r.flow) && r.flow >= 1);
    // Mensagem de parabéns em texto (configurada na própria Missão Fidelidade), ao completar o cartão.
    const lm = mission.loyaltyMessage;
    if (lm && lm.enabled === true && String(lm.text || '').trim()) rules.push({ ri: 'msg', enabled: true, event: 'presence', threshold: need, flow: 0, text: String(lm.text) });
    const autoCredit = missionPopCreditReward(goal) && !loyaltyRewardError(goal);
    if (!rules.length && !autoCredit && !streakConfig(mission).rewardsEnabled) continue;
    const counts = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const r = await db.prepare('SELECT evo_member_id id,COUNT(DISTINCT substr(attendance_date,1,10)) n FROM evo_member_attendance WHERE unit=? AND evo_member_id IN (' + chunk.map(() => '?').join(',') + ') AND substr(attendance_date,1,10) BETWEEN ? AND ? GROUP BY evo_member_id')
        .bind(unit, ...chunk, m.start, m.end).all();
      for (const x of r.results || []) counts.set(String(x.id), Number(x.n));
    }
    for (const [evoId, n] of counts) {
      const due = rules.filter(r => n >= r.threshold);
      if (n < need && !due.length) continue;
      const member = await db.prepare('SELECT id,first_name,last_name,evo_member_id,gym_client_id FROM members WHERE CAST(' + (unit === 'gym' ? 'gym_client_id' : 'evo_member_id') + ' AS TEXT)=? LIMIT 1').bind(evoId).first();
      if (!member || !(await loyaltyEligible(db, member, mission, today))) { out.skipped++; continue; }
      // O prêmio precisa estar no saldo antes da mensagem dizer que está disponível.
      let creditOk = !autoCredit;
      if (autoCredit && n >= need) {
        const g = await grant(member, m, goal, n);
        creditOk = !!g?.ok;
        if (g?.claimed) out.granted++;
      }
      if (n >= need && streakConfig(mission).rewardsEnabled) {
        try {
          const all = await memberDays(db, member, { unit: mission.unit, start: streakFirstMonth(mission, today) + '-01', end: today });
          const st = await streakState(db, member, mission, all, need, today);
          out.streakGranted = (out.streakGranted || 0) + (await grantDueStreak(db, member, mission, st)).filter(x => x.granted).length;
        } catch { out.streakErrors = (out.streakErrors || 0) + 1; }
      }
      for (const r of due) {
        if (autoCredit && r.threshold >= need && !creditOk) continue;
        if (sends >= maxSends) return out;
        const ruleKey = r.text ? 'loyalty:' + m.month + ':msg' : 'loyalty:' + m.month + ':' + r.ri + ':' + r.threshold;
        const reserved = await db.prepare('INSERT OR IGNORE INTO club_whatsapp_mission_dispatch(member_id,mission_id,rule_key,flow_id) VALUES(?,?,?,?)').bind(member.id, String(mission.id), ruleKey, r.flow).run();
        if (!Number(reserved.meta?.changes || 0)) continue;
        sends++;
        let state = 'send_uncertain';
        try { state = await sendFlow(member, evoId, mission, r.flow, r.text ? loyaltyMessageText(r.text, { member, mission, days: n, month: m.month }) : null) || 'send_uncertain'; } catch { state = 'send_uncertain'; }
        await db.prepare('UPDATE club_whatsapp_mission_dispatch SET state=?,updated_at=CURRENT_TIMESTAMP WHERE member_id=? AND mission_id=? AND rule_key=?').bind(state, member.id, String(mission.id), ruleKey).run();
        if (state === 'sent') out.sent++;
      }
    }
  }
  return out;
}
