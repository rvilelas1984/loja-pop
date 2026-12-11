// Agenda sob Demanda (PR 2): admin, "Lançar na EVO", presença e taxa de falta, com EVO simulada.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {demandRoute,startsAtMs} from '../lib/demand-classes.mjs';
import {demandAdminRoute} from '../lib/demand-admin.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async l=>{for(const s of l)await s.run()}};
const json=(d,status=200)=>({status,body:d});
sql.exec(readFileSync(new URL('../migrations/20261211_demand_classes.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261212_demand_admin.sql',import.meta.url),'utf8'));
sql.exec(`CREATE TABLE evo_attendance_sessions(unit TEXT,id_activity_session TEXT,activity_date TEXT,instructor_name TEXT);INSERT INTO evo_attendance_sessions VALUES('bike','1','2026-12-01',' Camila '),('bike','2','2026-12-02','Will'),('gym','3','2026-12-02','Matheus'),('bike','4','2025-01-01','Antigo');
CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id TEXT,gym_client_id TEXT,first_name TEXT,last_name TEXT);
CREATE TABLE evo_service_catalog(unit TEXT,evo_service_id TEXT,service_name TEXT,price REAL,is_active INTEGER);
INSERT INTO evo_service_catalog VALUES('bike','19828','Pré Reserva (Gympass / Wellhub)',0,1),('bike','19829','Pré Reserva (Totalpass)',0,1),('bike','28008','Pré reserva Wellhub Massagem (10 Minutos)',0,1),('bike','30001','Falta em aula sob demanda',25,1),('gym','22581','Pré reserva Totalpass',0,1);`);
for(const [id,evo,name] of [[1,'9001','Ana Souza'],[2,'9002','Bia Lima'],[3,'9003','Caio Dias'],[4,null,'Duda Semevo'],[5,'9005','Enzo Reis'],[6,'9006','Fabi Melo']])sql.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(id,evo,null,...name.split(' ').slice(0,2));

// EVO simulada.
let evoCalls=[],enrolled=[],failEnrollFor=new Set(),saleThrowsFor=new Set(),saleSeq=500;
const sales=new Map();
const evo=(unit,ref)=>async(path,method='GET',opts={})=>{
  evoCalls.push(method+' '+path.split('?')[0]);
  const u=new URL('https://e'+path);
  if(path.startsWith('/api/v1/activities/schedule/detail'))return {ok:true,status:200,data:[{idConfiguration:Number(u.searchParams.get('idConfiguration')),enrollments:enrolled.map(e=>({...e}))}]};
  if(path.startsWith('/api/v1/activities/schedule?'))return {ok:true,status:200,data:[{idConfiguration:777,name:'Bike Pop Sunrise',area:'Bike',startTime:'06:00',endTime:'06:45',instructor:'Camila',capacity:34},{idConfiguration:778,name:'Bike Pop',area:'Bike',startTime:'07:00',endTime:'07:45'},{idConfiguration:900,name:'Pilates',area:'Sala 2',startTime:'06:00'}]};
  if(path==='/api/v2/sales'){const b=opts.body;if(saleThrowsFor.has(b.memberData.idMember)){sales.set(b.sessionId,++saleSeq);throw new Error('timeout')}const id=++saleSeq;sales.set(b.sessionId,id);return {ok:true,status:200,data:{idVenda:id,_body:b}}}
  if(path.startsWith('/api/v1/sales/by-session-id')){const id=sales.get(u.searchParams.get('sessionId'));return id?{ok:true,status:200,data:id}:{ok:false,status:404,data:null}}
  if(path.startsWith('/api/v1/activities/schedule/enroll')){const m=Number(u.searchParams.get('idMember'));if(failEnrollFor.has(m))return {ok:false,status:400,data:{errors:[{message:'Vaga indisponível'}]}};enrolled.push({idMember:m,slotNumber:Number(u.searchParams.get('slotNumber'))||null});return {ok:true,status:204,data:null}}
  throw new Error('rota inesperada '+path);
};
let NOW=Date.parse('2026-12-11T12:00:00Z');
const admin=(method,body,q='')=>demandAdminRoute({method,json:async()=>body},db,new URL('https://w/admin/demand'+q),{name:'Recepção',units:null},json,{evo,now:NOW});
const student=(id,body)=>demandRoute({method:'POST',json:async()=>body},db,new URL('https://w/demand/interest'),{id},json,{now:NOW});

