import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {DEFAULT_WORKOUTS,checkBlocks,listWorkouts,saveWorkout,deleteWorkout} from '../lib/pop-free-workouts.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const db={prepare:stmt};
const mins=b=>b.split(' ').reduce((t,x)=>t+Number(x.slice(1)),0);

// Os 12 treinos de fábrica têm 45 min e entram sozinhos na primeira leitura.
assert.equal(DEFAULT_WORKOUTS.length,12);
for(const w of DEFAULT_WORKOUTS){assert.equal(checkBlocks(w.b),null,w.id);assert.equal(mins(w.b),45)}
let list=await listWorkouts(db);
assert.deepEqual(list.map(w=>w.id),DEFAULT_WORKOUTS.map(w=>w.id));
await listWorkouts(db);assert.equal(sql.prepare('SELECT COUNT(*) n FROM pop_free_workouts').get().n,12);

// Regras do montador: a5 no começo, v3 no fim, 37 min no meio, só trechos conhecidos.
assert.equal(checkBlocks('a5 r20 c2 r15 v3'),null);
assert.equal(checkBlocks('a5 r31 r6 v3'),'TRECHOS_INVALIDOS');
assert.equal(checkBlocks('a5 r20 c2 r14 v3'),'TREINO_DEVE_TER_45_MIN');
assert.equal(checkBlocks('r5 r20 c2 r15 v3'),'TRECHOS_INVALIDOS');
assert.equal(checkBlocks('a5 x20 c2 r15 v3'),'TRECHOS_INVALIDOS');
assert.equal(checkBlocks('a5 r20 c2 r15'),'TRECHOS_INVALIDOS');
assert.equal(checkBlocks('a5 r0 r20 c2 r15 v3'),'TRECHOS_INVALIDOS');

// Treino novo: id só com letras, sem acento; nome repetido é recusado.
let r=await saveWorkout(db,{name:'Japão Turbo',insp:'Monte Fuji',st:'subidas',b:'a5 m10 s10 c2 s10 c5 v3'},'Prof. Ana');
assert.equal(r.created,true);assert.equal(r.workout.id,'japaoturbo');assert.equal(r.workout.updated_by,'Prof. Ana');
assert.equal((await saveWorkout(db,{name:'japão turbo',st:'retas',b:'a5 r20 c2 r15 v3'})).error,'NOME_JA_EXISTE');
assert.equal((await saveWorkout(db,{name:'Curto',st:'retas',b:'a5 r30 v3'})).error,'TREINO_DEVE_TER_45_MIN');
assert.equal((await saveWorkout(db,{name:'Sem estilo',st:'x',b:'a5 r20 c2 r15 v3'})).error,'ESTILO_INVALIDO');
assert.equal((await saveWorkout(db,{name:'<b>',st:'retas',b:'a5 r20 c2 r15 v3'})).error,'NOME_OBRIGATORIO');

// Cópia = treino novo com outro id (o mesmo nome base ganha sufixo de letras).
r=await saveWorkout(db,{name:'Japão Turbo!',st:'subidas',b:'a5 m10 s10 c2 s10 c5 v3'});
assert.equal(r.workout.id,'japaoturbobb');
r=await saveWorkout(db,{name:'X 1',st:'retas',b:'a5 r20 c2 r15 v3'});assert.match(r.workout.id,/^[a-z]{3,20}$/);

// Editar mantém o id (o Pop Fit conta "Realizado Nx" por ele).
r=await saveWorkout(db,{id:'holanda',name:'Holanda Plana',insp:'Diques',st:'retas',b:'a5 r20 c2 r15 v3'},'Prof. Bia');
assert.equal(r.workout.id,'holanda');assert.equal(r.workout.name,'Holanda Plana');
assert.equal((await saveWorkout(db,{id:'naoexiste',name:'Nada',st:'retas',b:'a5 r20 c2 r15 v3'})).error,'TREINO_NAO_ENCONTRADO');

// Excluir esconde da galeria, mas o id nunca é reaproveitado.
r=await deleteWorkout(db,'japaoturbo','Prof. Ana');assert.equal(r.deleted,'japaoturbo');
list=await listWorkouts(db);assert.ok(!list.some(w=>w.id==='japaoturbo'));
assert.equal((await deleteWorkout(db,'japaoturbo')).error,'TREINO_NAO_ENCONTRADO');
r=await saveWorkout(db,{name:'Japão Turbo',st:'subidas',b:'a5 r20 c2 r15 v3'});assert.notEqual(r.workout.id,'japaoturbo');

// A galeria nunca fica com menos de 5 treinos.
for(const w of await listWorkouts(db))await deleteWorkout(db,w.id);
assert.equal((await listWorkouts(db)).length,5);
assert.equal((await deleteWorkout(db,(await listWorkouts(db))[0].id)).error,'MINIMO_5_TREINOS');
console.log('pop-free-workouts ok');
