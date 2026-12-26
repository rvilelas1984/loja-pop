import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {winnerCard,cleanTitles,winnerText,resetWinnerTableForTests} from '../lib/pop-live-winners.mjs';
const sql=new DatabaseSync(':memory:');
const DB={prepare(q){let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){const r=sql.prepare(q).run(...p);return {meta:{changes:r.changes}}}}}};
resetWinnerTableForTests();
const png='data:image/png;base64,'+Buffer.from([0x89,0x50,0x4e,0x47,1,2,3]).toString('base64');
const s={id:7,unit:'bike',status:'closed',class_name:'Bike Pop Power',starts_at:'2026-12-14 18:15:00',results_json:JSON.stringify({people:[{member_id:'101',name:'Daniela Santos'},{member_id:'102'},{member_id:'103'},{member_id:'104'},{member_id:'105'},{member_id:'106'},{member_id:'107'},{member_id:'108'},{member_id:'109'},{member_id:'110'}]})};
let sent=[],phones={'101':'11999990000','102':'','103':'11988887777'},fail=false;
const deps={token:()=>'a'.repeat(32),phone:async id=>phones[id]??'11977776666',putImage:async(k)=>sent.push(['put',k]),imageUrl:k=>'https://x/'+k,
 sendImage:async(ph,url,nm)=>{if(fail)throw Error('chatpro');sent.push(['img',ph,url,nm])},sendText:async(ph,t)=>sent.push(['txt',ph,t])};
