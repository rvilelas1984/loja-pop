// Missão Fidelidade: carimbos por dia configuráveis (1 por dia, ou até N aulas diferentes no mesmo dia).
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {loyaltyStamps,loyaltyStampLimit,loyaltyWindow,loyaltyProgress,STAMP_COUNT_SQL} from '../lib/loyalty-mission.mjs';

const m1={stampsPerDay:1},m2={stampsPerDay:2,stampsPerDayFrom:'2027-01'},m3={stampsPerDay:3};
const rows=[{d:'2027-01-05',k:'bike|07:00'},{d:'2027-01-05',k:'bike|18:00'},{d:'2027-01-05',k:'bike|19:00'},{d:'2027-01-05',k:'bike|07:00'},{d:'2027-01-06',k:'bike|07:00'},{d:'2026-12-20',k:'bike|07:00'},{d:'2026-12-20',k:'bike|19:00'}];
assert.equal(loyaltyStamps(rows,m1).length,3,'1 por dia');
assert.deepEqual(loyaltyStamps(rows,m2),['2026-12-20','2027-01-05','2027-01-05','2027-01-06'],'limite 2, só a partir de janeiro');
assert.equal(loyaltyStamps(rows,m3).length,6,'mesma aula repetida conta uma vez');
assert.equal(loyaltyStampLimit({stampsPerDay:99},'2027-01'),10);assert.equal(loyaltyStampLimit({},'2027-01'),1);
assert.equal(loyaltyWindow(m2,'2026-12-24').stampLimit,1);assert.equal(loyaltyWindow(m2,'2027-01-03').stampLimit,2);

// Contagem no banco (entrega automática e lista de pendentes) igual à do cartão.
const sql=new DatabaseSync(':memory:');
sql.exec("CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,activity_name TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key))");
const ins=sql.prepare("INSERT INTO evo_member_attendance VALUES('bike',?,?,?,?,'Bike')");
for(const [id,k,d,t] of [['1','a','2027-01-05','07:00'],['1','b','2027-01-05','18:00'],['1','c','2027-01-05','19:00'],['1','d','2027-01-05','07:00'],['1','e','2027-01-06','07:00'],['2','f','2027-01-05','07:00']])ins.run(id,k,d,t);
const count=L=>Object.fromEntries(sql.prepare(STAMP_COUNT_SQL("unit=? AND substr(attendance_date,1,10) BETWEEN ? AND ?")).all(L,L,'bike','2027-01-01','2027-01-31').map(x=>[x.id,x.n]));
assert.deepEqual(count(1),{1:2,2:1});assert.deepEqual(count(2),{1:3,2:1});assert.deepEqual(count(3),{1:4,2:1});

// Cartão do aluno: carimbos e limite do mês.
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async all(){return {results:sql.prepare(q).all(...p)}},async first(){return sql.prepare(q).get(...p)||null}}};
sql.exec("CREATE TABLE redemptions(dedupe_key TEXT)");
const DB={prepare:stmt};
const mission={id:'f',type:'loyalty',status:'Ativo',unit:'bike',start:'2026-12-01',stampsPerDay:2,stampsPerDayFrom:'2027-01',goals:[{id:'g',value:4,rewards:[{type:'pop_credit',amount:1}]}]};
const p=await loyaltyProgress(DB,{id:9,evo_member_id:'1'},mission,'2027-01-20');
assert.deepEqual([p.stamps,p.stampLimit,p.completed],[3,2,false]);

// Admin e cartão: campo configurável e texto do cartão.
const adm=readFileSync(new URL('../admin-missoes.html',import.meta.url),'utf8'),card=readFileSync(new URL('../club-mission-card.js',import.meta.url),'utf8');
assert.ok(adm.includes("field('Carimbos por dia (máximo)','stampsPerDay','number')")&&adm.includes("field('Vale a partir do mês','stampsPerDayFrom','month')"));
assert.ok(card.includes("'Cada aula vale um carimbo (até '+Number(p.stampLimit)+' por dia).'"));
console.log('PASS loyalty-stamps');
