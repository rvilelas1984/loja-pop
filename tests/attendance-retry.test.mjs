// Repescagem de presenças: tenta de novo só dias passados que falharam por limite/instabilidade da EVO.
import assert from 'node:assert/strict';
import {attendanceRetryPlan,attendanceRetryable} from '../lib/attendance-retry.mjs';
const R=(key,status,detail,at)=>({scheduled_minute:key,status,detail:JSON.stringify(detail),updated_at:at});
const now=Date.parse('2026-12-31T18:00:00Z'),today='2026-12-31';
assert.equal(attendanceRetryable('EVO_GRADE_HTTP_429'),true);assert.equal(attendanceRetryable('EVO_GRADE_HTTP_503'),true);
assert.equal(attendanceRetryable('EVO_GRADE_HTTP_401'),false,'chave da EVO inválida não se repete');
// Dia 30: última execução falhou com 429 → nova tentativa 1.
const d30=[R('2026-12-30T10:00','failed',{date:'2026-12-30',error:'EVO_GRADE_HTTP_429'},'2026-12-30 13:00:49'),R('2026-12-30T22:30','failed',{date:'2026-12-30',error:'EVO_GRADE_HTTP_429'},'2026-12-31 01:30:49'),
 R('2026-12-31T12:11:50-manual-x','failed',{manual:true,date:'2026-12-30',error:'EVO_GRADE_HTTP_429'},'2026-12-31 15:11:50')];
assert.deepEqual(attendanceRetryPlan(d30,today,now),[{date:'2026-12-30',key:'2026-12-30-retry-1'}]);
// Hoje não entra (o horário programado da noite cobre).
assert.deepEqual(attendanceRetryPlan([R('2026-12-31T10:00','failed',{date:'2026-12-31',error:'EVO_GRADE_HTTP_429'},'2026-12-31 13:00:00')],today,now),[]);
// Dia que terminou bem depois da falha: nada a fazer.
assert.deepEqual(attendanceRetryPlan([...d30,R('2026-12-30-retry-1','done',{date:'2026-12-30',classesFound:5},'2026-12-31 16:00:00')],today,now),[]);
// 401 não repete.
assert.deepEqual(attendanceRetryPlan([R('2026-12-30T22:30','failed',{date:'2026-12-30',error:'EVO_GRADE_HTTP_401'},'2026-12-31 01:30:49')],today,now),[]);
// Intervalo crescente: depois da 1ª tentativa (falhou há 30 min) espera 40 min.
const t1=[...d30,R('2026-12-30-retry-1','failed',{date:'2026-12-30',error:'EVO_GRADE_HTTP_429'},'2026-12-31 17:30:00')];
assert.deepEqual(attendanceRetryPlan(t1,today,now),[],'ainda dentro dos 40 min');
assert.deepEqual(attendanceRetryPlan(t1,today,now+15*6e4),[{date:'2026-12-30',key:'2026-12-30-retry-2'}]);
// No máximo 4 tentativas.
const t4=[...d30,...[1,2,3,4].map(n=>R('2026-12-30-retry-'+n,'failed',{date:'2026-12-30',error:'EVO_GRADE_HTTP_429'},'2026-12-31 0'+n+':00:00'))];
assert.deepEqual(attendanceRetryPlan(t4,today,now+864e5),[]);
// Um dia por vez, o mais antigo primeiro.
const two=[R('2026-12-29T22:30','failed',{date:'2026-12-29',error:'EVO_GRADE_HTTP_502'},'2026-12-30 01:30:00'),...d30];
assert.deepEqual(attendanceRetryPlan(two,today,now).map(p=>p.date),['2026-12-29']);
console.log('PASS repescagem de presenças: só dias passados com 429/5xx, intervalo crescente, no máximo 4, 401 não repete');
