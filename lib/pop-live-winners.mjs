// Parabéns no WhatsApp ao 1º lugar de cada ranking da aula: Bike (distância, calorias, cadência, sprint, zona;
// com homens e mulheres na aula, a 1ª do feminino e o 1º do masculino de cada ranking: km_f, km_m…)
// e Gym (pódio feminino e masculino por calorias; o geral só para quem não tem sexo no cadastro).
// O tablet desenha a imagem do vencedor e manda uma por aluno; aqui ela vai para o R2 e segue pelo WhatsApp,
// uma única vez por aluno e aula (quem ganhou vários rankings recebe uma imagem só, com todos os títulos).
import {decodeImage,maskPhone} from './pop-free.mjs';

const BASE={km:'Distância',kcal:'Calorias',rpm:'Cadência',sprint:'Sprint',zona:'Zona do professor'};
const SEX={f:'Feminino',m:'Masculino'};
export const WINNER_KEYS={...BASE,kcal_f:'Ranking Feminino',kcal_m:'Ranking Masculino'};
const PHRASE={kcal_f:'no Ranking Feminino',kcal_m:'no Ranking Masculino'};
// Bike: um ranking por sexo de cada critério (no Gym kcal_f/kcal_m são o pódio feminino/masculino de calorias).
const BIKE_SEX=Object.keys(BASE).filter(k=>k!=='rpm').flatMap(k=>[k+'_f',k+'_m']);
const label=(key,unit)=>{const m=unit==='bike'&&/^([a-z]+)_([fm])$/.exec(key);return m?BASE[m[1]]+' '+SEX[m[2]]:WINNER_KEYS[key]};
const phrase=(key,unit)=>{const m=unit==='bike'&&/^([a-z]+)_([fm])$/.exec(key);return m?'em '+BASE[m[1]]+' no Ranking '+SEX[m[2]]:PHRASE[key]||'em '+WINNER_KEYS[key]};
export const MAX_WINNERS=5;
// Bike separada por sexo: até 1ª e 1º de cada ranking (distância, calorias, sprint, zona).
export const MAX_WINNERS_UNIT={bike:8,gym:MAX_WINNERS};
export const UNIT_KEYS={bike:['km','kcal','rpm','sprint','zona',...BIKE_SEX],gym:['kcal','kcal_f','kcal_m']};
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const parse=v=>{try{return JSON.parse(v||'{}')||{}}catch{return {}}};

