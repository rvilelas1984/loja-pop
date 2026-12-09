import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {freeStart,freeGo} from '../lib/pop-free.mjs';
import {accessState,requestAccess,hasRelease,useRelease,adminList,adminRelease,adminCancel,dayStart,dayEnd} from '../lib/pop-free-access.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...x){p=x;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}}};
const db={prepare:stmt};
sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,cpf_last4 TEXT,cpf_hash TEXT,evo_member_id INTEGER,gym_client_id TEXT);
CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,device_type TEXT,bike_number INTEGER,ble_name TEXT,active INTEGER,unit_bike INTEGER);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,status TEXT);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT);
INSERT INTO members VALUES(1,'Ana','Souza','8901','h1',NULL,NULL),(2,'Bruno','Lima','1234','h2',555,NULL);
INSERT INTO pop_live_devices VALUES(1,'1','cadence',1,'XOSS_A • 1',1,1);`);

// Dia em Brasília: 23h59 BRT = 02h59 UTC do dia seguinte.
const t0=Date.parse('2026-12-10T15:00:00Z');
assert.equal(new Date(dayStart(t0)).toISOString(),'2026-12-10T03:00:00.000Z');
assert.equal(new Date(dayEnd(t0)).toISOString(),'2026-12-11T02:59:59.999Z');

// Aluno sem liberação: pedido fica aguardando; repetir não duplica.
assert.equal((await accessState(db,1,t0)).status,'none');
const p=await requestAccess(db,1,t0);assert.equal(p.status,'pending');
assert.equal((await requestAccess(db,1,t0+1000)).id,p.id);
assert.equal(await hasRelease(db,1,t0),false);

// Sem liberação não reserva bike nem inicia.
const gate=async()=>await hasRelease(db,1,t0)?null:{error:'AGUARDANDO_LIBERACAO',status:403};
assert.equal((await freeStart(db,1,{bike:'1'},t0,gate)).error,'AGUARDANDO_LIBERACAO');

// Recepção: lista mostra o pedido com CPF mascarado; liberar exige vínculo EVO.
let l=await adminList(db,{},t0);
assert.equal(l.items.length,1);assert.equal(l.items[0].status,'pending');assert.equal(l.items[0].cpf,'•••.•••.•89-01');assert.equal(l.items[0].synced,false);
assert(!JSON.stringify(l).includes('h1'),'hash do CPF não sai');
assert.equal((await adminRelease(db,{memberId:1,kind:'avulsa',by:'Recepção'},t0)).error,'SINCRONIZE_COM_EVO');
sql.exec("UPDATE members SET evo_member_id=777 WHERE id=1");
assert.equal((await adminRelease(db,{memberId:1,kind:'xx'},t0)).error,'TIPO_INVALIDO');
const rel=await adminRelease(db,{memberId:1,kind:'totalpass',by:'Recepção'},t0);
assert.equal(rel.access.status,'released');assert.equal(rel.access.id,p.id,'o próprio pedido vira liberação');assert.equal(rel.access.kind_label,'Check-in TotalPass');
assert.equal((await adminRelease(db,{memberId:1,kind:'avulsa'},t0)).error,'JA_LIBERADO');

// Reservar e cancelar antes do "Iniciar" não gasta a liberação; o "Iniciar" gasta uma só vez.
const s=await freeStart(db,1,{bike:'1'},t0,gate);assert(s.ride);
const go1=await freeGo(db,1,{ride:s.ride.id},t0+5000,id=>useRelease(db,1,id,t0+5000));
assert.equal(go1.ride.go,true);
assert.equal((await accessState(db,1,t0)).status,'none');
const go2=await freeGo(db,1,{ride:s.ride.id},t0+6000,id=>useRelease(db,1,id,t0+6000));assert.equal(go2.already,true);
l=await adminList(db,{},t0+7000);assert.equal(l.items[0].status,'used');assert.equal(l.items[0].ride_status,'active');

// Busca por nome, ID EVO e hash do CPF.
assert.deepEqual((await adminList(db,{q:'brun'},t0)).found.map(f=>f.member_id),[2]);
assert.deepEqual((await adminList(db,{q:'555'},t0)).found.map(f=>f.member_id),[2]);
assert.deepEqual((await adminList(db,{cpfHash:'h1'},t0)).found.map(f=>f.member_id),[1]);

// Liberação direta (sem pedido) e cancelamento; usada não cancela.
const r2=await adminRelease(db,{memberId:2,kind:'wellhub',by:'Admin'},t0);assert.equal(r2.access.status,'released');
assert.equal((await adminCancel(db,{id:r2.access.id},t0)).cancelled,r2.access.id);
assert.equal((await accessState(db,2,t0)).status,'none');
assert.equal((await adminCancel(db,{id:p.id},t0)).error,'LIBERACAO_JA_USADA');

// Vale só até o fim do dia; pedido de ontem também vence.
await adminRelease(db,{memberId:2,kind:'avulsa'},t0);
const tomorrow=t0+86400e3;
assert.equal((await accessState(db,2,tomorrow)).status,'none');
await requestAccess(db,1,t0);
assert.equal((await accessState(db,1,tomorrow)).status,'none');
assert.equal((await useRelease(db,2,9,tomorrow)).error,'AGUARDANDO_LIBERACAO');
console.log('pop-free-access ok');
