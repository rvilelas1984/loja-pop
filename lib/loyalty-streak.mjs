import { prizeServiceRef } from './mission-pop-credit.mjs';
// Sequência da Missão Fidelidade: meses seguidos completando o cartão do mês, com prêmios por nível
// (ex.: 6, 12, 18 meses). Tudo vem da configuração da missão (mission.streak), editada no admin:
//   enabled         mostra a sequência para o aluno (sem isso, nada de sequência)
//   rewardsEnabled  premia os níveis (sem isso, a sequência é só histórico)
//   tiers           [{months, rewards:[uma recompensa], rewardName}] até 8 níveis
//   afterLast       'restart' = depois do último nível os níveis valem de novo; 'continue' = só conta
//   grace           meses que o aluno pode falhar sem perder a sequência (0 a 3)
//   countFrom       'AAAA-MM': sequências contam a partir deste mês (botão "recomeçar sequências")
import { ensurePopBikeTables } from './pop-bike.mjs';

export const ym = d => String(d).slice(0, 7);
export const addMonths = (m, k) => { const [y, mo] = m.split('-').map(Number), t = y * 12 + (mo - 1) + k; return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0'); };

export function streakConfig(mission) {
  const s = mission?.streak && typeof mission.streak === 'object' ? mission.streak : {};
  const tiers = (Array.isArray(s.tiers) ? s.tiers : [])
    .map(t => ({ months: Number(t?.months), rewards: Array.isArray(t?.rewards) ? t.rewards.filter(r => r && r.type).slice(0, 1) : [], rewardName: String(t?.rewardName || '') }))
    .filter(t => Number.isInteger(t.months) && t.months >= 2 && t.months <= 60 && t.rewards.length)
    .sort((a, b) => a.months - b.months).slice(0, 8);
  return {
    enabled: s.enabled === true,
    rewardsEnabled: s.enabled === true && s.rewardsEnabled === true && tiers.length > 0,
    tiers,
    afterLast: s.afterLast === 'continue' ? 'continue' : 'restart',
    grace: Math.max(0, Math.min(3, Number.isInteger(Number(s.grace)) ? Number(s.grace) : 0)),
    countFrom: /^\d{4}-\d{2}$/.test(String(s.countFrom || '')) ? String(s.countFrom) : ''
  };
}

// Primeiro mês que conta: início da missão ou "recomeçar a partir de", o que for mais recente;
// no máximo 60 meses para trás.
export function streakFirstMonth(mission, today) {
  const cfg = streakConfig(mission), cur = ym(today);
  let first = mission.start ? ym(mission.start) : cur;
  if (cfg.countFrom && cfg.countFrom > first) first = cfg.countFrom;
  const floor = addMonths(cur, -59);
  return first < floor ? floor : first;
}

// days: lista de dias (AAAA-MM-DD) com aula desde streakFirstMonth. need: carimbos do cartão.
export function computeStreak(days, need, firstMonth, today, grace = 0) {
  const cur = ym(today), perMonth = new Map();
  for (const d of days || []) { const k = ym(d); perMonth.set(k, (perMonth.get(k) || 0) + 1); }
  const done = m => (perMonth.get(m) || 0) >= need;
  // Sequência atual: do mês atual para trás. O mês atual incompleto ainda não quebra nada.
  let count = 0, misses = 0, runStart = null;
  if (cur >= firstMonth && done(cur)) { count++; runStart = cur; }
  for (let m = addMonths(cur, -1); m >= firstMonth; m = addMonths(m, -1)) {
    if (done(m)) { count++; runStart = m; } else if (++misses > grace) break;
  }
  // Melhor sequência no período.
  let best = 0, run = 0, miss = 0;
  for (let m = firstMonth; m <= cur; m = addMonths(m, 1)) {
    if (done(m)) { run++; best = Math.max(best, run); }
    else if (m !== cur && ++miss > grace) { run = 0; miss = 0; }
  }
  best = Math.max(best, count);
  const months = [];
  for (let k = -5; k <= 0; k++) { const m = addMonths(cur, k); months.push({ month: m, days: perMonth.get(m) || 0, completed: done(m), current: k === 0, counted: m >= firstMonth }); }
  return { count, best, runStart, months, currentDays: perMonth.get(cur) || 0, currentDone: done(cur) };
}

// Níveis alcançados na sequência atual (com ciclos quando afterLast = 'restart') e o próximo.
export function streakTiers(cfg, count) {
  if (!cfg.tiers.length) return { reached: [], next: null };
  const last = cfg.tiers[cfg.tiers.length - 1].months, cycles = cfg.afterLast === 'restart' ? Math.floor(count / last) + 1 : 1;
  const reached = [];
  let next = null;
  for (let c = 0; c < cycles; c++) for (const t of cfg.tiers) {
    const target = c * last + t.months;
    if (target <= count) reached.push({ ...t, cycle: c, target });
    else if (!next || target < next.target) next = { ...t, cycle: c, target };
  }
  return { reached, next };
}

export const streakKey = (memberId, missionId, runStart, tier) => 'STREAK:' + memberId + ':' + missionId + ':' + runStart + ':' + tier.cycle + ':' + tier.months;

export async function grantedStreakKeys(db, keys) {
  const got = new Set();
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50);
    const r = await db.prepare('SELECT dedupe_key FROM redemptions WHERE dedupe_key IN (' + chunk.map(() => '?').join(',') + ')').bind(...chunk).all();
    for (const x of r.results || []) got.add(x.dedupe_key);
  }
  return got;
}