let ready=false;
export async function ensureWinnerTable(db){
 if(ready)return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS pop_live_winner_whatsapp(session_id INTEGER NOT NULL,member_id TEXT NOT NULL,titles_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved',phone_mask TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,sent_at TEXT,PRIMARY KEY(session_id,member_id))`).run();
 ready=true;
}
export function resetWinnerTableForTests(){ready=false}

// [{key,value}] with known, distinct keys; the value is the text shown on the image ("94 RPM").
export function cleanTitles(raw,unit='bike'){
 const allowed=UNIT_KEYS[unit]||[];
 if(!Array.isArray(raw)||raw.length<1||raw.length>(unit==='gym'?1:5))return null;
 const out=[],seen=new Set();
 for(const t of raw){
  const key=String(t?.key||''),value=typeof t?.value==='string'?t.value.trim():'';
  if(!allowed.includes(key)||seen.has(key)||!value||value.length>30)return null;
  seen.add(key);out.push({key,value});
 }
 return out;
}

const firstName=n=>String(n||'').trim().split(/\s+/)[0]||'';
export function winnerText(name,titles,s){
 const list=titles.map(t=>label(t.key,s.unit)+' ('+t.value+')');
 const what=list.length===1?'o 1º lugar '+phrase(titles[0].key,s.unit)+' ('+titles[0].value+')':'o 1º lugar em '+list.length+' rankings: '+list.slice(0,-1).join(', ')+' e '+list[list.length-1];
 const when=String(s.starts_at||'').slice(11,16);
 return '🏆 Parabéns'+(firstName(name)?', '+firstName(name):'')+'! Você conquistou '+what+' na aula '+(s.class_name||(s.unit==='gym'?'Gym Pop':'Bike Pop'))+(when?' das '+when.replace(':','h'):'')+(s.unit==='gym'?'. Que treino! 💗🔥':'. Que pedal! 💜🚴');
}

// deps: phone(memberId, unit) → 11 digits or "", putImage(key,bytes,type), imageUrl(key), sendImage(phone,url,name), sendText(phone,text,name), token()
export async function winnerCard(db,s,b,deps){
 if(!UNIT_KEYS[s.unit])fail('UNIDADE_INVALIDA',409);
 if(!['finished','closed'].includes(s.status))fail('AULA_NAO_ENCERRADA',409);
 const memberId=String(b.member_id??'');
 if(!/^\d{1,13}$/.test(memberId))fail('ALUNO_INVALIDO');
 const person=(parse(s.results_json).people||[]).find(p=>String(p.member_id)===memberId);
 if(!person)fail('ALUNO_FORA_DA_AULA',409);
 const titles=cleanTitles(b.titles,s.unit);if(!titles)fail('TITULOS_INVALIDOS');
 const img=decodeImage(b.image);if(!img)fail('IMAGEM_INVALIDA');
 const name=typeof b.name==='string'&&b.name.trim()&&b.name.length<=80?b.name.trim():String(person.name||'');
 await ensureWinnerTable(db);
 const prev=await db.prepare('SELECT status FROM pop_live_winner_whatsapp WHERE session_id=? AND member_id=?').bind(s.id,memberId).first();
 if(prev&&prev.status!=='failed')return {sent:prev.status==='sent',status:prev.status,already:true};
 if(!prev){
  const n=await db.prepare('SELECT COUNT(*) n FROM pop_live_winner_whatsapp WHERE session_id=?').bind(s.id).first();
  if(Number(n?.n)>=(MAX_WINNERS_UNIT[s.unit]||MAX_WINNERS))fail('LIMITE_DE_VENCEDORES',429);
 }
 // Claim before sending, so two taps (or two tablets) never send twice; a failed send may be retried.
 const claim=prev?await db.prepare("UPDATE pop_live_winner_whatsapp SET status='reserved',titles_json=?,error=NULL WHERE session_id=? AND member_id=? AND status='failed'").bind(JSON.stringify(titles),s.id,memberId).run()
  :await db.prepare("INSERT OR IGNORE INTO pop_live_winner_whatsapp(session_id,member_id,titles_json) VALUES(?,?,?)").bind(s.id,memberId,JSON.stringify(titles)).run();
 if(!claim.meta?.changes)return {sent:false,status:'reserved',already:true};
 const done=(status,extra={})=>db.prepare('UPDATE pop_live_winner_whatsapp SET status=?,phone_mask=?,error=?,sent_at=CASE WHEN ?=\'sent\' THEN CURRENT_TIMESTAMP ELSE sent_at END WHERE session_id=? AND member_id=?')
  .bind(status,extra.phone||null,extra.error||null,status,s.id,memberId).run();
 const phone=String(await deps.phone(memberId,s.unit)||'');
 if(!/^\d{11}$/.test(phone)){await done('no_phone');return {sent:false,status:'no_phone'};}
 try{
  const key='pop-live-win/'+deps.token()+'.'+img.ext;
  await deps.putImage(key,img.bytes,img.type);
  await deps.sendImage(phone,deps.imageUrl(key),name);
  try{await deps.sendText(phone,winnerText(name,titles,s),name)}catch{}
 }catch(e){await done('failed',{phone:maskPhone(phone),error:String(e?.message||e).slice(0,200)});return {sent:false,status:'failed'};}
 await done('sent',{phone:maskPhone(phone)});
 return {sent:true,status:'sent',phone:maskPhone(phone)};
}
