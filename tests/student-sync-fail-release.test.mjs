// Sincronização de alunos: se a gravação de um lote quebrar depois de guardar a área temporária,
// a execução vira "failed" na hora (com o motivo) e uma nova tentativa já pode começar.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
const worker=(await import('../club-pop-worker.mjs')).default;
const sql=new DatabaseSync(':memory:');
// Sem a tabela evo_member_master: a gravação dos cadastros quebra logo depois da área temporária.
sql.exec(`CREATE TABLE evo_current_runs_v2(id TEXT PRIMARY KEY,unit TEXT,state TEXT,error TEXT,next_skip INTEGER NOT NULL DEFAULT 0,requests INTEGER NOT NULL DEFAULT 0,report_ids TEXT,started_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE evo_current_stage_v2(run_id TEXT,evo_member_id TEXT,payload TEXT,PRIMARY KEY(run_id,evo_member_id));`);
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
 run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes)}}}});
const env={DB:{prepare:q=>stmt(q),batch:async l=>{const o=[];for(const s of l)o.push(await s.run());return o}},AUTO_SYNC_SECRET:'segredo-teste'};
const call=async body=>{const r=await worker.fetch(new Request('https://x.test/internal/evo-current-job',{method:'POST',headers:{'Content-Type':'application/json','x-auto-sync-secret':'segredo-teste'},body:JSON.stringify({unit:'bike',...body})}),env,{waitUntil(){}});return {status:r.status,body:await r.json()}};
const origError=console.error;console.error=()=>{};
try{
 const b=await call({action:'begin'});assert.equal(b.body.ok,true);
 const again=await call({action:'begin'});assert.equal(again.status,409);assert.equal(again.body.error,'SINCRONIZACAO_JA_EM_ANDAMENTO');
 const student={id:'101',name:'Aluno Teste',status:'Active',gympass:false,totalpass:false,fitcoins:null,vip:false,vipMemberships:[],raw:{idMember:101,firstName:'Aluno',contacts:[],memberships:[]}};
 const ing=await call({action:'ingest',runId:b.body.runId,skip:0,pageSize:600,reportIds:['101'],students:[student]});
 assert.equal(ing.status,500);assert.equal(ing.body.ok,false);assert.match(ing.body.error,/^FALHA_GRAVAR_ALUNOS: /);
 const run=sql.prepare('SELECT state,error FROM evo_current_runs_v2 WHERE id=?').get(b.body.runId);
 assert.equal(run.state,'failed','não fica travada como em andamento');assert.match(run.error,/^FALHA_GRAVAR_ALUNOS/);
 const retry=await call({action:'begin'});assert.equal(retry.body.ok,true,'nova tentativa já pode começar');
}finally{console.error=origError}
// Execução travada (servidor interrompido sem marcar falha) é liberada em 3 minutos, não em 10.
sql.exec("UPDATE evo_current_runs_v2 SET updated_at=datetime('now','-4 minutes') WHERE state='running'");
const r2=await call({action:'begin'});assert.equal(r2.body.ok,true);
console.log('PASS student-sync-fail-release');
