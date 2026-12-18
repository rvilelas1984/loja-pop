// Saúde dos sensores das bikes (Central Pop Live): o que o tablet manda no fim da aula é limpo e guardado,
// e o relatório aponta as bikes com problema (aulas novas com picos/sem sinal; antigas com RPM > 200 ou sem leitura).
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {cleanSensorHealth,classFlags,bikeStatus,sensorHealthReport} from '../lib/pop-live-sensor-health.mjs';
import {popLiveDesk} from '../lib/pop-live-desk.mjs';

// Limpeza: bike fora de 1–34, repetida ou com números inválidos é descartada; nada impede o fim da aula.
assert.deepEqual(cleanSensorHealth([{bike:2,spikes:14,lost_s:30,ride_s:2000,rpm_max:198},{bike:2,spikes:1,lost_s:0,ride_s:1,rpm_max:1},{bike:40,spikes:0,lost_s:0,ride_s:1},{bike:1,spikes:-1,lost_s:0,ride_s:1},{bike:5,spikes:0,lost_s:99999,ride_s:1},{bike:3,spikes:0.4,lost_s:10.6,ride_s:100,rpm_max:'x'}],2400),
 [{bike:2,spikes:14,lost_s:30,ride_s:2000,rpm_max:198,battery:null},{bike:3,spikes:0,lost_s:11,ride_s:100,rpm_max:0,battery:null}]);
assert.deepEqual(cleanSensorHealth([{bike:4,spikes:0,lost_s:0,ride_s:9,battery:15.4},{bike:6,spikes:0,lost_s:0,ride_s:9,battery:140}],100).map(h=>h.battery),[15,null],'bateria fora de 0–100 vira desconhecida');
assert.equal(cleanSensorHealth('x',100),null);assert.equal(cleanSensorHealth([],100),null);
// Regras por aula.
assert.deepEqual(classFlags({spikes:10,lost_s:0,ride_s:100}),['picos']);
assert.deepEqual(classFlags({spikes:9,lost_s:119,ride_s:100}),[]);
assert.deepEqual(classFlags({spikes:0,lost_s:300,ride_s:100}),['sinal']);
assert.deepEqual(classFlags({spikes:0,lost_s:2000,ride_s:0}),['sem_leitura'],'nunca conectou');
assert.deepEqual(classFlags({spikes:0,lost_s:0,ride_s:0}),[],'conectado e ninguém pedalou: não é o sensor');
assert.deepEqual(classFlags({spikes:null,rpm_max:234,no_data:false}),['picos'],'aula antiga: RPM impossível');
assert.deepEqual(classFlags({spikes:null,rpm_max:200,no_data:false}),[]);
assert.deepEqual(classFlags({spikes:null,rpm_max:null,no_data:true}),['sem_leitura']);

