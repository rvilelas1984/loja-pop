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
  const days = active ? await memberDays(db, member, m) : [];
  let claimed = false;
  if (goal) {
    const [a, b] = loyaltyClaimKeys(member.id, m, goal);
    claimed = !!(await db.prepare('SELECT 1 FROM redemptions WHERE dedupe_key IN (?,?) LIMIT 1').bind(a, b).first());
  }
  return { ok: true, loyalty: true, month: m.month, start: m.start, end: m.end, stamps: days.length, days, need, completed: days.length >= need, claimed, goalId: goal ? String(goal.id) : null };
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
