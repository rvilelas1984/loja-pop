// Fila do WhatsApp das missões. Missões não enviam direto: só colocam a mensagem na fila
// (club_whatsapp_mission_dispatch, state 'queued'). Quem envia é o motor único do WhatsApp
// (journey-engine.mjs), no mesmo ritmo das outras automações: no máximo 1 mensagem por minuto
// e nunca duas a menos de MIN_SEND_GAP_MS, contando jornadas, resgate, faltas e missões.
// Custo no D1 por minuto: 1 leitura pelo índice (state,id); nada quando a fila está vazia.
export const MISSION_QUEUE_MAX_AGE_MS = 3 * 86400000;
// Estados em que nada chegou ao ChatPro: o minuto continua livre para a próxima mensagem.
const NOT_CONTACTED = new Set(['phone_missing', 'phone_ambiguous', 'chatpro_off', 'contact_missing', 'lookup_failed', 'expired', 'invalid']);
let ready = false;
export async function setupMissionQueue(db) {
  if (ready) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS club_whatsapp_mission_dispatch(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,mission_id TEXT NOT NULL,rule_key TEXT NOT NULL,flow_id INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'reserved',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(member_id,mission_id,rule_key))").run();
  try { await db.prepare('ALTER TABLE club_whatsapp_mission_dispatch ADD COLUMN payload TEXT').run(); } catch (e) { if (!/duplicate column/i.test(String(e?.message || e))) throw e; }
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_mission_dispatch_state ON club_whatsapp_mission_dispatch(state,id)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_mission_dispatch_sent ON club_whatsapp_mission_dispatch(state,updated_at)').run();
  ready = true;
}
export function resetMissionQueueForTests() { ready = false; }

// Coloca na fila (uma vez só por aluno + missão + regra). Devolve true se entrou agora.
export async function queueMissionWhatsapp(db, { memberId, missionId, ruleKey, flow = 0, payload }) {
  await setupMissionQueue(db);
  const r = await db.prepare("INSERT OR IGNORE INTO club_whatsapp_mission_dispatch(member_id,mission_id,rule_key,flow_id,state,payload) VALUES(?,?,?,?,'queued',?)")
    .bind(memberId, String(missionId), ruleKey, Number(flow) || 0, JSON.stringify(payload || {})).run();
  return Number(r.meta?.changes || 0) > 0;
}

// Chamado pelo motor a cada minuto. send(payload) faz o envio e devolve o estado ('sent', 'phone_missing', ...).
// Devolve true se uma mensagem foi entregue ao ChatPro (ocupa o minuto).
export async function missionQueueTick(db, send, now = new Date(), { canSend = true } = {}) {
  if (!canSend || typeof send !== 'function') return false;
  await setupMissionQueue(db);
  const at = new Date(now).toISOString();
  for (let i = 0; i < 5; i++) {
    const row = await db.prepare("SELECT id,payload,created_at FROM club_whatsapp_mission_dispatch WHERE state='queued' ORDER BY id LIMIT 1").first();
    if (!row) return false;
    const claim = await db.prepare("UPDATE club_whatsapp_mission_dispatch SET state='sending',updated_at=? WHERE id=? AND state='queued'").bind(at, row.id).run();
    if (!Number(claim.meta?.changes || 0)) continue;
    let state = 'send_uncertain', payload = null;
    try { payload = JSON.parse(row.payload || 'null'); } catch {}
    const created = Date.parse(String(row.created_at || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(row.created_at)) ? '' : 'Z'));
    if (!payload || !payload.unit) state = 'invalid';
    else if (Number.isFinite(created) && +new Date(now) - created > MISSION_QUEUE_MAX_AGE_MS) state = 'expired';
    else { try { state = await send(payload) || 'send_uncertain'; } catch { state = 'send_uncertain'; } }
    await db.prepare('UPDATE club_whatsapp_mission_dispatch SET state=?,updated_at=? WHERE id=?').bind(state, new Date().toISOString(), row.id).run();
    if (!NOT_CONTACTED.has(state)) return true;
  }
  return false;
}
