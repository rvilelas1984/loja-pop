// Página Vendas do admin: contratos e serviços vendidos + contratos ativos.
// Somente leitura do D1 (espelhos já sincronizados da EVO). Nenhuma chamada à EVO.
//  - Contratos vendidos: evo_member_contract_sales (vendas /api/v2/sales: data da venda + início do contrato),
//    completado por evo_member_contracts para vendas que ainda não estão no espelho de vendas.
//  - Contratos ativos: evo_member_contracts (varredura de contratos, Bike e Gym).
//  - Serviços vendidos: evo_member_service_sales (sincronização de vendas /api/v2/sales).
//  - Recebimentos: evo_sale_receivables (vendas) + recebíveis dentro dos contratos ativos, sem duplicar.
// Contratos adicionais de R$ 0 (ex.: massagem que acompanha o plano) não contam como venda.
// Venda ≠ recebimento: a venda conta no dia em que foi feita; o dinheiro conta no dia em que é recebido.
// Regra de unidade: bike = só Bike, gym = só Gym, club = soma das duas.

const DATE_RE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const dateOK = s => DATE_RE.test(String(s || "")) && !Number.isNaN(Date.parse(s + "T12:00:00Z"));
const AGG_NAMES = new Set(["WELLHUB (GYMPASS)", "TOTALPASS"]);
// Categoria 4 = Wellhub/Gympass, 5 = TotalPass (mesma convenção do espelho de alunos).
export const isAggregator = (categoryId, name) => ["4", "5"].includes(String(categoryId ?? "")) || AGG_NAMES.has(String(name || "").trim().toUpperCase());

export function salesUnits(requested, allowed) {
  const want = requested === "club" ? ["bike", "gym"] : ["bike", "gym"].includes(requested) ? [requested] : null;
  if (!want) return { error: "UNIDADE_INVALIDA" };
  const ok = Array.isArray(allowed) && allowed.length ? want.filter(u => allowed.includes(u)) : want;
  if (!ok.length) return { error: "UNIDADE_NAO_AUTORIZADA" };
  return { units: ok };
}

export function validateRange(from, to) {
  if (!dateOK(from) || !dateOK(to) || from > to) return "PERIODO_INVALIDO";
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 800) return "PERIODO_MAXIMO_800_DIAS";
  return null;
}

import { ensureServiceSalesTables } from "./service-sales-sync.mjs";

// Itens vendidos por sessão vêm como "Plano X (8 sessões)": agrupa com o nome do contrato.
export const contractName = n => String(n || "").replace(/\s*\(\s*\d+\s+sess(?:ões|oes|ão|ao)\s*\)\s*$/i, "").replace(/\(\s+/g, "(").replace(/\s+/g, " ").trim();

const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };

// A EVO manda o repasse dos agregadores (Wellhub/TotalPass) como forma de pagamento sem nome, só o código 15.
export const paymentType = pt => (String(pt ?? "").trim() === "15" ? "RepasseAgregador" : String(pt ?? "").trim());

// Recebível ainda não pago, fora o saldo devedor: Pix agendado/recorrente, transferência ou boleto a cobrar.
// Nas vendas a EVO marca status "open" (sem data de recebimento); nos contratos não há status, só a data de recebimento vazia.
const CASH_LIKE = new Set(["Pix", "TransferenciaDeposito", "Dinheiro", "Boleto"]);
export function isUnpaid(r) {
  const pt = String(r.pt || "");
  if (pt === "SaldoDevedor" || pt === "CreditoVenda" || r.rd) return false;
  const st = String(r.st || "").toLowerCase();
  if (st) return st === "open" || st === "expired";
  return r.rd === null && CASH_LIKE.has(pt);
}

// Classifica um recebível: recebido (dinheiro já entrou), agendado (ex.: parcela de cartão a cair),
// previsto (Pix agendado ou cobrança futura ainda não paga), aberto (saldo devedor ou cobrança vencida não paga) ou credito (crédito de venda anterior, não é entrada de caixa).
export function receiptKind(r, today) {
  const pt = String(r.pt || "");
  if (pt === "SaldoDevedor") return num(r.v) > 0 ? "aberto" : null;
  if (pt === "CreditoVenda") return "credito";
  if (isUnpaid(r)) return String(r.d || "").slice(0, 10) > today ? "previsto" : "aberto";
  return String(r.d || "").slice(0, 10) > today ? "agendado" : "recebido";
}

