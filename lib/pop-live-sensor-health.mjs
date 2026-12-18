// Central Pop Live → "Saúde dos sensores das bikes": quais sensores de cadência estão falhando.
// Fonte: o fim de cada aula. O tablet (APK novo) manda por bike os picos de RPM barrados pelo filtro,
// o tempo sem sinal com o aluno na aula e o tempo pedalando (results_json.sensor_health). Aulas antigas
// usam o resultado de cada aluno: RPM acima de 200 (impossível) e aluno sem nenhuma leitura.
// A bateria (menor leitura da aula) vem só das aulas com o app novo; troca de pilha só com bateria fraca.
//
// D1: só quando alguém abre o bloco. 1 consulta nas aulas de Bike do período + 1 consulta pelos
// resultados das aulas antigas (índice por aula). Nada agendado, nada gravado.
export const SPIKES_ALERT=10;     // picos barrados numa aula para contar como problema
export const LOST_ALERT_S=120;    // 2 min sem sinal com o aluno na aula
export const RPM_IMPOSSIBLE=200;  // acima disso não existe em bike indoor
export const BATTERY_LOW=20;     // pilha fraca: só aí a troca de pilha é recomendada

const int=(v,max)=>{const n=Number(v);return Number.isFinite(n)&&n>=0&&n<=max?Math.round(n):null};

// Limpa o que o tablet manda; dado inválido é descartado e nunca impede o fim da aula.
export function cleanSensorHealth(list,durationS){
 if(!Array.isArray(list))return null;
 const out=[],seen=new Set(),lim=Math.max(0,durationS)+120;
 for(const h of list.slice(0,40)){
  const bike=Number(h?.bike);if(!Number.isInteger(bike)||bike<1||bike>34||seen.has(bike))continue;
  const spikes=int(h.spikes,100000),lost=int(h.lost_s,lim),ride=int(h.ride_s,lim),rpm=int(h.rpm_max,300);
  if(spikes===null||lost===null||ride===null)continue;
  const bat=h.battery==null?null:int(h.battery,100);
  seen.add(bike);out.push({bike,spikes,lost_s:lost,ride_s:ride,rpm_max:rpm??0,battery:bat});
 }
 return out.length?out.sort((a,b)=>a.bike-b.bike):null;
}

// Verificar: o problema se repete (3+ aulas e 25%+ delas, ou 2+ aulas e metade delas). Observar: apareceu.
export function bikeStatus(problems,classes){
 if(!problems)return 'ok';
 const r=problems/Math.max(1,classes);
 return (problems>=3&&r>=0.25)||(problems>=2&&r>=0.5)?'verificar':'observar';
}

export function classFlags(c){
 const f=[];
 if(c.spikes!=null){if(c.spikes>=SPIKES_ALERT)f.push('picos')}else if(Number(c.rpm_max)>RPM_IMPOSSIBLE)f.push('picos');
 if(c.lost_s!=null&&c.lost_s>=LOST_ALERT_S&&c.ride_s>0)f.push('sinal');
 if(c.ride_s!=null?(c.ride_s===0&&c.lost_s>=60):c.no_data)f.push('sem_leitura');
 return f;
}

// São Paulo (UTC-3): starts_at é hora local.
const sinceLocal=(days,now)=>new Date(now-3*3600000-days*86400000).toISOString().slice(0,10);

