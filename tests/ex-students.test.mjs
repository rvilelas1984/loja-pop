// Ex-alunos: lista (sem contrato ativo), fila de WhatsApp e conversão depois do contato.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {docOf,isCurrent,buildExStudents,exStudentsView,exStudentsAction,exStudentsTick,resetExStudentsForTests,mobileOf,conversionOf,fillText,EX_CACHE_MS} from '../lib/ex-students.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async list=>{for(const s of list)await s.run()}};
sql.exec(`CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,contract_key TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT,sale_date TEXT,raw_json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,contacts_json TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,activity_name TEXT,id_activity_session TEXT,raw_json TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
CREATE TABLE members(id INTEGER,evo_member_id INTEGER,gym_client_id TEXT,presencas_legadas_bike INTEGER,first_name TEXT,last_name TEXT);
CREATE TABLE bike_evo_historical_baseline(evo_member_id TEXT,baseline_count INTEGER);
CREATE TABLE club_settings(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE evo_member_identity_aliases(unit TEXT,legacy_evo_member_id TEXT,principal_evo_member_id TEXT);`);
const C=(id,key,name,status,start,end,cancel=null,raw={})=>sql.prepare('INSERT INTO evo_member_contracts VALUES(?,?,?,?,?,?,?,?,?,?)').run('bike',id,key,name,status,start,end,cancel,start,JSON.stringify(raw));
const M=(id,first,phone)=>sql.prepare('INSERT INTO evo_member_master VALUES(?,?,0,?,?)').run('bike',id,JSON.stringify({firstName:first,lastName:'Teste'}),JSON.stringify(phone?[{contactType:'Cellphone',description:phone}]:[]));
const NOW=Date.parse('2026-12-22T15:00:00Z');
// 1: venceu em novembro (ex-aluno). 2: ativo. 3: cancelado. 4: só datas no registro EVO (contrato antigo). 5: na fila. 6: sem celular.
C('1','a','Plano Mensal','expired','2026-10-01','2026-11-30');M('1','Ana','(21) 98888-1111');
C('2','a','Plano Anual','1','2026-01-01','2027-01-01');M('2','Bia','21977772222');
C('3','a','Plano Trimestral','canceled','2026-06-01','2026-12-31','2026-09-10');M('3','Caio','21966663333');
C('4','a','Pacote 12 Aulas','3',null,null,null,{membershipStart:'2025-03-31T00:00:00',membershipEnd:'2025-05-30T00:00:00'});M('4','Davi','5521955554444');
C('5','a','Plano Mensal','expired','2026-09-01','2026-10-01');C('5','b','Plano Mensal','in queue','2027-01-05','2027-02-05');M('5','Eva','21944445555');
C('6','a','Plano Mensal','expired','2026-08-01','2026-09-01');M('6','Fabi',null);
// 13: cadastro antigo com contato no formato {email, phone}.
C('13','a','Plano Mensal','expired','2026-07-01','2026-08-01');sql.prepare('INSERT INTO evo_member_master VALUES(?,?,0,?,?)').run('bike','13',JSON.stringify({firstName:'Jo'}),JSON.stringify({email:'j@x.com',phone:'55 21 96666-1313'}));
// Outra unidade (ligada pelo CPF do cadastro): 14 tem contrato ativo no Gym, 15 é aluno atual no Gym, 16 venceu nos dois.
const G=(unit,id,doc,cur=0)=>sql.prepare('INSERT INTO evo_member_master VALUES(?,?,?,?,?)').run(unit,id,cur,JSON.stringify({firstName:'P'+id,document:doc}),JSON.stringify({phone:'21955550'+id.slice(-3).padStart(3,'0')}));
const CU=(unit,id,key,name,status,start,end)=>sql.prepare('INSERT INTO evo_member_contracts VALUES(?,?,?,?,?,?,?,?,?,?)').run(unit,id,key,name,status,start,end,null,start,'{}');
CU('bike','14','a','Plano Mensal','expired','2026-05-01','2026-06-01');G('bike','14','111.444.777-35');CU('gym','g14','a','Gym Mensal','1','2026-12-01','2027-01-01');G('gym','g14','11144477735');
CU('bike','15','a','Plano Mensal','expired','2026-05-01','2026-06-01');G('bike','15','22255588846');G('gym','g15','222.555.888-46',1);
CU('bike','16','a','Plano Mensal','expired','2026-05-01','2026-06-01');G('bike','16','33366699957');CU('gym','g16','a','Gym Mensal','expired','2026-01-01','2026-02-01');G('gym','g16','33366699957');
// Nunca entram (têm contrato valendo):
// 9: Wellhub com status "2" e fim no futuro. 10: TotalPass ativo que venceu ontem (renovação ainda não sincronizou).
// 11: contrato antigo vencido, mas a sincronização de alunos da EVO diz que é aluno hoje (is_current=1).
// 12: ativo que venceu há 10 dias (passou da tolerância de 7): é ex-aluno.
C('9','a','Plano Mensal','expired','2026-01-01','2026-02-01');C('9','b','WELLHUB (GYMPASS)','2','2026-12-10','2027-01-09');M('9','Gabi','21911119999');
C('10','a','TOTALPASS','1','2026-11-21','2026-12-21');M('10','Hugo','21911110000');
C('11','a','Plano Mensal','expired','2026-01-01','2026-02-01');sql.prepare('INSERT INTO evo_member_master VALUES(?,?,1,?,?)').run('bike','11','{}','[]');
C('12','a','Plano Mensal','1','2026-11-12','2026-12-12');M('12','Iris','21911112222');
// 8: cadastro antigo unido ao 1 (duplicado resolvido): não entra. Ex-alunos ficam com is_current=0 no cadastro.
C('8','a','Plano Mensal','expired','2026-01-01','2026-02-01');M('8','Ana',null);sql.exec("INSERT INTO evo_member_identity_aliases VALUES('bike','8','1')");
resetExStudentsForTests();