assert.deepEqual([[0,9],[1,1],[2,2],[2,4],[2,5],[3,12],[3,13],[11,20]].map(([p,c])=>bikeStatus(p,c)),['ok','observar','verificar','verificar','observar','verificar','observar','verificar']);
const sql=new DatabaseSync(':memory:');
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return sql.prepare(q).run(...p)}}};
const db={prepare:stmt};
sql.exec(`CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,unit TEXT,status TEXT,starts_at TEXT,results_json TEXT);
CREATE TABLE pop_live_member_performance(id INTEGER PRIMARY KEY,session_id INTEGER,member_id INTEGER,unit TEXT,rpm_max REAL,distance_km REAL,metric_quality_json TEXT,UNIQUE(session_id,member_id));`);
const now=Date.parse('2026-12-18T15:00:00Z');
const ins=sql.prepare('INSERT INTO pop_live_sessions VALUES(?,?,?,?,?)'),perf=sql.prepare('INSERT INTO pop_live_member_performance(session_id,member_id,unit,rpm_max,distance_km,metric_quality_json) VALUES(?,?,?,?,?,?)');
// Aulas antigas (sem sensor_health): bike 2 com RPM impossível em duas aulas, bike 7 em uma, bike 12 sem leitura.
ins.run(950,'bike','closed','2026-12-17T06:15:00','{}');ins.run(954,'bike','closed','2026-12-17T07:15:00','{}');
perf.run(950,1,'bike',203,10,'{"bike_position":2}');perf.run(950,2,'bike',126,8.6,'{"bike_position":1}');
perf.run(954,3,'bike',234,12.7,'{"bike_position":2}');perf.run(954,4,'bike',230,12.5,'{"bike_position":7}');perf.run(954,5,'bike',null,null,'{"bike_position":12,"source":"session_close_fallback_v1"}');
// Aula nova: sensor_health manda; os resultados dos alunos dessa aula não são relidos.
ins.run(990,'bike','closed','2026-12-18T07:15:00',JSON.stringify({sensor_health:[{bike:1,spikes:0,lost_s:0,ride_s:2000,rpm_max:150},{bike:7,spikes:3,lost_s:300,ride_s:1800,rpm_max:160,battery:85},{bike:20,spikes:25,lost_s:0,ride_s:2100,rpm_max:198,battery:12}]}));
perf.run(990,6,'bike',250,10,'{"bike_position":1}');
// Aula em que quase ninguém tem dado: falha da aula, não dos sensores (não marca as bikes).
ins.run(909,'bike','closed','2026-12-16T18:15:00','{}');for(let i=0;i<4;i++)perf.run(909,20+i,'bike',null,null,JSON.stringify({bike_position:13+i}));perf.run(909,30,'bike',150,10,'{"bike_position":17}');
// Fora do período, Gym, ou aula ainda aberta: não entram.
ins.run(800,'bike','closed','2026-11-01T07:15:00','{}');perf.run(800,7,'bike',260,1,'{"bike_position":3}');
ins.run(801,'gym','closed','2026-12-17T07:15:00','{}');ins.run(802,'bike','running','2026-12-18T11:15:00','{}');
const r=await sensorHealthReport(db,14,now);
assert.equal(r.classes,4);assert.equal(r.failed_classes,1);assert.equal(r.bikes.some(x=>x.bike>=13&&x.bike<=16),false);assert.equal(r.bikes.find(x=>x.bike===17).status,'ok');assert.equal(r.detailed_classes,1);
const b=n=>r.bikes.find(x=>x.bike===n);
assert.deepEqual(r.bikes.map(x=>[x.bike,x.status]),[[2,'verificar'],[7,'verificar'],[12,'observar'],[20,'observar'],[1,'ok'],[17,'ok']]);
assert.deepEqual([b(2).problems,b(2).classes,b(2).picos,b(2).rpm_top],[2,2,2,234]);
assert.deepEqual([b(7).picos,b(7).sinal,b(7).spikes,b(7).lost_s,b(7).detailed],[1,1,3,300,1]);
assert.deepEqual(b(12).events.map(x=>x.flags),[['sem_leitura']]);
assert.deepEqual([b(7).battery,b(7).battery_at,b(20).battery,b(2).battery],[85,'2026-12-18T07:15:00',12,null],'bateria só das aulas com o app novo');
assert.equal(r.limits.battery,20);
assert.equal(b(1).rpm_top,150,'aula nova usa o RPM aceito pelo filtro, não o resultado antigo');
assert.equal(b(2).events[0].at,'2026-12-17T07:15:00','mais recente primeiro');
assert.ok(r.unused.includes(30)&&!r.unused.includes(2));
assert.equal((await sensorHealthReport(db,7,now)).days,7);assert.equal((await sensorHealthReport(db,99,now)).days,14);

// Rota da Central: mesmas permissões do bloco "Alunos na aula"; recepção só do Gym não vê.
const PEOPLE={'clubpop_admin=adm':{ok:true,role:'admin'},'clubpop_admin=recgym':{ok:true,role:'reception',permissions:['/admin-dispositivos-pop-live.html'],units:['gym']},'clubpop_teacher=prof2':{ok:true,role:'teacher',permissions:['/x.html']}};
const fetcher=async(u,o)=>{const d=PEOPLE[o.headers.Cookie];return new Response(JSON.stringify(d||{ok:false}),{status:d?200:401})};
const json=(x,s=200)=>new Response(JSON.stringify(x),{status:s,headers:{'content-type':'application/json'}});
const call=async(cookie,q,method='GET')=>{const url=new URL('https://api.test/admin/pop-live-desk?'+q);const res=await popLiveDesk(new Request(url,{method,headers:{'x-clubpop-admin-cookie':cookie},body:method==='POST'?'{}':undefined}),{DB:db},url,json,{fetcher});return {status:res.status,...await res.json()}};
const ok=await call('clubpop_admin=adm','action=sensors&days=30');assert.equal(ok.ok,true);assert.ok(ok.bikes.length>=5);
assert.equal((await call('clubpop_admin=recgym','action=sensors')).error,'SEM_PERMISSAO_UNIDADE');
assert.equal((await call('clubpop_teacher=prof2','action=sensors')).error,'NAO_AUTORIZADO');
assert.equal((await call('clubpop_admin=adm','action=sensors','POST')).error,'METODO_INVALIDO');
console.log('PASS: saúde dos sensores das bikes — limpeza, regras por aula, relatório por bike, permissões');
