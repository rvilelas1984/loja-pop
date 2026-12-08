import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {handleEvoWebhook,ensureEvoWebhookTables,sha256Hex} from '../lib/evo-webhook.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let params=[];return {bind(...p){params=p;return this},async first(){return sql.prepare(q).get(...params)||null},async all(){return {results:sql.prepare(q).all(...params)}},async run(){return {meta:{changes:Number(sql.prepare(q).run(...params).changes)}}}}};
const DB={prepare:stmt,async batch(items){for(const i of items)await i.run()}};
await ensureEvoWebhookTables(DB);
sql.prepare("INSERT INTO evo_webhook_secrets(unit,secret_hash) VALUES('bike',?)").run(await sha256Hex('s3cret'));
const call=(unit,body,secret='s3cret')=>handleEvoWebhook(DB,unit,new Request('https://x/evo/webhook/'+unit,{method:'POST',headers:secret?{'x-clubpop-webhook':secret}:{},body}));
const count=()=>sql.prepare("SELECT COUNT(*) n FROM evo_webhook_events").get().n;

assert.equal((await call('bike','{}','')).status,401);
assert.equal((await call('bike','{}','wrong')).status,401);
assert.equal((await call('gym','{}')).status,401); // no secret configured for gym
assert.equal((await call('pool','{}')).status,404);
assert.equal(count(),0);
const body=JSON.stringify({IdW12:1,IdBranch:8347,IdRecord:555,EventType:'ActivityEnroll',ApiCallback:'https://evo/x'});
assert.equal((await call('bike',body)).status,200);
const row=sql.prepare("SELECT * FROM evo_webhook_events").get();
assert.equal(row.event_type,'ActivityEnroll');assert.equal(row.id_record,'555');assert.equal(row.payload,body);
assert.equal((await call('bike','not json')).status,200); // stored raw, never lost
assert.equal(count(),2);
const rej=sql.prepare("SELECT reason,event_type,header_names FROM evo_webhook_rejections ORDER BY id").all();
assert.deepEqual(rej.map(r=>r.reason),['CABECALHO_AUSENTE','SEGREDO_INCORRETO','SEM_SEGREDO_CADASTRADO']);
assert.ok(rej.every(r=>!String(r.header_names).includes('wrong')&&!String(r.header_names).includes('s3cret'))); // never values
assert.ok(rej[1].header_names.includes('x-clubpop-webhook'));
await call('bike',JSON.stringify({EventType:'SpotAvailable'}),'bad');
assert.equal(sql.prepare("SELECT event_type FROM evo_webhook_rejections ORDER BY id DESC").get().event_type,'SpotAvailable');
console.log('evo webhook tests passed');
