// Central Pop Live → "Adicionar aluno na aula": a recepção (ou o professor) inclui quem chegou numa aula
// que o tablet já abriu, sem ir até a sala. Usa as mesmas rotas da aula que o tablet usa (procurar,
// escolher o aluno, sexo/peso, vincular bike ou relógio); o tablet recebe o aluno no próximo
// acompanhamento da lista (até ~10 s) e conecta o sensor sozinho.
//
// Quem pode: administrador; recepção ou professor com a página Central Pop Live liberada.
// D1: lista de aulas abertas = 1 consulta em pop_live_sessions (só aulas em preparação/andamento);
// o resto são as mesmas leituras que o tablet faz para adicionar um aluno. Nada agendado.
import {ensureRemoteTables,tvPreview} from './pop-live-remote.mjs';
import {sensorHealthReport} from './pop-live-sensor-health.mjs';
const PAGE='/admin-dispositivos-pop-live.html';
const ADMIN_AUTH='https://loja-pop-green.vercel.app/api/admin-auth';
const UNITS=new Set(['bike','gym']);

export function deskAllowed(me){
 if(!me||!me.ok)return false;
 if(me.role==='admin')return true;
 if(!['reception','teacher'].includes(me.role))return false;
 return (me.permissions||[]).some(p=>p==='*'||p===PAGE);
}

export async function deskActor(cookie,fetcher=fetch){
 if(!cookie||cookie.length>8000)return null;
 try{
  const r=await fetcher(ADMIN_AUTH+'?route=me&includeTeacher=1',{headers:{Cookie:cookie,Accept:'application/json'},cache:'no-store'});
  const d=await r.json().catch(()=>({}));
  return r.ok&&deskAllowed(d)?{role:d.role,units:Array.isArray(d.units)?d.units:null}:null;
 }catch{return null}
}

const unitOk=(actor,unit)=>actor.role==='admin'||!actor.units||actor.units.includes(unit)||actor.units.includes('club');

// Aulas que o tablet abriu e ainda não terminaram: em andamento, ou em preparação começando entre 2 h atrás
// e as próximas 4 h (horário de São Paulo; starts_at é hora local).
export async function openSessions(db,unit){
 const list=(await db.prepare(`SELECT id,unit,status,class_name,teacher_name,starts_at,started_at FROM pop_live_sessions
  WHERE status IN ('planned','running') AND unit=? AND (status='running'
  OR datetime(starts_at) BETWEEN datetime('now','-3 hours','-2 hours') AND datetime('now','-3 hours','+4 hours'))
  ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,starts_at LIMIT 20`).bind(unit).all()).results||[];
 return list.map(s=>({id:s.id,unit:s.unit,status:s.status,name:s.class_name||'Aula',teacher:s.teacher_name||'',starts_at:s.starts_at}));
}

const fail=(error,status=400)=>({status,ok:false,error});

