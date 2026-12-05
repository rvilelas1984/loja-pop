// Página Vendas do admin: contratos e serviços vendidos + contratos ativos.
// Somente leitura do D1 (espelhos já sincronizados da EVO). Nenhuma chamada à EVO.
//  - Contratos vendidos/ativos: evo_member_contracts (varredura de contratos, Bike e Gym).
//  - Serviços vendidos: evo_member_service_sales (sincronização de vendas /api/v2/sales).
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

const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };

export async function salesDashboard(db, { units, from, to }) {
  const ph = units.map(() => "?").join(",");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const [contracts, services, active, cover] = await Promise.all([
    db.prepare(`SELECT c.unit u,c.membership_name n,c.category_id cat,substr(c.sale_date,1,19) d,
        json_extract(c.raw_json,'$.saleValue') v,COALESCE(json_extract(c.raw_json,'$.name'),s.display_name) m
      FROM evo_member_contracts c LEFT JOIN evo_students s ON s.unit=c.unit AND s.evo_member_id=c.evo_member_id
      WHERE c.unit IN (${ph}) AND c.sale_date IS NOT NULL AND substr(c.sale_date,1,10) BETWEEN ? AND ?
        AND COALESCE(c.membership_name,'')<>''`).bind(...units, from, to).all(),
    db.prepare(`SELECT x.unit u,x.service_name n,substr(x.sale_date,1,19) d,x.quantity q,
        json_extract(x.raw_json,'$.item.saleValue') v,s.display_name m
      FROM evo_member_service_sales x LEFT JOIN evo_students s ON s.unit=x.unit AND s.evo_member_id=x.evo_member_id
      WHERE x.unit IN (${ph}) AND x.removed=0 AND x.sale_date IS NOT NULL AND substr(x.sale_date,1,10) BETWEEN ? AND ?`).bind(...units, from, to).all(),
    db.prepare(`SELECT unit u,membership_name n,category_id cat,COUNT(*) c FROM evo_member_contracts
      WHERE unit IN (${ph}) AND lower(COALESCE(membership_status,'')) IN ('1','active')
        AND (end_date IS NULL OR end_date='' OR substr(end_date,1,10)>=?) AND COALESCE(membership_name,'')<>''
      GROUP BY unit,membership_name,category_id`).bind(...units, today).all(),
    db.prepare(`SELECT 'servico' k,unit u,MIN(substr(sale_date,1,10)) a,MAX(synced_at) s FROM evo_member_service_sales WHERE unit IN (${ph}) GROUP BY unit
      UNION ALL SELECT 'contrato',unit,MIN(substr(sale_date,1,10)),MAX(synced_at) FROM evo_member_contracts WHERE unit IN (${ph}) GROUP BY unit`).bind(...units, ...units).all()
  ]);
  const coverage = {};
  for (const r of cover.results || []) (coverage[r.k] ||= {})[r.u] = { since: r.a || null, lastSync: r.s || null };
  return {
    ok: true, source: "d1", evoRequestsMade: 0, units, from, to, today,
    contracts: (contracts.results || []).map(r => ({ u: r.u, n: String(r.n).trim(), d: r.d, v: num(r.v), m: r.m || "", agg: isAggregator(r.cat, r.n) ? 1 : 0 })),
    services: (services.results || []).map(r => ({ u: r.u, n: String(r.n).trim(), d: r.d, v: num(r.v), q: Number(r.q) || 1, m: r.m || "" })),
    active: (active.results || []).map(r => ({ u: r.u, n: String(r.n).trim(), c: Number(r.c) || 0, agg: isAggregator(r.cat, r.n) ? 1 : 0 })),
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
  return json(await salesDashboard(env.DB, { units: sel.units, from, to }));
}
