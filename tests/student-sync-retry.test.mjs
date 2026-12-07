import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {attemptScheduledStudentSync,runScheduledStudentSync,isTransientStudentSyncError} from '../club-pop-worker.mjs';

function env(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE evo_sync_schedule_runs(unit TEXT NOT NULL,kind TEXT NOT NULL,scheduled_minute TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',detail TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,kind,scheduled_minute))");
 sql.exec("CREATE TABLE evo_sync_config(unit TEXT PRIMARY KEY,last_sync_at TEXT,last_sync_status TEXT,last_sync_requests INTEGER)");
 sql.exec("CREATE TABLE evo_sync_schedules(unit TEXT,kind TEXT,times_json TEXT)");
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes}}}});
 return {sql,env:{DB:{prepare:q=>st(q)},AUTO_SYNC_SECRET:'s'}};
}
async function withFetch(responses,fn){const saved=globalThis.fetch;let i=0;globalThis.fetch=async()=>{const r=responses[Math.min(i++,responses.length-1)];return Response.json(r.body,{status:r.status})};try{await fn()}finally{globalThis.fetch=saved}}
const row=sql=>sql.prepare("SELECT status,detail FROM evo_sync_schedule_runs WHERE unit='bike' AND kind='student'").get();
const seed=sql=>sql.exec("INSERT INTO evo_sync_schedule_runs(unit,kind,scheduled_minute,status) VALUES('bike','student','2026-12-07T05:30','pending')");
const fail={status:502,body:{ok:false,error:'EVO_MEMBERS_HTTP_500'}},ok={status:200,body:{ok:true,done:true,requests:2,runId:'r',total:10}};

test('classifies transient errors',()=>{
 assert.ok(isTransientStudentSyncError('ALUNOS_LOTE_HTTP_502_FALHA'));
 assert.ok(isTransientStudentSyncError('ALUNOS_LOTE_HTTP_429_EVO_MEMBERS_HTTP_429'));
 assert.ok(isTransientStudentSyncError('The operation was aborted due to timeout'));
 assert.ok(!isTransientStudentSyncError('ALUNOS_LOTE_HTTP_401_NAO_AUTORIZADO'));
 assert.ok(!isTransientStudentSyncError('ALUNOS_LOTE_HTTP_402_FALHA'));
 assert.ok(!isTransientStudentSyncError('ALUNOS_LOTE_HTTP_502_EVO_POPULACAO_INVALIDA'));
});

test('a transient failure schedules a retry, and a due retry runs and completes',()=>withFetch([fail,ok],async()=>{
 const {sql,env:e}=env();seed(sql);
 await attemptScheduledStudentSync(e,'bike','2026-12-07T05:30',1);
 let r=row(sql);assert.equal(r.status,'retry');const d=JSON.parse(r.detail);assert.equal(d.attempt,1);assert.ok(Date.parse(d.retryAt)>Date.now());
 await runScheduledStudentSync(e);assert.equal(row(sql).status,'retry','not before retryAt');
 sql.prepare("UPDATE evo_sync_schedule_runs SET detail=?").run(JSON.stringify({...d,retryAt:new Date(Date.now()-1000).toISOString()}));
 await runScheduledStudentSync(e);
 r=row(sql);assert.equal(r.status,'done');const done=JSON.parse(r.detail);assert.equal(done.attempts,2);assert.equal(done.requests,2);
}));

test('gives up after three attempts',()=>withFetch([fail],async()=>{
 const {sql,env:e}=env();seed(sql);
 await attemptScheduledStudentSync(e,'bike','2026-12-07T05:30',3,[{attempt:1},{attempt:2}]);
 const r=row(sql);assert.equal(r.status,'failed');assert.equal(JSON.parse(r.detail).attempts,3);
}));

test('a non-transient failure fails at once',()=>withFetch([{status:401,body:{ok:false,error:'NAO_AUTORIZADO'}}],async()=>{
 const {sql,env:e}=env();seed(sql);
 await attemptScheduledStudentSync(e,'bike','2026-12-07T05:30',1);
 assert.equal(row(sql).status,'failed');
}));
