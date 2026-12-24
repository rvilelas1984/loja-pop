// A unidade escolhida no topo do admin organiza todas as páginas: seletores de unidade da página
// ficam presos nela (Bike Pop / Gym Pop) e livres em Club Pop; campos de cadastro que valem para
// as duas unidades ficam de fora (data-cp-unit-free).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const common = read('admin-common.js');
assert.match(common, /window\.cpAdminLockUnitSelects=run/);
assert.match(common, /data-cp-unit-free/);
assert.match(common, /sc!=="bike"&&sc!=="gym"/, 'Club Pop deixa os seletores livres');
assert.doesNotMatch(common.slice(common.indexOf('cpAdminLockUnitSelects') - 2500), /s\.disabled=true/, 'trava sem disabled para não sumir do envio de formulários');
for (const [f, id] of [['admin-configuracoes.html', 'staffUnits'], ['admin-promocoes.html', 'combinedUnit'], ['admin-promocoes.html', 'unit'], ['admin-beneficios.html', 'tvUnit'], ['admin-central-conquistas.html', 'cpActivityUnit']])
  assert.match(read(f), new RegExp('<select[^>]*id="' + id + '" data-cp-unit-free'), f + ' #' + id);
assert.match(read('admin-dispositivos-pop-live.html'), /<select name="unit" data-cp-unit-free>/);
assert.match(read('admin-agenda-sob-demanda.html'), /const d=scoped\(await api\(\)\);S\.units=d\.units/);
assert.match(read('admin-resgates.html'), /rows\.length&&!bikeOnly\(\)/);
console.log('PASS admin-unit-scope');
