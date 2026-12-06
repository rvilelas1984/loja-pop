import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveJourneyFacts,journeyEvent,journeyStageOf,manualStage,journeyRemoved,REMOVED_MARK,RESTORED_MARK} from '../lib/journey-data.mjs';
import {nextSlot,flowAlreadyReceived} from '../lib/journey-plan.mjs';
import {buildJourneyOverview,journeyPeriod} from '../lib/new-students-journey.mjs';

const now=new Date('2026-12-05T15:00:00-03:00');
const person=(id,day,x={})=>({id,name:'Aluno '+id,day,registeredAt:day+'T10:00:00.000Z',ids:[id],memberIds:[id],prospectIds:[],phone:'5511999999999',...x});
const facts=(p,{attendance=[],bookings=[],contracts=[],contacts=[]}={})=>deriveJourneyFacts(p,{attendance,bookings,contracts,contacts},now);

test('etapa vem dos dados reais, na ordem da jornada',()=>{
 const p=person('1','2026-12-01');
 assert.equal(journeyStageOf(p,facts(p),now).rule,'new');
 assert.equal(journeyStageOf(p,facts(p,{bookings:[{day:'2026-12-06',time:'08:00',key:'s1',status:'0'}]}),now).rule,'awaiting_attendance');
 // EVO status is numeric: a past booking without check-in is a no-show after the grace period.
 const missed=facts(p,{bookings:[{day:'2026-12-04',time:'08:00',key:'s1',status:'0',checked_in:0}]});
 assert.equal(journeyStageOf(p,missed,now).rule,'no_show');
 assert.equal(journeyEvent('no_show',p,facts(p,{bookings:[{day:'2026-12-05',time:'13:00',key:'s2',status:'0'}]}),now),null,'within 3 h it is not a no-show yet');
 assert.equal(journeyStageOf(p,facts(p,{attendance:[{day:'2026-12-03',time:'08:00'}]}),now).rule,'attended');
 const twice=facts(p,{attendance:[{day:'2026-12-02',time:'08:00'},{day:'2026-12-04',time:'08:00'}]});
 assert.equal(journeyStageOf(p,twice,now).rule,'returned');
 assert.equal(journeyEvent('returned',p,twice,now).key,'returned:2026-12-04');
 const old=person('2','2026-11-01');
 assert.equal(journeyStageOf(old,facts(old,{attendance:[{day:'2026-11-03',time:'08:00'}]}),now).rule,'inactive');
 assert.equal(journeyStageOf(old,facts(old,{attendance:[{day:'2026-11-03',time:'08:00'}],contracts:[{membership_name:'Plano 8 aulas',start_date:'2026-11-10'}]}),now).rule,'converted');
});

test('mudança manual vale até um fato novo; contrato sempre vence',()=>{
 const natural={rule:'attended',at:'2026-12-03T11:00:00.000Z'};
 const m=manualStage({rule:'returned',note:'fechando',created_at:'2026-12-04 12:00:00'},natural);
 assert.equal(m.rule,'returned');assert.ok(m.key.startsWith('manual:returned:'));assert.equal(m.note,'fechando');
 assert.equal(manualStage({rule:'returned',created_at:'2026-12-02 12:00:00'},natural),null,'presença depois da mudança');
 assert.equal(manualStage({rule:'returned',created_at:'2026-12-04 12:00:00'},{rule:'converted',at:'2026-11-01T00:00:00Z'}),null);
 assert.equal(manualStage({rule:'converted',created_at:'2026-12-04 12:00:00'},natural),null);
});

test('remoção usa a marcação mais recente',()=>{
 const removed={note:REMOVED_MARK+' Não quer mensagens',created_at:'2026-12-01 10:00:00'},back={note:RESTORED_MARK,created_at:'2026-12-02 10:00:00'};
 assert.ok(journeyRemoved([removed]));
 assert.equal(journeyRemoved([removed,back]),null);
 assert.ok(journeyRemoved([back,{...removed,created_at:'2026-12-03 10:00:00'}]));
 assert.equal(journeyRemoved([{note:'ligou',created_at:'2026-12-03 10:00:00'}]),null);
});

