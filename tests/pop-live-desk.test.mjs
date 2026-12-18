// Central Pop Live → "Adicionar aluno na aula": quem pode, quais aulas aparecem, e que a inclusão
// usa as mesmas rotas da aula do tablet (escolher aluno → sexo/peso → bike/relógio).
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {popLiveDesk,deskAllowed} from '../lib/pop-live-desk.mjs';
import {popLiveOperation,heightCm} from '../lib/pop-live-operation.mjs';
import {tabletPoll} from '../lib/pop-live-remote.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}}};
const env={DB:{prepare:stmt,batch:async l=>Promise.all(l.map(s=>s.all()))}};
const local=(h)=>new Date(Date.now()-3*3600000+h*3600000).toISOString().slice(0,19);
sql.exec(`CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,unit TEXT,status TEXT,class_name TEXT,teacher_name TEXT,starts_at TEXT,started_at INTEGER,source TEXT,source_class_id TEXT);
CREATE TABLE pop_live_app_tokens(token TEXT PRIMARY KEY,active INTEGER);
CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,display_name TEXT,device_type TEXT,active INTEGER,unit_bike INTEGER,unit_gym INTEGER);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT);
INSERT INTO pop_live_devices VALUES(1,'12','Bike 12','cadence',1,1,0),(2,'13','Bike 13','cadence',1,1,0),(3,'5','Relógio 5','heart_rate',1,1,1),(4,'2','Bike 2','cadence',1,1,0);
INSERT INTO pop_live_session_devices VALUES(2,2,'777');`);
const ins=sql.prepare('INSERT INTO pop_live_sessions VALUES(?,?,?,?,?,?,NULL,?,?)');
ins.run(1,'bike','planned','Bike Pop','Douglas',local(1),'d1','555');      // em preparação, começa daqui a 1 h
ins.run(2,'bike','running','Bike Pop Power','Ana',local(-0.5),'d1','556'); // ao vivo
ins.run(3,'bike','planned','Bike Pop','X',local(-30),'d1','557');          // esquecida ontem: não aparece
ins.run(4,'bike','finished','Bike Pop','X',local(-1),'d1','558');          // terminou: não aparece
ins.run(5,'gym','running','Burn Pop','Y',local(0),'d1','559');

// Login da equipe (fake do /api/admin-auth?route=me&includeTeacher=1).
const PEOPLE={
 'clubpop_admin=adm':{ok:true,role:'admin'},
 'clubpop_admin=rec':{ok:true,role:'reception',permissions:['/tela-checkin.html','/admin-dispositivos-pop-live.html'],units:['bike']},
 'clubpop_admin=rec2':{ok:true,role:'reception',permissions:['/tela-checkin.html'],units:['bike','gym']},
 'clubpop_teacher=prof':{ok:true,role:'teacher',permissions:['/visao-professores.html','/admin-dispositivos-pop-live.html']},
 'clubpop_teacher=prof2':{ok:true,role:'teacher',permissions:['/visao-professores.html']}
};
const fetcher=async(u,o)=>{assert.match(u,/route=me&includeTeacher=1/);const d=PEOPLE[o.headers.Cookie];return new Response(JSON.stringify(d||{ok:false}),{status:d?200:401})};
const json=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{'content-type':'application/json'}});
let calls=[];
const fakeOp=async(request,_env,url)=>{
 const path=url.pathname.replace(/^\/pop-live\/sessions\/\d+/,''),body=request.method==='POST'?await request.json():null;calls.push([path,body]);
 if(path==='/participants')return json({ok:true,participants:[{member_id:'777',name:'Ana Souza',watch:'13',weight:60,sex:'f'},{member_id:'778',name:'Bia',watch:null}]});
 if(path==='/suggested')return json({ok:true,students:[{member_id:'777',name:'Ana Souza',slot_number:1},{member_id:'900',name:'Caio Lima',slot_number:2}]});
 if(path==='/devices')return json({ok:true,unit:'bike',devices:[{id:1,reference_number:'12',device_type:'cadence',occupied:0},{id:2,reference_number:'13',device_type:'cadence',occupied:1},{id:3,reference_number:'5',device_type:'heart_rate',occupied:0}]});
 if(path==='/lookup'){
  if(body.cpf==='52998224725')return json({ok:true,found:true,requires_registration:true,member:{name:'Novo',cpf:'52998224725'}});
  if(body.member_id==='7700770')return json({ok:true,found:true,requires_registration:true,missing:['cpf','birth_date','x'],member:{name:'Sem Doc',cpf:''}});
  if(body.cpf==='11144477735')return json({ok:true,found:false});
  return json({ok:true,found:true,member:{member_id:'900',name:'Caio Lima',sex:'m',weight:80,height:180,birth_date:'1990-01-01'}});
 }
 if(path==='/switch-bike')return body.device_id===2?json({ok:false,error:'BIKE_OCUPADA'},409):json({ok:true,swapped:true,old_watch:'13',watch:'12'});
 if(path==='/remove-member')return json({ok:true,removed:true,device_released:true});
 if(path==='/select-member')return json({ok:true,selected:true,name:'Caio Lima'});
 if(path.endsWith('/health'))return json({ok:true,saved:true});
 if(path==='/assign-device')return body.device_id===2?json({ok:false,error:'DISPOSITIVO_EM_USO'},409):json({ok:true,assigned:true,reference_number:'12'});
 return json({ok:false,error:'ROTA'},404);
};
const call=async(cookie,q,body)=>{
 const url=new URL('https://api.test/admin/pop-live-desk?'+q);
 const headers={};if(cookie)headers['x-clubpop-admin-cookie']=cookie;if(body)headers['content-type']='application/json';
 const r=await popLiveDesk(new Request(url,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined}),env,url,json,{operation:fakeOp,fetcher});
 return {status:r.status,...await r.json()};
};