export async function sensorHealthReport(db,days=14,now=Date.now()){
 days=[7,14,30].includes(Number(days))?Number(days):14;
 const sessions=(await db.prepare(`SELECT id,starts_at,json_extract(results_json,'$.sensor_health') sh FROM pop_live_sessions
  WHERE unit='bike' AND status IN ('finished','closed') AND starts_at>=? ORDER BY starts_at DESC LIMIT 400`).bind(sinceLocal(days,now)).all()).results||[];
 const classes=[],old=[],failed=new Set();
 for(const s of sessions){
  let sh=null;try{sh=s.sh?JSON.parse(s.sh):null}catch{}
  if(Array.isArray(sh))for(const h of sh)classes.push({session_id:s.id,at:s.starts_at,bike:Number(h.bike),spikes:Number(h.spikes)||0,lost_s:Number(h.lost_s)||0,ride_s:Number(h.ride_s)||0,rpm_max:Number(h.rpm_max)||0,battery:h.battery==null||!Number.isFinite(Number(h.battery))?null:Number(h.battery)});
  else old.push(s);
 }
 for(let i=0;i<old.length;i+=100){
  const part=old.slice(i,i+100),ids=part.map(s=>Number(s.id)).filter(Number.isSafeInteger);if(!ids.length)continue;
  const at=new Map(part.map(s=>[Number(s.id),s.starts_at]));
  const rows=(await db.prepare(`SELECT session_id,json_extract(metric_quality_json,'$.bike_position') bike,rpm_max,distance_km FROM pop_live_member_performance
   WHERE session_id IN (${ids.join(',')}) AND unit='bike'`).all()).results||[];
  // Aula em que metade ou mais dos alunos ficou sem dado nenhum: falha da aula (tablet), não dos sensores.
  const noData=r=>!(Number(r.rpm_max)>0)&&!(Number(r.distance_km)>0),per=new Map();
  for(const r of rows){const k=Number(r.session_id),c=per.get(k)||{n:0,empty:0};c.n++;if(noData(r))c.empty++;per.set(k,c)}
  for(const [k,c] of per)if(c.n>=3&&c.empty*2>=c.n)failed.add(k);
  for(const r of rows){const bike=Number(r.bike);if(!Number.isInteger(bike)||bike<1||bike>34)continue;
   const sid=Number(r.session_id);if(failed.has(sid)&&noData(r))continue;
   classes.push({session_id:sid,at:at.get(sid),bike,spikes:null,lost_s:null,ride_s:null,rpm_max:r.rpm_max==null?null:Number(r.rpm_max),no_data:noData(r)})}
 }
 const bikes=new Map();
 for(const c of classes){
  const b=bikes.get(c.bike)||{bike:c.bike,classes:0,problems:0,picos:0,sinal:0,sem_leitura:0,spikes:0,lost_s:0,rpm_top:0,detailed:0,battery:null,battery_at:null,events:[]};
  const f=classFlags(c);b.classes++;if(c.spikes!=null){b.detailed++;b.spikes+=c.spikes;b.lost_s+=c.lost_s}
  b.rpm_top=Math.max(b.rpm_top,Number(c.rpm_max)||0);
  // Bateria: a leitura da aula mais recente que tem bateria.
  if(c.battery!=null&&(!b.battery_at||String(c.at)>String(b.battery_at))){b.battery=c.battery;b.battery_at=c.at}
  if(f.length){b.problems++;for(const k of f)b[k]++;b.events.push({at:c.at,flags:f,rpm_max:c.rpm_max,spikes:c.spikes,lost_s:c.lost_s})}
  bikes.set(c.bike,b);
 }
 const order={verificar:0,observar:1,ok:2};
 const list=[...bikes.values()].map(b=>({...b,status:bikeStatus(b.problems,b.classes),events:b.events.sort((x,y)=>String(y.at).localeCompare(String(x.at))).slice(0,5)}))
  .sort((a,b)=>order[a.status]-order[b.status]||b.problems-a.problems||a.bike-b.bike);
 const used=new Set(list.map(b=>b.bike));
 return {ok:true,days,classes:sessions.length,detailed_classes:sessions.length-old.length,bikes:list,unused:Array.from({length:34},(_,i)=>i+1).filter(n=>!used.has(n)),
  failed_classes:failed.size,limits:{battery:BATTERY_LOW,spikes:SPIKES_ALERT,lost_s:LOST_ALERT_S,rpm:RPM_IMPOSSIBLE}};
}