// Criar (stepper do admin) e listar.
// Professores: só os da grade da EVO (últimos 90 dias), por unidade; nome fora da lista é recusado.
{const t=await admin('GET',null,'?teachers=1');assert.deepEqual(t.body.teachers,{bike:['Camila','Will'],gym:['Matheus']});}
assert.equal((await admin('POST',{action:'create',unit:'bike',name:'X',teacher:'Camilla',date:'2026-12-13',time:'06:00',goal:4})).body.error,'PROFESSOR_INVALIDO');
let r=await admin('POST',{action:'create',unit:'bike',name:'Bike Pop Sunrise',teacher:'Camila',date:'2026-12-13',time:'06:00',goal:4,deadlineHours:12});
assert.equal(r.status,200,JSON.stringify(r.body));const cid=r.body.id;
assert.equal((await admin('POST',{action:'create',unit:'bike',name:'X',date:'2026-12-13',time:'06:00',goal:99})).body.error,'META_INVALIDA');
// Recepção só da Gym não mexe no Bike.
const gymOnly=await demandAdminRoute({method:'POST',json:async()=>({action:'confirm',class_id:cid})},db,new URL('https://w/admin/demand'),{name:'R',units:['gym']},json,{evo,now:NOW});
assert.equal(gymOnly.status,403);

// Sugestão de serviços pelo catálogo (ignora massagem; sem taxa configurada ainda nomeada => sugere "Falta em aula sob demanda").
r=await admin('GET',null);
assert.deepEqual(r.body.settings.bike.svc_wellhub,{id:19828,name:'Pré Reserva (Gympass / Wellhub)',suggested:true});
assert.equal(r.body.settings.bike.svc_totalpass.id,19829);assert.equal(r.body.settings.bike.svc_fee.id,30001);
assert.equal(r.body.classes.length,1);assert.equal(r.body.classes[0].status,'open');

// Interessados.
for(const [id,pay,bike] of [[1,'wellhub',3],[2,'totalpass',7],[4,'wellhub',9]])assert.equal((await student(id,{class_id:cid,pay_method:pay,bike,accept_rules:true})).status,200);
r=await admin('GET',null,'?class_id='+cid);
assert.deepEqual(r.body.people.map(p=>[p.name,p.payMethod,p.bike]),[['Ana Souza','wellhub',3],['Bia Lima','totalpass',7],['Duda Semevo','wellhub',9]]);
// EVO só depois de confirmada.
assert.equal((await admin('POST',{action:'evo_schedule',class_id:cid})).body.error,'AULA_NAO_CONFIRMADA');
// Confirmar manualmente (antes de bater a meta) e o 4º interessado não entra mais.
r=await admin('POST',{action:'confirm',class_id:cid});assert.equal(r.body.class.status,'confirmed');
assert.equal((await admin('POST',{action:'confirm',class_id:cid})).body.error,'AULA_NAO_ESTA_ABERTA');
assert.equal((await student(5,{class_id:cid,pay_method:'credits',bike:11,accept_rules:true})).body.error,'TURMA_JA_FECHOU');
// Mais dois para o teste da EVO entram direto no banco (um avulso, um Wellhub com falha na EVO).
for(const [m,pay,bike] of [[5,'credits',11],[6,'wellhub',12],[3,'totalpass',14]])sql.prepare("INSERT INTO demand_interests(class_id,member_id,pay_method,bike,status,rules_version,fee_cents,accepted_at,created_at,updated_at) VALUES(?,?,?,?,'active','v1',2500,1,1,1)").run(cid,m,pay,bike);

// Lançar antes de atualizar a grade: bloqueado.
assert.equal((await admin('POST',{action:'evo_launch',class_id:cid})).body.error,'ATUALIZE_A_GRADE_PRIMEIRO');
// Atualizar grade: só a aula de bike às 06:00 bate → vinculada sozinha.
r=await admin('POST',{action:'evo_schedule',class_id:cid});
assert.equal(r.body.candidates.length,2);assert.equal(r.body.linked.idConfiguration,777);
assert.equal(JSON.parse(sql.prepare('SELECT evo_activity_ref r FROM demand_classes WHERE id=?').get(cid).r).idConfiguration,777);

// Lançar: lote de 4 (Wellhub/TotalPass; avulso fica de fora). Caio já está na EVO; Fabi falha na reserva.
enrolled=[{idMember:9003,slotNumber:14}];failEnrollFor=new Set([9006]);evoCalls=[];
r=await admin('POST',{action:'evo_launch',class_id:cid});
assert.equal(r.status,200,JSON.stringify(r.body));
const st=Object.fromEntries(r.body.results.map(x=>[x.name,x.state+(x.error?':'+x.error:'')]));
assert.deepEqual(st,{'Ana Souza':'booked','Bia Lima':'booked','Duda Semevo':'failed:ALUNO_SEM_CADASTRO_NA_EVO','Fabi Melo':'failed:Vaga indisponível'});
assert.equal(r.body.remaining,true);
assert.ok(enrolled.some(e=>e.idMember===9001&&e.slotNumber===3));assert.ok(enrolled.some(e=>e.idMember===9002&&e.slotNumber===7));
// Venda certa por forma de reserva, valor zero.
assert.equal(evoCalls.filter(c=>c==='POST /api/v2/sales').length,3);
const row=id=>sql.prepare('SELECT * FROM demand_interests WHERE class_id=? AND member_id=?').get(cid,id);
assert.ok(row(1).evo_sale_id&&row(2).evo_sale_id&&row(6).evo_sale_id);
// Segunda rodada: Caio (já na EVO) vira booked sem venda; Fabi falhou e não é tentada de novo automaticamente? É: tenta só a reserva, sem nova venda.
failEnrollFor=new Set();evoCalls=[];
r=await admin('POST',{action:'evo_launch',class_id:cid});
const st2=Object.fromEntries(r.body.results.map(x=>[x.name,x.state]));
assert.equal(st2['Caio Dias'],'booked');assert.equal(st2['Fabi Melo'],'booked');
assert.equal(evoCalls.filter(c=>c==='POST /api/v2/sales').length,0,'não vende de novo quem já tem venda');
assert.equal(row(3).evo_sale_id,null);
// Duda continua falhando (sem cadastro) → recepção lança manualmente.
assert.equal((await admin('POST',{action:'evo_manual',interest_id:row(4).id,done:true})).body.evoState,'manual');
assert.equal((await admin('POST',{action:'evo_manual',interest_id:row(5).id,done:true})).body.evoState,'manual');
r=await admin('POST',{action:'evo_launch',class_id:cid});assert.deepEqual(r.body.results,[]);assert.equal(r.body.remaining,false);

