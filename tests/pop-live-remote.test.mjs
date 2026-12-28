import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {popLiveRemote,remoteLogin,tabletPoll} from '../lib/pop-live-remote.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}}};
const env={DB:{prepare:stmt}};
const TOKEN='11111111-2222-3333-4444-555555555555';
sql.exec(`CREATE TABLE pop_live_app_tokens(token TEXT PRIMARY KEY,active INTEGER DEFAULT 1);INSERT INTO pop_live_app_tokens(token) VALUES('${TOKEN}');
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,source TEXT,source_class_id TEXT,unit TEXT,status TEXT,started_at TEXT);
INSERT INTO pop_live_sessions VALUES(1,'d1','555','bike','running','2026-12-10T21:15:00Z'),(2,'d1','556','bike','planned',NULL),(3,'d1','557','gym','running',NULL);`);

// Fake Club Pop admin auth: the admin password logs in as admin, the reception PIN as reception.
const COOKIE='clubpop_admin=adminpayload.123.sig';
const fetcher=async(u,o={})=>{
 const route=new URL(u).searchParams.get('route');
 if(route==='login'){const b=JSON.parse(o.body);const role=b.password==='senha-admin'?'admin':b.password==='1234'?'reception':null;
  return new Response(JSON.stringify(role?{ok:true,role,name:role==='admin'?'Administrador':'Recepção'}:{ok:false}),{status:role?200:401,headers:role?{'set-cookie':(role==='admin'?COOKIE:'clubpop_admin=recep.1.sig')+'; Path=/; HttpOnly'}:{}})}
 if(route==='me'){const ok=o.headers.Cookie===COOKIE;return new Response(JSON.stringify(ok?{ok:true,role:'admin'}:{ok:false}),{status:ok?200:401})}
 throw Error('unexpected '+u);
};
const json=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{'content-type':'application/json'}});
let forwarded=null;
const operation=async(request,_env,url)=>{forwarded={path:url.pathname,body:request.method==='POST'?await request.json():null};return json({ok:true,forwarded:true})};
const call=async(path,{method='GET',body,cookie,token=TOKEN}={})=>{
 const url=new URL('https://api.test'+path);
 const headers={authorization:'Bearer '+token};if(cookie)headers['x-clubpop-admin-cookie']=cookie;if(body)headers['content-type']='application/json';
 const r=await popLiveRemote(new Request(url,{method,headers,body:body?JSON.stringify(body):undefined}),env,url,json,{operation,fetcher});
 return {status:r.status,...await r.json()};
};

// The APK token is still required.
assert.equal((await call('/pop-live/remote/login',{method:'POST',body:{password:'senha-admin'},token:'00000000-0000-0000-0000-000000000000'})).status,401);
// Login: wrong password, reception PIN (not admin), admin password.
assert.deepEqual(await call('/pop-live/remote/login',{method:'POST',body:{password:'errada'}}),{status:401,ok:false,error:'SENHA_INVALIDA'});
assert.deepEqual(await call('/pop-live/remote/login',{method:'POST',body:{password:'1234'}}),{status:403,ok:false,error:'ACESSO_EXCLUSIVO_ADMIN'});
const login=await call('/pop-live/remote/login',{method:'POST',body:{password:'senha-admin'}});
assert.equal(login.ok,true);assert.equal(login.cookie,COOKIE);assert.equal(login.name,'Administrador');

// Without the admin login nothing else works, not even reading the class.
assert.equal((await call('/pop-live/remote/sessions/1')).error,'LOGIN_ADMIN_NECESSARIO');
assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'challenge-stop'},cookie:'clubpop_admin=forjado.1.x'})).status,401);

// Before any phone opens the remote, the tablet is not asked to listen.
assert.equal((await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:0}})).remote_active,false);
// The phone opens the remote: the tablet listens for the next minute.
let st=await call('/pop-live/remote/sessions/1',{cookie:COOKIE});
assert.equal(st.ok,true);assert.equal(st.session.status,'running');assert.equal(st.state,null);
assert.ok(sql.prepare('SELECT remote_until FROM pop_live_sessions WHERE id=1').get().remote_until>Date.now());

// Commands: validated, only for a running Bike class.
assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'apagar-tudo'},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'bike-add',payload:{bike:99}},cookie:COOKIE})).error,'BIKE_INVALIDA');
assert.equal((await call('/pop-live/remote/sessions/2/command',{method:'POST',body:{kind:'challenge-stop'},cookie:COOKIE})).error,'AULA_NAO_ESTA_EM_ANDAMENTO');
assert.equal((await call('/pop-live/remote/sessions/3/command',{method:'POST',body:{kind:'challenge-stop'},cookie:COOKIE})).error,'AULA_NAO_ESTA_EM_ANDAMENTO');
const c1=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'challenge-start',payload:{type:'teams',target:500,teamCount:2}},cookie:COOKIE});
const c2=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'bike-add',payload:{bike:12}},cookie:COOKIE});
assert.ok(c1.id>0&&c2.id>c1.id);

