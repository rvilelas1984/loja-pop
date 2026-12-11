// Agenda sob Demanda: resposta do aluno pelos botões do WhatsApp (fluxo do ChatPro).
// Antes do lembrete do prazo, o sistema grava no contato do ChatPro um código aleatório da reserva
// (campo personalizado) e dispara o fluxo com os botões. Cada botão chama o webhook com
// {"codigo": <campo>, "resposta": "vou" | "nao_vou"}. O código é a única credencial: vale só para
// aquela reserva, só enquanto ela está ativa e só antes do prazo para desistir.
// Leituras: 1 linha pelo índice do código por clique.
import { ensureDemandTables } from './demand-classes.mjs';
import { ensureDemandWhatsappTables } from './demand-whatsapp.mjs';

let ensured = false;
export async function ensureDemandReplyColumns(db) {
  await ensureDemandTables(db);
  if (ensured) return;
  const cols = new Set(((await db.prepare("SELECT name FROM pragma_table_info('demand_interests')").all()).results || []).map(r => r.name));
  for (const [c, t] of [['reply_code', 'TEXT'], ['wa_reply', 'TEXT'], ['wa_reply_at', 'INTEGER']])
    if (!cols.has(c)) { try { await db.prepare(`ALTER TABLE demand_interests ADD COLUMN ${c} ${t}`).run(); } catch {} }
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_reply_code ON demand_interests(reply_code) WHERE reply_code IS NOT NULL').run();
  ensured = true;
}
export function resetDemandReplyForTests() { ensured = false; }

// Configuração dos botões: guardada em demand_automations (chave 'buttons'), como as demais automações.
export async function buttonsConfig(db) {
  await ensureDemandWhatsappTables(db);
  const r = await db.prepare("SELECT enabled,template,updated_by,updated_at FROM demand_automations WHERE key='buttons'").first();
  let v = {}; try { v = JSON.parse(r?.template || '{}') || {}; } catch {}
  const flow = Number(v.flow) || null, field = Number(v.field) || null;
  return { enabled: !!r?.enabled && !!flow && !!field, flow, flowName: String(v.flowName || ''), field, fieldName: String(v.fieldName || ''),
    updatedBy: r?.updated_by || null, updatedAt: r?.updated_at || null };
}
export async function saveButtons(db, { enabled, flow, flowName, field, fieldName }, by, now = Date.now()) {
  await ensureDemandWhatsappTables(db);
  const f = Number(flow), k = Number(field);
  if (enabled && !(Number.isSafeInteger(f) && f > 0 && Number.isSafeInteger(k) && k > 0)) { const e = new Error('ESCOLHA_FLUXO_E_CAMPO'); e.status = 400; throw e; }
  const tpl = JSON.stringify({ flow: f > 0 ? f : null, flowName: String(flowName || '').slice(0, 80), field: k > 0 ? k : null, fieldName: String(fieldName || '').slice(0, 80) });
  await db.prepare("INSERT INTO demand_automations(key,enabled,template,updated_by,updated_at) VALUES('buttons',?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled,template=excluded.template,updated_by=excluded.updated_by,updated_at=excluded.updated_at")
    .bind(enabled ? 1 : 0, tpl, String(by || '').slice(0, 80), now).run();
  return buttonsConfig(db);
}

export function newReplyCode() {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return 'SD' + [...b].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
export async function issueReplyCode(db, interestId) {
  await ensureDemandReplyColumns(db);
  const code = newReplyCode();
  await db.prepare('UPDATE demand_interests SET reply_code=? WHERE id=?').bind(code, interestId).run();
  return code;
}

// Última chamada recebida (para conferir a configuração do ChatPro). Guarda só o corpo, sem cabeçalhos.
async function keepLast(db, raw, result, now) {
  const tpl = JSON.stringify({ at: now, body: String(raw || '').slice(0, 1500), result });
  await db.prepare("INSERT INTO demand_automations(key,enabled,template,updated_by,updated_at) VALUES('reply_last',0,?,'webhook',?) ON CONFLICT(key) DO UPDATE SET template=excluded.template,updated_at=excluded.updated_at").bind(tpl, now).run();
}
export async function lastReply(db) {
  await ensureDemandWhatsappTables(db);
  const r = await db.prepare("SELECT template FROM demand_automations WHERE key='reply_last'").first();
  try { return r ? JSON.parse(r.template) : null; } catch { return null; }
}

const CODE_RE = /SD[0-9A-F]{24}/;
// Procura o código e a resposta em qualquer lugar do corpo (o ChatPro pode aninhar os campos).
export function parseReply(raw) {
  let body = null; try { body = JSON.parse(raw); } catch {}
  const flat = [];
  const walk = (v, k = '') => { if (v && typeof v === 'object') { for (const [kk, vv] of Object.entries(v)) walk(vv, kk); } else if (v != null) flat.push([String(k).toLowerCase(), String(v)]); };
  walk(body ?? {});
  const code = (flat.map(([, v]) => v.toUpperCase().match(CODE_RE)?.[0]).find(Boolean)) || String(raw || '').toUpperCase().match(CODE_RE)?.[0] || null;
  const ans = (flat.find(([k]) => /resposta|answer|acao|action/.test(k))?.[1] || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z_ ]/g, '').trim();
  const resposta = /^(nao|nao_vou|nao vou|cancelar|desistir|no)$/.test(ans) ? 'nao_vou' : /^(vou|sim|confirmar|yes|vou_sim)$/.test(ans) ? 'vou' : null;
  return { code, resposta };
}