// Quanto de uma venda o aluno já pagou: tudo menos saldo devedor e cobranças ainda não pagas (Pix agendado), inclusive cartão aprovado que ainda vai cair
// e crédito de venda anterior (a venda está quitada, só não é dinheiro novo).
export function paidOf(list) {
  let t = 0;
  for (const r of list || []) if (String(r.pt || "") !== "SaldoDevedor" && !isUnpaid(r)) t += num(r.v);
  return t;
}

// Quanto de uma venda já entrou em dinheiro até hoje: sem saldo devedor, sem crédito de venda, sem parcela futura.
export function receivedOf(list, today) {
  let t = 0;
  for (const r of list || []) {
    const pt = String(r.pt || "");
    if (pt === "SaldoDevedor" || pt === "CreditoVenda" || isUnpaid(r)) continue;
    const d = String(r.d || "").slice(0, 10);
    if (!d || d > today) continue;
    t += num(r.v);
  }
  return num(t);
}

// Situação de pagamento de uma venda a partir dos recebíveis dela.
export function payStatus(list) {
  if (!list || !list.length) return null;
  let open = 0, paid = 0;
  for (const r of list) { if (r.pt === "SaldoDevedor" || isUnpaid(r)) open += num(r.v); else paid += num(r.v); }
  return open > 0.009 ? (paid > 0.009 ? "parcial" : "pendente") : paid > 0.009 ? "pago" : null;
}

export const UPCOMING_DAYS = 120;
const RECEIVABLE_COLS = (r, sy) => `json_extract(${r},'$.idReceivable') id,json_extract(${r},'$.ammount') v,json_extract(${r},'$.ammountPaid') l,
  json_extract(${r},'$.paymentType.name') pt,COALESCE(json_extract(${r},'$.receivingDate'),json_extract(${r},'$.dueDate')) d,json_extract(${r},'$.description') x,${sy} sy,
  json_extract(${r},'$.status.name') st,json_extract(${r},'$.receivingDate') rd`;

