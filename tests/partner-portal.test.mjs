// Portal do parceiro: cadastro/login/PIN via WhatsApp, regras configuráveis, aprovação e confirmação de resgate.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../club-pop-worker.mjs';

const KEY=Buffer.alloc(32,7).toString('base64');
async function cipher(apiKey){const k=await crypto.subtle.importKey('raw',Buffer.from(KEY,'base64'),'AES-GCM',false,['encrypt']),iv=crypto.getRandomValues(new Uint8Array(12));const c=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('chatpro:config')},k,new TextEncoder().encode(apiKey));return Buffer.from(iv).toString('base64')+'.'+Buffer.from(c).toString('base64')}
async function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE app_content(content_key TEXT PRIMARY KEY,content_json TEXT NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,actor_type TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,metadata TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE club_chatpro_config(id INTEGER PRIMARY KEY,enabled INTEGER,enabled_units TEXT,base_url TEXT,api_key_cipher TEXT);
CREATE TABLE partner_code_vouchers(benefit_id TEXT NOT NULL,unit TEXT NOT NULL,member_id TEXT NOT NULL,member_name TEXT NOT NULL,code TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,used_at TEXT,PRIMARY KEY(benefit_id,unit,member_id));
CREATE TABLE partner_campaign_events(benefit_id TEXT,unit TEXT,member_id TEXT,event_type TEXT,day TEXT,UNIQUE(benefit_id,unit,member_id,event_type,day));`);
 sql.prepare("INSERT INTO app_content(content_key,content_json) VALUES('club-pop',?)").run(JSON.stringify({partners:[{id:'p1',name:'Studio Zen',whatsapp:'11999998888',email:'zen@x.com',active:true}],benefits:[]}));
 sql.prepare("INSERT INTO club_chatpro_config VALUES(1,1,'[\"bike\"]','https://chatpro.exemplo.com.br/api',?)").run(await cipher('k'));
 const st=(q,p=[])=>({bind(...a){return st(q,a)},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
 return {sql,env:{DB:{prepare:q=>st(q),batch:async l=>{for(const s of l)await s.run()}},MERCADOPAGO_CONFIG_ENCRYPTION_KEY:KEY}};
}
const req=(env,path,body,{method='POST',token,headers={}}={})=>worker.fetch(new Request('https://w'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},body:method==='GET'?undefined:JSON.stringify(body||{})}),env);
const voucher=(o={})=>({cat:'Beleza',title:'Corte *20% OFF* para alunos',dtype:'percent',dval:20,desc:'Desconto em qualquer corte de cabelo.',use:'Mostre o código no balcão.',qty:5,freq:'once',mode:'code',wa:'11999998888',colors:['#111111','#ffffff','#ff0066','#00aa55'],...o});
async function signup(env,extra={}){const r=await req(env,'/partner/signup',{email:'zen@x.com',name:'Studio Zen',whatsapp:'(11) 99999-8888',pin:'123456',optin:true,...extra});return r.json()}
async function withFetch(fn,handler){const saved=globalThis.fetch,seen=[];globalThis.fetch=async(u,o)=>{seen.push({url:String(u),o});return handler(String(u),o)};try{await fn(seen)}finally{globalThis.fetch=saved}}
const adminOk=u=>u.includes('admin-auth')?Response.json({role:'admin',name:'Adm',units:['bike','gym']}):new Response('{}',{status:404});
const adm=(env,act,body,method='POST')=>req(env,'/admin/partner-portal/'+act,body,{method,headers:{'x-clubpop-admin-cookie':'c=1'}});

test('lookup / signup vincula só com e-mail e WhatsApp conferindo',async()=>{
 const {sql,env}=await setup();
 assert.equal((await (await req(env,'/partner/lookup',{email:'zen@x.com'})).json()).state,'registry');
 assert.equal((await (await req(env,'/partner/lookup',{email:'novo@x.com'})).json()).state,'new');
 const a=await signup(env);assert.equal(a.linked,true);assert.ok(a.token);
 assert.equal(sql.prepare('SELECT partner_id FROM partner_accounts').get().partner_id,'p1');
 assert.equal((await (await req(env,'/partner/lookup',{email:'zen@x.com'})).json()).state,'has_account');
 assert.equal((await req(env,'/partner/signup',{email:'zen@x.com',name:'X Y Z',whatsapp:'11999998888',pin:'123456'})).status,409);
 const b=await signup(env,{email:'outro@x.com'});assert.equal(b.linked,false);
});
test('signup com WhatsApp diferente do cadastro não vincula',async()=>{
 const {sql,env}=await setup();
 const a=await signup(env,{whatsapp:'11988887777'});assert.equal(a.linked,false);
 assert.equal(sql.prepare('SELECT partner_id FROM partner_accounts').get().partner_id,null);
});
test('login, bloqueio após 5 erros',async()=>{
 const {env}=await setup();await signup(env);
 assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin:'123456'})).status,200);
 for(let i=0;i<5;i++)assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin:'000000'})).status,401);
 assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin:'123456'})).status,423);
});
test('esqueci o PIN: envia PIN provisório pelo ChatPro e revoga sessões',async()=>{
 const {env}=await setup();const a=await signup(env);let sent='';
 await withFetch(async seen=>{
  const r=await req(env,'/partner/recover-pin',{email:'zen@x.com'});assert.equal(r.status,200);
  const m=seen.find(x=>x.url.includes('send_message'));assert.ok(m);sent=JSON.parse(m.o.body).value;assert.ok(seen.some(x=>x.url.includes('get_by_phone/5511999998888')));
 },u=>u.includes('get_by_phone')?Response.json({id:77}):Response.json({ok:true}));
 const pin=/PIN provisório:\* (\d{6})/.exec(sent)[1];
 assert.equal((await req(env,'/partner/me',null,{method:'GET',token:a.token})).status,401);
 assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin:'123456'})).status,401);
 assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin})).status,200);
 // e-mail desconhecido responde igual e não envia nada
 await withFetch(async seen=>{const r=await req(env,'/partner/recover-pin',{email:'x@y.com'});assert.equal(r.status,200);assert.equal(seen.length,0)},()=>Response.json({}));
});
test('PIN não é trocado se o WhatsApp falhar',async()=>{
 const {env}=await setup();await signup(env);
 await withFetch(async()=>{await req(env,'/partner/recover-pin',{email:'zen@x.com'})},()=>new Response('x',{status:500}));
 assert.equal((await req(env,'/partner/login',{email:'zen@x.com',pin:'123456'})).status,200);
});
test('limites configuráveis: vouchers simultâneos e quantidade',async()=>{
 const {env}=await setup();const a=await signup(env);const t=a.token;
 assert.equal((await req(env,'/partner/vouchers',voucher({qty:11}),{token:t})).status,400);
 assert.equal((await req(env,'/partner/vouchers',voucher(),{token:t})).status,200);
 assert.equal((await req(env,'/partner/vouchers',voucher({title:'Segundo *voucher* legal'}),{token:t})).status,200);
 const third=await req(env,'/partner/vouchers',voucher({title:'Terceiro *voucher* legal'}),{token:t});assert.equal(third.status,409);
 await withFetch(async()=>{
  assert.equal((await adm(env,'settings',{maxActive:3,maxQuantity:20})).status,200);
  assert.equal((await adm(env,'settings',{maxActive:0,maxQuantity:20})).status,400);
 },adminOk);
 assert.equal((await req(env,'/partner/vouchers',voucher({title:'Terceiro *voucher* legal',qty:20}),{token:t})).status,200);
});
test('aprovação publica no Club Pop, reprovação libera a vaga, edição e exclusão',async()=>{
 const {sql,env}=await setup();const a=await signup(env);const t=a.token;
 const id=(await (await req(env,'/partner/vouchers',voucher(),{token:t})).json()).id;
 await withFetch(async()=>{
  const ov=await (await adm(env,'overview',null,'GET')).json();assert.equal(ov.submissions.length,1);assert.equal(ov.unread,2);
  assert.equal((await adm(env,'review',{id,decision:'approve',unit:'bike'})).status,200);
  const c=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json);
  assert.equal(c.benefits.length,1);assert.equal(c.benefits[0].status,'Ativo');assert.equal(c.benefits[0].partnerId,'p1');assert.equal(c.benefits[0].partnerVoucher.quantity,'5');
  assert.equal(c.partners.length,1);
  // aprovar de novo não duplica
  await adm(env,'review',{id,decision:'approve',unit:'bike'});assert.equal(JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json).benefits.length,1);
  const id2=(await (await req(env,'/partner/vouchers',voucher({title:'Outro *voucher* bom'}),{token:t})).json()).id;
  assert.equal((await adm(env,'review',{id:id2,decision:'reject',reason:'Ajustar texto'})).status,200);
  assert.equal((await req(env,'/partner/vouchers',voucher({title:'Novo *voucher* ok'}),{token:t})).status,200);
  assert.equal((await adm(env,'review',{id,decision:'delete'})).status,200);
  assert.equal(JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json).benefits.length,0);
 },adminOk);
});
test('acompanhar resgates e confirmar só os códigos do próprio parceiro',async()=>{
 const {sql,env}=await setup();const a=await signup(env);const t=a.token;
 const id=(await (await req(env,'/partner/vouchers',voucher(),{token:t})).json()).id;
 await withFetch(async()=>{await adm(env,'review',{id,decision:'approve',unit:'bike'})},adminOk);
 const bid=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json).benefits[0].id;
 sql.prepare("INSERT INTO partner_code_vouchers(benefit_id,unit,member_id,member_name,code) VALUES(?,?,?,?,?),('outro','bike','9','Zé','ZZZ999')").run(bid,'bike','1','Maria Silva','ABC123');
 sql.prepare("INSERT INTO partner_campaign_events VALUES(?,?,?,?,?)").run(bid,'bike','1','view','2026-12-01');
 const list=await (await req(env,'/partner/vouchers',null,{method:'GET',token:t})).json();
 assert.equal(list.vouchers[0].views,1);assert.deepEqual(list.vouchers[0].codes.map(c=>[c.code,c.name,c.used]),[['ABC123','Maria',false]]);
 assert.equal((await req(env,'/partner/confirm-redeem',{code:'ZZZ999'},{token:t})).status,404);
 assert.equal((await req(env,'/partner/confirm-redeem',{code:'ABC123'},{token:t})).status,200);
 assert.equal((await req(env,'/partner/confirm-redeem',{code:'ABC123'},{token:t})).status,409);
});
test('admin exige autenticação e rotas do parceiro exigem sessão',async()=>{
 const {env}=await setup();
 assert.equal((await req(env,'/admin/partner-portal/overview',null,{method:'GET'})).status,403);
 await withFetch(async()=>assert.equal((await req(env,'/admin/partner-portal/overview',null,{method:'GET',headers:{'x-clubpop-admin-cookie':'c'}})).status,403),()=>Response.json({role:'viewer'},{status:200}));
 assert.equal((await req(env,'/partner/vouchers',null,{method:'GET'})).status,401);
});

test('admin edita texto do voucher pendente e do já publicado',async()=>{
 const {sql,env}=await setup();const a=await signup(env);const t=a.token;
 const id=(await (await req(env,'/partner/vouchers',voucher({title:'Cortr com *20% OFF*'}),{token:t})).json()).id;
 await withFetch(async()=>{
  const e=await adm(env,'edit',{id,...voucher({title:'Corte com *20% OFF*',desc:'Desconto em qualquer corte de cabelo masculino.',qty:50})});assert.equal(e.status,200);
  const ov=await (await adm(env,'overview',null,'GET')).json();assert.equal(ov.submissions[0].payload.title,'Corte com *20% OFF*');assert.equal(ov.submissions[0].payload.qty,50);
  assert.equal((await adm(env,'edit',{id,...voucher({title:'x'})})).status,400);
  await adm(env,'review',{id,decision:'approve',unit:'bike'});
  await adm(env,'edit',{id,...voucher({title:'Corte novo com *25% OFF*',dval:25})});
  const b=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json).benefits[0];
  assert.equal(b.title,'Corte novo com *25% OFF*');assert.equal(b.partnerVoucher.discountValue,'25');assert.equal(b.status,'Ativo');assert.equal(b.unit,'bike');
 },adminOk);
});

test('categoria: obrigatória, lista padrão, "Outra" fica salva e vai para o benefício; admin corrige',async()=>{
 const {sql,env}=await setup();const a=await signup(env);const t=a.token;
 const me=await (await req(env,'/partner/me',null,{method:'GET',token:t})).json();
 assert.ok(me.categories.includes('Saúde')&&me.categories.includes('Beleza')&&me.categories.includes('Alimentação'));
 assert.equal((await req(env,'/partner/vouchers',{...voucher(),cat:''},{token:t})).status,400);
 assert.equal((await req(env,'/partner/vouchers',{...voucher(),cat:'<b>x</b>'},{token:t})).status,400);
 const r=await req(env,'/partner/vouchers',voucher({cat:'  pet   shop '}),{token:t});assert.equal(r.status,200);const id=(await r.json()).id;
 assert.equal(JSON.parse(sql.prepare('SELECT payload_json FROM partner_voucher_submissions WHERE id=?').get(id).payload_json).cat,'Pet shop');
 await withFetch(async()=>{
  assert.equal((await adm(env,'review',{id,decision:'approve',unit:'bike'})).status,200);
  let c=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json);
  assert.equal(c.benefits[0].category,'Pet shop');assert.deepEqual(c.categories,['Pet shop']);
  // outro parceiro digitando a mesma categoria (sem acento/caixa) reaproveita a existente
  const me2=await (await req(env,'/partner/me',null,{method:'GET',token:t})).json();assert.ok(me2.categories.includes('Pet shop'));
  const ov=await (await adm(env,'overview',null,'GET')).json();assert.ok(ov.categories.includes('Pet shop'));assert.equal(ov.submissions[0].payload.cat,'Pet shop');
  assert.equal((await adm(env,'edit',{id,cat:'Saúde'})).status,200);
  c=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json);assert.equal(c.benefits[0].category,'Saúde');
  assert.equal((await adm(env,'edit',{id,cat:'saude'})).status,200);
  c=JSON.parse(sql.prepare("SELECT content_json FROM app_content").get().content_json);assert.equal(c.benefits[0].category,'Saúde');assert.deepEqual(c.categories,['Pet shop']);
  assert.equal((await adm(env,'edit',{id,cat:'!'})).status,400);
 },adminOk);
});
