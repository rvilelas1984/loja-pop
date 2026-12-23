// Pop Crédito como prêmio de missão (Bike Pop): ao resgatar a meta, o crédito entra direto no saldo
// do aluno (pop_credit_grants) e pode ser usado para reservar aula no Club Pop. Sem chamadas à EVO aqui:
// na reserva, o serviço escolhido na missão (serviceId) é vendido zerado na EVO.
import { ensurePopBikeTables } from './pop-bike.mjs';

export const MISSION_GRANT_PREFIX = 'mission:';
const fail = (error, status = 409) => ({ ok: false, error, status });

// Serviço do Pop Crédito de prêmio, gravado no crédito: 'evo:<id>' (serviço do catálogo da EVO, escolhido
// na missão) ou o id de um serviço do Club Pop (formato antigo).
export function prizeServiceRef(r) {
  const evo = Number(r?.evoServiceId);
  if (Number.isSafeInteger(evo) && evo > 0) return 'evo:' + evo;
  return r?.serviceId ? String(r.serviceId).slice(0, 80) : null;
}

export function missionPopCreditReward(goal) {
  const rewards = Array.isArray(goal?.rewards) ? goal.rewards.filter(x => x && x.type) : [];
  if (!rewards.some(x => x.type === 'pop_credit') && goal?.rewardType !== 'pop_credit') return null;
  if (rewards.length > 1) return { invalid: 'POP_CREDITO_DEVE_SER_UNICO_PREMIO_DA_META' };
  const r = rewards[0] || { amount: goal.rewardValue, days: goal.rewardDays };
  const credits = Number(r.amount), days = r.days === '' || r.days == null ? 0 : Number(r.days);
  if (!Number.isInteger(credits) || credits < 1 || credits > 20) return { invalid: 'POP_CREDITO_QUANTIDADE_INVALIDA' };
  if (!Number.isInteger(days) || days < 0 || days > 365) return { invalid: 'POP_CREDITO_VALIDADE_INVALIDA' };
  const serviceId = prizeServiceRef(r);
  return { credits, days, serviceId };
}

// progress(): valor atual da meta (lido do D1). today: AAAA-MM-DD no horário de Brasília.
export async function claimMissionPopCredit(db, { member, mission, goal, progress, today, now = Date.now() }) {
  const reward = missionPopCreditReward(goal);
  if (!reward) return fail('RECOMPENSA_NAO_E_POP_CREDITO');
  if (reward.invalid) return fail(reward.invalid);
  if (String(mission.unit || 'bike') !== 'bike') return fail('POP_CREDITO_SO_NA_BIKE_POP');
  if (mission.status && mission.status !== 'Ativo') return fail('MISSAO_FORA_DO_PERIODO');
  if (!mission.start || !mission.end || today < mission.start || today > mission.end) return fail('MISSAO_FORA_DO_PERIODO');
  if (!member?.evo_member_id) return fail('ALUNO_NAO_VINCULADO', 403);
  const period = mission.period === 'month' ? String(mission.start).slice(0, 7) : String(mission.start) + '_' + String(mission.end);
  const dedupe = 'POPCREDIT-MISSION:' + member.id + ':' + mission.id + ':' + goal.id + ':' + period;
  const old = await db.prepare('SELECT id,title,status FROM redemptions WHERE dedupe_key=? LIMIT 1').bind(dedupe).first();
  if (old) return { ok: true, alreadyClaimed: true, rewardType: 'pop_credit', credits: reward.credits, redemption: old, evoRequestsMade: 0 };
  const need = Number(goal.value || 0);
  if (!Number.isFinite(need) || need <= 0) return fail('META_INVALIDA');
  if (Number(await progress()) < need) return fail('META_AINDA_NAO_ATINGIDA');
  await ensurePopBikeTables(db);
  const gid = MISSION_GRANT_PREFIX + dedupe.slice('POPCREDIT-MISSION:'.length);
  const expires = reward.days ? new Date(now + reward.days * 86400000).toISOString() : null;
  const title = reward.credits + (reward.credits === 1 ? ' Pop Crédito' : ' Pop Créditos');
  const name = String(mission.name || 'Missão').slice(0, 120);
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits,expires_at) VALUES(?,?,?,NULL,?,?,?,?)')
      .bind(gid, member.id, 'bike', reward.serviceId, 'Prêmio de missão: ' + name, reward.credits, expires),
    db.prepare("INSERT INTO redemptions(member_id,redemption_type,reference_id,status,source_type,source_id,title,details,unit,dedupe_key,completed_at) SELECT ?,'pop_credit',?,'COMPLETED','MISSION',?,?,?,'bike',?,CURRENT_TIMESTAMP WHERE NOT EXISTS(SELECT 1 FROM redemptions WHERE dedupe_key=?)")
      .bind(member.id, String(mission.id), String(goal.id), title, name, dedupe, dedupe)
  ]);
  return { ok: true, claimed: true, rewardType: 'pop_credit', credits: reward.credits, expiresAt: expires, evoRequestsMade: 0 };
}