// The tablet receives them in order, only once, and reports back.
let poll=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:0}});
assert.equal(poll.remote_active,true);
assert.ok(poll.commands.every(c=>c.age_s>=0&&c.age_s<5));
assert.deepEqual(poll.commands.map(c=>[c.kind,c.payload]),[['challenge-start',{type:'teams',target:500,teamCount:2}],['bike-add',{bike:12}]]);
poll=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:c2.id,ack:c2.id,state:{riders:[{bike:12,name:'Bike 12'}],challenge:{type:'teams',phase:'running'}}}});
assert.deepEqual(poll.commands,[]);
st=await call('/pop-live/remote/sessions/1',{cookie:COOKIE});
assert.equal(st.ack,c2.id);assert.equal(st.state.challenge.phase,'running');assert.ok(st.state_age_ms<5000);
// Tablet poll is cheap: one indexed lookup on the command table.
const plan=sql.prepare('EXPLAIN QUERY PLAN SELECT id,kind,payload_json,created_at FROM pop_live_commands WHERE session_id=? AND id>? ORDER BY id LIMIT 20').all(1,0).map(r=>r.detail).join(' ');
assert.match(plan,/USING (COVERING )?INDEX idx_pop_live_commands_session|USING INTEGER PRIMARY KEY/);
assert.ok(!/SCAN pop_live_commands(?! USING)/.test(plan),plan);

// Student routes go to the same class routes the tablet uses, only for a running class.
const lk=await call('/pop-live/remote/sessions/1/lookup',{method:'POST',body:{cpf:'00000000000'},cookie:COOKIE});
assert.equal(lk.forwarded,true);assert.deepEqual(forwarded,{path:'/pop-live/sessions/1/lookup',body:{cpf:'00000000000'}});
await call('/pop-live/remote/sessions/1/members/321/health',{method:'POST',body:{sex:'f',weight:60},cookie:COOKIE});
assert.equal(forwarded.path,'/pop-live/sessions/1/members/321/health');
for(const r of ['participants','suggested','devices'])assert.equal((await call('/pop-live/remote/sessions/1/'+r,{cookie:COOKIE})).forwarded,true);
assert.equal((await call('/pop-live/remote/sessions/2/devices',{cookie:COOKIE})).error,'AULA_NAO_ESTA_EM_ANDAMENTO');
assert.equal((await call('/pop-live/remote/sessions/1/remove-member',{method:'POST',body:{member_id:'1'},cookie:COOKIE})).status,404);
// Removing a student goes to the tablet as a request (validated).
for(const payload of [{},{member_id:'abc'},{bike:0},{bike:35},{member_id:12}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'rider-remove',payload},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
for(const payload of [{},{pick:'mapa'},{lock:'sim'}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'screen-view',payload},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
const rm=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'rider-remove',payload:{member_id:'965062',bike:7}},cookie:COOKIE});
assert.ok(rm.id>c2.id);
assert.ok((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'rider-remove',payload:{bike:12}},cookie:COOKIE})).id>rm.id);
assert.equal((await call('/pop-live/remote/sessions/2/command',{method:'POST',body:{kind:'rider-remove',payload:{bike:12}},cookie:COOKIE})).error,'AULA_NAO_ESTA_EM_ANDAMENTO');
poll=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:c2.id}});
assert.deepEqual(poll.commands.map(c=>[c.kind,c.payload]),[['rider-remove',{member_id:'965062',bike:7}],['rider-remove',{bike:12}]]);
// Telas do telão: pedido de tela e de fixar vai ao tablet.
// HIIT pelo celular: limites do tablet (10 s a 5 min, 1 a 20 repetições).
for(const payload of [{},{work:5,rest:30,reps:8},{work:60,rest:30,reps:21},{work:'60',rest:30,reps:8}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'hiit-start',payload},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
{const v=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'hiit-start',payload:{work:60,rest:30,reps:8}},cookie:COOKIE});assert.equal(v.ok,true);
 const pv=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:v.id-1}});assert.deepEqual(pv.commands.map(c=>[c.kind,c.payload]),[['hiit-start',{work:60,rest:30,reps:8}]]);
 for(const kind of ['hiit-pause','hiit-resume','hiit-stop'])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind,payload:{}},cookie:COOKIE})).ok,true);}
for(const payload of [{},{kind:'pop'},{kind:'relay',km:0,size:2},{kind:'relay',km:2,size:1},{kind:'survival'},{kind:'survival',cfg:[]}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'class-start',payload},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
for(const payload of [{kind:'relay',km:2,size:2},{kind:'survival',cfg:{rpm:'80',metric:'rpm'}}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'class-start',payload},cookie:COOKIE})).ok,true);
for(const kind of ['class-go','class-stop','class-close','session-finish'])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind,payload:{}},cookie:COOKIE})).ok,true);
{const v=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'screen-view',payload:{pick:'tower',lock:true}},cookie:COOKIE});assert.equal(v.ok,true);
 const pv=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:v.id-1}});assert.deepEqual(pv.commands.map(c=>[c.kind,c.payload]),[['screen-view',{pick:'tower',lock:true}]]);}
// Tela do telão na aula pelo celular: cards, pista 2D ou pista 3D.
for(const payload of [{},{screen:'mapa'}])assert.equal((await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'tv-screen',payload},cookie:COOKIE})).error,'PEDIDO_INVALIDO');
{const v=await call('/pop-live/remote/sessions/1/command',{method:'POST',body:{kind:'tv-screen',payload:{screen:'track3d'}},cookie:COOKIE});assert.equal(v.ok,true);
 const pv=await call('/pop-live/sessions/1/remote-poll',{method:'POST',body:{after:v.id-1}});assert.deepEqual(pv.commands.map(c=>[c.kind,c.payload]),[['tv-screen',{screen:'track3d'}]]);}
// Login with e-mail works the same way (staff admin).
assert.equal((await remoteLogin({email:'x@y.z',password:'senha-admin'},fetcher)).ok,true);
console.log('PASS: Pop Live remote control (admin login, commands, tablet poll, proxied class routes)');
