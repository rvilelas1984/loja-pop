// Tela "Confirme seu peso" do Pop Live (aluno): peso editável, −/+ e altura com teclado aberto.
// Uso: node tests/pop-live-aluno-weight-browser.cjs [pasta-para-prints]
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const file='file://'+path.join(__dirname,'..','pop-live-aluno.html')+'?unit=bike&class=77';
const shots=process.argv[2]||'';
(async()=>{const b=await chromium.launch();
 async function open(health,viewport){const p=await b.newPage({viewport});const posts=[];
  await p.exposeFunction('__post',x=>posts.push(JSON.parse(x)));
  await p.addInitScript(h=>{sessionStorage.setItem('clubpop_token','t');localStorage.setItem('pop_live_frases_open',JSON.stringify({}));
   const R=o=>Promise.resolve(new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}}));
   window.fetch=(u,o={})=>{u=String(u);
    if(u.includes('route=me'))return R({ok:true,member:{firstName:'Ana'}});
    if(u.includes('action=status'))return R({ok:true,already_registered:false,booked:false});
    if(u.includes('action=health')&&o.method==='POST'){window.__post(o.body);return R({ok:true})}
    if(u.includes('action=health'))return R({ok:true,health:h});
    if(u.includes('action=devices'))return R({ok:true,devices:[{reference_number:'1',device_type:'cadence',available:1}]});
    if(u.includes('route=pop-live-student'))return R({ok:true,classes:[{id:'77',name:'Bike Pop',start_time:'07:00',teacher:'Prof'}]});
    return R({ok:true})};
   window.PopLiveFrases=undefined;},health);
  await p.goto(file);
  await p.evaluate(()=>{window.PopLiveFrases=undefined});
  await p.waitForFunction(()=>document.querySelector('.screen-weight,#win')||/passo|sorte/i.test(document.body.innerText),null,{timeout:5000});
  if(await p.$('[data-act="cookieNext"]'))await p.click('#cskip');
  await p.waitForSelector('#win');return {p,posts}}
 // 1) Peso editável por digitação + botões −/+ partindo do valor digitado.
 {const {p,posts}=await open({weight:70,height:172,sex:'F'},{width:390,height:740});
  // Vírgula automática: 885 → 88,5; 1093 → 109,3; vírgula digitada é ignorada; 72 inteiro vale 72,0 ao sair do campo.
  await p.click('#win');await p.keyboard.type('885');assert.strictEqual(await p.inputValue('#win'),'88,5');
  await p.keyboard.press('Control+A');await p.keyboard.type('109,3');assert.strictEqual(await p.inputValue('#win'),'109,3');
  await p.keyboard.press('Control+A');await p.keyboard.type('72');assert.strictEqual(await p.inputValue('#win'),'7,2');
  await p.click('h2');assert.strictEqual(await p.inputValue('#win'),'72,0');
  // Apagar tira o último número e a vírgula se ajusta: 72,0 → 7,2.
  await p.click('#win');await p.keyboard.press('End');await p.keyboard.press('Backspace');assert.strictEqual(await p.inputValue('#win'),'7,2');
  await p.keyboard.press('Control+A');await p.keyboard.type('824');
  await p.click('[data-act="wp"]');assert.strictEqual(await p.inputValue('#win'),'82,9');
  await p.click('[data-act="wm"]');await p.click('[data-act="wm"]');assert.strictEqual(await p.inputValue('#win'),'81,9');
  assert.strictEqual(await p.$('#hgt'),null,'altura não aparece quando já existe');
  await p.click('[data-act="weightOk"]');await p.waitForFunction(()=>/passo 2/i.test(document.body.innerText));
  assert.deepStrictEqual(posts[0],{weight:81.9,height:172});
  // peso inválido mostra aviso e não envia
  await p.click('[data-act="toWeight"]');await p.fill('#win','5');await p.click('[data-act="weightOk"]');
  assert.match(await p.innerText('#view'),/Confira o peso/);assert.strictEqual(posts.length,1);await p.close()}
 // 2) Altura faltando: com teclado aberto (tela baixa), campo fica visível e o texto digitado sobrevive a um aviso.
 {const {p,posts}=await open({weight:65,height:null,sex:'F'},{width:390,height:360});
  await p.click('#hgt');await p.waitForTimeout(450);
  assert.ok(await p.evaluate(()=>document.getElementById('view').classList.contains('typing')));
  const vis=await p.evaluate(()=>{const r=document.getElementById('hgt').getBoundingClientRect(),v=document.getElementById('view').getBoundingClientRect();return r.top>=v.top&&r.bottom<=v.bottom});
  assert.ok(vis,'campo de altura visível com o teclado aberto');
  if(shots)await p.screenshot({path:path.join(shots,'altura-teclado.png')});
  await p.keyboard.type('80');await p.click('[data-act="weightOk"]');
  assert.match(await p.innerText('#view'),/Confira a altura/);assert.strictEqual(await p.inputValue('#hgt'),'80');
  await p.fill('#hgt','1,68');await p.click('[data-act="weightOk"]');await p.waitForFunction(()=>/passo 2/i.test(document.body.innerText));
  assert.deepStrictEqual(posts[0],{weight:65,height:168});await p.close()}
 if(shots){const {p}=await open({weight:70,height:null,sex:'F',weight_at:null},{width:390,height:780});await p.screenshot({path:path.join(shots,'peso.png')});await p.close()}
 await b.close();console.log('ok pop-live-aluno weight');
})().catch(e=>{console.error(e);process.exit(1)});