assert.equal(mobileOf(JSON.stringify([{contactType:'Cellphone',description:'+55 (21) 98888-1111'}])),'21988881111');
assert.equal(mobileOf(JSON.stringify([{contactType:'Cellphone',description:'21988881111'},{contactType:'Celular',description:'21900001111'}])),null,'dois celulares = ambíguo');
assert.equal(docOf(JSON.stringify({document:'111.444.777-35'})),'11144477735');assert.equal(docOf(JSON.stringify({document:''})),null);
const T='2026-12-22';
assert.equal(isCurrent({status:'2',end_day:'2027-01-09'},T),true,'status 2 dentro do prazo');
assert.equal(isCurrent({status:'1',end_day:'2026-12-16'},T),true,'renovação: tolerância de 7 dias');
assert.equal(isCurrent({status:'1',end_day:'2026-12-14'},T),false);
assert.equal(isCurrent({status:'canceled',end_day:'2027-01-09',cancel:'2026-12-01'},T),false,'cancelado');
assert.equal(isCurrent({status:'2',end_day:'2027-01-09',cancel:'2026-12-20'},T),false,'cancelado com data');
assert.equal(isCurrent({status:'expired',end_day:'2026-12-21'},T),false);
assert.equal(mobileOf(JSON.stringify({email:'a@b.c',phone:'21988881111'})),'21988881111','formato objeto');
assert.equal(mobileOf(JSON.stringify({email:'',phone:'55 (21) 98888-1111'})),'21988881111');
assert.equal(mobileOf(JSON.stringify({phone:'(21) 98888-1111, 55 (21) 98888-1111'})),'21988881111','mesmo número repetido');
assert.equal(mobileOf(JSON.stringify({phone:'21988881111, 55 21977772222'})),null,'dois números diferentes = ambíguo');
assert.equal(mobileOf(JSON.stringify({email:'x',phone:''})),null);
assert.equal(fillText('Oi {nome}, volta!','Ana Maria Teste'),'Oi Ana, volta!');