test('próximo horário: dia e hora escolhidos, com espera opcional, nunca antes de ver o evento',()=>{
 const a={days_json:'["1","2","3","4","5"]',time_hhmm:'09:00',extra_text:JSON.stringify({mode:'next',schedules:[]}),delay_days:0};
 // Saturday 20:00 -> Monday 09:00
 let s=nextSlot(a,{at:'2026-12-05T23:00:00.000Z',detectedAt:'2026-12-05T23:00:00.000Z'});
 assert.equal(s.targetDay,'2026-12-07');assert.equal(s.scheduledAt,'2026-12-07T12:00:00.000Z');assert.equal(s.reason,null);
 // Monday 08:00 -> same day 09:00
 s=nextSlot(a,{at:'2026-12-07T11:00:00.000Z',detectedAt:'2026-12-07T11:00:00.000Z'});assert.equal(s.scheduledAt,'2026-12-07T12:00:00.000Z');
 // Wait 2 days from Monday 10:00 -> Wednesday 10:00 -> Thursday 09:00
 s=nextSlot({...a,delay_days:2},{at:'2026-12-07T13:00:00.000Z',detectedAt:'2026-12-07T13:00:00.000Z'});assert.equal(s.scheduledAt,'2026-12-10T12:00:00.000Z');
 s=nextSlot({...a,days_json:'[]'},{at:'2026-12-07T13:00:00.000Z'});assert.equal(s.reason,'DIA_SEM_PROGRAMACAO');
});

test('um fluxo por aluno, em qualquer etapa',()=>{
 const d=[{person_id:'p1',flow_id:'77',event_key:'registration:2026-12-01',status:'accepted'},{person_id:'p2',flow_id:'77',event_key:'x',status:'failed_before_send'}];
 assert.equal(flowAlreadyReceived(d,'p1',77,'manual:new:2026-12-04T12:00:00.000Z'),true);
 assert.equal(flowAlreadyReceived(d,'p1','77','registration:2026-12-01'),false,'o mesmo evento segue a regra de reenvio existente');
 assert.equal(flowAlreadyReceived(d,'p1','78','x'),false);
 assert.equal(flowAlreadyReceived(d,'p2','77','y'),false,'falha antes de enviar não conta como recebido');
});

