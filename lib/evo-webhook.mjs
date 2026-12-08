// EVO webhook receiver (test phase): stores each delivery as received.
// It makes no EVO request, so we can measure what the payload carries
// before deciding whether any follow-up lookup is needed.
const UNITS = new Set(['bike', 'gym']);
const MAX_BODY = 16384;

export async function ensureEvoWebhookTables(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS evo_webhook_secrets(unit TEXT PRIMARY KEY,secret_hash TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE TABLE IF NOT EXISTS evo_webhook_events(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,event_type TEXT,id_record TEXT,payload TEXT NOT NULL,received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_evo_webhook_events_type ON evo_webhook_events(unit,event_type,received_at)"),
    db.prepare("CREATE TABLE IF NOT EXISTS evo_webhook_rejections(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,reason TEXT NOT NULL,event_type TEXT,header_names TEXT,received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)")
  ]);
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(text) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)))); }
function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const pick = (o, ...keys) => { for (const k of keys) if (o && o[k] != null) return o[k]; return null; };

// Returns {status, body}. Path: /evo/webhook/{unit}; header x-clubpop-webhook carries the shared secret.
export async function handleEvoWebhook(db, unit, request) {
  if (!UNITS.has(unit)) return { status: 404, body: { ok: false, error: 'UNIDADE_INVALIDA' } };
  await ensureEvoWebhookTables(db);
  const row = await db.prepare("SELECT secret_hash FROM evo_webhook_secrets WHERE unit=?").bind(unit).first();
  const given = request.headers.get('x-clubpop-webhook') || '';
  const text = (await request.text()).slice(0, MAX_BODY);
  let data = null; try { data = JSON.parse(text); } catch {}
  const first = Array.isArray(data) ? data[0] : data;
  const reason = !row?.secret_hash ? 'SEM_SEGREDO_CADASTRADO' : !given ? 'CABECALHO_AUSENTE' : !sameHex(await sha256Hex(given), row.secret_hash) ? 'SEGREDO_INCORRETO' : null;
  if (reason) {
    // Audit only: header names (never values) and the event type, to tell a key problem from an EVO delivery problem.
    const names = [...request.headers.keys()].filter(n => /^[a-z0-9-]{1,60}$/.test(n)).sort().join(',').slice(0, 500);
    const type = String(pick(first, 'EventType', 'eventType') ?? '').slice(0, 80) || null;
    await db.batch([
      db.prepare("INSERT INTO evo_webhook_rejections(unit,reason,event_type,header_names) VALUES(?,?,?,?)").bind(unit, reason, type, names),
      db.prepare("DELETE FROM evo_webhook_rejections WHERE id <= (SELECT MAX(id) - 500 FROM evo_webhook_rejections)")
    ]);
    return { status: 401, body: { ok: false, error: 'NAO_AUTORIZADO' } };
  }
  const eventType = String(pick(first, 'EventType', 'eventType') ?? '').slice(0, 80) || null;
  const idRecord = pick(first, 'IdRecord', 'idRecord');
  await db.prepare("INSERT INTO evo_webhook_events(unit,event_type,id_record,payload) VALUES(?,?,?,?)")
    .bind(unit, eventType, idRecord == null ? null : String(idRecord).slice(0, 80), text || '').run();
  return { status: 200, body: { ok: true } };
}