// Venda sem resposta: confere pelo código da venda e não duplica.
const c2=(await admin('POST',{action:'create',unit:'bike',name:'Night',date:'2026-12-13',time:'06:00',goal:1})).body.id;
await student(1,{class_id:c2,pay_method:'wellhub',bike:5,accept_rules:true});
await admin('POST',{action:'evo_link',class_id:c2,activity:{idConfiguration:777,name:'Bike Pop Sunrise',time:'06:00',instructor:'Will'}});
assert.equal(sql.prepare('SELECT teacher FROM demand_classes WHERE id=?').get(c2).teacher,'Will');// sem professor: usa o da grade
assert.equal(sql.prepare('SELECT teacher FROM demand_classes WHERE id=?').get(cid).teacher,'Camila');
enrolled=[];saleThrowsFor=new Set([9001]);
r=await admin('POST',{action:'evo_launch',class_id:c2});
assert.equal(r.body.results[0].state,'booked','achou a venda pelo sessionId e reservou');saleThrowsFor=new Set();

// Presença só depois do início; falta → taxa via serviço da EVO.
const ana=row(1).id;
assert.equal((await admin('POST',{action:'attendance',interest_id:ana,value:'absent'})).body.error,'AULA_AINDA_NAO_COMECOU');
NOW=startsAtMs('2026-12-13','06:10');
assert.equal((await admin('POST',{action:'fee',interest_id:ana})).body.error,'MARQUE_A_FALTA_PRIMEIRO');
assert.equal((await admin('POST',{action:'attendance',interest_id:ana,value:'absent'})).status,200);
assert.equal((await admin('POST',{action:'attendance',interest_id:row(2).id,value:'absent'})).status,200);
assert.equal((await admin('POST',{action:'attendance',interest_id:row(3).id,value:'present'})).status,200);
r=await admin('GET',null);assert.deepEqual(r.body.fees.map(f=>f.name).sort(),['Ana Souza','Bia Lima']);
// Serviço salvo explicitamente precisa existir no catálogo.
assert.equal((await admin('POST',{action:'fee',interest_id:ana})).body.error,'CONFIGURE_O_SERVICO_DA_TAXA','sugestão não basta para cobrar');
assert.equal((await admin('POST',{action:'settings',unit:'bike',key:'svc_fee',serviceId:'123'})).body.error,'SERVICO_NAO_ENCONTRADO_ATUALIZE_OS_SERVICOS');
r=await admin('POST',{action:'settings',unit:'bike',key:'svc_fee',serviceId:'30001'});assert.deepEqual(r.body.settings.svc_fee,{id:30001,name:'Falta em aula sob demanda'});
evoCalls=[];r=await admin('POST',{action:'fee',interest_id:ana});
assert.equal(r.body.fee.state,'sold');assert.equal(row(1).fee_state,'sold');assert.equal(row(1).fee_by,'Recepção');
assert.equal((await admin('POST',{action:'fee',interest_id:ana})).body.error,'TAXA_JA_TRATADA');
assert.equal((await admin('POST',{action:'attendance',interest_id:ana,value:'present'})).body.error,'TAXA_JA_LANCADA');
// Isentar.
assert.equal((await admin('POST',{action:'fee_waive',interest_id:row(2).id})).status,200);assert.equal(row(2).fee_state,'waived');
assert.equal((await admin('POST',{action:'fee',interest_id:row(2).id})).body.error,'TAXA_JA_TRATADA');

// Cancelar avisa quantos já estavam na EVO.
r=await admin('POST',{action:'cancel',class_id:cid});assert.equal(r.body.class.status,'cancelled');assert.equal(r.body.bookedInEvo,6);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM demand_interests WHERE class_id=? AND status='active'").get(cid).n,0);
assert.equal((await admin('POST',{action:'cancel',class_id:cid})).body.error,'AULA_JA_ENCERRADA');
console.log('ok demand-admin');
