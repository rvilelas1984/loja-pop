// Testes do servidor do POP PARTY (sala, chave, entrada, reconexão, remover, partida com 34 jogadores).
// Roda com: node --test party.test.mjs (no bike-pop-race: party/server; no loja-pop: games/pop-party)
import test from 'node:test';import assert from 'node:assert/strict';
import {Party} from './worker.mjs';
class Sock{constructor(){this.l={};this.got=[]}addEventListener(t,f){(this.l[t]||=[]).push(f)}send(s){this.got.push(JSON.parse(s))}close(){this.closed=true;this.emit('close')}
 emit(t,d){for(const f of this.l[t]||[])f({data:d})}msg(o){this.emit('message',JSON.stringify(o))}last(type){return this.got.filter(m=>m.type===type).at(-1)}}
const KEY='Abcdefghjk23456789xy';
const sala=(fast=1)=>{const r=new Party(null,{PARTY_FAST:fast});const tv=new Sock();r.attach(tv,{role:'tv',key:KEY});return [r,tv]};
const until=async(f,ms=15000)=>{const t0=Date.now();while(!f()){if(Date.now()-t0>ms)throw new Error('tempo esgotado');await new Promise(r=>setTimeout(r,5))}};

test('só o telão abre a sala; chave diferente é recusada; aluno sem sala é recusado',()=>{
 const vazio=new Party(null,{});const a=new Sock();vazio.attach(a,{role:'player',pid:'abcdefgh12'});assert.equal(a.last('err').code,'sem-sala');
 const [r]=sala();const outro=new Sock();r.attach(outro,{role:'tv',key:'Outrachavexxxxxxxxxx'});assert.equal(outro.last('err').code,'ocupada');
 const prof=new Sock();r.attach(prof,{role:'prof',key:KEY});assert.equal(prof.last('you').role,'prof')});

test('aluno entra, escolhe personagem, reconecta como o mesmo jogador e não manda comandos',()=>{
 const [r,tv]=sala();const a=new Sock();r.attach(a,{role:'player',pid:'aluno00001'});
 a.msg({type:'join',name:' Ana <b> ',char:'nina',cor:'#ff8a3d',acc:'coroa'});a.msg({type:'ready',v:true});
 let p=tv.last('state').players[0];assert.equal(p.name,'Ana b');assert.equal(p.char,'nina');assert.equal(p.ready,true);
 a.msg({type:'cmd',do:'bot+'});assert.equal(tv.last('state').players.length,1,'aluno não pode adicionar virtual');
 a.close();assert.equal(tv.last('state').players[0].on,false);
 const a2=new Sock();r.attach(a2,{role:'player',pid:'aluno00001'});assert.equal(tv.last('state').players.length,1);assert.equal(tv.last('state').players[0].on,true)});

test('professor remove aluno e ele não volta',()=>{
 const [r,tv]=sala();const a=new Sock();r.attach(a,{role:'player',pid:'aluno00002'});a.msg({type:'join',name:'Leo'});
 tv.msg({type:'cmd',do:'kick',id:'aluno00002'});assert.equal(tv.last('state').players.length,0);assert.ok(a.got.some(m=>m.type==='kicked'));
 const b=new Sock();r.attach(b,{role:'player',pid:'aluno00002'});assert.equal(b.last('err').code,'removido')});

test('precisa de 2 prontos para começar',()=>{const [r,tv]=sala();tv.msg({type:'cmd',do:'bot+'});tv.msg({type:'cmd',do:'start'});assert.equal(tv.last('state').phase,'lobby');assert.ok(tv.last('err'))});

test('partida com 34 jogadores (2 alunos + 32 virtuais) termina com ranking e moedas',async()=>{
 const [r,tv]=sala(400);const al=[];for(const pid of ['aluno00003','aluno00004']){const s=new Sock();r.attach(s,{role:'player',pid});s.msg({type:'join',name:pid});s.msg({type:'ready',v:true});al.push(s)}
 tv.msg({type:'cmd',do:'bot+',n:40});assert.equal(tv.last('state').players.length,34,'limite de 34');
 tv.msg({type:'cmd',do:'start'});assert.equal(tv.last('state').phase,'intro');
 let miras=0,maior=0;const t0=Date.now();
 while(tv.last('state').phase!=='end'&&Date.now()-t0<20000){const st=tv.last('state');
  if(st.phase==='aim')for(const [i,s] of al.entries()){const me=st.players.find(p=>p.id===s.last('you').id);if(me.alive&&!me.aimed){s.msg({type:'aim',angle:i?1:-2,power:.8});miras++}}
  await new Promise(r=>setTimeout(r,2))}
 for(const m of tv.got)if(m.type==='play')maior=Math.max(maior,JSON.stringify(m).length);
 const st=tv.last('state');assert.equal(st.phase,'end');assert.equal(st.result.length,34);assert.deepEqual(st.result.map(x=>x.pos),[...Array(34)].map((_,i)=>i+1));
 assert.equal(st.result[0].prize,10);assert.ok(miras>=2,'alunos miraram');assert.ok(maior<400000,'lance cabe numa mensagem: '+maior);
 assert.equal(al[0].last('play')?.frames,undefined,'celular não recebe a animação inteira');
 tv.msg({type:'cmd',do:'lobby'});assert.equal(tv.last('state').phase,'lobby')});