const rewardTitle = t => {
  const r = t.rewards[0] || {};
  if (r.type === 'pop_credit') { const n = Number(r.amount || 1); return n + (n === 1 ? ' Pop Crédito' : ' Pop Créditos'); }
  return String(t.rewardName || r.rewardName || r.name || 'Prêmio da sequência').replace(/\s*·\s*(Bike|Gym) Pop$/, '').slice(0, 120);
};

// Entrega um nível: Pop Crédito entra no saldo; os outros prêmios ficam em conferência (a recepção entrega).
export async function grantStreakTier(db, { member, mission, runStart, tier, now = Date.now() }) {
  const key = streakKey(member.id, mission.id, runStart, tier), r = tier.rewards[0], title = rewardTitle(tier);
  const details = String(mission.name || 'Missão Fidelidade').slice(0, 100) + ' · sequência de ' + tier.target + ' meses';
  const unit = String(mission.unit || 'bike');
  if (r.type === 'pop_credit') {
    const credits = Number(r.amount), days = r.days === '' || r.days == null ? 0 : Number(r.days);
    if (unit !== 'bike' || !Number.isInteger(credits) || credits < 1 || credits > 20 || !Number.isInteger(days) || days < 0 || days > 365) return { ok: false, error: 'POP_CREDITO_INVALIDO' };
    await ensurePopBikeTables(db);
    const res = await db.prepare("INSERT INTO redemptions(member_id,redemption_type,reference_id,status,source_type,source_id,title,details,unit,dedupe_key,completed_at) SELECT ?,'pop_credit',?,'COMPLETED','MISSION',?,?,?,'bike',?,CURRENT_TIMESTAMP WHERE NOT EXISTS(SELECT 1 FROM redemptions WHERE dedupe_key=?)")
      .bind(member.id, String(mission.id), 'streak:' + tier.target, title, details, key, key).run();
    if (!Number(res.meta?.changes || 0)) return { ok: true, alreadyGranted: true, key };
    await db.prepare('INSERT OR IGNORE INTO pop_credit_grants(id,member_id,unit,order_id,service_id,service_name,credits,expires_at) VALUES(?,?,?,NULL,?,?,?,?)')
      .bind('mission:' + key.slice(7), member.id, 'bike', prizeServiceRef(r), 'Prêmio de sequência: ' + details, credits, days ? new Date(now + days * 86400000).toISOString() : null).run();
    return { ok: true, granted: true, key, type: 'pop_credit', title };
  }
  const res = await db.prepare("INSERT INTO redemptions(member_id,redemption_type,reference_id,status,source_type,source_id,title,details,unit,dedupe_key) SELECT ?,?,?,'PENDING','MISSION',?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM redemptions WHERE dedupe_key=?)")
    .bind(member.id, String(r.type), String(mission.id), 'streak:' + tier.target, title, details, unit, key, key).run();
  if (!Number(res.meta?.changes || 0)) return { ok: true, alreadyGranted: true, key };
  const code = 'S' + crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
  await db.prepare("INSERT INTO vouchers(member_id,code,type,description,status,redemption_id,source_type,source_id,title,metadata_json) SELECT ?,?,?,?,'ACTIVE',r.id,'MISSION',?,?,? FROM redemptions r WHERE r.dedupe_key=? AND NOT EXISTS(SELECT 1 FROM vouchers v WHERE v.redemption_id=r.id)")
    .bind(member.id, code, String(r.type), title, 'streak:' + tier.target, title, JSON.stringify({ missionId: String(mission.id), streakMonths: tier.target, rewardId: r.rewardId || null, rewardType: r.type }), key).run();
  return { ok: true, granted: true, key, type: r.type, title, requiresReview: true };
}

// Estado completo da sequência para o app + níveis devidos ainda não entregues.
export async function streakState(db, member, mission, days, need, today) {
  const cfg = streakConfig(mission);
  if (!cfg.enabled) return { enabled: false };
  const first = streakFirstMonth(mission, today), s = computeStreak(days, need, first, today, cfg.grace);
  const { reached, next } = cfg.rewardsEnabled ? streakTiers(cfg, s.count) : { reached: [], next: null };
  const keys = s.runStart ? reached.map(t => streakKey(member.id, mission.id, s.runStart, t)) : [];
  const got = keys.length ? await grantedStreakKeys(db, keys) : new Set();
  const tiers = cfg.tiers.map(t => ({ months: t.months, name: rewardTitle(t), type: t.rewards[0]?.type }));
  const due = s.runStart ? reached.filter(t => !got.has(streakKey(member.id, mission.id, s.runStart, t))) : [];
  return {
    enabled: true, rewardsEnabled: cfg.rewardsEnabled, afterLast: cfg.afterLast, grace: cfg.grace, firstMonth: first,
    count: s.count, best: s.best, runStart: s.runStart, months: s.months, tiers,
    next: next ? { target: next.target, remaining: next.target - s.count, name: rewardTitle(next), currentDone: s.currentDone } : null,
    granted: reached.filter(t => got.has(streakKey(member.id, mission.id, s.runStart, t))).map(t => ({ target: t.target, name: rewardTitle(t) })),
    due: due.map(t => ({ target: t.target, name: rewardTitle(t) })),
    _due: due
  };
}

export async function grantDueStreak(db, member, mission, state, now = Date.now()) {
  const out = [];
  for (const t of state?._due || []) out.push(await grantStreakTier(db, { member, mission, runStart: state.runStart, tier: t, now }));
  return out;
}
