// Aula experimental pelo link público (/aula-experimental): cadastro + código no WhatsApp, cadastro na
// EVO (aluno existente, prospect existente ou prospect novo), conversão em aluno ao gerar o Pix e, com o
// Pix aprovado, reserva automática da bike escolhida e confirmação no WhatsApp.
// O pagamento, o Pop Crédito, a venda na EVO e a reserva usam o mesmo caminho do check-in adicional.
import { isHoliday } from './pop-bike.mjs';
export const TRIAL_SERVICE = /experimental/i;
// Trial at Bike Pop: free on weekday mornings (booked on the EVO page), paid in the afternoon/evening,
// on Saturdays, Sundays and holidays (this page).
export const FREE_TRIAL_LINK = 'https://www.studiobikepop.com.br/evo/8347/page/landing-page/agenda/1/false';
export const MORNING_ENDS = '12:00';
export function freeMorningClass(date, time) {
  const wd = new Date(String(date).slice(0, 10) + 'T12:00:00Z').getUTCDay();
  return wd >= 1 && wd <= 5 && !isHoliday(date) && String(time || '').slice(0, 5) < MORNING_ENDS;
}
export const EVO_BRANCH = 8347;
const CODE_MINUTES = 10, CODE_TRIES = 5, HOLD_MINUTES = 60;
export const PARQ_LINK = 'https://evo-totem.w12app.com.br/evo/8347/site/parq';
// EVO state ids (GET /api/v2/states).
export const EVO_STATE = { AC: 1, AL: 2, AP: 3, AM: 4, BA: 5, CE: 6, DF: 7, ES: 8, GO: 9, MA: 10, MT: 11, MS: 12, MG: 13, PA: 14, PB: 15, PR: 16, PE: 17, PI: 18, RJ: 19, RN: 20, RS: 21, RO: 22, RR: 23, SC: 24, SP: 25, SE: 26, TO: 27 };

const fail = (message, status = 409, extra = {}) => Object.assign(new Error(message), { trial: true, status, ...extra });
const digits = v => String(v ?? '').replace(/\D/g, '');
export const isTrialService = s => !!s && TRIAL_SERVICE.test(String(s.name || ''));

export function cpfValid(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const dv = n => { let t = 0; for (let i = 0; i < n; i++) t += Number(cpf[i]) * (n + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
}
// Accepts 11 digits (DDD + number) or with the 55 country code; returns the 11/10 local digits.
export function localPhone(v) { let d = digits(v); if (/^55\d{10,11}$/.test(d)) d = d.slice(2); return /^\d{10,11}$/.test(d) ? d : ''; }
function birthIso(v) {
  const s = String(v || '').trim(), m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), iso = m ? m[3] + '-' + m[2] + '-' + m[1] : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso + 'T12:00:00Z'))) return '';
  return iso;
}

let ready = new WeakMap();
export function ensureTrialTables(db) {
  if (!ready.has(db)) ready.set(db, db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS trial_leads(id TEXT PRIMARY KEY,cpf_hash TEXT NOT NULL,cpf_last4 TEXT,first_name TEXT NOT NULL,last_name TEXT NOT NULL,phone TEXT NOT NULL,email TEXT NOT NULL,birth_date TEXT NOT NULL,ip_hash TEXT,code_hash TEXT,code_expires_at INTEGER,code_tries INTEGER NOT NULL DEFAULT 0,verified_at TEXT,member_id INTEGER,evo_member_id TEXT,evo_prospect_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE INDEX IF NOT EXISTS trial_leads_cpf ON trial_leads(cpf_hash,created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS trial_leads_ip ON trial_leads(ip_hash,created_at)"),
    // One pending choice (class + bike) per member: booked automatically when the Pix is approved.
    db.prepare("CREATE TABLE IF NOT EXISTS trial_holds(id TEXT PRIMARY KEY,member_id INTEGER NOT NULL,lead_id TEXT,service_id TEXT NOT NULL,id_configuration INTEGER NOT NULL,activity_date TEXT NOT NULL,bike INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',order_id TEXT,booking_id TEXT,error TEXT,created_at INTEGER NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE INDEX IF NOT EXISTS trial_holds_member ON trial_holds(member_id,state)")
  ]).then(async () => {
    // Billing address for the invoice (nota fiscal), asked on the signup.
    for (const c of ['zip_code', 'street', 'address_number', 'complement', 'district', 'city', 'uf', 'prospect_checked']) { try { await db.prepare('ALTER TABLE trial_leads ADD COLUMN ' + c + ' TEXT').run(); } catch {} }
    // CPF lookups on the first screen (rate limit and the EVO prospect found, so the signup does not ask again).
    await db.prepare("CREATE TABLE IF NOT EXISTS trial_lookups(id TEXT PRIMARY KEY,cpf_hash TEXT NOT NULL,ip_hash TEXT,result TEXT NOT NULL,evo_member_id TEXT,evo_prospect_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS trial_lookups_ip ON trial_lookups(ip_hash,created_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS trial_lookups_cpf ON trial_lookups(cpf_hash,created_at)").run();
    // Page visit that typed the CPF (links the funnel's "opened the page" to "typed the CPF").
    try { await db.prepare('ALTER TABLE trial_lookups ADD COLUMN session_id TEXT').run(); } catch {}
  }).catch(e => { ready.delete(db); throw e; }));
  return ready.get(db);
}