// Presenças = estrelas do Hall: legado + presenças (ou histórico da EVO) + ajuste manual. Última presença = último acesso do cadastro EVO.
sql.exec('ALTER TABLE evo_member_master ADD COLUMN access_json TEXT');
const A=(id,key,date,sess)=>sql.prepare("INSERT INTO evo_member_attendance VALUES('bike',?,?,?,'07:00','Bike',?,'{}')").run(id,key,date,sess);
A('1','k1','2026-08-02','s1');A('1','k2','2026-08-09','s3');A('1','k3','2026-09-05','s2');A('1','k4','2026-10-01','');A('3','k5','2026-08-20','s9');A('99','k6','2026-07-03','s7');
sql.exec("INSERT INTO members VALUES(501,1,NULL,10,'Ana','Teste');INSERT INTO bike_evo_historical_baseline VALUES('3',20);INSERT INTO club_settings VALUES('manual_stars:bike:4','{\"stars\":7}')");
sql.prepare("UPDATE evo_member_master SET access_json=? WHERE unit='bike' AND evo_member_id='1'").run(JSON.stringify({lastAccessDate:'2026-09-30T17:24:56'}));
sql.prepare("UPDATE evo_member_master SET access_json=? WHERE unit='bike' AND evo_member_id='4'").run(JSON.stringify({lastAccessDate:'2025-05-20T08:00:00'}));
let v=await exStudentsView(db,'bike',{},NOW);
assert.deepEqual(v.students.map(s=>s.id).sort(),['1','12','13','16','3','4','6'],'sem ativos nem contrato na fila (nem na outra unidade)');
const by=Object.fromEntries(v.students.map(s=>[s.id,s]));
assert.equal(by['1'].end,'2026-11-30');assert.equal(by['1'].cancelled,false);assert.equal(by['1'].phoneEnd,'1111');
assert.equal(by['3'].end,'2026-09-10','cancelado: vale a data do cancelamento');assert.equal(by['3'].cancelled,true);
assert.equal(by['4'].end,'2025-05-30','datas do registro EVO');assert.equal(by['4'].contract,'Pacote 12 Aulas');
assert.equal(by['6'].hasPhone,false);assert.equal(by['13'].phoneEnd,'1313','celular do formato antigo');
assert.equal(JSON.stringify(v).includes('988881111'),false,'celular completo não vai para a tela');
assert.equal(by['1'].visits,14,'legado 10 + 4 presenças, igual às estrelas');assert.equal(by['1'].lastSeen,'2026-09-30');
assert.equal(by['3'].visits,20,'histórico da EVO (baseline)');assert.equal(by['3'].lastSeen,null);
assert.equal(by['4'].visits,7,'ajuste manual das estrelas');assert.equal(by['4'].lastSeen,'2025-05-20');
assert.equal(by['6'].visits,0);

// Cache: abrir de novo não relê os contratos.
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','7','a','Plano Mensal','expired','2026-01-01','2026-02-01',NULL,NULL,'{}')");
assert.equal((await exStudentsView(db,'bike',{},NOW+60000)).students.length,7,'usa a lista guardada');
assert.equal((await exStudentsView(db,'bike',{},NOW+EX_CACHE_MS+1)).students.length,7,'7 sem cadastro não entra');

// Envio: validações.
await assert.rejects(exStudentsAction(db,'bike',{action:'send',ids:['1'],mode:'text',text:'oi'},'rec',NOW),/CONFIRMACAO_OBRIGATORIA/);
await assert.rejects(exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['1'],mode:'text',text:' '},'rec',NOW),/TEXTO_OBRIGATORIO/);
await assert.rejects(exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['1'],mode:'both',text:'oi'},'rec',NOW),/FLUXO_OBRIGATORIO/);
await assert.rejects(exStudentsAction(db,'bike',{action:'send',confirm:true,ids:Array.from({length:201},(_,i)=>String(i+1)),mode:'text',text:'oi'},'rec',NOW),/LIMITE_200/);
let r=await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['1','3','6','2'],mode:'both',text:'Oi {nome}!',flowId:55,flowName:'Volta Pop',days:7},'rec',NOW);
assert.deepEqual([r.queued,r.skipped],[2,2],'sem celular e aluno ativo ficam de fora');
r=await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['1'],mode:'text',text:'oi',days:7},'rec',NOW);
assert.equal(r.queued,0,'já está na fila');

// Fila: 2 por minuto; confere o contrato de novo antes de enviar.
const calls=[];const send=async m=>{calls.push(m)};
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','3','b','Plano Anual','1','2026-12-21','2027-12-21',NULL,'2026-12-21','{}')");
assert.equal(await exStudentsTick(db,send,NOW+60000),1);
assert.deepEqual(calls.map(c=>[c.member,c.phone,c.text,c.flow]),[['1','21988881111','Oi Ana!',55]]);
const rows=()=>sql.prepare('SELECT evo_member_id m,status,detail,mode FROM club_exstudent_sends ORDER BY id').all().map(x=>({...x}));
assert.deepEqual(rows().map(x=>[x.m,x.status,x.detail]),[['1','sent',null],['3','skipped','VOLTOU_A_SER_ALUNO']]);
assert.equal(await exStudentsTick(db,send,NOW+120000),0,'fila vazia');
// Na hora do envio: 16 fechou contrato no Gym depois da lista → não envia.
await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['16'],mode:'text',text:'oi',days:0},'rec',NOW+120000);
CU('gym','g16','b','Gym Mensal','1','2026-12-22','2027-01-22');
assert.equal(await exStudentsTick(db,send,NOW+180000),0);
assert.deepEqual(rows().at(-1),{m:'16',status:'skipped',detail:'ALUNO_NA_OUTRA_UNIDADE',mode:'text'});