// Quem pode: admin; recepção e professor só com a página Central Pop Live liberada.
assert.equal(deskAllowed({ok:true,role:'admin'}),true);
assert.equal((await call('', 'action=sessions&unit=bike')).status,403);
assert.equal((await call('clubpop_admin=rec2','action=sessions&unit=bike')).error,'NAO_AUTORIZADO');
assert.equal((await call('clubpop_teacher=prof2','action=sessions&unit=bike')).error,'NAO_AUTORIZADO');
assert.equal((await call('clubpop_teacher=prof','action=sessions&unit=bike')).ok,true);
// Recepção só da Bike não mexe na Gym.
assert.equal((await call('clubpop_admin=rec','action=sessions&unit=gym')).error,'SEM_PERMISSAO_UNIDADE');
assert.equal((await call('clubpop_admin=rec','action=participants&id=5')).error,'SEM_PERMISSAO_UNIDADE');

// Aulas abertas: ao vivo primeiro, depois em preparação; nada esquecido de ontem nem encerrado.
const list=await call('clubpop_admin=rec','action=sessions&unit=bike');
assert.deepEqual(list.sessions.map(s=>[s.id,s.status]),[[2,'running'],[1,'planned']]);
assert.equal((await call('clubpop_admin=adm','action=sessions&unit=x')).error,'UNIDADE_INVALIDA');
assert.equal((await call('clubpop_admin=adm','action=participants&id=4')).error,'AULA_NAO_ESTA_ABERTA');

// Quem está na aula, reservas e sensores: só os campos que a tela usa.
const ri=await call('clubpop_admin=rec','action=participants&id=2');
assert.deepEqual(ri.riders,[{member_id:'777',name:'Ana Souza',device:'13'},{member_id:'778',name:'Bia',device:''}]);
const sg=await call('clubpop_admin=rec','action=suggested&id=2');
assert.deepEqual(sg.students.map(s=>s.name),['Ana Souza','Caio Lima']);
const dv=await call('clubpop_admin=rec','action=devices&id=2');
assert.deepEqual(dv.devices,[{id:1,number:'12',occupied:false},{id:2,number:'13',occupied:true}],'bike: só sensores de cadência');

// Busca: CPF nunca volta na resposta; cadastro incompleto fica para o tablet.
const inc=await call('clubpop_admin=rec','action=lookup&id=2',{cpf:'529.982.247-25'});
assert.equal(inc.error,'CADASTRO_INCOMPLETO');assert.ok(!JSON.stringify(inc).includes('52998224725'));
{const nd=await call('clubpop_admin=rec','action=lookup&id=2',{member_id:'7700770'});assert.equal(nd.error,'CADASTRO_INCOMPLETO');assert.deepEqual(nd.missing,['cpf','birth_date']);}
assert.equal((await call('clubpop_admin=rec','action=lookup&id=2',{cpf:'11144477735'})).error,'ALUNO_NAO_ENCONTRADO');
assert.equal((await call('clubpop_admin=rec','action=lookup&id=2',{})).error,'INFORME_CPF');
const lk=await call('clubpop_admin=rec','action=lookup&id=2',{member_id:'900'});
assert.deepEqual(lk.member,{member_id:'900',name:'Caio Lima',sex:'m',weight:80,height:180});

// Incluir: escolhe o aluno, grava sexo/peso e vincula a bike, nas rotas do tablet.
calls=[];
const add=await call('clubpop_admin=rec','action=add&id=2',{member_id:'900',device_id:1,sex:'m',weight:81,height:'180'});
assert.deepEqual([add.ok,add.number,add.name],[true,'12','Caio Lima']);
assert.deepEqual(calls.map(c=>c[0]),['/select-member','/members/900/health','/assign-device']);
assert.equal(calls[1][1].weight,81);assert.equal(calls[1][1].height,180);assert.match(calls[1][1].idempotency_key,/^[0-9a-f-]{36}$/);
assert.equal((await call('clubpop_admin=rec','action=add&id=2',{member_id:'900',device_id:2,sex:'m',weight:81})).error,'DISPOSITIVO_EM_USO');
assert.equal((await call('clubpop_admin=rec','action=add&id=2',{member_id:'900',device_id:1,sex:'x',weight:81})).error,'SEXO_INVALIDO');
assert.equal((await call('clubpop_admin=rec','action=add&id=2',{member_id:'900',device_id:1,sex:'m',weight:5})).error,'PESO_INVALIDO');
// Durante a aula também (a aula 2 está ao vivo) e na preparação (aula 1).
assert.equal((await call('clubpop_admin=rec','action=add&id=1',{member_id:'900',device_id:1,sex:'m',weight:81})).ok,true);

