// Pré-cadastro: dados que não conferem levam ao botão "Entrar no Pop Live" (nunca bloqueia o aluno), o painel
// mostra "cadastro em validação"; no admin, o quadro "Pré-cadastros para validar" valida e liga ao aluno da EVO.
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const root=path.join(__dirname,'..');
(async()=>{const b=await chromium.launch();
 // ---- Pop Live: primeiro acesso → dados não conferem → pré-cadastro → entra
 {const p=await b.newPage();const posts=[];
  await p.exposeFunction('__post',(u,body)=>posts.push({u,body}));
  await p.addInitScript(()=>{let logged=false;
   const R=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
   window.fetch=(u,o={})=>{u=String(u);if(o.method==='POST')window.__post(u,o.body||'');
    if(u.includes('route=first-access'))return new Promise(r=>setTimeout(()=>r(R({ok:false,error:'DADOS_NAO_CONFEREM',canSignup:true,evoChecked:true},401)),150));
    if(u.includes('route=pop-live-signup')){logged=true;return R({ok:true,token:'tk',member:{firstName:'Ana',scope:'live',pendingValidation:true,reason:'dados_nao_conferem'}})}
    if(u.includes('route=me'))return logged?R({ok:true,member:{firstName:'Ana',scope:'live',pendingValidation:true}}):R({ok:false},401);
    if(u.includes('action=booked-now'))return R({ok:true,class:null});
    if(u.includes('action=dash'))return R({ok:true,booked:[],events:[],fit:{}});
    if(u.includes('route=pop-live-student'))return R({ok:true,classes:[]});
    return R({ok:true})}});
  await p.goto('file://'+path.join(root,'pop-live.html'));
  await p.click('#goFirst');await p.fill('#fCpf','529.982.247-25');await p.fill('#fEmail','ana.nova@exemplo.com');await p.fill('#fBirth','1990-01-01');
  await p.click('#validate');
  await p.waitForFunction(()=>/Procurando seu cadastro/.test(document.getElementById('msg').textContent),null,{timeout:3000});
  await p.waitForSelector('#stSignup:not(.hide)',{timeout:5000});
  assert.match(await p.textContent('#sBoxT'),/não bate com o cadastro/);
  assert.strictEqual((await p.textContent('#signup')).trim(),'Entrar no Pop Live');
  assert.strictEqual(await p.inputValue('#sCpf'),'529.982.247-25');assert.strictEqual(await p.inputValue('#sEmail'),'ana.nova@exemplo.com');
  await p.fill('#sName','Ana Aluna');await p.selectOption('#sSex','f');await p.fill('#sPhone','11955550123');await p.fill('#sPin','258036');await p.fill('#sPin2','258036');await p.check('#sTerms');
  await p.click('#signup');
  await p.waitForSelector('#dash:not(.hide)',{timeout:5000});
  assert.match(await p.textContent('#who'),/cadastro em validação/);
  const su=posts.find(x=>x.u.includes('pop-live-signup'));assert.ok(su);assert.strictEqual(JSON.parse(su.body).cpf,'52998224725');
  await p.close()}
 // ---- Admin: quadro "Pré-cadastros para validar"
 {const p=await b.newPage();const posts=[];
  await p.exposeFunction('__post',(u,body)=>posts.push({u,body}));
  await p.route(/admin-common\.js/,r=>r.fulfill({status:200,contentType:'text/javascript',body:''}));
  await p.addInitScript(()=>{let pending=[{member_id:7,name:'Ana Aluna',cpf_last4:'4725',phone:'11955550123',reason:'dados_nao_conferem',reason_text:'E-mail ou nascimento não conferem com a EVO',created_at:'2026-12-12 10:00:00',classes:2,suggestion:{unit:'bike',evo_id:'100',name:'Ana Aluna'}}];
   const R=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
   window.fetch=(u,o={})=>{u=String(u);
    if(u.includes('route=pop-live-precadastros')){if(o.method==='POST'){window.__post(u,o.body||'');pending=[];return R({ok:true,merged:true,member_id:3,name:'Ana Aluna'})}return R({ok:true,pending})}
    return R({ok:true,devices:[],sessions:[],drafts:[],classes:[]})}});
  p.on('dialog',d=>d.accept());
  await p.goto('file://'+path.join(root,'admin-dispositivos-pop-live.html'));
  // Blocos começam recolhidos; o título mostra quantos pré-cadastros esperam validação.
  await p.waitForFunction(()=>/1/.test(document.getElementById('preCadCount')?.textContent||''),null,{timeout:5000});
  await p.click('#preCadPanel>summary');
  await p.waitForSelector('[data-pre="7"]',{timeout:5000});
  const txt=await p.textContent('[data-pre="7"]');
  assert.match(txt,/CPF •••4725/);assert.match(txt,/\(11\) 95555-0123/);assert.match(txt,/2 aulas feitas/);assert.match(txt,/não conferem/);assert.match(txt,/Sugestão: Ana Aluna \(Bike Pop #100\)/);
  assert.strictEqual(await p.textContent('#preCadCount'),'(1)');
  assert.strictEqual(await p.inputValue('[data-pre="7"] .preEvo'),'100');
  await p.click('[data-pre="7"] .preValidate');
  await p.waitForFunction(()=>/validado e ligado/.test(document.getElementById('preCadStatus').textContent),null,{timeout:5000});
  assert.deepStrictEqual(JSON.parse(posts[0].body),{action:'validate',member_id:7,unit:'bike',evo_id:'100'});
  await p.waitForFunction(()=>/Nenhum pré-cadastro/.test(document.getElementById('preCadList').textContent),null,{timeout:5000});
  await p.close()}
 await b.close();console.log('ok pop-live pré-cadastro (aluno e admin)');
})().catch(e=>{console.error(e);process.exit(1)});