// Falha do ChatPro fica registrada.
await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['4'],mode:'flow',flowId:9,days:7},'rec',NOW+EX_CACHE_MS+1);
await exStudentsTick(db,async()=>{throw Error('CHATPRO_RECUSOU')},NOW+EX_CACHE_MS+60000);
assert.deepEqual(rows().at(-1),{m:'4',status:'failed',detail:'CHATPRO_RECUSOU',mode:'flow'});

// Antispam: 1 recebeu hoje; novo pedido em 7 dias é pulado.
r=await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['1'],mode:'text',text:'de novo',days:7},'rec',NOW+EX_CACHE_MS+1);
assert.equal(r.queued,0,'recebeu mensagem recente');

// Cancelar fila.
await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['4'],mode:'text',text:'oi',days:0},'rec',NOW+EX_CACHE_MS+2);
assert.equal((await exStudentsAction(db,'bike',{action:'cancel-queue'},'rec',NOW)).cancelled,1);

// Conversão: 1 fecha contrato depois do contato → marcado no envio e sai da lista.
assert.deepEqual(conversionOf([{name:'Antigo',start:'2026-01-01',sale:'2026-01-01'},{name:'Plano Novo',start:'2026-12-28',sale:'2026-12-27'}],'2026-12-22'),{at:'2026-12-27',contract:'Plano Novo'});
assert.equal(conversionOf([{name:'Antigo',start:'2026-01-01'}],'2026-12-22'),null);
assert.equal(conversionOf([{name:'Comprou antes',sale:'2026-12-07',start:'2027-01-05'}],'2026-12-22'),null,'venda antes do contato não é conversão');
assert.deepEqual(conversionOf([{name:'Sem venda',start:'2026-12-23'}],'2026-12-22'),{at:'2026-12-23',contract:'Sem venda'});
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','1','b','Plano Semestral','1','2026-12-27','2027-06-27',NULL,'2026-12-27','{}')");
v=await exStudentsView(db,'bike',{refresh:true},Date.parse('2026-12-28T15:00:00Z'));
assert.equal(v.students.some(s=>s.id==='1'),false,'voltou a ser aluno');
const s1=v.sends.find(s=>s.member==='1'&&s.status==='sent');
assert.equal(s1.convertedAt,'2026-12-27');assert.equal(s1.convertedContract,'Plano Semestral');