test('visão geral: paradas, conversão, agregadores fora da jornada e fluxos recebidos',()=>{
 const period=journeyPeriod('2026-12-01','2026-12-31',now);
 assert.deepEqual([period.prevFrom,period.prevTo],['2026-10-31','2026-11-30']);
 const ps=[person('1','2026-12-01'),person('2','2026-12-02'),person('3','2026-12-02',{wellhubId:'gp9'}),person('4','2026-12-03'),person('5','2026-11-20'),person('6','2026-12-04')];
 const f=new Map([
  ['1',facts(ps[0],{attendance:[{day:'2026-12-02',time:'08:00'}],contracts:[{membership_name:'Recorrente 8 aulas',start_date:'2026-12-03'}]})],
  ['2',facts(ps[1],{bookings:[{day:'2026-12-03',time:'08:00',key:'a',status:'0'}]})],
  ['3',facts(ps[2],{contracts:[{category_id:'4',membership_name:'Wellhub',start_date:'2026-12-02'}]})],
  ['4',facts(ps[3],{bookings:[{day:'2026-12-04',time:'07:00',key:'b',status:'0'}]})],
  ['5',facts(ps[4],{contracts:[{membership_name:'Plano',start_date:'2026-11-25'}]})],
  ['6',facts(ps[5],{contacts:[{kind:'contact',note:REMOVED_MARK+' duplicado',created_at:'2026-12-04 12:00:00'}]})]
 ]);
 const o=buildJourneyOverview({people:ps,facts:f,period,now,
  deliveries:[{automation_id:9,student_id:'1',flow_id:'77',event_key:'registration:2026-12-01',status:'accepted',created_at:'2026-12-01T13:00:00Z',rule:'new'}],
  overrides:[{student_id:'4',rule:'returned',note:'',created_at:'2026-12-05 12:00:00'}],
  automations:[{id:9,rule:'new',name:'Cadastrou',flow_id:'77',days_json:'["1"]',time_hhmm:'09:00',delay_days:0,extra_text:'{"mode":"next","schedules":[]}',enabled:1,activated_at:'2026-11-01T00:00:00Z'}]});
 assert.deepEqual(o.students.map(s=>s.id).sort(),['1','2','4','6']);
 assert.deepEqual(o.aggregators.map(a=>[a.id,a.kind]),[['3','wellhub']]);
 const by=Object.fromEntries(o.students.map(s=>[s.id,s]));
 assert.equal(by['1'].stage,'converted');assert.equal(by['1'].flows[0].flowId,'77');
 assert.equal(by['2'].stage,'no_show');
 assert.equal(by['4'].stage,'returned');assert.equal(by['4'].natural,'no_show');assert.ok(by['4'].manual);
 assert.ok(by['6'].removed);assert.equal(by['6'].removed.note,'duplicado');
 assert.equal(o.removedCount,1);
 assert.equal(o.conversion.total,3);assert.equal(o.conversion.converted,1);assert.equal(o.conversion.pct,33.3);
 assert.deepEqual(o.conversion.previous,{total:1,converted:1,pct:100});
 assert.equal(o.conversion.list[0].contract,'Recorrente 8 aulas');assert.equal(o.conversion.list[0].days,2);
 assert.equal(o.stops.find(s=>s.rule==='no_show').count,1);
 assert.equal(o.stops.some(s=>s.rule==='converted'),false);
 assert.equal(o.automations[0].sent,1);assert.equal(o.automations[0].mode,'next');assert.equal(o.automations[0].enabled,true);
});

test('última atualização: horários da Central de Automação e próxima execução',async()=>{
 const {syncSchedule,nextSyncRun,journeySyncStatus}=await import('../lib/new-students-journey.mjs');
 const sched=[{kind:'reservation',times_json:'["00:30"]'},{kind:'reservation_days',times_json:'[0,1,2,3,4,5]'},{kind:'client',times_json:'["05:45"]'},{kind:'client_combinations',times_json:'[{"days":[1,2,3,4,5,6],"times":["05:45","17:45"]}]'}];
 const sat=new Date('2026-12-05T20:50:00Z');
 assert.equal(nextSyncRun(syncSchedule(sched,'reservation'),sat),'2026-12-06T03:30:00.000Z');
 assert.equal(nextSyncRun(syncSchedule(sched,'client'),sat),'2026-12-07T08:45:00.000Z');
 const db={prepare:sql=>({bind:()=>({all:async()=>({results:sql.includes('evo_sync_schedules')?sched:[{kind:'client',ok:'2026-12-05 20:45:50',failed:null},{kind:'student',ok:'2026-12-05 15:45:00',failed:'2026-12-05 19:00:00'}]})}),first:async()=>({last_tick:'2026-12-05T20:49:48.925Z',last_error:null})})};
 const s=await journeySyncStatus(db,'bike',sat);
 const by=Object.fromEntries(s.items.map(x=>[x.kind,x]));
 assert.equal(by.client.status,'ok');assert.equal(by.client.lastOk,'2026-12-05T20:45:50.000Z');
 assert.equal(by.student.status,'failed');
 assert.equal(by.contract.status,'stale');
 assert.equal(s.engine.ok,true);
});

