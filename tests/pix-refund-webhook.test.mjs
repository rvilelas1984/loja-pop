import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
const rec=src.slice(src.indexOf('async function clubPixReconcile'),src.indexOf('// Encrypted Mercado Pago configuration'));
// A refund made straight in Mercado Pago arrives by webhook with status "refunded": it closes the order (Central shows it).
assert.match(rec,/raw==="refunded"[^\n]*\n[^\n]*\n[^\n]*\n\s*return \{status:await pixRefundSettle\(env,order\)/,'refunded webhook settles the refund');
// No weaker status ever overwrites a refund in progress or done.
assert.ok(rec.includes("status NOT IN ('approved','refund_pending','refunded','cancelled')"),'non-approved update keeps refunds');
// The Central refund and the webhook share the same settlement.
assert.equal((src.match(/await pixRefundSettle\(env,order\)/g)||[]).length,2);
assert.equal((src.match(/CHECKOUT_CANCELADO_APOS_ESTORNOS/g)||[]).length,1);
console.log('PASS pix refund webhook');
