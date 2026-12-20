// Admin da Agenda sob Demanda: só as próximas aulas no topo; passadas e canceladas num bloco recolhido no fim.
const {chromium}=require('playwright'),path=require('path'),assert=require('assert/strict');
const day=n=>new Date(Date.now()+n*86400000-3*3600000).toISOString().slice(0,10);
const C=(id,name,date,time,status,extra={})=>({id,unit:'bike',name,teacher:'Will',date,time,end:'',duration:45,goal:1,capacity:34,interested:1,deadlineAt:Date.now()+3600e3,status,started:false,deadlinePassed:false,stats:[],...extra});
const classes=[C(1,'Antiga Confirmada',day(-9),'18:30','confirmed',{started:true}),C(2,'Futura Aberta',day(6),'08:45','open',{interested:0,goal:20}),C(3,'Antiga Cancelada',day(-9),'15:30','cancelled'),C(4,'Futura Cancelada',day(3),'10:00','cancelled'),C(5,'Amanhã Confirmada',day(1),'07:00','confirmed')];
const posts=[];
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:420,height:900}});
 await p.route('**/*',r=>{const u=r.request().url();
  if(u.startsWith('http://x/admin-agenda-sob-demanda.html'))return r.fulfill({path:path.resolve(__dirname,'../admin-agenda-sob-demanda.html'),contentType:'text/html'});
  if(u.includes('route=demand')&&r.request().method()==='POST'){posts.push(JSON.parse(r.request().postData()));return r.fulfill({json:{ok:true,changed:['name']}})}
  if(u.includes('teachers=1'))return r.fulfill({json:{ok:true,teachers:{bike:['Will','Douglas','Robinho']}}});
  if(u.includes('route=demand'))return r.fulfill({json:{ok:true,classes,fees:[],settings:{},units:['bike','gym']}});
  if(u.includes('/api/'))return r.fulfill({json:{ok:true,role:'admin',units:['bike','gym']}});
  return r.fulfill({body:''})});
 await p.goto('http://x/admin-agenda-sob-demanda.html');
 await p.waitForSelector('#pastBox',{state:'attached',timeout:8000});
 const top=await p.$$eval('#classes > .cls .hd b',x=>x.map(e=>e.textContent));
 assert.deepEqual(top,['Amanhã Confirmada','Futura Aberta'],'só próximas aulas, em ordem');
 assert.equal(await p.$eval('#pastBox',d=>d.open),false,'bloco recolhido');
 assert.match(await p.textContent('#pastBox summary'),/Aulas que já aconteceram e canceladas \(3\)/);
 assert.deepEqual(await p.$$eval('#pastBox .cls .hd b',x=>x.map(e=>e.textContent)),['Futura Cancelada','Antiga Confirmada','Antiga Cancelada']);
 assert.match(await p.textContent('#clsCount'),/2 próximas/);
 await p.click('#pastBox summary');assert.equal(await p.$eval('#pastBox',d=>d.open),true);
 assert.ok(await p.isVisible('#pastBox [data-act="presence"][data-id="1"]'),'presença da aula passada continua acessível');

 // Editar: aula aberta sem interessados libera tudo; confirmada só nome e professor.
 assert.equal(await p.isVisible('#pastBox [data-act="edit"]'),false,'aula passada não tem editar');
 await p.click('#classes > .cls [data-act="edit"][data-id="2"]');
 await p.waitForSelector('#eName2');
 for(const f of ['#eTeacher2','#eGoal2','#eDl2','#eDate2','#eTime2','#eDur2'])assert.ok(await p.isVisible(f),f);
 await p.fill('#eName2','Bike Pop Especial de Natal');await p.selectOption('#eTeacher2','Douglas');await p.fill('#eGoal2','15');
 await p.click('#eSave2');await p.waitForFunction(()=>!document.getElementById('eName2'));
 const sent=posts.find(x=>x.action==='edit');
 assert.equal(sent.class_id,2);assert.equal(sent.name,'Bike Pop Especial de Natal');assert.equal(sent.teacher,'Douglas');assert.equal(sent.goal,15);assert.equal(sent.deadlineAt,undefined,'prazo não mexido não é enviado');assert.ok(sent.date&&sent.time);
 await p.click('#classes > .cls [data-act="edit"][data-id="5"]');await p.waitForSelector('#eName5');
 assert.equal(await p.$('#eGoal5'),null);assert.equal(await p.$('#eDate5'),null);
 assert.match(await p.textContent('#pp5'),/Aula confirmada: meta e prazo não mudam mais/);
 await b.close();console.log('PASS: Agenda sob Demanda admin — próximas aulas no topo, passadas e canceladas recolhidas no fim');
})().catch(e=>{console.error(e);process.exit(1)});