// Venda de contrato que só começa no futuro: não chega pela sincronização de contratos (só ativos),
// mas está nas vendas da EVO gravadas no D1. Conta a conversão pela data da venda e tira da lista.
sql.exec(`CREATE TABLE evo_member_contract_sales(unit TEXT NOT NULL,id_sale TEXT NOT NULL,id_sale_item TEXT NOT NULL,evo_member_id TEXT,id_membership TEXT,id_member_membership TEXT,membership_name TEXT NOT NULL,sale_date TEXT,start_date TEXT,sale_value REAL,removed INTEGER NOT NULL DEFAULT 0,raw_json TEXT,synced_at TEXT,PRIMARY KEY(unit,id_sale,id_sale_item))`);
const SALE=(unit,id,sale,start,name,removed=0)=>sql.prepare('INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,start_date,removed) VALUES(?,?,?,?,?,?,?,?)').run(unit,'s'+id+sale+name,'1',id,name,sale+'T18:10:00',start?start+'T00:00:00':null,removed);
const D28=Date.parse('2026-12-28T15:00:00Z');
await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['12'],mode:'text',text:'oi',days:0},'rec',D28);
await exStudentsTick(db,send,D28+60000);
assert.equal(rows().at(-1).status,'sent');
SALE('bike','12','2026-12-28','2027-01-11','Plano Recorrente 12 Aulas');
SALE('bike','12','2026-12-28','2027-01-11','Venda estornada',1);
v=await exStudentsView(db,'bike',{refresh:true},D28+120000);
assert.equal(v.students.some(s=>s.id==='12'),false,'contrato vendido que começa no futuro: sai da lista');
const s12=v.sends.find(s=>s.member==='12'&&s.status==='sent');
assert.equal(s12.convertedAt,'2026-12-28','conversão pela data da venda');assert.equal(s12.convertedContract,'Plano Recorrente 12 Aulas');
// Contrato adicional (massagem) vendido para quem está na lista não conta.
SALE('bike','4','2026-12-28','2027-01-05','Contrato adicional Massagem  (1 sessões)');
assert.equal((await exStudentsView(db,'bike',{refresh:true},D28+130000)).students.some(s=>s.id==='4'),true,'adicional não tira da lista');
// Venda de outra unidade não conta.
SALE('gym','13','2026-12-28','2027-01-11','Gym Mensal');
assert.equal(v.students.some(s=>s.id==='13'),true);
// Na hora do envio: venda com início futuro feita depois da lista → não envia.
await exStudentsAction(db,'bike',{action:'send',confirm:true,ids:['13'],mode:'text',text:'oi',days:0},'rec',D28+120000);
SALE('bike','13','2026-12-28','2027-01-15','Plano Mensal');
await exStudentsTick(db,send,D28+180000);
assert.deepEqual([rows().at(-1).m,rows().at(-1).status,rows().at(-1).detail],['13','skipped','VOLTOU_A_SER_ALUNO']);
// Venda antiga (contrato já começou e acabou) não tira ninguém da lista.
SALE('bike','6','2026-08-01','2026-08-01','Plano Mensal');
v=await exStudentsView(db,'bike',{refresh:true},D28+240000);
assert.equal(v.students.some(s=>s.id==='6'),true);
// Conversão marcada por engano antes (venda anterior ao contato) é desmarcada ao refazer a lista.
sql.exec("INSERT INTO club_exstudent_sends(unit,batch_id,evo_member_id,mode,status,created_at,updated_at,sent_at,converted_at,converted_contract) VALUES('bike','t','16','text','sent','2026-12-28T15:00:00Z','2026-12-28T15:00:00Z','2026-12-28T15:00:00Z','2027-01-05','Errado')");
SALE('bike','16','2026-12-07','2027-01-05','Comprou antes');
v=await exStudentsView(db,'bike',{refresh:true},D28+300000);
const s16=v.sends.find(s=>s.member==='16'&&s.status==='sent');
assert.equal(s16.convertedAt,null,'conversão errada desmarcada');
// Troca de plano no mesmo dia (Pix agendado → cartão): a conversão passa a mostrar o contrato que vale.
assert.deepEqual(conversionOf([{name:'Pop Pass (Pix Agendado)',sale:'2026-12-22',start:'2026-12-22',status:'canceled',cancel:'2026-12-23'},{name:'Pop Pass (Cartão de credito)',sale:'2026-12-23',start:'2026-12-23',status:'1'}],'2026-12-22'),{at:'2026-12-22',contract:'Pop Pass (Cartão de credito)'});
sql.exec("INSERT INTO club_exstudent_sends(unit,batch_id,evo_member_id,mode,status,created_at,updated_at,sent_at,converted_at,converted_contract) VALUES('bike','t','6','text','sent','2026-12-28T15:00:00Z','2026-12-28T15:00:00Z','2026-12-28T15:00:00Z','2026-12-28','Pop Pass (Pix Agendado)')");
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','6','m100','Pop Pass (Pix Agendado)','canceled','2026-12-28','2027-01-28','2026-12-29','2026-12-28','{}')");
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','6','m101','Pop Pass (Cartão de credito)','1','2026-12-29','2027-01-29',NULL,'2026-12-29','{}')");
v=await exStudentsView(db,'bike',{refresh:true},Date.parse('2026-12-29T18:00:00Z'));
const s6=v.sends.find(s=>s.member==='6'&&s.status==='sent');
assert.equal(s6.convertedAt,'2026-12-28');assert.equal(s6.convertedContract,'Pop Pass (Cartão de credito)','nome atualizado depois da troca');
// Venda de contrato futuro que foi cancelado na EVO (mesmo idMemberMembership) não tira da lista.
sql.prepare('INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,id_member_membership,membership_name,sale_date,start_date,removed) VALUES(?,?,?,?,?,?,?,?,0)').run('bike','x9','1','4','m400','Plano Futuro','2026-12-29T10:00:00','2027-02-01T00:00:00');
sql.exec("INSERT INTO evo_member_contracts VALUES('bike','4','m400','Plano Futuro','canceled','2027-02-01','2027-03-01','2026-12-29','2026-12-29','{}')");
assert.equal((await exStudentsView(db,'bike',{refresh:true},Date.parse('2026-12-29T19:00:00Z'))).students.some(s=>s.id==='4'),true,'venda cancelada não conta como volta');
console.log('PASS ex-students');
