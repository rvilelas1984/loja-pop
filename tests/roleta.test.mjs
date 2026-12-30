import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../club-pop-worker.mjs';
import {readFileSync} from 'node:fs';
import {resetWhatsappLogForTests} from '../lib/whatsapp-log.mjs';

const sha=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
const day=o=>new Date(Date.now()-3*3600e3+o*86400e3).toISOString().slice(0,10);
async function mk(prizes){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id INTEGER,gym_client_id TEXT,cpf_hash TEXT,first_name TEXT,last_name TEXT,status TEXT DEFAULT 'ACTIVE');
 CREATE TABLE auth_sessions(token_hash TEXT,member_id INTEGER,expires_at TEXT,revoked_at TEXT,created_at TEXT);
 CREATE TABLE auth_session_scopes(token_hash TEXT,scope TEXT);
 CREATE TABLE evo_member_attendance(unit TEXT NOT NULL,evo_member_id TEXT NOT NULL,attendance_key TEXT NOT NULL,attendance_date TEXT NOT NULL,start_time TEXT,activity_name TEXT,id_activity_session TEXT,raw_json TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(unit,evo_member_id,attendance_key));
 CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,contacts_json TEXT);
 CREATE TABLE evo_member_identity_aliases(unit TEXT,legacy_evo_member_id TEXT,principal_evo_member_id TEXT);
 CREATE TABLE gym_member_links(gym_client_id TEXT,member_id INTEGER,status TEXT);
 CREATE TABLE redemptions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,redemption_type TEXT NOT NULL,reference_id TEXT,fitcoins INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'PENDING',requested_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT,source_type TEXT,source_id TEXT,title TEXT,details TEXT,unit TEXT,dedupe_key TEXT,handled_by TEXT,handled_at TEXT);
 CREATE TABLE roleta_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,spins_per_attendance INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE roleta_spins(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,spin_day TEXT NOT NULL,spin_index INTEGER NOT NULL,prize_id TEXT,prize_name TEXT,status TEXT NOT NULL DEFAULT 'completed',created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(member_id,spin_day,spin_index));
 CREATE TABLE roleta_prize_config(id INTEGER PRIMARY KEY CHECK(id=1),config_json TEXT NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE roleta_prize_fulfillment(id INTEGER PRIMARY KEY AUTOINCREMENT,spin_id INTEGER NOT NULL UNIQUE,member_id INTEGER NOT NULL,prize_type TEXT NOT NULL,prize_catalog_id TEXT,prize_name TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING',redemption_id INTEGER,voucher_request_id INTEGER,fitcoins_amount INTEGER NOT NULL DEFAULT 0,error TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,completed_at TEXT);
 CREATE TABLE roleta_spin_release(id INTEGER PRIMARY KEY CHECK(id=1),released INTEGER NOT NULL DEFAULT 0,updated_at TEXT);
 CREATE TABLE roleta_spin_bonus(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,spin_day TEXT NOT NULL,source_spin_id INTEGER NOT NULL UNIQUE,bonus_spins INTEGER NOT NULL DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TRIGGER roleta_retry_bonus AFTER INSERT ON roleta_prize_fulfillment WHEN NEW.prize_type='RETRY' AND NEW.status='PENDING' BEGIN INSERT OR IGNORE INTO roleta_spin_bonus(member_id,spin_day,source_spin_id) SELECT NEW.member_id,s.spin_day,NEW.spin_id FROM roleta_spins s WHERE s.id=NEW.spin_id; UPDATE roleta_prize_fulfillment SET status='COMPLETED',completed_at=CURRENT_TIMESTAMP WHERE id=NEW.id; END;
 CREATE TRIGGER roleta_fitcoins_to_redemption AFTER INSERT ON roleta_prize_fulfillment WHEN NEW.prize_type='FITCOINS' AND NEW.status='PENDING' BEGIN INSERT INTO redemptions(member_id,redemption_type,reference_id,fitcoins,status,source_type,source_id,title,details,unit,dedupe_key) SELECT NEW.member_id,'FITCOINS',CAST(NEW.fitcoins_amount AS TEXT),NEW.fitcoins_amount,'PENDING','ROLETA',CAST(NEW.spin_id AS TEXT),NEW.prize_name,'x','club','roleta-fitcoins-spin:'||NEW.spin_id WHERE NEW.fitcoins_amount>0; UPDATE roleta_prize_fulfillment SET redemption_id=(SELECT id FROM redemptions WHERE dedupe_key='roleta-fitcoins-spin:'||NEW.spin_id),status='QUEUED' WHERE id=NEW.id AND NEW.fitcoins_amount>0; END;
 INSERT INTO members(id,evo_member_id,gym_client_id,first_name,last_name,cpf_hash) VALUES(1,10,'90','Ana','Souza','a'),(2,20,NULL,'Bia','Lima','b');
 INSERT INTO roleta_settings(id,enabled,spins_per_attendance) VALUES(1,1,1);INSERT INTO roleta_spin_release(id,released) VALUES(1,1);`);
 sql.prepare('INSERT INTO roleta_prize_config(id,config_json) VALUES(1,?)').run(JSON.stringify({prizes}));
 sql.prepare('INSERT INTO auth_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)').run(await sha('tok1'),1,'2999-01-01T00:00:00.000Z');
 sql.prepare('INSERT INTO auth_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)').run(await sha('tok2'),2,'2999-01-01T00:00:00.000Z');
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}},_run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes)}}}});
 const DB={prepare:q=>st(q),async batch(l){sql.exec('BEGIN');try{const o=[];for(const s of l)o.push(s._run());sql.exec('COMMIT');return o}catch(e){sql.exec('ROLLBACK');throw e}}};
 return {sql,env:{DB}};
}
const call=(e,m,p,tok='tok1')=>worker.fetch(new Request('https://w'+p,{method:m,headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:m==='POST'?'{}':undefined}),e);
const P=(over)=>[{name:'Só prêmio',type:'prize',pct:100,category:'custom',...over}];

test('no attendance yesterday means no spins; attendance yesterday gives spins_per_attendance, spent today',async()=>{
 const {sql,env}=await mk([{name:'25 Fitcoins',type:'prize',pct:100,category:'custom'},{name:'x',type:'no_prize',pct:0}]);
 let d=await (await call(env,'GET','/member/roleta-status')).json();assert.equal(d.spinsAvailable,0);
 assert.equal((await call(env,'POST','/member/roleta-spin')).status,409);
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','10','k1',?)").run(day(-1));
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','10','k0',?)").run(day(-2));
 sql.exec('UPDATE roleta_settings SET spins_per_attendance=2');
 d=await (await call(env,'GET','/member/roleta-status')).json();assert.equal(d.confirmedAttendances,1);assert.equal(d.spinsAvailable,2);
 let r=await call(env,'POST','/member/roleta-spin');d=await r.json();assert.equal(r.status,200,JSON.stringify(d));assert.equal(d.prizeName,'25 Fitcoins');assert.equal(d.fulfillmentStatus,'QUEUED');
 const red=sql.prepare("SELECT fitcoins,status FROM redemptions WHERE source_type='ROLETA'").get();assert.equal(red.fitcoins,25);assert.equal(red.status,'PENDING');
 assert.equal((await call(env,'POST','/member/roleta-spin')).status,200);
 assert.equal((await call(env,'POST','/member/roleta-spin')).status,409);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM roleta_spins').get().n,2);
 d=await (await call(env,'GET','/member/roleta-status','tok2')).json();assert.equal(d.spinsAvailable,0);
}); 

test('retry prize gives one extra spin; disabled or unreleased campaign blocks',async()=>{
 const {sql,env}=await mk([{name:'Tente outra vez',type:'retry',pct:100,category:'custom'},{name:'n',type:'no_prize',pct:0}]);
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','10','k1',?)").run(day(-1));
 let d=await (await call(env,'POST','/member/roleta-spin')).json();assert.equal(d.retry,true);
 let s=await (await call(env,'GET','/member/roleta-status')).json();assert.equal(s.spinsAvailable,1);
 sql.exec('UPDATE roleta_spin_release SET released=0');assert.equal((await call(env,'POST','/member/roleta-spin')).status,403);
 sql.exec('UPDATE roleta_spin_release SET released=1;UPDATE roleta_settings SET enabled=0');assert.equal((await call(env,'POST','/member/roleta-spin')).status,403);
});

test('no_prize records the spin without fulfillment, and the draw follows the percentages',async()=>{
 const {sql,env}=await mk([{name:'Não foi dessa vez',type:'no_prize',pct:100,category:'custom'},{name:'A',type:'prize',pct:0,category:'custom'}]);
 sql.exec("UPDATE roleta_settings SET spins_per_attendance=50");
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','10','k1',?)").run(day(-1));
 for(let i=0;i<20;i++)assert.equal((await call(env,'POST','/member/roleta-spin')).status,200);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM roleta_spins WHERE prize_name='Não foi dessa vez'").get().n,20);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM roleta_prize_fulfillment').get().n,0);
});

test('admin prizes: percentages must add to 100, and settings/products/analytics answer',async()=>{
 const {sql,env}=await mk([{name:'A',type:'prize',pct:100,category:'custom'},{name:'n',type:'no_prize',pct:0}]);
 const saved=globalThis.fetch;globalThis.fetch=async()=>Response.json({role:'admin',name:'t',units:['bike','gym','club']});
 try{
  const adm=(m,p,b)=>worker.fetch(new Request('https://w'+p,{method:m,headers:{'x-clubpop-admin-cookie':'c','Content-Type':'application/json'},body:b?JSON.stringify(b):undefined}),env);
  let r=await adm('POST','/admin/roleta-prizes',{prizes:[{name:'A',type:'prize',pct:60},{name:'B',type:'no_prize',pct:30}]});assert.equal(r.status,400);assert.equal((await r.json()).error,'PERCENTUAL_DEVE_SOMAR_100');
  r=await adm('POST','/admin/roleta-prizes',{prizes:[{name:'V',type:'prize',pct:10,category:'voucher'},{name:'B',type:'no_prize',pct:90}]});assert.equal((await r.json()).error,'PREMIO_SEM_CATALOGO');
  r=await adm('POST','/admin/roleta-prizes',{prizes:[{name:'A',type:'prize',pct:40,category:'custom'},{name:'B',type:'no_prize',pct:60}],unit:'gym'});assert.equal(r.status,200);
  assert.equal((await (await adm('GET','/admin/roleta-prizes')).json()).config.unit,'gym');
  r=await adm('POST','/admin/roleta-settings',{enabled:false,spinsPerAttendance:3});const d=await r.json();assert.equal(d.enabled,false);assert.equal(d.spinsPerAttendance,3);
  assert.equal((await adm('POST','/admin/roleta-settings',{enabled:true,spinsPerAttendance:0})).status,400);
  assert.equal((await (await adm('GET','/admin/roleta-product-redemptions')).json()).ok,true);
  assert.equal((await (await adm('GET','/admin/roleta-analytics')).json()).spins,0);
 }finally{globalThis.fetch=saved}
});

test('gym attendance counts; voucher and custom prizes become a pending redemption any receptionist of that unit can confirm',async()=>{
 const {sql,env}=await mk([{name:'Massagem 10 minutos',type:'prize',pct:100,category:'voucher',catalogId:'8'},{name:'n',type:'no_prize',pct:0}]);
 sql.exec("CREATE TABLE club_tasks(source TEXT,source_key TEXT,status TEXT,completed_name TEXT,completed_at TEXT,updated_at TEXT);INSERT INTO club_tasks(source,source_key,status) VALUES('redemption','d1:1','pending')");
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('gym','90','g1',?)").run(day(-1));
 const d=await (await call(env,'POST','/member/roleta-spin')).json();assert.equal(d.fulfillmentStatus,'QUEUED',JSON.stringify(d));
 const red=sql.prepare('SELECT * FROM redemptions').get();assert.equal(red.unit,'gym');assert.equal(red.redemption_type,'VOUCHER');assert.equal(red.status,'PENDING');
 assert.equal(sql.prepare('SELECT redemption_id r FROM roleta_prize_fulfillment').get().r,red.id);
 const saved=globalThis.fetch;let actor={role:'reception',name:'Paula',units:['bike']};globalThis.fetch=async()=>Response.json(actor);
 try{
  const req=(m,p,b)=>worker.fetch(new Request('https://w'+p,{method:m,headers:{'x-clubpop-admin-cookie':'c'},body:b?JSON.stringify(b):undefined}),env),P='/admin/roleta-product-redemptions',b={redemptionId:red.id,action:'deliver'};
  assert.equal((await (await req('GET',P)).json()).redemptions.length,0);assert.equal((await req('POST',P,b)).status,403);
  actor.units=['gym'];assert.equal((await (await req('GET',P)).json()).redemptions[0].type,'VOUCHER');
  assert.equal((await (await req('POST',P,b)).json()).completedBy,'Paula');assert.equal((await req('POST',P,b)).status,409);
  assert.equal(sql.prepare('SELECT completed_name c FROM club_tasks').get().c,'Paula');
  assert.equal((await req('GET','/admin/roleta-settings')).status,401);
  actor.role='admin';const a=await (await req('GET','/admin/roleta-analytics?period=day')).json();assert.equal(a.spins,1);assert.equal(a.rows[0].student_name,'Ana Souza');
 }finally{globalThis.fetch=saved}
});

test('status sends the wheel drawing without odds, keeping the index used by the spin',async()=>{
 const {sql,env}=await mk([{name:'Off',type:'prize',pct:50,enabled:false},{name:'Zero',type:'prize',pct:0},{name:'Vale',type:'prize',pct:100,category:'custom',emoji:'🎁',color:'#112233'}]);
 sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike','10','k1',?)").run(day(-1));
 const s=await (await call(env,'GET','/member/roleta-status')).json();assert.deepEqual(s.wheel,[{i:2,name:'Vale',emoji:'🎁',color:'#112233'}]);
 assert.equal((await (await call(env,'POST','/member/roleta-spin')).json()).prizeIndex,2);
});

test('a monthly prize is won once per calendar month per student, then leaves the wheel',async()=>{
 const {sql,env}=await mk([{name:'Massagem',type:'prize',pct:100,category:'custom',monthly:true},{name:'Não foi',type:'no_prize',pct:0.0000001},{name:'25 Fitcoins',type:'prize',pct:0.0000001}]);
 sql.exec('UPDATE roleta_settings SET spins_per_attendance=6');
 for(const id of ['10','20'])sql.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date) VALUES('bike',?,'k1',?)").run(id,day(-1));
 const first=day(0).slice(0,7)+'-01',prev=new Date(Date.parse(first)-86400e3).toISOString().slice(0,10);
 sql.prepare("INSERT INTO roleta_spins(member_id,spin_day,spin_index,prize_name) VALUES(1,?,1,'Massagem')").run(prev);
 const spin=async t=>(await (await call(env,'POST','/member/roleta-spin',t)).json()).prizeName;
 assert.equal(await spin(),'Massagem');
 for(let i=0;i<5;i++)assert.notEqual(await spin(),'Massagem');
 const s=await (await call(env,'GET','/member/roleta-status')).json();assert.deepEqual(s.wheel.map(x=>x.i),[1,2]);
 assert.equal(await spin('tok2'),'Massagem');
});

test('confirming a Roleta prize sends one WhatsApp; no phone or switched off never blocks the confirmation',async()=>{
 resetWhatsappLogForTests();
 const {sql,env}=await mk([{name:'15 Fitcoins ',type:'prize',pct:100,category:'custom'},{name:'n',type:'no_prize',pct:0}]);
 const raw=crypto.getRandomValues(new Uint8Array(32)),b64=x=>Buffer.from(x).toString('base64'),iv=crypto.getRandomValues(new Uint8Array(12)),key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('chatpro:config')},key,new TextEncoder().encode('k'));env.MERCADOPAGO_CONFIG_ENCRYPTION_KEY=b64(raw);
 sql.exec("CREATE TABLE club_chatpro_config(id INTEGER,api_key_cipher TEXT,base_url TEXT,enabled INTEGER,enabled_units TEXT)");
 sql.prepare('INSERT INTO club_chatpro_config VALUES(1,?,?,1,?)').run(b64(iv)+'.'+b64(new Uint8Array(cipher)),process.env.CHATPRO_TEST_URL||'https://bikepop.chatpro.com.br/api','["bike","gym"]');
 const phone=v=>sql.prepare("INSERT INTO evo_member_master(unit,evo_member_id,is_current,contacts_json) VALUES('bike','10',1,?)").run(JSON.stringify([{contactType:'Cellphone',description:v}]));
 sql.exec("INSERT INTO redemptions(member_id,redemption_type,source_type,title,unit) VALUES(1,'FITCOINS','ROLETA','15 Fitcoins ','bike'),(1,'FITCOINS','ROLETA','B','bike'),(1,'FITCOINS','ROLETA','C','bike'),(1,'manual','MISSION','D','bike'),(1,'FITCOINS','ROLETA','E','bike')");
 const saved=globalThis.fetch,sent=[],imgs=[],files=new Map();let down=false;env.MEDIA_BUCKET={async put(k,v){files.set(k,v)}};
 globalThis.fetch=async(u,o)=>{u=String(u);if(/admin-auth/.test(u))return Response.json({role:'admin',name:'Rita',units:['bike','gym']});if(down)return new Response('x',{status:500});if(/get_by_phone/.test(u))return Response.json({id:'77'});if(/send_flow/.test(u)){sent.push('flow:'+JSON.parse(o.body).flow);return Response.json({ok:true})}if(/flows/.test(u))return Response.json([{id:9,name:'Parabéns'}]);if(/custom_fields/.test(u))return Response.json([]);if(/roleta-wa\//.test(u)){return new Response(readFileSync(new URL('../roleta-wa/'+u.split('/').pop().split('?')[0],import.meta.url)))}if(/send_message/.test(u)){const b=JSON.parse(o.body);(b.type==='image'?imgs:sent).push(b.value);return Response.json({ok:true})}throw Error('unexpected '+u)};
 try{
  const post=(p,b)=>worker.fetch(new Request('https://w'+p,{method:'POST',headers:{'x-clubpop-admin-cookie':'c'},body:JSON.stringify(b)}),env),deliver=async id=>(await post('/admin/roleta-product-redemptions',{redemptionId:id,action:'deliver'})).json();
  let d=await deliver(5);assert.equal(d.ok,true);assert.equal(d.whatsapp,'no_phone');
  phone('21987654321');
  const two=await Promise.all([deliver(1),deliver(1)]);assert.deepEqual(two.map(x=>x.ok).sort(),[false,true]);assert.equal(two.find(x=>x.ok).whatsapp,'sent',JSON.stringify(two));
  assert.equal(imgs.length,1);const jpg=files.get('loyalty-wa/'+imgs[0].split('/').pop());assert.deepEqual([jpg[0],jpg[1]],[0xff,0xd8]);assert.ok(jpg.length<600000);
  assert.equal(sent.length,1);assert.match(sent[0],/Parabéns, Ana!/);assert.match(sent[0],/\*15 Fitcoins\*/);assert.doesNotMatch(sent[0],/[{}]/);
  assert.equal((await deliver(4)).whatsapp,undefined);assert.equal(sent.length,1,'missions do not send');
  down=true;d=await deliver(2);assert.equal(d.ok,true);assert.equal(d.whatsapp,'failed');down=false;
  const prizes=[{name:'A',type:'prize',pct:40,category:'custom'},{name:'B',type:'no_prize',pct:60}];
  const wa=async b=>(await post('/admin/roleta-whatsapp',b)).json();
  assert.equal((await wa({mode:'flow'})).error,'ESCOLHA_O_FLUXO');assert.equal((await (await worker.fetch(new Request('https://w/admin/roleta-flows',{headers:{'x-clubpop-admin-cookie':'c'}}),env)).json()).flows[0].id,9);
  await wa({enabled:true,image:false,mode:'both',text:'Oi {nome}: {premio}',flow:9,flowName:'Parabéns'});assert.equal((await post('/admin/roleta-prizes',{prizes})).status,200);
  assert.equal((await deliver(3)).whatsapp,'sent');assert.deepEqual(sent.slice(1),['Oi Ana: C','flow:9'],'saving prizes keeps the message');
  sql.exec("INSERT INTO redemptions(member_id,redemption_type,source_type,title,unit) VALUES(1,'FITCOINS','ROLETA','F','bike'),(1,'FITCOINS','ROLETA','G','bike')");
  await wa({enabled:true,image:false,mode:'flow',flow:9});assert.equal((await deliver(6)).whatsapp,'sent');assert.deepEqual(sent.slice(3),['flow:9']);
  await wa({enabled:false,mode:'text'});assert.equal((await deliver(7)).whatsapp,'off');assert.equal(sent.length,4);assert.equal(imgs.length,1,'image can be switched off');
  sql.exec("INSERT INTO redemptions(member_id,redemption_type,source_type,title,unit) VALUES(1,'FITCOINS','ROLETA','H','bike')");const bucket=env.MEDIA_BUCKET;env.MEDIA_BUCKET=null;
  await wa({enabled:true,mode:'text'});assert.equal((await deliver(8)).whatsapp,'image_failed');assert.equal(sent.length,5,'text still goes when the image fails');env.MEDIA_BUCKET=bucket;
  assert.deepEqual(sql.prepare('SELECT source,kind,status FROM club_whatsapp_log ORDER BY id').all().map(x=>x.source+':'+x.kind+':'+x.status),['roleta:text:skipped','roleta:image:sent','roleta:text:sent','roleta:image:failed','roleta:text:failed','roleta:text:sent','roleta:flow:sent','roleta:flow:sent','roleta:image:failed','roleta:text:sent']);
 }finally{globalThis.fetch=saved}
});
