// Bike Pop Free com o Popy: RPM no alto da tela e tempo embaixo durante o treino; Popy interativo
// (padrão ligado) abre um incentivo após 20 s fora da cadência e fecha quando o aluno volta para a meta.
const {chromium}=require('playwright');const path=require('path');const assert=require('assert');
const fs=require('fs');
// O script da página fica numa função; o teste ganha um gancho (__t) para ler e mexer no estado dela.
const html=fs.readFileSync(path.join(__dirname,'..','bike-pop-free.html'),'utf8').replace(/\}\)\(\);\n<\/script>\n<\/body>/,'window.__t=c=>eval(c);\n})();\n</script>\n</body>');
assert.ok(html.includes('window.__t'));
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:412,height:880}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.clock.install({time:new Date('2026-12-14T11:00:00-03:00')});
 await p.addInitScript(()=>{sessionStorage.setItem('clubpop_token','t');
  const R=o=>Promise.resolve(new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}}));
  window.fetch=()=>R({ok:true,bikes:[],member:{firstName:'Renato'}});navigator.vibrate=()=>true});
 await p.route('http://clubpop.test/**',r=>r.fulfill({status:200,contentType:'text/html',body:html}));await p.goto('http://clubpop.test/bike-pop-free.html');await p.waitForTimeout(300);
 const T=c=>p.evaluate(c=>window.__t(c),c);
 const start=()=>T("name='Renato';mode='popy';workout=LIB[0];level='avancado';{const now=Date.now();startRide({id:1,bike_number:7,go:true,started_at:new Date(now-60e3).toISOString(),ends_at:new Date(now+44*60e3).toISOString()});clearInterval(timer)}");
 const at=async(r,sec)=>{if(sec)await p.clock.fastForward(sec*1000);await T('rpm='+r+';lastMove=Date.now();paint()')};
 await start();
 // ordem: RPM em cima, tempo embaixo
 const y=async s=>(await p.locator(s).boundingBox()).y;
 assert.ok(await y('#pRpm')<await y('#pTr'),'RPM above the block');assert.ok(await y('#pTr')<await y('#timer'),'time below');
 assert.ok(await y('#timer')<await y('#askEnd'),'end button last');
 const meta=await T('[S.plan[0].lo,S.plan[0].hi]');
 // abaixo da meta: só depois de 20 s seguidos
 await at(meta[0]-15);await at(meta[0]-15,10);assert.ok(!(await p.isVisible('#coach')),'not before 20 s');
 await at(meta[0]-15,11);assert.ok(await p.isVisible('#coach'),'coach after 20 s off');
 assert.match(await p.locator('#coach').innerText(),/Vamos lá, Renato[\s\S]*Dá para melhorar um pouco[\s\S]*Vou te ajudar a voltar à cadência da aula/);
 await p.addStyleTag({content:'*{animation:none!important;transition:none!important}'});await p.screenshot({path:'test-output/popy-incentivo.png'});
 // voltou para a meta: comemora e fecha sozinho
 await at(meta[0]+2,1);assert.match(await p.locator('#coach').innerText(),/Isso, Renato/);
 await at(meta[0]+2,2);assert.ok(!(await p.isVisible('#coach')),'closes back in cadence');
 await p.screenshot({path:'test-output/popy-rpm-em-cima.png'});
 // descanso: não reabre logo em seguida
 await at(meta[0]-15,1);await at(meta[0]-15,25);assert.ok(!(await p.isVisible('#coach')),'rest after closing');
 // desligado: nunca aparece (e a escolha fica salva)
 await at(meta[0]+2,30);await p.click('#pCoachTog');assert.match(await p.locator('#pCoachTog').innerText(),/desligado/);
 await at(meta[0]-15,1);await at(meta[0]-15,40);assert.ok(!(await p.isVisible('#coach')),'off: no popup');
 assert.strictEqual(await p.evaluate(()=>localStorage.getItem('bpf_popy_coach')),'off');
 assert.strictEqual(await p.getAttribute('#coachTog','aria-checked'),'false');
 assert.deepStrictEqual(errors,[]);await b.close();console.log('ok Bike Pop Free: RPM em cima e Popy interativo');
})().catch(e=>{console.error(e);process.exit(1)});
