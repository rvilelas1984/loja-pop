import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryFlowsOf,flowForCategory} from '../lib/journey-plan.mjs';
import {studentCategory} from '../lib/journey-engine.mjs';
import {mutateJourney} from '../lib/journey-automations.mjs';

const auto=(extra,x={})=>({id:17,rule:'new',flow_id:'100',enabled:1,activated_at:'2026-12-09T17:40:00.000Z',deleted:0,revision:3,extra_text:JSON.stringify(extra),...x});

test('fluxo por tipo de aluno: Wellhub, TotalPass ou comum',()=>{
 const a=auto({mode:'next',flows:{wellhub:'200',totalpass:'300'}});
 assert.equal(flowForCategory(a,'wellhub'),'200');
 assert.equal(flowForCategory(a,'totalpass'),'300');
 assert.equal(flowForCategory(a,'common'),'100');
 assert.equal(flowForCategory(auto({mode:'next'}),'wellhub'),'100','sem fluxo próprio usa o comum');
 assert.deepEqual(categoryFlowsOf(auto({flows:{wellhub:'abc',totalpass:''}})),{});
 assert.deepEqual(categoryFlowsOf({extra_text:'[]'}),{});
});

const contractDb=row=>({prepare:sql=>({bind:(...args)=>({first:async()=>{assert.match(sql,/evo_member_contracts/);return row;}})})});
test('categoria vem do contrato ativo e, sem contrato ainda, da integração EVO',async()=>{
 const p={ids:['1'],memberIds:['1']};
 assert.equal(await studentCategory(contractDb({tp:1,wh:0}),'bike',p),'totalpass');
 assert.equal(await studentCategory(contractDb({tp:0,wh:1}),'bike',p),'wellhub');
 assert.equal(await studentCategory(contractDb({tp:0,wh:0}),'bike',p),'common');
 assert.equal(await studentCategory(contractDb({tp:0,wh:0}),'bike',{...p,wellhubId:'x'}),'wellhub');
 assert.equal(await studentCategory(contractDb(null),'bike',{ids:[],memberIds:[],totalpassId:'y'}),'totalpass');
});

function saveDb(current){
 const log=[];
 const stmt=sql=>({sql,args:[],bind(...a){this.args=a;return this;},first:async()=>/FROM club_journey_automations a LEFT JOIN/.test(sql)?current:null,run:async()=>({meta:{changes:1}}),all:async()=>({results:[]})});
 return {log,prepare:sql=>stmt(sql),batch:async list=>{log.push(...list);return [];}};
}
const body=x=>({action:'save',id:17,name:'Cadastrou',rule:'new',flowId:'100',triggerMode:'next',delay:0,authorizeAll:true,schedules:[{days:['1','2','3','4','5'],time:'14:45'}],...x});

test('editar texto, horário ou fluxo mantém a automação ativa e a fila',async()=>{
 const db=saveDb(auto({mode:'next'})),validated=[];
 const r=await mutateJourney(db,'bike',body({flows:{wellhub:'200',totalpass:'300'},schedules:[{days:['1','2','3','4','5'],time:'15:00'}]}),{email:'a@x',role:'admin'},{validateFlow:async(u,f)=>validated.push(f)});
 assert.equal(r.kept,true);
 const [upd,state]=db.log;
 assert.match(upd.sql,/enabled=\?/);assert.equal(upd.args[7],1,'continua ativa');
 assert.doesNotMatch(state.sql,/activated_at=NULL/,'data de ativação preservada');
 assert.deepEqual(JSON.parse(upd.args[6]).flows,{wellhub:'200',totalpass:'300'});
 assert.deepEqual(validated.sort(),['100','200','300']);
});

test('trocar a condição ou o modo pausa e recomeça a fila',async()=>{
 for(const change of [{rule:'unbooked'},{triggerMode:'day'}]){
  const db=saveDb(auto({mode:'next'}));
  const r=await mutateJourney(db,'bike',body(change),{email:'a@x',role:'admin'},{});
  assert.equal(r.kept,false);assert.equal(db.log[0].args[7],0);assert.match(db.log[1].sql,/activated_at=NULL/);
 }
 const paused=saveDb(auto({mode:'next'},{enabled:0}));
 assert.equal((await mutateJourney(paused,'bike',body({}),{email:'a@x',role:'admin'},{})).kept,false);
});

test('fluxo por tipo inválido é recusado',async()=>{
 await assert.rejects(mutateJourney(saveDb(auto({mode:'next'})),'bike',body({flows:{wellhub:'12a'}}),{role:'admin'},{}),/CONFIGURACAO_INVALIDA/);
});