test('pausar congela o tempo e continuar retoma',async()=>{const [r,tv]=sala(20);tv.msg({type:'cmd',do:'bot+',n:3});tv.msg({type:'cmd',do:'start'});
 tv.msg({type:'cmd',do:'pause'});assert.equal(tv.last('state').paused,true);await new Promise(r=>setTimeout(r,600));assert.equal(tv.last('state').phase,'intro');
 tv.msg({type:'cmd',do:'resume'});await until(()=>tv.last('state').phase!=='intro');tv.msg({type:'cmd',do:'lobby'})});

test('modo celular: um celular cria a sala, manda os comandos e todos recebem o lance; até 12 jogadores',async()=>{
 const r=new Party(null,{PARTY_FAST:400});const host=new Sock();r.attach(host,{role:'player',pid:'anfitriao1',host:'1',key:KEY});
 assert.equal(host.last('you').admin,true);assert.equal(host.last('state').mode,'celular');
 const ami=new Sock();r.attach(ami,{role:'player',pid:'amigo00001'});assert.equal(ami.last('you').admin,false);
 for(const s of [host,ami]){s.msg({type:'join',name:'X'});s.msg({type:'ready',v:true})}
 ami.msg({type:'cmd',do:'bot+'});assert.equal(host.last('state').players.length,2,'amigo não manda comandos');
 host.msg({type:'cmd',do:'bot+',n:20});assert.equal(host.last('state').players.length,12,'limite de 12 no modo celular');
 const intruso=new Sock();r.attach(intruso,{role:'player',pid:'intruso001',host:'1',key:'Outrachavexxxxxxxxxx'});assert.equal(intruso.last('err').code,'ocupada');
 host.msg({type:'cmd',do:'start'});const t0=Date.now();
 while(host.last('state').phase!=='end'&&Date.now()-t0<15000)await new Promise(r=>setTimeout(r,2));
 assert.equal(host.last('state').phase,'end');assert.ok(Array.isArray(ami.last('play')?.frames),'amigo recebe a animação do lance')});

test('modo celular sem internet: a sala roda dentro do celular sem guardar nada',()=>{const r=new Party(null,{});const s=new Sock();r.attach(s,{role:'player',pid:'local00001',host:'1',key:KEY});
 s.msg({type:'join',name:'Eu'});s.msg({type:'ready',v:true});s.msg({type:'cmd',do:'bot+',n:3});s.msg({type:'cmd',do:'start'});assert.equal(s.last('state').phase,'intro');r.stop()});

test('segredo da mira: ninguém recebe direção ou força dos outros antes de todos lançarem',async()=>{
 const r=new Party(null,{PARTY_FAST:50});const a=new Sock(),b=new Sock();r.attach(a,{role:'player',pid:'jogadora01',host:'1',key:KEY});
 await until(()=>a.last('you'));r.attach(b,{role:'player',pid:'jogadorb01'});await until(()=>b.last('you'));
 for(const s of [a,b]){s.msg({type:'join',name:'X'});s.msg({type:'ready',v:true})}
 a.msg({type:'cmd',do:'start'});await until(()=>b.last('state')?.phase==='aim');
 const idA=a.last('you').id;b.got.length=0;a.msg({type:'aim',angle:1.234,power:.777});
 const visto=JSON.stringify(b.got)+JSON.stringify(r.stateMsg());
 assert.ok(!visto.includes('1.23')&&!visto.includes('0.78')&&!visto.includes('.777'),'mira vazou');
 assert.ok(r.stateMsg().players.find(p=>p.id===idA).aimed,'só mostra que já mirou');
 b.msg({type:'aim',angle:0,power:.5});await until(()=>b.last('play'));assert.equal(b.last('play').aims[idA].angle,1.23,'revela tudo junto no lance');r.stop()});