// Soma meses a uma data AAAA-MM-DD (dia 31 vira o último dia do mês, como na renovação da EVO).
export function addMonths(day, n) {
  const [y, m, d] = String(day).slice(0, 10).split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
const plusDays = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// Previsão das cobranças recorrentes que a EVO ainda não fez, a partir dos contratos de cada
// aluno que já vêm no espelho de alunos (sem requisição nova): data da próxima cobrança
// (nextCharge), valor da próxima mensalidade e cancelamento agendado (cancelDateOn).
// Vale para qualquer plano com cobrança recorrente (Plano recorrente, Pop Pass no cartão…).
// Contratos adicionais (ex.: cadeira de massagem) acompanham um contrato ativo: a EVO os marca
// com flAdditionalMembership. Não contam como contrato ativo; a página mostra-os à parte.
export async function additionalNames(db, units) {
  const ph = units.map(() => "?").join(",");
  const rows = (await db.prepare(`SELECT DISTINCT m.unit u,TRIM(json_extract(j.value,'$.name')) n
    FROM evo_member_master m JOIN json_each(m.memberships_json) j
    WHERE m.unit IN (${ph}) AND json_valid(m.memberships_json) AND json_extract(j.value,'$.name') IS NOT NULL
      AND COALESCE(json_extract(j.value,'$.flAdditionalMembership'),0) IN (1,'true')`).bind(...units).all()).results || [];
  return new Set(rows.map(r => r.u + "|" + String(r.n).trim().toLowerCase()));
}
const isAdditional = (set, u, n) => set.has(u + "|" + String(n || "").trim().toLowerCase()) || /^contrato adicional\b/i.test(String(n || "").trim());

export async function renewalForecast(db, units, today, until) {
  const ph = units.map(() => "?").join(",");
  const rows = (await db.prepare(`SELECT m.unit u,m.evo_member_id mid,
      CAST(json_extract(j.value,'$.idMemberMembership') AS TEXT) mm,json_extract(j.value,'$.name') n,
      substr(json_extract(j.value,'$.nextCharge'),1,10) nc,json_extract(j.value,'$.valueNextMonth') v,
      substr(COALESCE(json_extract(j.value,'$.cancelDateOn'),json_extract(j.value,'$.cancelDate')),1,10) co,
      COALESCE(s.display_name,TRIM(COALESCE(json_extract(m.personal_json,'$.firstName'),'')||' '||COALESCE(json_extract(m.personal_json,'$.lastName'),''))) nm
    FROM evo_member_master m JOIN json_each(m.memberships_json) j LEFT JOIN evo_students s ON s.unit=m.unit AND s.evo_member_id=m.evo_member_id
    WHERE m.unit IN (${ph}) AND m.is_current=1 AND json_valid(m.memberships_json)
      AND lower(COALESCE(json_extract(j.value,'$.membershipStatus'),'')) IN ('active','in queue')
      AND json_extract(j.value,'$.nextCharge') IS NOT NULL AND COALESCE(json_extract(j.value,'$.valueNextMonth'),0)>0
      AND COALESCE(json_extract(j.value,'$.flAdditionalMembership'),0) IN (0,'false')`).bind(...units).all()).results || [];
  // Renovações que a EVO já gerou desde o último espelho de alunos (e se foram estornadas).
  const ren = new Map();
  for (const r of (await db.prepare(`SELECT x.unit u,CAST(json_extract(x.raw_json,'$.item.idMembershipRenewed') AS TEXT) rid,
      EXISTS(SELECT 1 FROM evo_sale_receivables r WHERE r.unit=x.unit AND r.id_sale=x.id_sale) hasr,
      EXISTS(SELECT 1 FROM evo_sale_receivables r WHERE r.unit=x.unit AND r.id_sale=x.id_sale AND r.canceled=0 AND r.sale_removed=0) okr
    FROM evo_member_contract_sales x WHERE x.unit IN (${ph}) AND x.removed=0 AND substr(x.sale_date,1,10)>=?
      AND json_extract(x.raw_json,'$.item.idMembershipRenewed') IS NOT NULL`).bind(...units, plusDays(today, -40)).all()).results || [])
    ren.set(r.u + ":" + r.rid, !(Number(r.hasr) === 1 && Number(r.okr) === 0));
  const out = [];
  for (const r of rows) {
    if (!r.nc) continue;
    let day = r.nc;
    // A cobrança prevista já passou (o espelho de alunos é de ontem): só segue se a renovação aconteceu e não foi estornada.
    if (day <= today) { if (ren.get(r.u + ":" + r.mm) !== true) continue; day = addMonths(day, 1); }
    while (day <= until) {
      if (r.co && r.co <= day) break; // cancelamento agendado antes da cobrança
      if (day > today) out.push({ u: r.u, n: contractName(r.n), m: String(r.nm || "").trim(), d: day, v: num(r.v) });
      day = addMonths(day, 1);
    }
  }
  return out.sort((a, b) => a.d.localeCompare(b.d) || a.m.localeCompare(b.m, "pt-BR"));
}

// Canibalismo / conversão: aluno que usou TotalPass ou Wellhub (Gympass) e depois comprou um
// plano pago nosso. Usa o histórico de contratos do espelho (evo_member_contracts), sem EVO.
// Conta como conversão a 1ª compra paga de plano ou pacote depois do 1º uso de agregador;
// aula avulsa, experimental, evento, massagem e adicionais não contam como virar cliente.
const AGG_RX = /TOTAL ?PASS|WELLHUB|GYMPASS/i;
export const aggregatorOrigin = (cat, name) => {
  const n = String(name || ""), c = String(cat ?? "");
  if (/POP PASS/i.test(n) && !/TOTAL ?PASS/i.test(n)) return null;
  if (c === "5" || /TOTAL ?PASS/i.test(n)) return "TotalPass";
  if (c === "4" || /WELLHUB|GYMPASS/i.test(n)) return "Wellhub";
  return null;
};
export const isOwnPlan = name => !AGG_RX.test(String(name || "").replace(/POP PASS/ig, "")) && !/aula avulsa|experimental|evento|massagem|adicional|gr[aá]tis/i.test(String(name || ""));
// Recorrente x pacote pelo dado da EVO, não pelo nome: contrato recorrente traz o valor da próxima
// mensalidade (valueNextMonth > 0) na ficha do aluno; pacote nunca traz. A ficha só existe para
// alunos atuais, então o tipo vale por nome de contrato; nome nunca visto fica sem tipo.
export async function contractKinds(db, units) {
  const ph = units.map(() => "?").join(",");
  const rows = (await db.prepare(`SELECT LOWER(TRIM(json_extract(j.value,'$.name'))) n,
      MAX(COALESCE(json_extract(j.value,'$.valueNextMonth'),0)>0) rec
    FROM evo_member_master m JOIN json_each(m.memberships_json) j
    WHERE m.unit IN (${ph}) AND json_valid(m.memberships_json) AND json_extract(j.value,'$.name') IS NOT NULL
    GROUP BY 1`).bind(...units).all()).results || [];
  return new Map(rows.map(r => [r.n, Number(r.rec) ? "recorrente" : "pacote"]));
}
export async function aggregatorConversions(db, units) {
  const ph = units.map(() => "?").join(",");
  const kinds = await contractKinds(db, units).catch(() => new Map());
  const rows = (await db.prepare(`SELECT c.unit u,c.evo_member_id id,TRIM(c.membership_name) n,COALESCE(c.category_id,'') cat,
      substr(COALESCE(c.sale_date,c.start_date),1,19) d,CAST(COALESCE(json_extract(c.raw_json,'$.saleValue'),0) AS REAL) v,
      COALESCE(s.display_name,json_extract(c.raw_json,'$.name')) m
    FROM evo_member_contracts c LEFT JOIN evo_students s ON s.unit=c.unit AND s.evo_member_id=c.evo_member_id
    WHERE c.unit IN (${ph}) AND c.evo_member_id IS NOT NULL AND COALESCE(c.membership_name,'')<>'' AND COALESCE(c.sale_date,c.start_date) IS NOT NULL`).bind(...units).all()).results || [];
  const by = new Map();
  for (const r of rows) { const k = r.u + "|" + r.id; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const list = [], users = { bike: 0, gym: 0 };
  let onlyAvulsa = { bike: 0, gym: 0 };
  for (const [, rs] of by) {
    rs.sort((a, b) => a.d.localeCompare(b.d));
    const firstAgg = rs.find(r => aggregatorOrigin(r.cat, r.n));
    if (!firstAgg) continue;
    users[firstAgg.u]++;
    const after = rs.filter(r => r.d > firstAgg.d && !aggregatorOrigin(r.cat, r.n) && Number(r.v) > 0);
    const plan = after.find(r => isOwnPlan(r.n));
    if (!plan) { if (after.length) onlyAvulsa[firstAgg.u]++; continue; }
    // Último agregador usado antes da compra: é de onde o aluno veio.
    const lastAgg = [...rs].reverse().find(r => r.d <= plan.d && aggregatorOrigin(r.cat, r.n));
    const ownBefore = rs.some(r => r.d < firstAgg.d && !aggregatorOrigin(r.cat, r.n) && Number(r.v) > 0 && isOwnPlan(r.n));
    list.push({ u: plan.u, m: plan.m || null, o: aggregatorOrigin(lastAgg.cat, lastAgg.n), fa: firstAgg.d.slice(0, 10), la: lastAgg.d.slice(0, 10),
      d: plan.d, n: plan.n, t: kinds.get(String(plan.n).trim().toLowerCase()) || null, v: Number(plan.v), days: Math.max(0, Math.round((Date.parse(plan.d.slice(0, 10)) - Date.parse(firstAgg.d.slice(0, 10))) / 864e5)), back: ownBefore ? 1 : 0 });
  }
  list.sort((a, b) => b.d.localeCompare(a.d));
  return { list, users, onlyAvulsa };
}

export async function salesDashboard(db, { units, from, to }) {
  const ph = units.map(() => "?").join(",");
  // Vendas do período por faixa de data (usa o índice de sale_date); antes a subconsulta era refeita para cada recebível.
  const toNext = new Date(Date.parse(to + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  // Recebimentos também olham para frente (parcelas de cartão e saldos que vencem nos próximos 120 dias).
  const ahead = new Date(Date.parse(today + "T12:00:00Z") + UPCOMING_DAYS * 864e5).toISOString().slice(0, 10), hi = to > ahead ? to : ahead;
  const name = `COALESCE(s.display_name,(SELECT json_extract(k.raw_json,'$.name') FROM evo_member_contracts k WHERE k.unit=%U AND k.evo_member_id=%M AND json_extract(k.raw_json,'$.name') IS NOT NULL LIMIT 1))`;
  const [sold, legacy, services_, products_, active, cover, recSales, recContracts] = await Promise.all([
    db.prepare(`SELECT x.unit u,x.id_sale i,x.membership_name n,substr(x.sale_date,1,19) d,substr(x.start_date,1,10) st,x.sale_value v,
        ${name.replace("%U", "x.unit").replace("%M", "x.evo_member_id")} m
      FROM evo_member_contract_sales x LEFT JOIN evo_students s ON s.unit=x.unit AND s.evo_member_id=x.evo_member_id
      WHERE x.unit IN (${ph}) AND x.removed=0 AND x.sale_date IS NOT NULL AND substr(x.sale_date,1,10) BETWEEN ? AND ?
        AND NOT (COALESCE(x.sale_value,0)=0 AND (json_extract(x.raw_json,'$.item.additionalType') IS NOT NULL OR x.membership_name LIKE 'Contrato adicional%'))`).bind(...units, from, to).all(),
    // Vendas ainda fora do espelho de vendas (histórico anterior à sincronização): só contratos já ativos.
    db.prepare(`SELECT c.unit u,CAST(json_extract(c.raw_json,'$.idSale') AS TEXT) i,c.membership_name n,c.category_id cat,substr(c.sale_date,1,19) d,
        substr(COALESCE(c.start_date,json_extract(c.raw_json,'$.membershipStart')),1,10) st,
        json_extract(c.raw_json,'$.saleValue') v,COALESCE(json_extract(c.raw_json,'$.name'),s.display_name) m,c.raw_json rj,c.synced_at sy
      FROM evo_member_contracts c LEFT JOIN evo_students s ON s.unit=c.unit AND s.evo_member_id=c.evo_member_id
      WHERE c.unit IN (${ph}) AND c.sale_date IS NOT NULL AND substr(c.sale_date,1,10) BETWEEN ? AND ?
        AND COALESCE(c.membership_name,'')<>''
        AND NOT (COALESCE(json_extract(c.raw_json,'$.saleValue'),0)=0 AND (COALESCE(c.is_additional,0)=1 OR c.membership_name LIKE 'Contrato adicional%'))`).bind(...units, from, to).all(),
    db.prepare(`SELECT x.unit u,x.id_sale i,x.service_name n,substr(x.sale_date,1,19) d,x.quantity q,
        json_extract(x.raw_json,'$.item.saleValue') v,s.display_name m
      FROM evo_member_service_sales x LEFT JOIN evo_students s ON s.unit=x.unit AND s.evo_member_id=x.evo_member_id
      WHERE x.unit IN (${ph}) AND x.removed=0 AND x.sale_date IS NOT NULL AND substr(x.sale_date,1,10) BETWEEN ? AND ?`).bind(...units, from, to).all(),
    db.prepare(`SELECT x.unit u,x.id_sale i,x.product_name n,substr(x.sale_date,1,19) d,x.quantity q,x.sale_value v,s.display_name m
      FROM evo_member_product_sales x LEFT JOIN evo_students s ON s.unit=x.unit AND s.evo_member_id=x.evo_member_id
      WHERE x.unit IN (${ph}) AND x.removed=0 AND x.sale_date IS NOT NULL AND substr(x.sale_date,1,10) BETWEEN ? AND ?`).bind(...units, from, to).all(),
    db.prepare(`SELECT unit u,membership_name n,category_id cat,COUNT(*) c FROM evo_member_contracts
      WHERE unit IN (${ph}) AND lower(COALESCE(membership_status,'')) IN ('1','active')
        AND (end_date IS NULL OR end_date='' OR substr(end_date,1,10)>=?) AND COALESCE(membership_name,'')<>''
      GROUP BY unit,membership_name,category_id`).bind(...units, today).all(),
    db.prepare(`SELECT 'servico' k,unit u,MIN(substr(sale_date,1,10)) a,MAX(synced_at) s FROM evo_member_service_sales WHERE unit IN (${ph}) GROUP BY unit
      UNION ALL SELECT 'contrato',unit,MIN(substr(sale_date,1,10)),MAX(synced_at) FROM evo_member_contracts WHERE unit IN (${ph}) GROUP BY unit
      UNION ALL SELECT 'venda',unit,MIN(substr(sale_date,1,10)),MAX(synced_at) FROM evo_member_contract_sales WHERE unit IN (${ph}) GROUP BY unit
      UNION ALL SELECT 'produto',unit,MIN(substr(sale_date,1,10)),MAX(synced_at) FROM evo_member_product_sales WHERE unit IN (${ph}) GROUP BY unit`).bind(...units, ...units, ...units, ...units).all(),
    // Recebíveis das vendas: os do período (recebimentos) + os das vendas do período (situação de pagamento).
    db.prepare(`SELECT r.unit u,r.id_receivable id,r.id_sale i,r.amount v,r.amount_paid l,r.payment_type pt,COALESCE(r.receiving_date,r.due_date) d,r.description x,r.synced_at sy,json_extract(r.raw_json,'$.status.name') st,r.receiving_date rd,r.canceled cx,
        COALESCE((SELECT k.membership_name FROM evo_member_contract_sales k WHERE k.unit=r.unit AND k.id_sale=r.id_sale ORDER BY k.sale_value DESC LIMIT 1),
          (SELECT k.service_name FROM evo_member_service_sales k WHERE k.unit=r.unit AND k.id_sale=r.id_sale LIMIT 1),
          (SELECT k.product_name FROM evo_member_product_sales k WHERE k.unit=r.unit AND k.id_sale=r.id_sale ORDER BY k.sale_value DESC LIMIT 1)) cn,
        ${name.replace("%U", "r.unit").replace("%M", "r.evo_member_id")} m
      FROM evo_sale_receivables r LEFT JOIN evo_students s ON s.unit=r.unit AND s.evo_member_id=r.evo_member_id
      WHERE r.unit IN (${ph}) AND r.sale_removed=0 AND (substr(COALESCE(r.receiving_date,r.due_date),1,10) BETWEEN ? AND ?
        OR (r.unit,r.id_sale) IN (SELECT unit,id_sale FROM evo_member_contract_sales WHERE unit IN (${ph}) AND sale_date>=? AND sale_date<?
          UNION SELECT unit,id_sale FROM evo_member_service_sales WHERE unit IN (${ph}) AND sale_date>=? AND sale_date<?
          UNION SELECT unit,id_sale FROM evo_member_product_sales WHERE unit IN (${ph}) AND sale_date>=? AND sale_date<?))`).bind(...units, from, hi, ...units, from, toNext, ...units, from, toNext, ...units, from, toNext).all(),
    // Recebíveis guardados dentro dos contratos (atualizados a cada varredura de contratos: pega pagamentos de meses seguintes).
    db.prepare(`SELECT c.unit u,CAST(json_extract(c.raw_json,'$.idSale') AS TEXT) i,${RECEIVABLE_COLS("r.value", "c.synced_at")},
        COALESCE(json_extract(c.raw_json,'$.name'),s.display_name) m,c.membership_name cn
      FROM evo_member_contracts c JOIN json_each(c.raw_json,'$.receivables') r LEFT JOIN evo_students s ON s.unit=c.unit AND s.evo_member_id=c.evo_member_id
      WHERE c.unit IN (${ph}) AND COALESCE(json_extract(r.value,'$.canceled'),0) IN (0,'false') AND json_extract(r.value,'$.cancellationDate') IS NULL
        AND substr(COALESCE(json_extract(r.value,'$.receivingDate'),json_extract(r.value,'$.dueDate')),1,10) BETWEEN ? AND ?`).bind(...units, from, hi).all()
  ]);
  const coverage = {};
  for (const r of cover.results || []) (coverage[r.k] ||= {})[r.u] = { since: r.a || null, lastSync: r.s || null };

  // Recebíveis sem duplicar (mesmo id nas duas fontes): fica o da sincronização mais recente.
  const recv = new Map();
  for (const r of [...(recSales.results || []), ...(recContracts.results || [])]) {
    if (r.id == null) continue;
    const key = r.u + ":" + r.id, old = recv.get(key);
    if (!old || String(r.sy || "") > String(old.sy || "")) recv.set(key, { ...r, m: r.m || old?.m, cn: r.cn || old?.cn });
  }
  // Cobrança que a EVO tirou da venda (estorno ou troca) fica marcada como cancelada: não conta mais.
  const bySale = new Map(), saleSeen = new Map();
  for (const [key, r] of recv) {
    if (r.i) { const k = r.u + ":" + r.i, sy = String(r.sy || ""); if (sy > (saleSeen.get(k) || "")) saleSeen.set(k, sy); }
    if (Number(r.cx) === 1) { recv.delete(key); continue; }
    if (r.i) { const k = r.u + ":" + r.i; (bySale.get(k) || bySale.set(k, []).get(k)).push(r); }
  }
  // Contratos ainda no espelho de contratos: recebíveis atuais (pagamento feito depois da venda).
  for (const c of legacy.results || []) {
    let raw = null; try { raw = JSON.parse(c.rj || "{}"); } catch {}
    const list = (raw?.receivables || []).filter(r => !r.canceled && !r.cancellationDate).map(r => ({ v: r.ammount, pt: r.paymentType?.name, d: r.receivingDate || r.dueDate, st: r.status?.name, rd: r.receivingDate ?? null }));
    // O contrato ativo é relido 4x ao dia: se foi lido depois da venda, a situação do pagamento vem dele.
    const k = c.u + ":" + c.i, newest = saleSeen.get(k) || "";
    if (c.i && list.length && String(c.sy || "") > newest) bySale.set(k, list);
  }

  const seen = new Set(), contracts = [];
  for (const r of sold.results || []) {
    seen.add(r.u + ":" + r.i);
    contracts.push({ u: r.u, i: r.i, n: contractName(r.n), d: r.d, s: r.st || null, v: num(r.v), m: r.m || "", agg: isAggregator(null, r.n) ? 1 : 0, p: payStatus(bySale.get(r.u + ":" + r.i)) });
  }
  for (const r of legacy.results || []) {
    const n = contractName(r.n);
    if (r.i && seen.has(r.u + ":" + r.i)) continue;
    contracts.push({ u: r.u, i: r.i, n, d: r.d, s: r.st || null, v: num(r.v), m: r.m || "", agg: isAggregator(r.cat, r.n) ? 1 : 0, p: payStatus(bySale.get(r.u + ":" + r.i)) });
  }
  // Venda que tinha cobrança e ficou sem nenhuma válida: estornada/cancelada na EVO, fora dos totais.
  const isReversed = (u, i) => !!i && saleSeen.has(u + ":" + i) && !(bySale.get(u + ":" + i) || []).length;
  const reversed = [];
  const keep = kind => x => { if (!isReversed(x.u, x.i)) return true; reversed.push({ k: kind, u: x.u, n: x.n, d: x.d, s: x.s || null, v: x.v, m: x.m, agg: x.agg || 0 }); return false; };
  // Formas de pagamento de uma venda (sem repetir), para a lista de últimas vendas.
  const forms = list => [...new Set((list || []).map(r => paymentType(r.pt)).filter(Boolean))];
  const services = (services_.results || []).map(r => ({ u: r.u, i: r.i, n: String(r.n).trim(), d: r.d, v: num(r.v), q: Number(r.q) || 1, m: r.m || "" })).filter(keep("servico"));
  const products = (products_.results || []).map(r => ({ u: r.u, i: r.i, n: String(r.n).trim(), d: r.d, v: num(r.v), q: Number(r.q) || 1, m: r.m || "" })).filter(keep("produto"));
  contracts.splice(0, contracts.length, ...contracts.filter(keep("contrato")));
  // Pago e recebido até hoje de cada venda, dividido entre os itens dela pelo valor de cada um.
  const saleTotal = new Map();
  for (const x of [...contracts, ...services, ...products]) if (x.i) saleTotal.set(x.u + ":" + x.i, (saleTotal.get(x.u + ":" + x.i) || 0) + x.v);
  for (const x of [...contracts, ...services, ...products]) {
    const k = x.u + ":" + x.i, tot = saleTotal.get(k) || 0;
    x.r = x.i && tot > 0 ? num(Math.min(receivedOf(bySale.get(k), today), tot) * x.v / tot) : 0;
    x.pg = x.i && tot > 0 ? num(Math.min(paidOf(bySale.get(k)), tot) * x.v / tot) : 0;
    x.f = forms(bySale.get(k));
    delete x.i;
  }

  const receipts = [], upcoming = [];
  for (const r of recv.values()) {
    const d = String(r.d || "").slice(0, 19), day = d.slice(0, 10), k = receiptKind(r, today);
    if (!d || !k) continue;
    const row = { u: r.u, d, k, v: num(r.v), l: r.l == null ? null : num(r.l), pt: paymentType(r.pt), n: contractName(r.cn || r.x || ""), m: r.m || "" };
    if (day >= from && day <= to) receipts.push(row);
    if (day > today && day <= ahead && k !== "credito") upcoming.push(row);
  }
  receipts.sort((a, b) => b.d.localeCompare(a.d));
  upcoming.sort((a, b) => a.d.localeCompare(b.d));

  const addl = await additionalNames(db, units).catch(() => new Set());
  return {
    ok: true, source: "d1", evoRequestsMade: 0, units, from, to, today,
    contracts,
    services, products, reversed,
    active: (active.results || []).map(r => ({ u: r.u, n: String(r.n).trim(), c: Number(r.c) || 0, agg: isAggregator(r.cat, r.n) ? 1 : 0, ...(isAdditional(addl, r.u, r.n) ? { add: 1 } : {}) })),
    receipts, upcoming, upcomingUntil: ahead,
    // Até o fim do mês que vem: renovações recorrentes previstas (estimativa, fora dos totais).
    // Previsão é só complemento: se o espelho de alunos não estiver disponível, a página abre sem ela.
    // Alunos de agregador que viraram clientes (aba Canibalismo); complemento, não trava a página.
    conversions: await aggregatorConversions(db, units).catch(() => ({ list: [], users: {}, onlyAvulsa: {} })),
    renewals: await renewalForecast(db, units, today, plusDays(addMonths(today.slice(0, 8) + "01", 2), -1)).catch(() => []),
    coverage
  };
}

export async function salesDashboardRoute(env, url, actor) {
  const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const sel = salesUnits(String(url.searchParams.get("unit") || "club").toLowerCase(), actor?.units);
  if (sel.error) return json({ ok: false, error: sel.error }, sel.error === "UNIDADE_INVALIDA" ? 400 : 403);
  const from = String(url.searchParams.get("from") || ""), to = String(url.searchParams.get("to") || "");
  const bad = validateRange(from, to);
  if (bad) return json({ ok: false, error: bad }, 400);
  await ensureServiceSalesTables(env.DB);
  return json(await salesDashboard(env.DB, { units: sel.units, from, to }));
}
