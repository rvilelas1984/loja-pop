// Pop Live (início): agendado numa aula aberta para check-in → abre direto a tela da aula; sem aula agendada,
// abre nas aulas da última unidade (sem a escolha de unidade); ?home=1 (voltar da aula) não redireciona.
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const base='file://'+path.join(__dirname,'..','pop-live.html');
(async()=>{const b=await chromium.launch();
 async function open({booked={},unit='',query=''}){const p=await b.newPage();const seen=[];
  await p.exposeFunction('__seen',u=>seen.push(u));
  await p.route(/pop-live-aluno\.html/,r=>r.fulfill({status:200,contentType:'text/html',body:'<h1>aluno</h1>'}));
  await p.addInitScript(({booked,unit})=>{sessionStorage.setItem('clubpop_token','t');if(unit)localStorage.setItem('clubpop_active_unit',unit);
   const R=o=>Promise.resolve(new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}}));
   window.fetch=(u,o={})=>{u=String(u);window.__seen(u);
    if(u.includes('route=me'))return R({ok:true,member:{firstName:'Ana',scope:'club'}});
    if(u.includes('action=booked-now')){const un=(/unit=(\w+)/.exec(u)||[])[1];return R({ok:true,unit:un,class:booked[un]||null,slot:null})}
    if(u.includes('action=dash'))return R({ok:true,booked:[],events:[],fit:{}});
    if(u.includes('route=pop-live-student'))return R({ok:true,classes:[{id:'9',name:'Aula X',activity_date:'2026-12-12',start_time:'09:00',teacher:'Will'}]});
    return R({ok:true})}},{booked,unit});
  await p.goto(base+query);return {p,seen}}
 // agendado no Gym Pop agora (última unidade era Bike): abre a tela da aula do Gym Pop
 {const {p}=await open({booked:{gym:{id:'555',name:'Burn Pop'}},unit:'bike'});
  await p.waitForURL(/pop-live-aluno\.html\?unit=gym&class=555/,{timeout:5000});await p.close()}
 // sem aula agendada: fica no Pop Live, já nas aulas da última unidade, com atalho do Bike Pop Free
 {const {p,seen}=await open({unit:'bike'});await p.waitForFunction(()=>/Aula X/.test(document.body.innerText),null,{timeout:5000});
  assert.ok(await p.isHidden('#unitPick'));assert.ok(await p.isVisible('#freeEntry'));
  assert.strictEqual(seen.filter(u=>u.includes('booked-now')).length,2);await p.close()}
 // primeira vez (sem unidade salva): mostra a escolha de unidade
 {const {p}=await open({});await p.waitForFunction(()=>!document.getElementById('dash').classList.contains('hide'),null,{timeout:5000});
  await p.waitForTimeout(200);assert.ok(await p.isVisible('#unitPick'));await p.close()}
 // voltando da aula (?home=1): não redireciona
 {const {p,seen}=await open({booked:{bike:{id:'7',name:'Bike Pop'}},unit:'bike',query:'?home=1'});
  await p.waitForFunction(()=>/Aula X/.test(document.body.innerText),null,{timeout:5000});
  assert.ok(!p.url().includes('pop-live-aluno'));assert.strictEqual(seen.filter(u=>u.includes('booked-now')).length,0);await p.close()}
 await b.close();console.log('ok pop-live entrada rápida (início)');
})().catch(e=>{console.error(e);process.exit(1)});