const first = p => String(p.first_name || '').trim().split(/\s+/)[0] || 'aluno';
const pad = n => String(n).padStart(2, '0');

// Webhook do ChatPro. Sempre responde 200 com {ok, resultado, mensagem}: a mensagem pode ser mostrada ao aluno
// pelo "Mapeamento de resposta" do fluxo.
export async function handleDemandReply(db, raw, now = Date.now()) {
  await ensureDemandReplyColumns(db);
  await ensureDemandWhatsappTables(db);
  const { code, resposta } = parseReply(raw);
  // notify: a quem o sistema manda a resposta pelo WhatsApp (só quando a reserva foi encontrada).
  let notify = null;
  const out = async (resultado, mensagem) => { try { await keepLast(db, raw, resultado, now); } catch {} return { ok: resultado === 'confirmado' || resultado === 'desistiu' || resultado === 'ja_respondido', resultado, mensagem, notify }; };
  if (!code) return out('sem_codigo', 'Não consegui identificar a sua reserva. Fale com a recepção, por favor.');
  if (!resposta) return out('sem_resposta', 'Não entendi a resposta. Use os botões da mensagem, por favor.');
  const p = await db.prepare(`SELECT i.id,i.class_id,i.member_id,i.status,i.bike,i.wa_reply,m.first_name,c.name,c.unit,c.status class_status,c.deadline_at
    FROM demand_interests i JOIN members m ON m.id=i.member_id JOIN demand_classes c ON c.id=i.class_id WHERE i.reply_code=?`).bind(code).first();
  if (!p) return out('codigo_invalido', 'Não encontrei essa reserva. Fale com a recepção, por favor.');
  notify = { memberId: p.member_id, unit: p.unit, name: String(p.first_name || '') };
  if (p.status !== 'active') return out('reserva_inativa', `${first(p)}, essa reserva não está mais ativa. Veja a Agenda sob Demanda no Club Pop.`);
  const bike = p.unit === 'bike' && p.bike ? `\n\nBike: 🚲 ${pad(p.bike)}` : '';
  if (resposta === 'vou') {
    if (p.wa_reply === 'vou') return out('ja_respondido', `✅ ${first(p)}, você já confirmou. Até lá!`);
    await db.prepare("UPDATE demand_interests SET wa_reply='vou',wa_reply_at=?,updated_at=? WHERE id=? AND status='active'").bind(now, now, p.id).run();
    return out('confirmado', `✅ Combinado, ${first(p)}! Você continua na lista da aula *${p.name}*.${bike}\n\nAté lá! 💜`);
  }
  // Não vou: só antes do prazo e com a aula ainda coletando interesse (sem custo). Depois, vale a regra da taxa.
  if (p.class_status !== 'open' || !(now < p.deadline_at))
    return out('prazo_encerrado', `${first(p)}, a turma de *${p.name}* já fechou e sua reserva está confirmada. Se não puder ir, fale com a recepção.`);
  const r = await db.prepare("UPDATE demand_interests SET status='withdrawn',withdrawn_at=?,wa_reply='nao_vou',wa_reply_at=?,updated_at=? WHERE id=? AND status='active'").bind(now, now, now, p.id).run();
  if (!(Number(r.meta?.changes) > 0)) return out('reserva_inativa', `${first(p)}, essa reserva não está mais ativa.`);
  await db.prepare('UPDATE demand_classes SET interested=MAX(interested-1,0),updated_at=? WHERE id=?').bind(now, p.class_id).run();
  return out('desistiu', `Tudo certo, ${first(p)}. Retiramos seu interesse na aula *${p.name}*.\n\nNada foi cobrado${p.unit === 'bike' && p.bike ? ' e a bike foi liberada' : ''}.\n\nAté a próxima! 💜`);
}