// Chama a rota da aula do tablet como chamada interna confiável (a pessoa já foi validada acima).
async function op(operation,env,sid,path,method='GET',body){
 const url=new URL('https://club-pop.internal/pop-live/sessions/'+sid+path);
 const req=new Request(url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const r=await operation(req,env,url);
 const d=await r.json().catch(()=>({}));
 if(!r.ok||d.ok===false){const e=new Error(d.error||'FALHA');e.status=r.status||400;throw e}
 return d;
}

export async function popLiveDesk(request,env,url,json,{operation,fetcher=fetch}={}){
 const send=r=>{const {status,...body}=r;return json(body,status||200)};
 const actor=await deskActor(request.headers.get('x-clubpop-admin-cookie')||'',fetcher);
 if(!actor)return send(fail('NAO_AUTORIZADO',403));
 const db=env.DB,action=String(url.searchParams.get('action')||'sessions');
 try{
  if(action==='sessions'){
   if(request.method!=='GET')return send(fail('METODO_INVALIDO',405));
   const unit=String(url.searchParams.get('unit')||'');
   if(!UNITS.has(unit))return send(fail('UNIDADE_INVALIDA'));
   if(!unitOk(actor,unit))return send(fail('SEM_PERMISSAO_UNIDADE',403));
   return send({ok:true,sessions:await openSessions(db,unit)});
  }
  // Saúde dos sensores das bikes: relatório do período (só leitura).
  if(action==='sensors'){
   if(request.method!=='GET')return send(fail('METODO_INVALIDO',405));
   if(!unitOk(actor,'bike'))return send(fail('SEM_PERMISSAO_UNIDADE',403));
   return send(await sensorHealthReport(db,Number(url.searchParams.get('days'))||14));
  }
  const sid=Number(url.searchParams.get('id'));
  if(!Number.isSafeInteger(sid)||sid<=0)return send(fail('AULA_INVALIDA'));
  if(action==='tv')await ensureRemoteTables(db);
  const s=await db.prepare(action==='tv'?'SELECT id,unit,status,tv_until FROM pop_live_sessions WHERE id=?':'SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(sid).first();
  if(!s||!['planned','running'].includes(s.status))return send(fail('AULA_NAO_ESTA_ABERTA',409));
  if(!unitOk(actor,s.unit))return send(fail('SEM_PERMISSAO_UNIDADE',403));
  if(request.method==='GET'){
   // Prévia do telão: o estado que o tablet manda ao projetor (fica ativo só enquanto a prévia está aberta).
   if(action==='tv')return send(await tvPreview(db,s));
   if(action==='participants'){
    const d=await op(operation,env,sid,'/participants');
    return send({ok:true,phase:s.status,unit:s.unit,riders:(d.participants||[]).filter(p=>p&&p.member_id).map(p=>({member_id:String(p.member_id),name:String(p.name||''),device:p.watch?String(p.watch):''}))});
   }
   if(action==='suggested'){
    const d=await op(operation,env,sid,'/suggested');
    return send({ok:true,students:(d.students||[]).map(x=>({member_id:String(x.member_id),name:String(x.name||''),reserved_id:x.reserved_id??null}))});
   }
   if(action==='devices'){
    const d=await op(operation,env,sid,'/devices'),type=s.unit==='bike'?'cadence':'heart_rate';
    return send({ok:true,unit:s.unit,devices:(d.devices||[]).filter(x=>x.device_type===type).map(x=>({id:x.id,number:String(x.reference_number),occupied:!!x.occupied})).sort((a,b)=>(Number(a.number)||0)-(Number(b.number)||0)||a.number.localeCompare(b.number))});
   }
   return send(fail('ACAO_INVALIDA',404));
  }
  if(request.method!=='POST')return send(fail('METODO_INVALIDO',405));
  let b;try{b=await request.json()}catch{b={}}
  if(action==='lookup'){
   const body={};
   if(b.cpf)body.cpf=String(b.cpf).replace(/\D/g,'').slice(0,11);
   else if(b.member_id)body.member_id=String(b.member_id);
   else return send(fail('INFORME_CPF'));
   if(b.reserved_id)body.reserved_id=b.reserved_id;
   const d=await op(operation,env,sid,'/lookup','POST',body);
   // Sem cadastro completo no Club Pop: o pré-cadastro continua sendo feito no tablet (com a pessoa na frente).
   if(!d.found)return send(fail('ALUNO_NAO_ENCONTRADO',404));
   if(d.requires_registration||d.temporary)return send({...fail('CADASTRO_INCOMPLETO',409),missing:Array.isArray(d.missing)?d.missing.filter(x=>['cpf','birth_date','name'].includes(x)):[]});
   const m=d.member||{};
   return send({ok:true,member:{member_id:String(m.member_id),name:String(m.name||''),sex:m.sex||'',weight:m.weight??'',height:m.height??''}});
  }
  if(action==='add'){
   const id=String(b.member_id||''),device=Number(b.device_id),sex=String(b.sex||''),weight=Number(b.weight);
   if(!/^\d{1,12}$/.test(id)||!Number.isSafeInteger(device)||device<=0)return send(fail('DADOS_INVALIDOS'));
   if(!['m','f'].includes(sex))return send(fail('SEXO_INVALIDO'));
   if(!(weight>=20&&weight<=350))return send(fail('PESO_INVALIDO'));
   const height=b.height==null||b.height===''?null:Number(String(b.height).replace(',','.'));
   const selected=await op(operation,env,sid,'/select-member','POST',{member_id:id});
   await op(operation,env,sid,'/members/'+id+'/health','POST',{sex,weight,...(height!==null?{height}:{}),idempotency_key:crypto.randomUUID()});
   const a=await op(operation,env,sid,'/assign-device','POST',{member_id:id,device_id:device});
   return send({ok:true,added:true,name:selected.name||'',number:String(a.reference_number||''),unit:s.unit});
  }
  // Trocar de bike (Bike: mesma rota do tablet, mantém os números do aluno) ou de relógio (Gym).
  if(action==='swap'){
   const id=String(b.member_id||''),device=Number(b.device_id);
   if(!/^\d{1,12}$/.test(id)||!Number.isSafeInteger(device)||device<=0)return send(fail('DADOS_INVALIDOS'));
   if(s.unit==='bike'){const d=await op(operation,env,sid,'/switch-bike','POST',{member_id:id,device_id:device});return send({ok:true,swapped:true,number:String(d.watch||''),old_number:String(d.old_watch||'')})}
   await op(operation,env,sid,'/select-member','POST',{member_id:id});
   const a=await op(operation,env,sid,'/assign-device','POST',{member_id:id,device_id:device});
   return send({ok:true,swapped:true,number:String(a.reference_number||'')});
  }
  // Remover da aula: sai da tela e libera o sensor; a presença na EVO e o cadastro não mudam.
  if(action==='remove'){
   const id=String(b.member_id||'');
   if(!/^\d{1,12}$/.test(id))return send(fail('DADOS_INVALIDOS'));
   const d=await op(operation,env,sid,'/remove-member','POST',{member_id:id});
   return send({ok:true,removed:true,device_released:!!d.device_released});
  }
  return send(fail('ACAO_INVALIDA',404));
 }catch(e){return send(fail(e.message||'FALHA',e.status&&e.status>=400?e.status:400))}
}