const body=(id,titles=[{key:'rpm',value:'94 RPM'}])=>({member_id:id,name:'Daniela Santos',titles,image:png});
const err=async(p,code)=>{await assert.rejects(p,e=>e.message===code)};
// Validation
assert.equal(cleanTitles([{key:'rpm',value:'94 RPM'},{key:'rpm',value:'1'}]),null,'one title per ranking');
assert.equal(cleanTitles([{key:'xx',value:'1'}]),null);
await err(winnerCard(DB,{...s,unit:'outra'},body('101'),deps),'UNIDADE_INVALIDA');
await err(winnerCard(DB,{...s,id:8,unit:'gym'},body('101'),deps),'TITULOS_INVALIDOS');
await err(winnerCard(DB,{...s,status:'running'},body('101'),deps),'AULA_NAO_ENCERRADA');
await err(winnerCard(DB,s,body('999'),deps),'ALUNO_FORA_DA_AULA');
await err(winnerCard(DB,s,{...body('101'),image:'data:image/png;base64,AAAA'},deps),'IMAGEM_INVALIDA');
// Sends image + text once; a second tap does not send again.
let r=await winnerCard(DB,s,body('101',[{key:'kcal',value:'612 kcal'},{key:'rpm',value:'96 RPM'},{key:'sprint',value:'11:40 min'}]),deps);
assert.equal(r.sent,true);assert.equal(r.phone,'(11) •••••-0000');
assert.deepEqual(sent.map(x=>x[0]),['put','img','txt']);assert.match(sent[0][1],/^pop-live-win\/a{32}\.png$/);
assert.equal(sent[2][2],'🏆 Parabéns, Daniela! Você conquistou o 1º lugar em 3 rankings: Calorias (612 kcal), Cadência (96 RPM) e Sprint (11:40 min) na aula Bike Pop Power das 18h15. Que pedal! 💜🚴');
r=await winnerCard(DB,s,body('101'),deps);assert.equal(r.already,true);assert.equal(sent.length,3);
// No phone: recorded, nothing sent.
r=await winnerCard(DB,s,body('102'),deps);assert.deepEqual([r.sent,r.status],[false,'no_phone']);assert.equal(sent.length,3);
// Failure may be retried.
fail=true;r=await winnerCard(DB,s,body('103'),deps);assert.equal(r.status,'failed');
fail=false;r=await winnerCard(DB,s,body('103'),deps);assert.equal(r.sent,true);
// Bike: at most 8 students per class (the 1st woman and the 1st man of each ranking).
for(const id of ['104','105','106','107','108'])assert.equal((await winnerCard(DB,s,body(id),deps)).sent,true);
await err(winnerCard(DB,s,body('109'),deps),'LIMITE_DE_VENCEDORES');
assert.equal(winnerText('Renato Silva',[{key:'km',value:'21,4 km'}],s),'🏆 Parabéns, Renato! Você conquistou o 1º lugar em Distância (21,4 km) na aula Bike Pop Power das 18h15. Que pedal! 💜🚴');
// Gym: the calorie champion (the Gym podium); the phone lookup knows the unit.
{let asked;const g={...s,id:9,unit:'gym',class_name:'Burn Pop'};sent=[];
 const r2=await winnerCard(DB,g,body('101',[{key:'kcal',value:'512 kcal'}]),{...deps,phone:async(id,unit)=>{asked=unit;return '11999990000'}});
 assert.equal(r2.sent,true);assert.equal(asked,'gym');
 assert.equal(sent[2][2],'🏆 Parabéns, Daniela! Você conquistou o 1º lugar em Calorias (512 kcal) na aula Burn Pop das 18h15. Que treino! 💗🔥');}
{const g={...s,id:11,unit:'gym',class_name:'Burn Pop'};sent=[];
 assert.equal((await winnerCard(DB,g,body('101',[{key:'kcal_f',value:'540 kcal'}]),deps)).sent,true);
 assert.equal(sent[2][2],'🏆 Parabéns, Daniela! Você conquistou o 1º lugar no Ranking Feminino (540 kcal) na aula Burn Pop das 18h15. Que treino! 💗🔥');
 assert.equal((await winnerCard(DB,g,body('103',[{key:'kcal_m',value:'720 kcal'}]),deps)).sent,true);
 await err(winnerCard(DB,g,body('104',[{key:'kcal_f',value:'1'},{key:'kcal_m',value:'2'}]),deps),'TITULOS_INVALIDOS');
 await err(winnerCard(DB,{...g,unit:'bike',id:12},body('104',[{key:'rpm_f',value:'1'}]),deps),'TITULOS_INVALIDOS');
 // Gym: 5 per class.
 for(const id of ['104','105','106'])assert.equal((await winnerCard(DB,g,body(id,[{key:'kcal',value:'1 kcal'}]),deps)).sent,true);
 await err(winnerCard(DB,g,body('107',[{key:'kcal',value:'1 kcal'}]),deps),'LIMITE_DE_VENCEDORES');}
// Bike with women and men: one ranking per sex for each criterion.
{const b={...s,id:13};sent=[];
 assert.equal((await winnerCard(DB,b,body('101',[{key:'km_f',value:'21,4 km'}]),deps)).sent,true);
 assert.equal(sent[2][2],'🏆 Parabéns, Daniela! Você conquistou o 1º lugar em Distância no Ranking Feminino (21,4 km) na aula Bike Pop Power das 18h15. Que pedal! 💜🚴');
 assert.equal((await winnerCard(DB,b,body('103',[{key:'kcal_m',value:'612 kcal'},{key:'sprint_m',value:'11:40 min'}]),deps)).sent,true);
 assert.equal(sent[5][2],'🏆 Parabéns, Daniela! Você conquistou o 1º lugar em 2 rankings: Calorias Masculino (612 kcal) e Sprint Masculino (11:40 min) na aula Bike Pop Power das 18h15. Que pedal! 💜🚴');
 assert.ok(cleanTitles([{key:'zona_f',value:'3:10 min'}],'bike'));assert.equal(cleanTitles([{key:'km_f',value:'1'}],'gym'),null);}
console.log('PASS pop-live-winners: validation, one send per student and class, no phone, retry after failure, limit per class (Bike 8, Gym 5), Bike rankings by sex');
