// Sincronização agendada de contratos: grava pela rota interna do próprio worker (clubPopWorker.fetch),
// sem fetch ao endereço workers.dev do próprio worker (que passou a falhar sempre em 17/12/2026).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
const source=fs.readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
const worker=(await import('../club-pop-worker.mjs')).default;
const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE evo_member_contracts(unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,contract_key TEXT NOT NULL,id_membership TEXT,id_member_membership TEXT,category_id TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT,sale_date TEXT,is_additional INTEGER,raw_json TEXT NOT NULL,source_run_id TEXT,synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,evo_member_id,contract_key));
CREATE TABLE evo_students(unit TEXT,evo_member_id TEXT,is_current INTEGER);
CREATE TABLE evo_student_categories(unit TEXT,evo_member_id TEXT,category TEXT,subtype TEXT,source TEXT,PRIMARY KEY(unit,evo_member_id,category,source));
CREATE TABLE evo_sync_config(unit TEXT PRIMARY KEY,last_sync_at TEXT,last_sync_status TEXT,updated_at TEXT);
CREATE TABLE evo_request_log(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
 run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const env={DB:{prepare:q=>stmt(q),batch:async l=>{const out=[];for(const s of l)out.push(await s.run());return out}},AUTO_SYNC_SECRET:'segredo-de-teste'};
const page=[{idMember:101,idMemberMembership:9001,idMembership:5,nameMembership:'Plano Mensal',membershipStart:'2026-12-01T00:00:00',membershipEnd:'2027-01-01T00:00:00',statusMemberMembership:1},
 {idMember:102,idMemberMembership:9002,idMembership:5,nameMembership:'Plano Mensal',membershipStart:'2026-12-05T00:00:00',membershipEnd:'2027-01-05T00:00:00',statusMemberMembership:1}];
const calls=[];
const fakeFetch=async(url)=>{url=String(url);calls.push(url);
 if(url.includes('workers.dev'))throw Error('NAO_PODE_CHAMAR_WORKERS_DEV');
 if(url.startsWith('https://evo-integracao-api.w12app.com.br/api/v3/membermembership'))return new Response(JSON.stringify(url.includes('skip=0')?page:[]),{status:200});
 throw Error('FETCH_INESPERADO '+url)};
const start=source.indexOf('async function runScheduledContractSync('),end=source.indexOf('\n}\n',start)+2;
const ctx={env,console,JSON,Error,Number,String,Date,Math,Array,Object,Promise,Request,Response,URL,btoa,AbortSignal,fetch:fakeFetch,clubPopWorker:worker,
 getEvoConfig:async()=>({dns:'x',token:'y'}),loadScheduledWeekdays:async()=>new Map(),scheduledDaysAllowed:()=>true,dueScheduledCombination:async()=>'2026-12-22T16:00'};
vm.createContext(ctx);vm.runInContext(source.slice(start,end)+';globalThis.run=runScheduledContractSync;',ctx);
const realFetch=globalThis.fetch;globalThis.fetch=fakeFetch;
try{await ctx.run(env,'bike','teste-1')}finally{globalThis.fetch=realFetch}
const run=sql.prepare("SELECT status,detail FROM evo_sync_schedule_runs WHERE kind='contract'").get();
assert.equal(run.status,"done",run.detail);
assert.deepEqual(JSON.parse(run.detail),{requests:2,records:2,checkpoint:2});
assert.equal(sql.prepare("SELECT COUNT(*) n FROM evo_member_contracts WHERE unit='bike'").get().n,2,'contratos gravados');
assert.equal(calls.some(u=>u.includes('workers.dev')),false);
assert.equal(source.includes('workers.dev/admin/evo-contracts-ingest'),false,'sem chamada ao próprio workers.dev');
console.log('PASS contract-sync-internal');