test('enviar agora: exige etapa, confirmação, até 50 alunos e automação ligada',async()=>{
 const {sendStageNow}=await import('../lib/new-students-journey.mjs');
 const db={prepare:()=>({bind:()=>({first:async()=>null,all:async()=>({results:[]}),run:async()=>({})})})};
 await assert.rejects(sendStageNow(db,'bike',{rule:'converted',ids:['1'],confirm:true},'x'),/ETAPA_INVALIDA/);
 await assert.rejects(sendStageNow(db,'bike',{rule:'attended',ids:['1']},'x'),/CONFIRMACAO_OBRIGATORIA/);
 await assert.rejects(sendStageNow(db,'bike',{rule:'attended',ids:['abc'],confirm:true},'x'),/ALUNOS_INVALIDOS/);
 await assert.rejects(sendStageNow(db,'bike',{rule:'attended',ids:Array.from({length:51},(_,i)=>String(i+1)),confirm:true},'x'),/LIMITE_50/);
 await assert.rejects(sendStageNow(db,'bike',{rule:'attended',ids:['1'],confirm:true},'x'),/AUTOMACAO_DEVE_ESTAR_ATIVA/);
});

test('envios com problema: último resultado por aluno, sem ruído interno e sem quem já recebeu',async()=>{
 const {journeyProblems}=await import('../lib/new-students-journey.mjs');
 const automations=[{id:18,flow_id:'500'},{id:17,flow_id:'400'}];
 const runs=[ // newest first
  {automation_id:18,student_id:'1',status:'blocked',detail:'{"name":"Ana","reason":"TELEFONE_INVALIDO"}',created_at:'2026-12-06 15:00:00'},
  {automation_id:18,student_id:'2',status:'accepted',detail:'{"reason":"ACEITO_PELO_CHATPRO"}',created_at:'2026-12-06 15:00:00'},
  {automation_id:18,student_id:'2',status:'blocked',detail:'{"reason":"TELEFONE_INVALIDO"}',created_at:'2026-12-05 15:00:00'},
  {automation_id:18,student_id:'3',status:'blocked',detail:'{"reason":"EVENTO_ANTERIOR_A_ATIVACAO"}',created_at:'2026-12-06 15:00:00'},
  {automation_id:17,student_id:'4',status:'blocked',detail:'{"reason":"SEM_CONSENTIMENTO_COMPROVADO_OU_EXPIRADO"}',created_at:'2026-12-06 15:00:00'},
  {automation_id:17,student_id:'5',status:'blocked',detail:'{"reason":"TELEFONE_INVALIDO"}',created_at:'2026-10-01 15:00:00'},
  {automation_id:99,student_id:'6',status:'blocked',detail:'{"reason":"TELEFONE_INVALIDO"}',created_at:'2026-12-06 15:00:00'}
 ];
 const deliveries=[
  {id:7,automation_id:18,student_id:'8',flow_id:'500',status:'failed_before_send',detail:'ChatPro offline',created_at:'2026-12-06T15:01:00Z'},
  {id:8,automation_id:17,student_id:'4',flow_id:'400',status:'accepted',detail:'{}',created_at:'2026-12-06T16:00:00Z'},
  {id:9,automation_id:18,student_id:'9',flow_id:'500',status:'uncertain',detail:'EXECUCAO_INTERROMPIDA_CONFERIR_CHATPRO',created_at:'2026-12-06T14:00:00Z'}
 ];
 const p=journeyProblems({runs,deliveries,automations,removed:new Set(['1x']),now:new Date('2026-12-06T18:00:00Z')});
 assert.deepEqual(p.map(x=>[x.studentId,x.reason]),[['8','CHATPRO_RECUSOU'],['1','TELEFONE_INVALIDO'],['9','CHATPRO_NAO_CONFIRMOU']]);
 assert.equal(p[0].deliveryId,7);assert.equal(p[0].detail,'ChatPro offline');assert.equal(p[1].name,'Ana');
 assert.equal(journeyProblems({runs,deliveries,automations,removed:new Set(['1']),now:new Date('2026-12-06T18:00:00Z')}).some(x=>x.studentId==='1'),false);
});