// Trocar de bike (rota do tablet que mantém os números) e remover da aula.
calls=[];
const sw=await call('clubpop_admin=rec','action=swap&id=2',{member_id:'777',device_id:1});
assert.deepEqual([sw.ok,sw.number,sw.old_number],[true,'12','13']);assert.deepEqual(calls.map(c=>c[0]),['/switch-bike']);
assert.equal((await call('clubpop_admin=rec','action=swap&id=2',{member_id:'777',device_id:2})).error,'BIKE_OCUPADA');
calls=[];
const gs=await call('clubpop_admin=adm','action=swap&id=5',{member_id:'55',device_id:3});
assert.equal(gs.ok,true);assert.deepEqual(calls.map(c=>c[0]),['/select-member','/assign-device'],'Gym: troca o relógio');
calls=[];
const rm=await call('clubpop_admin=rec','action=remove&id=2',{member_id:'777'});
assert.deepEqual([rm.ok,rm.device_released],[true,true]);assert.deepEqual(calls,[['/remove-member',{member_id:'777'}]]);
assert.equal((await call('clubpop_admin=rec','action=remove&id=2',{member_id:'abc'})).error,'DADOS_INVALIDOS');
assert.equal((await call('clubpop_admin=rec','action=remove&id=4',{member_id:'777'})).error,'AULA_NAO_ESTA_ABERTA');
// As rotas da aula continuam exigindo o token do APK; só a chamada interna da Central passa sem ele.
const devUrl=new URL('https://api.test/pop-live/sessions/2/devices');
const noToken=await popLiveOperation(new Request(devUrl),env,devUrl,json);
assert.equal(noToken.status,401);
const staff=await (await popLiveOperation(new Request(devUrl),env,devUrl,json,{staff:true})).json();
// Bikes em ordem crescente (2 antes de 12), não em ordem de texto.
assert.deepEqual(staff.devices.map(d=>[d.reference_number,d.occupied]),[['2',0],['12',0],['13',1],['5',0]]);
assert.deepEqual([1.72,'1,6',172,168.5,0.5,300,null,''].map(heightCm),[172,160,172,168.5,null,null,null,null]);
// Prévia do telão: abrir a prévia liga o envio no tablet (aula em preparação ou ao vivo, Bike ou Gym);
// o tablet manda o estado do telão e a Central lê o mesmo estado, sem misturar com o do controle remoto.
const tv0=await call('clubpop_admin=rec','action=tv&id=1');
assert.deepEqual([tv0.ok,tv0.unit,tv0.phase,tv0.tv,tv0.tv_age_ms],[true,'bike','planned',null,null]);
const s1=sql.prepare('SELECT remote_until,tv_until FROM pop_live_sessions WHERE id=1').get();
assert.ok(s1.tv_until>Date.now()+50000&&s1.remote_until>=s1.tv_until,'janela de 1 minuto');
const before=s1.tv_until;await call('clubpop_admin=rec','action=tv&id=1');
assert.equal(sql.prepare('SELECT tv_until FROM pop_live_sessions WHERE id=1').get().tv_until,before,'renova no máximo a cada ~20 s (sem escrita a cada consulta)');
const p1=await tabletPoll(env.DB,1,{tv:{unit:'bike',session:{status:'planned'},students:[{name:'Ana',bike_number:13}]}});
assert.equal(p1.tv_wanted,true);
const tv1=await call('clubpop_admin=rec','action=tv&id=1');
assert.deepEqual(tv1.tv.students,[{name:'Ana',bike_number:13}]);assert.ok(tv1.tv_age_ms<5000);
assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_remote_state WHERE session_id=1').get().n,0,'estado do controle remoto não é tocado');
// Sem prévia aberta, o tablet não grava o estado do telão.
const p2=await tabletPoll(env.DB,2,{tv:{unit:'bike',students:[]}});
assert.equal(p2.tv_wanted,false);assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_remote_state WHERE session_id=-2').get().n,0);
assert.equal((await call('clubpop_admin=rec','action=tv&id=5')).error,'SEM_PERMISSAO_UNIDADE');
const gtv=await call('clubpop_admin=adm','action=tv&id=5');assert.deepEqual([gtv.ok,gtv.unit,gtv.phase],[true,'gym','running']);
assert.equal((await call('clubpop_admin=rec','action=tv&id=4')).error,'AULA_NAO_ESTA_ABERTA');
assert.equal((await call('clubpop_teacher=prof2','action=tv&id=1')).error,'NAO_AUTORIZADO');
console.log('PASS: Central Pop Live adiciona aluno — permissões, aulas abertas, busca sem CPF na resposta, inclusão pelas rotas do tablet');
