// Entrada rápida do Pop Live (aluno): tudo em uma tela — aula, telão/individual, bike sugerida e peso.
// Uso: node tests/pop-live-aluno-weight-browser.cjs [pasta-para-prints]
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const base='file://'+path.join(__dirname,'..','pop-live-aluno.html');
const shots=process.argv[2]||'';
const today=new Date(Date.now()-3*3600e3).toISOString().slice(0,10);
const ago=n=>new Date(Date.now()-3*3600e3-n*864e5).toISOString().slice(0,10);
const DEV=[1,2,3,4,5,6].map(n=>({reference_number:String(n),device_type:'cadence',bike_number:n,available:n===4?0:1}));
(async()=>{const b=await chromium.launch();
 async function open({health,status={},last='',query='?unit=bike&class=77',viewport={width:390,height:780},checkin}){
  const p=await b.newPage({viewport});const calls=[];
  await p.exposeFunction('__call',x=>calls.push(JSON.parse(x)));
  await p.addInitScript(({h,st,last,DEV,checkin})=>{sessionStorage.setItem('clubpop_token','t');if(last)localStorage.setItem('clubpop_last_device_bike',last);
   const R=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
   window.fetch=(u,o={})=>{u=String(u);const act=(/action=([\w-]+)/.exec(u)||[])[1]||'';
    if(o.method==='POST')window.__call(JSON.stringify({act,body:JSON.parse(o.body||'{}')}));
    if(u.includes('route=me'))return R({ok:true,member:{firstName:'Ana'}});
    if(act==='status')return R({ok:true,already_registered:false,booked:false,slot:null,...st});
    if(act==='health'&&o.method==='POST')return R({ok:true});
    if(act==='health')return R({ok:true,health:h});
    if(act==='devices')return R({ok:true,devices:DEV});
    if(act==='checkin')return checkin?R(checkin.body,checkin.status):R({ok:true,device_number:JSON.parse(o.body).device_number});
    if(act==='free-class')return R({ok:true});
    if(u.includes('route=pop-live-student'))return R({ok:true,classes:[{id:'77',name:'Bike Pop',activity_date:'2026-12-12',start_time:'07:00',teacher:'Will'},{id:'78',name:'Bike Hit',activity_date:'2026-12-12',start_time:'08:00',teacher:'Ana'}]});
    return R({ok:true})};
   window.PopLiveFrases=undefined;window.PopLiveSorte=undefined},{h:health,st:status,last,DEV,checkin});
  await p.goto(base+query);await p.waitForSelector('[data-act="enter"]',{timeout:5000});return {p,calls}}
 const posts=(calls,act)=>calls.filter(c=>c.act===act).map(c=>c.body);

 // 1) Agendado com vaga reservada: abre direto na aula, sugere a bike 3, 1 toque faz o check-in (peso recente não é regravado).
 {const {p,calls}=await open({health:{weight:70,height:172,weight_at:ago(3)},status:{booked:true,slot:3}});
  const t=await p.innerText('#view');
  assert.match(t,/Você está agendado/);assert.match(t,/Você está na Bike 3\?/);assert.match(t,/reservada no seu agendamento/);assert.match(t,/Trocar de aula/);
  assert.match(t,/No telão/);assert.match(t,/Individual/);assert.match(t,/informado há 3 dias/);
  assert.strictEqual(await p.$('#hgt'),null,'altura não aparece quando já existe');
  if(shots)await p.screenshot({path:path.join(shots,'entrada-agendado.png')});
  await p.click('[data-act="enter"]');await p.waitForFunction(()=>/check-in feito/i.test(document.body.innerText));
  assert.deepStrictEqual(posts(calls,'checkin'),[{class_id:'77',device_type:'cadence',device_number:'3'}]);
  assert.strictEqual(posts(calls,'health').length,0,'peso recente e igual: não grava de novo');
  assert.deepStrictEqual(posts(calls,'free-class'),[{class_id:'77',choice:'group'}]);
  assert.strictEqual(await p.evaluate(()=>localStorage.getItem('clubpop_last_device_bike')),'3');
  if(shots)await p.screenshot({path:path.join(shots,'entrada-feito.png')});await p.close()}

 // 2) Peso editável na mesma tela: vírgula automática, −/+, e gravado junto com o check-in.
 {const {p,calls}=await open({health:{weight:70,height:172,weight_at:ago(3)},last:'2'});
  assert.match(await p.innerText('#view'),/a última que você usou/);
  assert.doesNotMatch(await p.innerText('#view'),/Individual/,'sem agendamento não há modo individual');
  await p.click('#win');await p.keyboard.type('885');assert.strictEqual(await p.inputValue('#win'),'88,5');
  await p.keyboard.press('Control+A');await p.keyboard.type('72');await p.click('h2');assert.strictEqual(await p.inputValue('#win'),'72,0');
  await p.click('#win');await p.keyboard.press('Control+A');await p.keyboard.type('824');
  await p.click('[data-act="wp"]');assert.strictEqual(await p.inputValue('#win'),'82,9');
  await p.click('[data-act="wm"]');await p.click('[data-act="wm"]');assert.strictEqual(await p.inputValue('#win'),'81,9');
  // peso inválido: aviso e nada é enviado
  await p.fill('#win','5');await p.click('[data-act="enter"]');assert.match(await p.innerText('#view'),/Confira o peso/);assert.strictEqual(calls.length,0);
  await p.fill('#win','81,9');await p.click('[data-act="enter"]');await p.waitForFunction(()=>/check-in feito/i.test(document.body.innerText));
  assert.deepStrictEqual(posts(calls,'health'),[{weight:81.9,height:172}]);assert.strictEqual(posts(calls,'checkin')[0].device_number,'2');await p.close()}

 // 3) Peso antigo (> 30 dias) fica em destaque e é regravado mesmo sem mudar; altura faltando aparece na mesma tela.
 {const {p,calls}=await open({health:{weight:65,height:null,weight_at:ago(47)},status:{slot:5}});
  assert.match(await p.innerText('#view'),/informado há 47 dias · confira/);assert.ok(await p.$('.ewt.warn'));
  await p.click('[data-act="enter"]');assert.match(await p.innerText('#view'),/Informe sua altura/);assert.strictEqual(calls.length,0);
  await p.fill('#hgt','1,68');await p.click('[data-act="enter"]');await p.waitForFunction(()=>/check-in feito/i.test(document.body.innerText));
  assert.deepStrictEqual(posts(calls,'health'),[{weight:65,height:168}]);await p.close()}

 // 4) Sem sugestão: o botão abre o círculo de bikes; bike ocupada vem riscada; escolher já volta pronta para entrar.
 {const {p,calls}=await open({health:{weight:70,height:172,weight_at:today},status:{slot:4}});
  assert.match(await p.innerText('#view'),/Qual é a sua bike\?/);
  await p.click('[data-act="enter"]');await p.waitForSelector('.esheet');
  assert.ok(await p.$eval('[data-act="epick"][data-ref="4"]',e=>e.disabled),'bike 4 em uso vem riscada');
  if(shots)await p.screenshot({path:path.join(shots,'entrada-escolher-bike.png')});
  await p.click('[data-act="epick"][data-ref="6"]');assert.strictEqual(await p.$('.esheet'),null);
  assert.match(await p.innerText('#view'),/Você está na Bike 6\?/);assert.match(await p.innerText('[data-act="enter"]'),/Bike 6/);
  // "Não, estou em outra bike" troca antes de entrar
  await p.click('[data-act="pickOpen"]');await p.click('[data-act="epick"][data-ref="1"]');
  await p.click('[data-act="enter"]');await p.waitForFunction(()=>/check-in feito/i.test(document.body.innerText));
  assert.strictEqual(posts(calls,'checkin')[0].device_number,'1');await p.close()}

 // 5) Individual (agendado no Bike Pop): sem bike na tela, registra a escolha e vai para o Bike Pop Free com a aula.
 {const {p,calls}=await open({health:{weight:70,height:172,weight_at:today},status:{booked:true,slot:3},query:'?unit=bike&class=77&mode=solo'});
  assert.match(await p.innerText('[data-act="enter"]'),/Treinar individual/);assert.strictEqual(await p.$('.ebike'),null);
  await p.click('[data-act="mode"][data-m="group"]');assert.match(await p.innerText('[data-act="enter"]'),/Entrar na aula · Bike 3/);
  await p.click('[data-act="mode"][data-m="solo"]');
  const nav=p.waitForRequest(r=>r.url().includes('bike-pop-free.html'));await p.click('[data-act="enter"]');
  assert.match((await nav).url(),/bike-pop-free\.html\?class=77/);
  assert.deepStrictEqual(posts(calls,'free-class'),[{class_id:'77',choice:'individual'}]);assert.strictEqual(posts(calls,'checkin').length,0);await p.close()}

 // 6) Bike ocupada por outro aluno no último segundo: abre o círculo de novo com aviso, sem perder o peso.
 {const {p}=await open({health:{weight:70,height:172,weight_at:today},status:{slot:3},checkin:{status:409,body:{ok:false,error:'ALUNO_OU_DISPOSITIVO_JA_ASSOCIADO'}}});
  await p.click('[data-act="enter"]');await p.waitForSelector('.esheet');
  assert.match(await p.innerText('#view'),/acabou de ser ocupada/);await p.close()}

 // 7) Trocar de aula leva à lista e a outra aula abre na mesma tela única.
 {const {p}=await open({health:{weight:70,height:172,weight_at:today},status:{slot:3}});
  await p.click('[data-act="swapClass"]');await p.waitForSelector('[data-act="open"]');
  await p.click('[data-act="open"][data-i="1"]');await p.waitForSelector('[data-act="enter"]');
  assert.match(await p.innerText('.ecls'),/Bike Hit/);await p.close()}

 // 8) Tela baixa (teclado aberto): o campo de altura fica visível.
 {const {p}=await open({health:{weight:65,height:null,weight_at:today},status:{slot:3},viewport:{width:390,height:420}});
  await p.click('#hgt');await p.waitForTimeout(450);
  const vis=await p.evaluate(()=>{const r=document.getElementById('hgt').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight});
  assert.ok(vis,'campo de altura visível com o teclado aberto');await p.close()}
 await b.close();console.log('ok pop-live-aluno entrada rápida');
})().catch(e=>{console.error(e);process.exit(1)});
