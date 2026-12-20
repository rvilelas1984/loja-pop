// Agenda sob Demanda: editar aula publicada sem mudar o que o aluno já aceitou.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createDemandClass,editDemandClass,ensureDemandTables,resetDemandForTests,startsAtMs} from '../lib/demand-classes.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async list=>{for(const s of list)await s.run()}};
resetDemandForTests();await ensureDemandTables(db);
const NOW=Date.parse('2026-12-20T12:00:00Z'),row=id=>sql.prepare('SELECT * FROM demand_classes WHERE id=?').get(id);
const id=await createDemandClass(db,{unit:'bike',name:'Bike Pop Natal',teacher:'Will',date:'2026-12-26',time:'08:45',goal:20,deadlineHours:24},NOW);

// Sem interessados: tudo pode mudar; mudar a data mantém a mesma antecedência do prazo.
assert.deepEqual((await editDemandClass(db,id,{name:'Bike Pop Especial de Natal',teacher:'Douglas',goal:15},NOW)).changed.sort(),['goal','name','teacher']);
let r=row(id);assert.equal(r.name,'Bike Pop Especial de Natal');assert.equal(r.teacher,'Douglas');assert.equal(r.goal,15);
await editDemandClass(db,id,{date:'2026-12-27',time:'09:00'},NOW);r=row(id);
assert.equal(r.class_date,'2026-12-27');assert.equal(r.deadline_at,startsAtMs('2026-12-27','09:00')-24*36e5);assert.equal(r.deadline_hours,24);
assert.deepEqual((await editDemandClass(db,id,{name:'  Bike Pop Especial de Natal '},NOW)).changed,[],'sem mudança real');
await assert.rejects(editDemandClass(db,id,{name:'  '},NOW),/NOME_OBRIGATORIO/);
await assert.rejects(editDemandClass(db,id,{goal:99},NOW),/META_INVALIDA/);
await assert.rejects(editDemandClass(db,id,{deadlineAt:startsAtMs('2026-12-27','10:00')},NOW),/PRAZO_DEPOIS_DA_AULA/);
await assert.rejects(editDemandClass(db,id,{deadlineAt:NOW-1},NOW),/PRAZO_JA_PASSOU/);
await editDemandClass(db,id,{deadlineAt:startsAtMs('2026-12-26','20:00')},NOW);assert.equal(row(id).deadline_hours,13);

// Com interessados: data/horário travados; nome, professor, meta e prazo continuam editáveis.
sql.prepare('UPDATE demand_classes SET interested=3 WHERE id=?').run(id);
await assert.rejects(editDemandClass(db,id,{date:'2026-12-28'},NOW),/DATA_SO_SEM_INTERESSADOS/);
await assert.rejects(editDemandClass(db,id,{time:'10:00'},NOW),/DATA_SO_SEM_INTERESSADOS/);
await editDemandClass(db,id,{name:'Natal Pop',goal:10,date:'2026-12-27',time:'09:00'},NOW);assert.equal(row(id).name,'Natal Pop');assert.equal(row(id).goal,10);

// Confirmada: só nome e professor.
sql.prepare("UPDATE demand_classes SET status='confirmed' WHERE id=?").run(id);
await editDemandClass(db,id,{name:'Natal Pop Confirmada',teacher:''},NOW);assert.equal(row(id).name,'Natal Pop Confirmada');assert.equal(row(id).teacher,null);
await assert.rejects(editDemandClass(db,id,{goal:5},NOW),/META_SO_COM_AULA_ABERTA/);
await assert.rejects(editDemandClass(db,id,{deadlineAt:startsAtMs('2026-12-26','21:00')},NOW),/PRAZO_SO_COM_AULA_ABERTA/);

// Encerrada (terminou ou cancelada): nada muda.
await assert.rejects(editDemandClass(db,id,{name:'X Y'},Date.parse('2026-12-27T13:00:00Z')),/AULA_ENCERRADA_NAO_EDITA/);
sql.prepare("UPDATE demand_classes SET status='cancelled' WHERE id=?").run(id);
await assert.rejects(editDemandClass(db,id,{name:'X Y'},NOW),/AULA_ENCERRADA_NAO_EDITA/);
console.log('PASS: Agenda sob Demanda — editar aula (nome, professor, meta, prazo e data conforme a situação)');
