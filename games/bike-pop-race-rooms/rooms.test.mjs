import test from 'node:test';import assert from 'node:assert/strict';
// WebSocketPair de mentira (o do Cloudflare não existe no Node)
class Sock{constructor(){this.l={};this.out=[];this.peer=null}accept(){}addEventListener(t,f){(this.l[t]||=[]).push(f)}send(s){this.peer.out.push(JSON.parse(s))}emit(t,d){for(const f of this.l[t]||[])f({data:d})}}
globalThis.WebSocketPair=class{constructor(){const a=new Sock(),b=new Sock();a.peer=b;b.peer=a;this[0]=a;this[1]=b}};
const OrigResp=globalThis.Response;globalThis.Response=class extends OrigResp{constructor(b,o={}){const s=o.status===101?200:o.status;super(b,{...o,status:s});this.webSocket=o.webSocket;this.realStatus=o.status}};
const {Room,default:worker,cleanCfg,cleanName,CODE_RE}=await import('./worker.mjs');
const req=()=>new Request('https://x/room/ABCD',{headers:{upgrade:'websocket'}});
async function join(room,name){const r=await room.fetch(req());const c=r.webSocket;const srv=c.peer;const say=o=>srv.emit('message',JSON.stringify(o));say({type:'hello',name,sex:'f',cfg:{mode:'time',dur:60,bots:3}});return {c,srv,say,last:t=>[...c.out].reverse().find(m=>m.type===t)}}
test('sala: dono, configuração, largada sincronizada, posições e saída',async()=>{
 const room=new Room({});const a=await join(room,'Renato <b>');const b=await join(room,'Amigo');
 const lb=b.last('lobby');assert.equal(lb.players.length,2);assert.equal(lb.host,a.last('lobby').you);assert.equal(lb.players[0].name,'Renato b');assert.deepEqual(lb.cfg,{mode:'time',goal:500,dur:60,bots:3});
 b.say({type:'start'});assert.equal(b.last('start'),undefined,'só o dono larga');
 b.say({type:'cfg',cfg:{mode:'distance',goal:1000}});assert.equal(a.last('lobby').cfg.mode,'time','só o dono configura');
 a.say({type:'cfg',cfg:{mode:'distance',goal:1000,bots:0}});assert.deepEqual(b.last('lobby').cfg,{mode:'distance',goal:1000,dur:30,bots:0});
 a.say({type:'start'});const s1=a.last('start'),s2=b.last('start');assert.ok(s1&&s2&&s1.at===s2.at&&s1.seed===s2.seed);assert.ok(s1.at>Date.now()+3000);
 a.say({type:'st',d:120.5,kmh:41,fin:null});const st=b.last('st');assert.equal(st.d,120.5);assert.equal(st.id,lb.you===st.id?st.id:a.last('lobby').you);
 assert.equal(a.c.out.filter(m=>m.type==='st').length,0,'não recebe a própria posição');
 a.say({type:'st',d:'x',kmh:1});assert.equal(b.c.out.filter(m=>m.type==='st').length,1,'ignora lixo');
 a.say({type:'ping',t:5});assert.equal(a.last('pong').t,5);
 a.srv.emit('close');assert.equal(b.last('left').id,a.last('lobby').you);assert.equal(b.last('lobby').host,b.last('lobby').you,'amigo vira dono');
});
test('sala cheia, largada sozinho e entradas inválidas',async()=>{
 const room=new Room({});const a=await join(room,'A');a.say({type:'start'});assert.match(a.last('err').msg,/amigo/);
 for(let i=0;i<7;i++)await join(room,'P'+i);assert.equal(room.list().length,8,'8 na sala');const r=await room.fetch(req());assert.equal(r.status,409);
 assert.equal(cleanName(''),'Ciclista');assert.equal(cleanName('x'.repeat(40)).length,18);assert.deepEqual(cleanCfg({mode:'?',goal:7,bots:99}),{mode:'distance',goal:500,dur:30,bots:0});
 assert.ok(CODE_RE.test('K7PX'));assert.ok(!CODE_RE.test('K0PX'));
 const env={ROOMS:{idFromName:n=>n,get:()=>({fetch:()=>new Response('ok')})}};
 assert.equal((await worker.fetch(new Request('https://x/room/ab1'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://x/room/AB1O'),env)).status,400);
 assert.equal((await worker.fetch(new Request('https://x/room/AB2C'),env)).status,426);
 assert.equal((await (await worker.fetch(new Request('https://x/health'),env)).json()).ok,true);
});
test('Bike de Força: modo forca é 1 contra 1, sem bots, e repassa força e posição do cabo',async()=>{
 assert.deepEqual(cleanCfg({mode:'forca',bots:7}),{mode:'forca',goal:500,dur:60,bots:0});
 const room=new Room({});const a=await join(room,'Dono');a.say({type:'cfg',cfg:{mode:'forca'}});const b=await join(room,'Amigo');
 assert.equal(b.last('lobby').cfg.mode,'forca');
 const c=await join(room,'Terceiro');a.say({type:'start'});assert.match(a.last('err').msg,/1 contra 1/);assert.equal(b.last('start'),undefined);
 c.srv.emit('close');a.say({type:'start'});assert.equal(b.last('start').cfg.mode,'forca');
 a.say({type:'st',d:1.25,kmh:8.5,fin:null});assert.equal(b.last('st').d,1.25);b.say({type:'st',d:0,kmh:6.2,fin:null});assert.equal(a.last('st').kmh,6.2);
});
