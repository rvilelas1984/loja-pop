// Central Pop Live → "Adicionar aluno na aula": a recepção escolhe a aula aberta no tablet, o aluno
// (reserva ou CPF), confirma sexo/peso e a bike livre, em passos numerados; no celular também.
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');const fs=require('fs');
const root=path.join(__dirname,'..');
(async()=>{const b=await chromium.launch();
 for(const vp of [{width:1280,height:900},{width:390,height:844}]){
  const p=await b.newPage({viewport:vp});const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.exposeFunction('__post',(u,body)=>{p.__posts=(p.__posts||[]);p.__posts.push({u,body})});
  await p.addInitScript(()=>{
   const R=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
   let added=false;window.__seen=[];
   window.fetch=(u,o={})=>{u=String(u);
    if(!u.includes('route=pop-live-desk'))return R({ok:false,error:'NAO_AUTORIZADO'},401);
    const q=new URLSearchParams(u.split('?')[1]),a=q.get('action'),body=o.body?JSON.parse(o.body):null;window.__seen.push([a,body]);
    if(a==='sessions')return R({ok:true,sessions:q.get('unit')==='bike'?[{id:2,unit:'bike',status:'running',name:'Bike Pop Power',teacher:'Ana',starts_at:'2026-12-17T18:15:00'},{id:1,unit:'bike',status:'planned',name:'Bike Pop',teacher:'Douglas',starts_at:'2026-12-17T19:15:00'}]:[]});
    if(a==='participants')return R({ok:true,riders:[{member_id:'777',name:'Ana Souza',device:'13'}].concat(added?[{member_id:'900',name:'Caio Lima',device:'12'}]:[])});
    if(a==='suggested')return R({ok:true,students:[{member_id:'777',name:'Ana Souza'},{member_id:'900',name:'Caio Lima'}]});
    if(a==='lookup'){if(body.cpf==='52998224725')return R({ok:false,error:'CADASTRO_INCOMPLETO'},409);if(body.cpf==='39053344705')return R({ok:false,error:'CADASTRO_INCOMPLETO',missing:['cpf','birth_date']},409);if(body.cpf==='11144477735')return R({ok:true,member:{member_id:'901',name:'Duda Reis',sex:'f',weight:60,height:172}});return R({ok:true,member:{member_id:'900',name:'Caio Lima',sex:'',weight:80,height:''}})}
    if(a==='tv')return R({ok:true,unit:'bike',phase:'running',tv:{unit:'bike',session:{status:'running'},students:[{name:'Ana Souza',bike_number:13,rpm:88}]},tv_age_ms:2000});
    if(a==='devices')return R({ok:true,devices:[{id:1,number:'12',occupied:false},{id:2,number:'13',occupied:true}]});
    if(a==='swap'){window.__swapped=body;return R({ok:true,swapped:true,number:'12'})}
    if(a==='remove'){window.__removed=body;return R({ok:true,removed:true})}
    if(a==='add'){added=true;return R({ok:true,added:true,name:'Caio Lima',number:'12'})}
    return R({ok:false,error:'ROTA'},404)}});
  // Telão de mentira no lugar de bike-pop-live.vercel.app: guarda o que a Central manda.
  await p.route('https://bike-pop-live.vercel.app/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body><script>window.__got=[];addEventListener("message",e=>window.__got.push(e.data))</script></body>'}));
  await p.goto('file://'+path.join(root,'admin-dispositivos-pop-live.html'));
  // Todos os blocos da Central começam recolhidos; o professor/recepção abre o que precisa.
  assert.deepEqual(await p.$$eval('main details.panel',d=>d.filter(x=>x.open).map(x=>x.id)),[]);
  await p.click('#deskPanel>summary');
  // 1. Aula: ao vivo primeiro; a Gym sem aula aberta explica o que fazer.
  await p.waitForSelector('[data-desk-sid="2"]');
  assert.match(await p.textContent('[data-desk-sid="2"]'),/Ao vivo.*18:15.*Bike Pop Power/);
  assert.match(await p.textContent('[data-desk-sid="1"]'),/Em preparação/);
  assert.equal(await p.isVisible('#deskFlow'),false);
  await p.selectOption('#deskUnit','gym');await p.waitForFunction(()=>/Nenhuma aula de Gym Pop aberta/.test(document.getElementById('deskSessions').textContent));
  await p.selectOption('#deskUnit','bike');await p.waitForSelector('[data-desk-sid="2"]');
  await p.click('[data-desk-sid="2"]');
  // Quem já está na aula aparece; a reserva de quem já tem bike some da lista.
  await p.waitForSelector('[data-desk-mid="900"]');
  // Prévia do telão ao lado (embaixo no celular): recebe o estado que o tablet manda ao projetor.
  await p.waitForFunction(()=>/Ao vivo · atualizado há 2 s/.test(document.getElementById('deskTvSt').textContent));
  assert.equal(await p.isVisible('#deskTvWait'),false);
  const fr=p.frames().find(f=>f.url().startsWith('https://bike-pop-live.vercel.app/'));assert.ok(fr,'quadro do telão');
  await fr.waitForFunction(()=>window.__got.length>0);
  const got=await fr.evaluate(()=>window.__got[0]);
  assert.equal(got.type,'BIKE_POP_PREVIEW');assert.equal(got.state.students[0].name,'Ana Souza');
  const bm=await p.locator('.desk-main').boundingBox(),bt=await p.locator('#deskTv').boundingBox();
  if(vp.width>900)assert.ok(bt.x>bm.x+bm.width-1&&Math.abs(bt.y-bm.y)<5,'duas colunas: alunos à esquerda, telão à direita');
  else assert.ok(bt.y>=bm.y+bm.height-1,'celular: telão abaixo');
  assert.ok(bt.width>300);
  const tvBox=await p.locator('#deskTvBox').boundingBox();assert.ok(Math.abs(tvBox.width/tvBox.height-16/9)<0.02,'16:9');
  // Tela cheia: o telão ocupa a tela inteira, mantém 16:9 centralizado, e o botão volta ao normal.
  await p.click('#deskTvFull');
  await p.waitForFunction(()=>document.fullscreenElement?.id==='deskTvBox');
  assert.equal(await p.textContent('#deskTvFull'),'✕ Sair da tela cheia');
  const fsr=await p.locator('#deskTvFrame').boundingBox(),fvp=p.viewportSize();
  assert.ok(Math.abs(fsr.width-Math.min(fvp.width,fvp.height*16/9))<3,'telão preenche a tela');
  assert.ok(Math.abs(fsr.x+fsr.width/2-fvp.width/2)<3&&Math.abs(fsr.y+fsr.height/2-fvp.height/2)<3,'centralizado');
  await p.evaluate(()=>document.exitFullscreen());
  await p.waitForFunction(()=>!document.fullscreenElement&&document.getElementById('deskTvFull').textContent==='⛶ Tela cheia');
  await p.waitForFunction(()=>{const f=document.getElementById('deskTvFrame').getBoundingClientRect(),b=document.getElementById('deskTvBox').getBoundingClientRect();return Math.abs(f.width-b.width)<3&&Math.abs(f.left-b.left)<3},null,{timeout:3000}).catch(async()=>{throw Error('volta ao tamanho da prévia: '+JSON.stringify(await p.evaluate(()=>[document.getElementById('deskTvFrame').getBoundingClientRect(),document.getElementById('deskTvBox').getBoundingClientRect(),document.getElementById('deskTvFrame').style.transform])))});
  assert.match(await p.textContent('#deskRiders'),/Ana Souza\s*Bike 13/);
  assert.equal(await p.locator('[data-desk-mid="777"]').count(),0);
  // CPF de cadastro incompleto: orienta usar o tablet e não guarda o CPF no campo.
  await p.click('[data-desk-tab="cpf"]');await p.fill('#deskCpf','529.982.247-25');await p.click('#deskCpfGo');
  await p.waitForFunction(()=>/Adicione este aluno pelo tablet/.test(document.getElementById('deskMsg').textContent));
  assert.equal(await p.inputValue('#deskCpf'),'');
  // Cadastro EVO sem CPF/nascimento: diz exatamente o que falta.
  await p.fill('#deskCpf','390.533.447-05');await p.click('#deskCpfGo');
  await p.waitForFunction(()=>/Cadastro na EVO sem CPF, data de nascimento\. Peça esses dados ao aluno/.test(document.getElementById('deskMsg').textContent));
  // 2→3→4 pela reserva.
  await p.click('[data-desk-tab="sug"]');await p.click('[data-desk-mid="900"]');
  await p.waitForSelector('#deskStep4:not([hidden]) [data-desk-dev="1"]');
  assert.match(await p.textContent('#deskName'),/Caio Lima/);
  assert.equal(await p.inputValue('#deskWeight'),'80');
  // Sem altura registrada: o campo aparece. (Com altura registrada ele some — verificado abaixo.)
  assert.equal(await p.isVisible('#deskHeight'),true);assert.equal(await p.isVisible('#deskHeightOk'),false);
  assert.equal(await p.isDisabled('[data-desk-dev="2"]'),true,'bike ocupada');
  assert.equal(await p.isDisabled('#deskAdd'),true,'sem bike escolhida');
  await p.click('[data-desk-dev="1"]');
  await p.click('#deskAdd');
  await p.waitForFunction(()=>/Escolha o sexo/.test(document.getElementById('deskMsg').textContent));
  await p.selectOption('#deskSex','m');await p.click('#deskAdd');
  await p.waitForFunction(()=>/✓ Caio Lima entra na bike 12/.test(document.getElementById('deskMsg').textContent));
  assert.match(await p.textContent('#deskRiders'),/Caio Lima\s*Bike 12/);
  assert.equal(await p.isVisible('#deskStep3'),false,'volta para o passo 2');
  const sent=await p.evaluate(()=>window.__seen.find(x=>x[0]==='add')[1]);
  // Painel recolhido = prévia parada (nenhuma consulta).
  if(vp.width>900){await p.click('#deskPanel>summary');const n=await p.evaluate(()=>window.__seen.filter(x=>x[0]==='tv').length);await p.waitForTimeout(3500);
   assert.equal(await p.evaluate(()=>window.__seen.filter(x=>x[0]==='tv').length),n);await p.click('#deskPanel>summary')}
  assert.deepEqual(sent,{member_id:'900',device_id:1,sex:'m',weight:80,height:null});
  // Aluno com altura registrada: não pede de novo, mostra o valor e deixa corrigir.
  await p.click('[data-desk-tab="cpf"]');await p.fill('#deskCpf','11144477735');await p.click('#deskCpfGo');
  await p.waitForFunction(()=>/Duda Reis/.test(document.getElementById('deskName').textContent));
  assert.equal(await p.isVisible('#deskHeight'),false,'altura registrada não é pedida');
  assert.match(await p.textContent('#deskHeightOk'),/Altura já registrada: 172 cm/);
  await p.waitForSelector('[data-desk-dev="1"]');await p.click('[data-desk-dev="1"]');await p.click('#deskAdd');
  await p.waitForFunction(()=>/✓/.test(document.getElementById('deskMsg').textContent));
  assert.equal(await p.evaluate(()=>window.__seen.filter(x=>x[0]==='add').pop()[1].height),null,'não regrava a altura');
  await p.click('[data-desk-tab="cpf"]');await p.fill('#deskCpf','11144477735');await p.click('#deskCpfGo');
  await p.waitForFunction(()=>!document.getElementById('deskHeightOk').hidden);
  await p.click('#deskHeightFix');assert.equal(await p.isVisible('#deskHeight'),true,'corrigir abre o campo');
  await p.click('#deskCancel');
  // Trocar a bike de quem já está na aula.
  await p.click('[data-desk-swap="777"]');await p.waitForSelector('[data-desk-swapdev="1"]');
  assert.equal(await p.isDisabled('[data-desk-swapdev="2"]'),true);
  await p.click('[data-desk-swapdev="1"]');
  await p.waitForFunction(()=>/✓ Ana Souza agora na bike 12/.test(document.getElementById('deskMsg').textContent));
  assert.deepEqual(await p.evaluate(()=>window.__swapped),{member_id:'777',device_id:1});
  // Remover (com confirmação).
  p.once('dialog',d=>{assert.match(d.message(),/Remover Ana Souza da aula\?.*presença na EVO não muda/);d.accept()});
  await p.click('[data-desk-rm="777"]');
  await p.waitForFunction(()=>/Ana Souza saiu da aula/.test(document.getElementById('deskMsg').textContent));
  assert.deepEqual(await p.evaluate(()=>window.__removed),{member_id:'777'});
  // Altura digitada com vírgula (1,69) vai em centímetros.
  await p.click('[data-desk-tab="cpf"]');await p.fill('#deskCpf','11144477735');await p.click('#deskCpfGo');
  await p.waitForSelector('#deskStep4:not([hidden]) [data-desk-dev="1"]');await p.click('#deskHeightFix');
  await p.fill('#deskHeight','1,69');await p.selectOption('#deskSex','m');await p.click('[data-desk-dev="1"]');await p.click('#deskAdd');
  await p.waitForFunction(()=>/✓/.test(document.getElementById('deskMsg').textContent));
  assert.equal(await p.evaluate(()=>window.__seen.filter(x=>x[0]==='add').pop()[1].height),169);
  await p.locator('#deskPanel').screenshot({path:path.join(root,'test-output','pop-live-desk-riders-'+vp.width+'.png')});
  // No celular o bloco cabe na tela.
  const over=await p.evaluate(()=>document.getElementById('deskPanel').scrollWidth>document.getElementById('deskPanel').clientWidth+1);
  assert.equal(over,false,'sem rolagem lateral em '+vp.width);
  fs.mkdirSync(path.join(root,'test-output'),{recursive:true});
  await p.locator('#deskPanel').screenshot({path:path.join(root,'test-output','pop-live-desk-'+vp.width+'.png')});
  assert.deepEqual(errors.filter(e=>!/NAO_AUTORIZADO|Erro na API/.test(e)),[]);
  await p.close();
 }
 await b.close();console.log('PASS: Central Pop Live — adicionar aluno na aula (passo a passo, reservas, CPF, bike livre, celular)');
})().catch(e=>{console.error(e);process.exit(1)});
