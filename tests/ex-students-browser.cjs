// Ex-alunos (tela): filtros, seleção, envio e gráfico de conversão com dados falsos.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const html=fs.readFileSync(path.resolve('admin-ex-alunos.html'),'utf8').replace('<script src="/admin-common.js"></script>','');
 const browser=await chromium.launch(),page=await browser.newPage({viewport:{width:1200,height:1400}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const students=[{id:'1',name:'Ana Teste',contract:'Plano Mensal',end:'2026-11-30',cancelled:false,hasPhone:true,phoneEnd:'1111',lastSent:null,queued:false,visits:42,lastSeen:'2026-11-28'},
  {id:'3',name:'Caio Teste',contract:'Plano Trimestral',end:'2026-09-10',cancelled:true,hasPhone:true,phoneEnd:'3333',lastSent:'2026-12-01T10:00:00Z',queued:false,visits:8,lastSeen:'2026-09-08'},
  {id:'4',name:'Davi Teste',contract:'Pacote 12 Aulas',end:'2025-05-30',cancelled:false,hasPhone:true,phoneEnd:'4444',lastSent:null,queued:false,visits:0,lastSeen:'2025-05-20'},
  {id:'6',name:'Fabi Teste',contract:'Plano Mensal',end:'2026-09-01',cancelled:false,hasPhone:false,phoneEnd:null,lastSent:null,queued:false,visits:15,lastSeen:null}];
 const sends=[];for(let i=0;i<10;i++)sends.push({id:i+1,member:'m'+i,name:'Contato '+i,mode:'text',status:'sent',createdAt:'2026-'+(i<6?'11':'12')+'-0'+(i%9+1)+'T10:00:00Z',sentAt:'2026-'+(i<6?'11':'12')+'-0'+(i%9+1)+'T10:00:00Z',convertedAt:i%3===0?'2026-12-15':null,convertedContract:i%3===0?'Plano Mensal':null});
 await page.route('**/api/admin-auth**',async route=>{const req=route.request();const b=req.postData()?JSON.parse(req.postData()):null;
  if(b?.action==='chatpro-options')return route.fulfill({json:{ok:true,flows:[{id:55,name:'Volta Pop'}]}});
  if(b?.action==='send'){globalThis.lastSend=b;return route.fulfill({json:{ok:true,queued:b.ids.length,skipped:0}})}
  route.fulfill({json:{ok:true,unit:new URL(req.url()).searchParams.get('unit'),today:'2026-12-22',builtAt:Date.now()-120000,attendanceSince:'2026-07-01',students,queue:{queued:0,sending:0},sends}})});
 let sent=null;page.on('request',r=>{if(r.method()==='POST'&&r.postData()?.includes('"send"'))sent=JSON.parse(r.postData())});
 await page.route('http://club.test/admin-ex-alunos.html',r=>r.fulfill({contentType:'text/html',body:html}));await page.goto('http://club.test/admin-ex-alunos.html');
 await page.waitForFunction(()=>document.querySelectorAll('#rows tr').length===4);
 assert.deepEqual(await page.$$eval('#rows tr td:nth-child(4)',t=>t.map(x=>x.textContent)),['30/11/2026','10/09/2026','01/09/2026','30/05/2025'],'vencimento mais recente primeiro');
 await page.selectOption('#fSit','can');assert.equal(await page.locator('#rows tr').count(),1);
 await page.selectOption('#fSit','');await page.selectOption('#fContact','never');assert.equal(await page.locator('#rows tr').count(),3);
 await page.selectOption('#fContact','');await page.fill('#fFrom','2026-09-05');assert.equal(await page.locator('#rows tr').count(),2);
 await page.click('#clearF');await page.selectOption('#fContract','Plano Mensal');assert.equal(await page.locator('#rows tr').count(),2);
 await page.click('#clearF');
 // Presenças e última presença: colunas, filtros digitados e ordenação.
 assert.match(await page.textContent('#visHead'),/desde 07\/2026/);
 assert.deepEqual(await page.$$eval('#rows tr td:nth-child(6)',t=>t.map(x=>x.textContent)),['42','8','15','0']);
 assert.deepEqual(await page.$$eval('#rows tr td:nth-child(7)',t=>t.map(x=>x.textContent)),['28/11/2026','08/09/2026','—','20/05/2025']);
 await page.fill('#fVisMin','10');assert.equal(await page.locator('#rows tr').count(),2);
 await page.fill('#fVisMax','20');assert.equal(await page.locator('#rows tr').count(),1);
 await page.click('#clearF');await page.fill('#fSeenTo','2026-10-01');assert.equal(await page.locator('#rows tr').count(),2,'sem presença fica fora do filtro de data');
 await page.click('#clearF');await page.selectOption('#fSort','vis-desc');
 assert.deepEqual(await page.$$eval('#rows tr td:nth-child(6)',t=>t.map(x=>x.textContent)),['42','15','8','0']);
 await page.click('#visHead');assert.equal(await page.inputValue('#fSort'),'vis-asc');
 await page.click('#clearF');
 // Conversão: período "Tudo", janela 30 dias.
 await page.click('#perSeg [data-p="0"]');
 assert.equal(await page.textContent('#tSent'),'10');
 const conv=await page.textContent('#tConv');assert.ok(Number(conv)>=1);
 assert.equal(await page.locator('#bars .mon').count(),2);
 // Selecionar todos com celular (3) e enviar texto + fluxo.
 await page.check('#selAll');assert.equal(await page.textContent('#barN'),'3');
 assert.equal(await page.locator('#rows input[data-id="6"]').isDisabled(),true);
 await page.screenshot({path:'/tmp/claude-0/s/469968455074/scratchpad/ex-list.png',fullPage:false});
 await page.click('#openPanel');
 // Tipo de mensagem muda os passos na tela.
 assert.deepEqual([await page.isVisible('#stText'),await page.isVisible('#stFlow')],[true,false],'só texto: sem passo do fluxo');
 assert.deepEqual([await page.textContent('#spamN'),await page.textContent('#confN')],['3','4']);
 await page.click('#modeSeg [data-m="flow"]');
 assert.deepEqual([await page.isVisible('#stText'),await page.isVisible('#stFlow')],[false,true],'só fluxo: sem passo do texto');
 assert.equal(await page.textContent('#flowN'),'2');
 await page.click('#modeSeg [data-m="both"]');
 assert.deepEqual([await page.isVisible('#stText'),await page.isVisible('#stFlow')],[true,true],'texto + fluxo: os dois');
 assert.deepEqual([await page.textContent('#flowN'),await page.textContent('#spamN'),await page.textContent('#confN')],['3','4','5']);
 assert.equal(await page.isDisabled('#sendBtn'),true);
 await page.fill('#msgText','Oi {nome}! Sentimos sua falta.');await page.click('#loadFlows');await page.waitForFunction(()=>document.querySelectorAll('#flowSel option').length===2);
 await page.selectOption('#flowSel','55');await page.check('#confirmChk');
 assert.equal(await page.isDisabled('#sendBtn'),false);
 await page.screenshot({path:'/tmp/claude-0/s/469968455074/scratchpad/ex-send.png',fullPage:true});
 page.once('dialog',d=>d.accept());await page.click('#sendBtn');
 await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('na fila'));
 assert.deepEqual([sent.mode,sent.ids.sort(),sent.flowId,sent.flowName,sent.confirm,sent.days],['both',['1','3','4'],55,'Volta Pop',true,7]);
 // Unidade atual do admin = Gym: a página abre na lista do Gym e trocar aqui troca a unidade atual também.
 const p2=await browser.newPage();const units=[];
 await p2.addInitScript(()=>{sessionStorage.setItem('cpAdminScope','gym');window.cpAdminScope={get:()=>sessionStorage.getItem('cpAdminScope'),set:s=>{sessionStorage.setItem('cpAdminScope',s);window.dispatchEvent(new CustomEvent('cp:scopechange',{detail:{scope:s}}))}}});
 await p2.route('http://club.test/admin-ex-alunos.html',r=>r.fulfill({contentType:'text/html',body:html}));
 await p2.route('**/api/admin-auth**',route=>{const u=new URL(route.request().url()).searchParams.get('unit');units.push(u);route.fulfill({json:{ok:true,unit:u,today:'2026-12-22',builtAt:Date.now(),students:u==='gym'?[students[0]]:students,queue:{queued:0,sending:0},sends:[]}})});
 await p2.goto('http://club.test/admin-ex-alunos.html');await p2.waitForFunction(()=>document.querySelectorAll('#rows tr input').length===1);
 assert.equal(units[0],'gym');assert.equal(await p2.textContent('#unitName'),'Gym Pop');
 assert.equal(await p2.getAttribute('#unitSeg [data-u="gym"]','aria-pressed'),'true');
 await p2.click('#unitSeg [data-u="bike"]');await p2.waitForFunction(()=>document.querySelectorAll('#rows tr input').length===4);
 assert.equal(units.at(-1),'bike');assert.equal(await p2.evaluate(()=>sessionStorage.getItem('cpAdminScope')),'bike','unidade atual acompanha');
 assert.equal(await p2.textContent('#unitName'),'Bike Pop');
 assert.deepEqual(errors,[]);await browser.close();console.log('PASS ex-students-browser');
})().catch(e=>{console.error(e);process.exit(1)});