// EVO service sales of a trial at Bike Pop (reception or link), from the D1 copy of the EVO sales.
const EVO_TRIAL_SALE = "unit='bike' AND removed=0 AND lower(service_name) LIKE '%experimental%' AND lower(service_name) NOT LIKE '%massag%'";
async function evoTrialSale(db, memberIds, prospectIds) {
  const m = [...new Set(memberIds.filter(Boolean).map(String))], p = [...new Set(prospectIds.filter(Boolean).map(String))];
  if (!m.length && !p.length) return false;
  const cond = [m.length ? 'evo_member_id IN (' + m.map(() => '?').join(',') + ')' : null, p.length ? 'id_prospect IN (' + p.map(() => '?').join(',') + ')' : null].filter(Boolean).join(' OR ');
  try { return !!(await db.prepare('SELECT 1 FROM evo_member_service_sales WHERE ' + EVO_TRIAL_SALE + ' AND (' + cond + ') LIMIT 1').bind(...m, ...p).first()); }
  catch (e) { if (/no such table/i.test(String(e.message))) return false; throw e; }
}

// Who is this CPF? D1 only (EVO copy, Club Pop records, earlier trial signups); one EVO request only when
// D1 knows nothing about the CPF, to find a prospect (a trial bought at the reception by a prospect).
// deps.findPerson(cpf) → { evoMemberId, firstName, lastName, birthDate, phone, email, address } | null
async function identify(db, deps, cpf, cpfHash) {
  const member = await db.prepare("SELECT * FROM members WHERE cpf_hash=? LIMIT 1").bind(cpfHash).first();
  const person = await deps.findPerson?.(cpf) || null;
  const lead = await db.prepare("SELECT * FROM trial_leads WHERE cpf_hash=? AND verified_at IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(cpfHash).first();
  const evoMemberId = person?.evoMemberId || member?.evo_member_id || lead?.evo_member_id || null;
  if (evoMemberId && await deps.activeBike({ ...(member || {}), evo_member_id: evoMemberId })) return { status: 'student' };
  // Bought on this link: comes back to "Minhas aulas".
  const linkTrial = !!(member && await trialUsed(db, member.id));
  let prospectChecked = false, prospectId = lead?.evo_prospect_id || (await db.prepare("SELECT evo_prospect_id FROM trial_lookups WHERE cpf_hash=? AND evo_prospect_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(cpfHash).first())?.evo_prospect_id || null;
  if (!evoMemberId && !prospectId && !member && deps.evo) {
    const p = await deps.evo('/api/v1/prospects?' + new URLSearchParams({ document: cpf, take: '1' }), 'GET');
    const pl = Array.isArray(p?.data) ? p.data : [];
    if (p?.ok && pl[0]?.idProspect) prospectId = String(pl[0].idProspect);
    prospectChecked = !!p?.ok;
  }
  if (!linkTrial && await evoTrialSale(db, [evoMemberId], [prospectId])) return { status: 'used', evoMemberId, prospectId };
  const data = person ? { ...person, evoMemberId } : lead ? { evoMemberId, firstName: lead.first_name, lastName: lead.last_name, birthDate: lead.birth_date, phone: lead.phone, email: lead.email, address: { zip: lead.zip_code, street: lead.street, number: lead.address_number, complement: lead.complement, district: lead.district, city: lead.city, uf: lead.uf } } : null;
  if (!data) return { status: member ? 'member_only' : 'new', member, prospectId, prospectChecked };
  data.phone = localPhone(data.phone);
  return { status: data.phone ? 'found' : 'no_phone', data, member, prospectId, returning: linkTrial };
}

// First screen: the CPF alone. The answer shows no personal data beyond the first name and the phone's last digits.
export async function lookupTrial(db, deps, b, ipHash) {
  await ensureTrialTables(db);
  const cpf = digits(b.cpf);
  if (!cpfValid(cpf)) throw fail('CPF_INVALIDO', 400);
  const cpfHash = await deps.sha256(cpf);
  const recent = await db.prepare("SELECT COUNT(*) n FROM trial_lookups WHERE ip_hash=? AND created_at>datetime('now','-1 hour')").bind(ipHash).first();
  if (Number(recent?.n || 0) >= 20) throw fail('MUITAS_TENTATIVAS_TENTE_MAIS_TARDE', 429);
  const r = await identify(db, deps, cpf, cpfHash);
  const session = /^[\w.-]{8,64}$/.test(String(b.session || '')) ? String(b.session) : null;
  // 'returning': already bought on this link and came back to see the class (not part of the funnel).
  await db.prepare("INSERT INTO trial_lookups(id,cpf_hash,ip_hash,result,evo_member_id,evo_prospect_id,session_id) VALUES(?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(), cpfHash, ipHash, r.returning ? 'returning' : r.status, r.data?.evoMemberId ? String(r.data.evoMemberId) : r.evoMemberId ? String(r.evoMemberId) : null, r.prospectId ? String(r.prospectId) : null, session).run();
  if (r.status === 'found') return { status: 'found', firstName: r.data.firstName || '', phoneEnd: r.data.phone.slice(-4), needAddress: !/^\d{8}$/.test(digits(r.data.address?.zip)) || !r.data.address?.number, returning: r.returning };
  return { status: r.status === 'member_only' ? 'new' : r.status };
}

// Step 1: personal data → 4-digit code on the student's WhatsApp.
// deps: { sha256, sendText(phone11, text, name), activeBike(memberRow) → bool, knownPhones(memberRow) → [phones], now }
export async function startTrial(db, deps, b, ipHash) {
  await ensureTrialTables(db);
  if (b.existing === true) return startExisting(db, deps, b, ipHash);
  const cpf = digits(b.cpf), phone = localPhone(b.phone), email = String(b.email || '').trim().toLowerCase(), birth = birthIso(b.birthDate);
  const name = String(b.name || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120), parts = name.split(' ');
  if (parts.length < 2 || name.length < 5) throw fail('NOME_COMPLETO_OBRIGATORIO', 400);
  if (!cpfValid(cpf)) throw fail('CPF_INVALIDO', 400);
  if (!phone) throw fail('CELULAR_INVALIDO', 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail('EMAIL_INVALIDO', 400);
  const age = birth ? Math.floor((deps.now() - Date.parse(birth + 'T12:00:00Z')) / 31557600000) : NaN;
  if (!(age >= 12 && age <= 100)) throw fail('DATA_NASCIMENTO_INVALIDA', 400);
  if (b.whatsappOptIn !== true) throw fail('ACEITE_O_WHATSAPP', 400);
  const addr = billingAddress(b);
  const cpfHash = await deps.sha256(cpf);
  const recent = await db.prepare("SELECT SUM(CASE WHEN ip_hash=? THEN 1 ELSE 0 END) ip,SUM(CASE WHEN cpf_hash=? THEN 1 ELSE 0 END) cpf FROM trial_leads WHERE created_at>datetime('now','-1 hour')").bind(ipHash, cpfHash).first();
  if (Number(recent?.ip || 0) >= 10 || Number(recent?.cpf || 0) >= 4) throw fail('MUITAS_TENTATIVAS_TENTE_MAIS_TARDE', 429);
  const who = await identify(db, deps, cpf, cpfHash);
  if (who.status === 'student') throw fail('VOCE_JA_E_ALUNO_USE_O_CLUB_POP');
  if (who.status === 'used') throw fail('AULA_EXPERIMENTAL_JA_FEITA');
  // Known in D1: the code goes to the phone on file (startExisting), never to a phone typed here.
  if (who.status === 'found' || who.status === 'no_phone') throw fail('FALE_COM_A_RECEPCAO');
  const member = who.member;
  if (member) {
    if (await deps.activeBike(member)) throw fail('VOCE_JA_E_ALUNO_USE_O_CLUB_POP');
    // An existing person only continues with the phone already on file (nobody books in someone else's name).
    const known = (await deps.knownPhones(member)).map(localPhone).filter(Boolean);
    if (!known.includes(phone)) throw fail('FALE_COM_A_RECEPCAO');
  }
  const id = crypto.randomUUID(), code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  await db.prepare("INSERT INTO trial_leads(id,cpf_hash,cpf_last4,first_name,last_name,phone,email,birth_date,ip_hash,code_hash,code_expires_at,member_id,evo_prospect_id,prospect_checked,zip_code,street,address_number,complement,district,city,uf) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, cpfHash, cpf.slice(-4), parts[0], parts.slice(1).join(' '), phone, email, birth, ipHash, await deps.sha256(id + ':' + code), deps.now() + CODE_MINUTES * 60000, member?.id || null, who.prospectId ? String(who.prospectId) : null, who.prospectChecked ? '1' : null, addr.zip, addr.street, addr.number, addr.complement, addr.district, addr.city, addr.uf).run();
  try { await deps.sendText(phone, CODE_TEXT(code), name, { label: 'Código de verificação' }); }
  catch (e) { throw fail('WHATSAPP_INDISPONIVEL', 502, { detail: String(e.message || e).slice(0, 80) }); }
  return { leadId: id, phoneEnd: phone.slice(-4), cpf };
}

const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// CEP + number (+ complement); street, district, city and UF come from the CEP lookup on the page.
export function billingAddress(b) {
  const zip = digits(b.zipCode), number = clean(b.addressNumber, 10), uf = clean(b.uf, 2).toUpperCase();
  if (!/^\d{8}$/.test(zip)) throw fail('CEP_INVALIDO', 400);
  if (!number) throw fail('NUMERO_OBRIGATORIO', 400);
  return { zip, number, complement: clean(b.complement, 60) || null, street: clean(b.street, 120) || null, district: clean(b.district, 60) || null, city: clean(b.city, 60) || null, uf: EVO_STATE[uf] ? uf : null };
}
const CODE_TEXT = code => '🚲 *Bike Pop*\n\nSeu código para a aula experimental: *' + code + '*\n\nVale por ' + CODE_MINUTES + ' minutos. Se não foi você, ignore esta mensagem.';

// Coming back (another phone or browser): CPF only → code on the WhatsApp confirmed before → "Minhas aulas".
export async function startTrialReturning(db, deps, b, ipHash) {
  await ensureTrialTables(db);
  const cpf = digits(b.cpf);
  if (!cpfValid(cpf)) throw fail('CPF_INVALIDO', 400);
  const cpfHash = await deps.sha256(cpf);
  const recent = await db.prepare("SELECT SUM(CASE WHEN ip_hash=? THEN 1 ELSE 0 END) ip,SUM(CASE WHEN cpf_hash=? THEN 1 ELSE 0 END) cpf FROM trial_leads WHERE created_at>datetime('now','-1 hour')").bind(ipHash, cpfHash).first();
  if (Number(recent?.ip || 0) >= 10 || Number(recent?.cpf || 0) >= 4) throw fail('MUITAS_TENTATIVAS_TENTE_MAIS_TARDE', 429);
  const prev = await db.prepare("SELECT * FROM trial_leads WHERE cpf_hash=? AND verified_at IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(cpfHash).first();
  if (!prev) throw fail('CADASTRO_NAO_ENCONTRADO', 404);
  const id = crypto.randomUUID(), code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  await db.prepare("INSERT INTO trial_leads(id,cpf_hash,cpf_last4,first_name,last_name,phone,email,birth_date,ip_hash,code_hash,code_expires_at,member_id,evo_member_id,evo_prospect_id,zip_code,street,address_number,complement,district,city,uf) SELECT ?,cpf_hash,cpf_last4,first_name,last_name,phone,email,birth_date,?,?,?,member_id,evo_member_id,evo_prospect_id,zip_code,street,address_number,complement,district,city,uf FROM trial_leads WHERE id=?")
    .bind(id, ipHash, await deps.sha256(id + ':' + code), deps.now() + CODE_MINUTES * 60000, prev.id).run();
  try { await deps.sendText(prev.phone, CODE_TEXT(code), prev.first_name + ' ' + prev.last_name, { label: 'Código de verificação' }); }
  catch (e) { throw fail('WHATSAPP_INDISPONIVEL', 502, { detail: String(e.message || e).slice(0, 80) }); }
  return { leadId: id, phoneEnd: String(prev.phone).slice(-4) };
}

// One trial per person: any trial package already bought (credits granted) blocks a new purchase.
export async function trialUsed(db, memberId) {
  try { return !!(await db.prepare("SELECT 1 FROM pop_credit_grants WHERE member_id=? AND lower(service_name) LIKE '%experimental%' LIMIT 1").bind(memberId).first()); }
  catch (e) { if (/no such table/i.test(String(e.message))) return false; throw e; }
}

// Known person (EVO copy in D1 or an earlier trial): data from the record, code to the phone on file.
async function startExisting(db, deps, b, ipHash) {
  const cpf = digits(b.cpf);
  if (!cpfValid(cpf)) throw fail('CPF_INVALIDO', 400);
  if (b.whatsappOptIn !== true) throw fail('ACEITE_O_WHATSAPP', 400);
  const cpfHash = await deps.sha256(cpf);
  const recent = await db.prepare("SELECT SUM(CASE WHEN ip_hash=? THEN 1 ELSE 0 END) ip,SUM(CASE WHEN cpf_hash=? THEN 1 ELSE 0 END) cpf FROM trial_leads WHERE created_at>datetime('now','-1 hour')").bind(ipHash, cpfHash).first();
  if (Number(recent?.ip || 0) >= 10 || Number(recent?.cpf || 0) >= 4) throw fail('MUITAS_TENTATIVAS_TENTE_MAIS_TARDE', 429);
  const who = await identify(db, deps, cpf, cpfHash);
  if (who.status === 'student') throw fail('VOCE_JA_E_ALUNO_USE_O_CLUB_POP');
  if (who.status === 'used') throw fail('AULA_EXPERIMENTAL_JA_FEITA');
  if (who.status !== 'found') throw fail('FALE_COM_A_RECEPCAO');
  const d = who.data, a = d.address || {};
  const addr = /^\d{8}$/.test(digits(a.zip)) && a.number ? { zip: digits(a.zip), number: clean(a.number, 10), complement: clean(a.complement, 60) || null, street: clean(a.street, 120) || null, district: clean(a.district, 60) || null, city: clean(a.city, 60) || null, uf: EVO_STATE[String(a.uf || '').toUpperCase()] ? String(a.uf).toUpperCase() : null } : billingAddress(b);
  const first = clean(d.firstName, 60) || 'Aluno', last = clean(d.lastName, 80) || '-';
  const id = crypto.randomUUID(), code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  await db.prepare("INSERT INTO trial_leads(id,cpf_hash,cpf_last4,first_name,last_name,phone,email,birth_date,ip_hash,code_hash,code_expires_at,member_id,evo_member_id,evo_prospect_id,zip_code,street,address_number,complement,district,city,uf) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, cpfHash, cpf.slice(-4), first, last, d.phone, String(d.email || '').trim().toLowerCase(), String(d.birthDate || '').slice(0, 10), ipHash, await deps.sha256(id + ':' + code), deps.now() + CODE_MINUTES * 60000, who.member?.id || null, d.evoMemberId ? String(d.evoMemberId) : null, who.prospectId ? String(who.prospectId) : null, addr.zip, addr.street, addr.number, addr.complement, addr.district, addr.city, addr.uf).run();
  try { await deps.sendText(d.phone, CODE_TEXT(code), first + ' ' + last, { label: 'Código de verificação' }); }
  catch (e) { throw fail('WHATSAPP_INDISPONIVEL', 502, { detail: String(e.message || e).slice(0, 80) }); }
  return { leadId: id, phoneEnd: d.phone.slice(-4), cpf };
}

// Step 2: code ok → Club Pop record (no PIN, no Club Pop access), EVO record and a session limited to the trial.
// deps: { sha256, evo(path,method,opts), createSession(memberId) → {token,expiresAt}, now }
export async function verifyTrial(db, deps, b, cpf) {
  await ensureTrialTables(db);
  const lead = await db.prepare("SELECT * FROM trial_leads WHERE id=?").bind(String(b.leadId || '')).first();
  if (!lead || lead.verified_at) throw fail('CODIGO_EXPIRADO_PECA_OUTRO');
  if (Number(lead.code_tries) >= CODE_TRIES || Number(lead.code_expires_at) < deps.now()) throw fail('CODIGO_EXPIRADO_PECA_OUTRO');
  await db.prepare("UPDATE trial_leads SET code_tries=code_tries+1 WHERE id=?").bind(lead.id).run();
  if (await deps.sha256(lead.id + ':' + digits(b.code)) !== lead.code_hash) throw fail('CODIGO_INCORRETO', 400, { triesLeft: CODE_TRIES - Number(lead.code_tries) - 1 });
  if (await deps.sha256(digits(cpf)) !== lead.cpf_hash) throw fail('CODIGO_EXPIRADO_PECA_OUTRO');
  let member = lead.member_id ? await db.prepare("SELECT * FROM members WHERE id=?").bind(lead.member_id).first() : await db.prepare("SELECT * FROM members WHERE cpf_hash=?").bind(lead.cpf_hash).first();
  const evo = await findEvo(deps, digits(cpf), member, lead);
  if (!member) {
    const r = await db.prepare("INSERT INTO members(evo_member_id,cpf_hash,cpf_last4,first_name,last_name,email,birth_date) VALUES(?,?,?,?,?,?,?)")
      .bind(evo.idMember && !(await taken(db, evo.idMember)) ? Number(evo.idMember) : null, lead.cpf_hash, lead.cpf_last4, lead.first_name, lead.last_name, lead.email, lead.birth_date).run();
    member = await db.prepare("SELECT * FROM members WHERE id=?").bind(Number(r.meta?.last_row_id)).first();
  } else if (!member.evo_member_id && evo.idMember && !(await taken(db, evo.idMember))) {
    await db.prepare("UPDATE members SET evo_member_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND evo_member_id IS NULL").bind(Number(evo.idMember), member.id).run();
  }
  await db.prepare("UPDATE trial_leads SET verified_at=CURRENT_TIMESTAMP,member_id=?,evo_member_id=?,evo_prospect_id=? WHERE id=?")
    .bind(member.id, evo.idMember ? String(evo.idMember) : null, evo.idProspect ? String(evo.idProspect) : null, lead.id).run();
  const s = await deps.createSession(member.id);
  return { token: s.token, expiresAt: s.expiresAt, firstName: lead.first_name };
}
async function taken(db, idMember) { return !!(await db.prepare("SELECT 1 FROM members WHERE evo_member_id=?").bind(Number(idMember)).first()); }

// EVO: member with this CPF → prospect with this CPF → new prospect (at most 3 requests, once per person).
async function findEvo(deps, cpf, member, lead) {
  if (member?.evo_member_id) return { idMember: Number(member.evo_member_id) };
  if (lead.evo_member_id) return { idMember: Number(lead.evo_member_id) };
  if (lead.evo_prospect_id) return { idProspect: Number(lead.evo_prospect_id) };
  const prior = await deps.priorProspect?.(lead.cpf_hash);
  if (prior) return { idProspect: Number(prior) };
  if (!cpf) throw fail('CPF_INVALIDO', 400);
  const m = await deps.evo('/api/v2/members?' + new URLSearchParams({ document: cpf, take: '1', idBranch: String(EVO_BRANCH) }), 'GET');
  const ml = Array.isArray(m?.data) ? m.data : Array.isArray(m?.data?.list) ? m.data.list : [];
  const found = ml.find(x => digits(x.document || x.cpf) === cpf) || (ml.length === 1 ? ml[0] : null);
  if (m?.ok && found?.idMember) return { idMember: Number(found.idMember) };
  // Already searched on the CPF screen a moment ago: no second request.
  if (!lead.prospect_checked) {
    const p = await deps.evo('/api/v1/prospects?' + new URLSearchParams({ document: cpf, take: '1' }), 'GET');
    const pl = Array.isArray(p?.data) ? p.data : [];
    if (p?.ok && pl[0]?.idProspect) return { idProspect: Number(pl[0].idProspect) };
  }
  const [y, mo, d] = String(lead.birth_date).split('-');
  const body = { name: lead.first_name, lastName: lead.last_name, email: lead.email, ddi: '55', cellphone: lead.phone, birthday: y + '-' + mo + '-' + d, cpf, idBranch: EVO_BRANCH, notes: 'Aula experimental pelo link do Club Pop', currentStep: 'Aula experimental' };
  if (lead.zip_code) Object.assign(body, { zipCode: lead.zip_code, address: lead.street || undefined, number: lead.address_number || undefined, complement: lead.complement || undefined, neighborhood: lead.district || undefined, city: lead.city || undefined, idState: EVO_STATE[lead.uf] || undefined });
  const c = await deps.evo('/api/v1/prospects', 'POST', { body });
  const idProspect = Number(c?.data?.idProspect ?? c?.data);
  if (!c?.ok || !Number.isSafeInteger(idProspect) || idProspect < 1) throw fail('EVO_CADASTRO_FALHOU', 502, { detail: String(c?.status || '') });
  return { idProspect };
}

// Step 5: before the Pix, save the chosen class/bike and make sure the person is an EVO member
// (the prospect is converted here: the sale and the booking need an idMember).
export async function prepareTrial(db, deps, member, b) {
  await ensureTrialTables(db);
  const svc = (await deps.services()).find(s => String(s.id) === String(b.serviceId));
  if (!isTrialService(svc) || svc.status !== 'Ativo') throw fail('SERVICO_INDISPONIVEL');
  const idConfiguration = Number(b.idConfiguration), date = String(b.date || ''), bike = Number(b.bike);
  if (!Number.isInteger(idConfiguration) || idConfiguration < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(bike) || bike < 1) throw fail('PARAMETROS_INVALIDOS', 400);
  if (b.acceptedPolicy !== true) throw fail('ACEITE_A_POLITICA_DE_CANCELAMENTO', 400);
  if (await trialUsed(db, member.id)) throw fail('AULA_EXPERIMENTAL_JA_UTILIZADA');
  if (!member.evo_member_id) {
    const lead = await db.prepare("SELECT * FROM trial_leads WHERE member_id=? AND verified_at IS NOT NULL AND evo_prospect_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(member.id).first();
    if (!lead) throw fail('CADASTRO_EVO_NAO_ENCONTRADO');
    const r = await deps.evo('/api/v1/prospects/convert?' + new URLSearchParams({ idProspect: String(lead.evo_prospect_id), idBranch: String(EVO_BRANCH) }), 'POST', { body: {} });
    const idMember = Number(r?.data?.idMember ?? r?.data);
    if (!r?.ok || !Number.isSafeInteger(idMember) || idMember < 1) throw fail('EVO_CADASTRO_FALHOU', 502, { detail: String(r?.status || '') });
    await db.batch([
      db.prepare("UPDATE members SET evo_member_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND evo_member_id IS NULL").bind(idMember, member.id),
      db.prepare("UPDATE trial_leads SET evo_member_id=? WHERE id=?").bind(String(idMember), lead.id)
    ]);
    member.evo_member_id = idMember;
  }
  await db.batch([
    db.prepare("UPDATE trial_holds SET state='replaced',updated_at=CURRENT_TIMESTAMP WHERE member_id=? AND state='waiting'").bind(member.id),
    db.prepare("INSERT INTO trial_holds(id,member_id,service_id,id_configuration,activity_date,bike,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(), member.id, String(svc.id), idConfiguration, date, bike, deps.now())
  ]);
  return { ok: true, evoMemberId: member.evo_member_id };
}

// After the Pix is approved and the Pop Credits are granted: book the saved bike and confirm on WhatsApp.
// deps: { book(member, body) → booking, sendText(phone, text, name), now, link }
export async function afterTrialPayment(db, deps, order) {
  await ensureTrialTables(db);
  const hold = await db.prepare("SELECT * FROM trial_holds WHERE member_id=? AND service_id=? AND state='waiting' AND created_at>? ORDER BY created_at DESC LIMIT 1").bind(order.member_id, String(order.item_id), deps.now() - HOLD_MINUTES * 60000).first();
  if (!hold) return null;
  const claim = await db.prepare("UPDATE trial_holds SET state='booking',order_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='waiting'").bind(order.id, hold.id).run();
  if (!Number(claim.meta?.changes)) return null;
  const member = await db.prepare("SELECT * FROM members WHERE id=?").bind(order.member_id).first();
  const lead = await db.prepare("SELECT * FROM trial_leads WHERE member_id=? AND verified_at IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(order.member_id).first();
  let booking = null, error = null;
  try { booking = await deps.book(member, { idConfiguration: hold.id_configuration, date: hold.activity_date, bike: hold.bike, acceptedPolicy: true }); }
  catch (e) { error = String(e.message || 'FALHA_NA_RESERVA').slice(0, 80); }
  await db.prepare("UPDATE trial_holds SET state=?,booking_id=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(booking ? 'booked' : 'failed', booking?.id || null, error, hold.id).run();
  if (lead?.phone) {
    const text = booking ? trialBookedText(lead.first_name, booking, deps.link) : '🚲 *Bike Pop*\n\nOlá, ' + lead.first_name + '! Seu pagamento foi confirmado, mas a bike ' + String(hold.bike).padStart(2, '0') + ' foi ocupada antes. Escolha outra bike ou horário pelo link:\n' + deps.link;
    try { await deps.sendText(lead.phone, text, lead.first_name + ' ' + lead.last_name, { label: booking ? 'Confirmação do agendamento' : 'Pagamento confirmado sem reserva' }); } catch (e) { console.error('TRIAL_WHATSAPP', String(e.message || e).slice(0, 80)); }
  }
  return { state: booking ? 'booked' : 'failed', booking, error };
}
function brDate(iso) { const [y, m, d] = String(iso).split('-'); return d + '/' + m + '/' + y; }
export function trialBookedText(first, b, link) {
  return ['🚲 *Bike Pop | Aula experimental confirmada!*', '', 'Olá, ' + first + '! Sua aula está reservada:', '', '📅 ' + brDate(b.date) + ' às ' + b.time, '🚴 ' + (b.activity || 'Bike Pop') + (b.instructor ? ' com ' + b.instructor : ''), '🔢 Bike ' + String(b.bike).padStart(2, '0'), '', '⏰ Chegue *15 minutos antes* para o professor ajustar a sua bike.', '👕 Roupa leve de treino e tênis fechado', '💧 Garrafinha de água', '🧺 Toalha de rosto', '', 'Cancelamentos: até 3 horas antes (12 horas em fins de semana e feriados).', '', '📋 Antes da aula, preencha o formulário de saúde (PAR-Q):', PARQ_LINK, '', 'Para ver, cancelar ou reservar as próximas aulas do pacote:', link].join('\n');
}

export async function trialStatus(db, member) {
  await ensureTrialTables(db);
  const h = await db.prepare("SELECT state,order_id,booking_id,error,bike,activity_date FROM trial_holds WHERE member_id=? ORDER BY created_at DESC LIMIT 1").bind(member.id).first();
  return { trialUsed: await trialUsed(db, member.id), parqLink: PARQ_LINK, hold: h ? { state: h.state, orderId: h.order_id, bookingId: h.booking_id, error: h.error, bike: h.bike, date: h.activity_date } : null };
}
