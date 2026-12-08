// Aula experimental pelo link: código no WhatsApp, cadastro na EVO, conversão ao pagar e reserva automática.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {startTrial,startTrialReturning,trialUsed,EVO_STATE,PARQ_LINK,verifyTrial,prepareTrial,afterTrialPayment,trialStatus,isTrialService,localPhone,cpfValid,trialBookedText} from '../lib/trial-class.mjs';
import {eligibleForItem} from '../lib/checkout.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec("CREATE TABLE members(id INTEGER PRIMARY KEY AUTOINCREMENT,evo_member_id INTEGER UNIQUE,gym_client_id TEXT UNIQUE,cpf_hash TEXT NOT NULL UNIQUE,cpf_last4 TEXT,first_name TEXT,last_name TEXT,email TEXT,birth_date TEXT,pin_hash TEXT,status TEXT NOT NULL DEFAULT 'ACTIVE',updated_at TEXT)");
const stmt=(t,a=[])=>({bind:(...v)=>stmt(t,v),first:async()=>{const r=sql.prepare(t).get(...a);return r?{...r}:null},all:async()=>({results:sql.prepare(t).all(...a).map(r=>({...r}))}),run:async()=>{const r=sql.prepare(t).run(...a);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:t=>stmt(t),batch:async l=>{for(const s of l)await s.run()}};
const sha256=async v=>createHash('sha256').update(String(v)).digest('hex');
let now=Date.parse('2026-12-08T15:00:00Z'),sent=[],evoCalls=[],sessions=[],evoMembers=[],evoProspects=[];
const evo=async(path,method,opts={})=>{evoCalls.push(method+' '+path.split('?')[0]);
 if(path.startsWith('/api/v2/members'))return {ok:true,status:200,data:evoMembers};
 if(path.startsWith('/api/v1/prospects/convert'))return {ok:true,status:200,data:{idMember:777001}};
 if(path.startsWith('/api/v1/prospects')&&method==='GET')return {ok:true,status:200,data:evoProspects};
 if(path==='/api/v1/prospects'&&method==='POST'){assert.equal(opts.body.cpf,'52998224725');assert.equal(opts.body.cellphone,'11988887777');assert.deepEqual([opts.body.zipCode,opts.body.address,opts.body.number,opts.body.complement,opts.body.neighborhood,opts.body.city,opts.body.idState],['01310100','Avenida Paulista','1000','Apto 12','Bela Vista','São Paulo',25],'billing address for the invoice');return {ok:true,status:200,data:{idProspect:5501}}}
 throw Error('unexpected '+path)};
const services=[{id:'svc-exp',unit:'bike',name:'Experimental (Horário Livre)',status:'Ativo',price:20,popCredits:1,paymentMethod:'pix',evoServiceId:19622},{id:'svc-pack',unit:'bike',name:'Experimental Pacote (Horário Livre)',status:'Ativo',price:45,popCredits:3,paymentMethod:'pix',evoServiceId:25521},{id:'svc-add',unit:'bike',name:'Check-in adicional',status:'Ativo',price:18,popCredits:1,paymentMethod:'pix'}];
const deps={sha256,now:()=>now,evo,services:async()=>services,sendText:async(phone,text)=>{sent.push({phone,text})},createSession:async id=>{sessions.push(id);return {token:'tok'+id,expiresAt:'x'}},activeBike:async m=>m.evo_member_id===900,knownPhones:async m=>[...(m.evo_member_id===901?['(11) 97777-6666']:[]),...sql.prepare('SELECT phone FROM trial_leads WHERE member_id=? AND verified_at IS NOT NULL').all(m.id).map(x=>x.phone)],priorProspect:async()=>null};
const body={name:'Mariana Souza',cpf:'529.982.247-25',phone:'(11) 98888-7777',email:'Mari@Email.com',birthDate:'14/03/1995',whatsappOptIn:true,zipCode:'01310-100',addressNumber:'1000',complement:'Apto 12',street:'Avenida Paulista',district:'Bela Vista',city:'São Paulo',uf:'sp'};
const code=()=>sent.at(-1).text.match(/\*(\d{4})\*/)[1];
const expectErr=async(p,msg)=>{try{await p;assert.fail('expected '+msg)}catch(e){assert.equal(e.message,msg)}};

assert.ok(cpfValid('52998224725'));assert.ok(!cpfValid('11111111111'));assert.equal(localPhone('+55 (11) 98888-7777'),'11988887777');
assert.ok(isTrialService(services[0])&&isTrialService(services[1])&&!isTrialService(services[2]));
await expectErr(startTrial(db,deps,{...body,whatsappOptIn:false},'ip'),'ACEITE_O_WHATSAPP');
await expectErr(startTrial(db,deps,{...body,cpf:'111.111.111-11'},'ip'),'CPF_INVALIDO');
await expectErr(startTrial(db,deps,{...body,name:'Mariana'},'ip'),'NOME_COMPLETO_OBRIGATORIO');
await expectErr(startTrial(db,deps,{...body,zipCode:'0131'},'ip'),'CEP_INVALIDO');
await expectErr(startTrial(db,deps,{...body,addressNumber:' '},'ip'),'NUMERO_OBRIGATORIO');
assert.equal(EVO_STATE.SP,25);

// New person: code on WhatsApp, wrong code counts, right code creates prospect + Club Pop record + trial session.
const s1=await startTrial(db,deps,body,'ip');
assert.equal(sent.at(-1).phone,'11988887777');assert.match(sent.at(-1).text,/código/);
await expectErr(verifyTrial(db,deps,{leadId:s1.leadId,code:'0000'},body.cpf),'CODIGO_INCORRETO');
const v1=await verifyTrial(db,deps,{leadId:s1.leadId,code:code()},body.cpf);
assert.equal(v1.firstName,'Mariana');
assert.deepEqual(evoCalls,['GET /api/v2/members','GET /api/v1/prospects','POST /api/v1/prospects']);
const m1=sql.prepare('SELECT * FROM members').get();assert.equal(m1.evo_member_id,null);assert.equal(m1.pin_hash,null,'no PIN, no Club Pop access');assert.equal(m1.email,'mari@email.com');
await expectErr(verifyTrial(db,deps,{leadId:s1.leadId,code:code()},body.cpf),'CODIGO_EXPIRADO_PECA_OUTRO');

// Pix step: chooses the package; prospect becomes member (1 request), choice saved.
evoCalls=[];const member={...m1,session_scope:'trial'};
await expectErr(prepareTrial(db,deps,member,{serviceId:'svc-add',idConfiguration:10,date:'2026-12-09',bike:7,acceptedPolicy:true}),'SERVICO_INDISPONIVEL');
await expectErr(prepareTrial(db,deps,member,{serviceId:'svc-pack',idConfiguration:10,date:'2026-12-09',bike:7}),'ACEITE_A_POLITICA_DE_CANCELAMENTO');
const p=await prepareTrial(db,deps,member,{serviceId:'svc-pack',idConfiguration:10,date:'2026-12-09',bike:7,acceptedPolicy:true});
assert.equal(p.evoMemberId,777001);assert.deepEqual(evoCalls,['POST /api/v1/prospects/convert']);
assert.equal(sql.prepare('SELECT evo_member_id FROM members').get().evo_member_id,777001);

// Pix approved: books the saved bike once and sends the confirmation with the personal link.
const booked=[];
const after={...deps,link:'https://x/aula-experimental/?acesso=abc',book:async(m,b)=>{booked.push([m.evo_member_id,b]);return {id:'bk1',date:b.date,time:'07:00',activity:'Bike Power',instructor:'Douglas',bike:b.bike}}};
const order={id:'ord-1',member_id:m1.id,item_id:'svc-pack'};
const r=await afterTrialPayment(db,after,order);
assert.equal(r.state,'booked');assert.equal(booked.length,1);assert.deepEqual(booked[0][1],{idConfiguration:10,date:'2026-12-09',bike:7,acceptedPolicy:true});
assert.match(sent.at(-1).text,/Aula experimental confirmada/);assert.match(sent.at(-1).text,/09\/12\/2026 às 07:00/);assert.match(sent.at(-1).text,/acesso=abc/);
assert.equal(await afterTrialPayment(db,after,order),null,'webhook + polling: booked only once');
assert.equal((await trialStatus(db,member)).hold.state,'booked');
assert.match(sent.at(-1).text,/PAR-Q/);assert.ok(sent.at(-1).text.includes(PARQ_LINK));
// One trial per person: once the credits were granted, no new purchase.
sql.exec("CREATE TABLE pop_credit_grants(id TEXT PRIMARY KEY,member_id INTEGER,service_name TEXT)");
assert.equal(await trialUsed(db,m1.id),false);
sql.exec("INSERT INTO pop_credit_grants VALUES('order:ord-1',"+m1.id+",'Experimental Pacote (Horário Livre)')");
assert.equal(await trialUsed(db,m1.id),true);assert.equal((await trialStatus(db,member)).trialUsed,true);
await expectErr(prepareTrial(db,deps,{...member,evo_member_id:777001},{serviceId:'svc-exp',idConfiguration:11,date:'2026-12-10',bike:3,acceptedPolicy:true}),'AULA_EXPERIMENTAL_JA_UTILIZADA');
// Coming back on another phone: CPF only → code on the confirmed WhatsApp → same member, no EVO request.
await expectErr(startTrialReturning(db,deps,{cpf:'390.533.447-05'},'ipr'),'CADASTRO_NAO_ENCONTRADO');
const back=await startTrialReturning(db,deps,{cpf:body.cpf},'ipr');
assert.equal(back.phoneEnd,'7777');assert.equal(sent.at(-1).phone,'11988887777');
evoCalls=[];sessions=[];await verifyTrial(db,deps,{leadId:back.leadId,code:code()},body.cpf);
assert.deepEqual(evoCalls,[]);assert.deepEqual(sessions,[m1.id]);
sql.exec("DELETE FROM pop_credit_grants");
// Bike taken meanwhile: credit stays, message asks to pick another one.
await prepareTrial(db,deps,{...member,evo_member_id:777001},{serviceId:'svc-exp',idConfiguration:11,date:'2026-12-10',bike:3,acceptedPolicy:true});
const r2=await afterTrialPayment(db,{...after,book:async()=>{throw Error('BIKE_OCUPADA')}},{id:'ord-2',member_id:m1.id,item_id:'svc-exp'});
assert.equal(r2.state,'failed');assert.match(sent.at(-1).text,/foi ocupada antes/);
// Old choice (over 1 hour) is not booked.
await prepareTrial(db,deps,{...member,evo_member_id:777001},{serviceId:'svc-exp',idConfiguration:12,date:'2026-12-11',bike:4,acceptedPolicy:true});
now+=2*3600000;assert.equal(await afterTrialPayment(db,after,{id:'ord-3',member_id:m1.id,item_id:'svc-exp'}),null);

// Active student → use Club Pop. Existing person with another phone → reception.
sql.exec("INSERT INTO members(evo_member_id,cpf_hash,first_name) VALUES(900,'"+await sha256('39053344705')+"','Ana'),(901,'"+await sha256('16899535009')+"','Bia')");
await expectErr(startTrial(db,deps,{...body,cpf:'390.533.447-05'},'ip2'),'VOCE_JA_E_ALUNO_USE_O_CLUB_POP');
await expectErr(startTrial(db,deps,{...body,cpf:'168.995.350-09'},'ip2'),'FALE_COM_A_RECEPCAO');
const s3=await startTrial(db,deps,{...body,cpf:'168.995.350-09',phone:'11977776666'},'ip2');
evoCalls=[];await verifyTrial(db,deps,{leadId:s3.leadId,code:code()},'16899535009');assert.deepEqual(evoCalls,[],'known EVO member: no EVO request');
// Ex-student found in EVO by CPF: reuses the member, no prospect.
evoMembers=[{idMember:4321,document:'153.509.460-56'}];evoCalls=[];
const s4=await startTrial(db,deps,{...body,cpf:'153.509.460-56',phone:'11966665555'},'ip3');
await verifyTrial(db,deps,{leadId:s4.leadId,code:code()},'15350946056');
assert.deepEqual(evoCalls,['GET /api/v2/members']);assert.equal(sql.prepare("SELECT evo_member_id FROM members WHERE cpf_last4='6056'").get().evo_member_id,4321);
// Limits per CPF in one hour.
for(let i=0;i<3;i++)await startTrial(db,deps,{...body,cpf:'153.509.460-56',phone:'11966665555'},'ip'+i+9);
await expectErr(startTrial(db,deps,{...body,cpf:'153.509.460-56',phone:'11966665555'},'ipz'),'MUITAS_TENTATIVAS_TENTE_MAIS_TARDE');

// Store: trial services only for the trial session, and that session buys nothing else.
const fakeDb={prepare:()=>({bind:()=>({first:async()=>null})})};
assert.equal(await eligibleForItem(fakeDb,{evo_member_id:1},'bike',services[0]),false);
assert.equal(await eligibleForItem(fakeDb,{evo_member_id:1,session_scope:'trial'},'bike',services[0]),true);
assert.equal(await eligibleForItem(fakeDb,{evo_member_id:1,session_scope:'trial'},'bike',{name:'Camiseta',eligibility:'any'}),false);
assert.match(trialBookedText('Ana',{date:'2026-12-09',time:'07:00',bike:7},'L'),/Bike 07/);
// Page and link: /aula-experimental opens the new journey; the previous pages stay for rollback.
{const fs=await import('node:fs');const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
 const page=read('aula-experimental/index.html');for(const m of page.matchAll(/<script>([\s\S]*?)<\/script>/g))new Function(m[1]);
 for(const r of ['/trial/return','/trial/start','/trial/verify','/trial/prepare','/checkout/pix/draft','/checkout/pix/create','/trial/status','/pop-bike/book','/pop-bike/cancel'])assert.ok(page.includes("'"+r),r);
 const v=JSON.parse(read('vercel.json')).rewrites;assert.equal(v.find(x=>x.source==='/aula-experimental').destination,'/aula-experimental/index.html');
 assert.ok(v.some(x=>x.source==='/trial/:path*'));assert.ok(page.includes('evo/8347/site/parq'));assert.ok(page.includes('viacep.com.br'));assert.ok(fs.existsSync(new URL('../aula-experimental/guia.html',import.meta.url))&&fs.existsSync(new URL('../aula-experimental/antiga.html',import.meta.url)));}
console.log('PASS trial class: code, EVO prospect/convert, package, auto booking, limits');
