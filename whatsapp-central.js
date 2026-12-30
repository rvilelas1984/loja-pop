// Central do WhatsApp: every WhatsApp the system sent or tried to send (worker /admin/whatsapp-log via /api/evo-config).
(()=>{
const SOURCES={birthday:'🎂 Aniversariantes',new_students:'👋 Novos alunos do dia',journey:'🧭 Jornada de novos alunos',absence:'📉 Faltas',rescue:'🔁 Resgate e conversão',
 trial:'🎟️ Aula experimental',booking:'🚲 Reserva de bike',mission:'🏅 Missões',roleta:'🎡 Roleta Pop',pop_free:'📸 Pop Free',partner:'🤝 Portal do parceiro',demand:'🎯 Aula sob demanda',pin:'🔑 PIN do aluno',manual:'📋 Gestão de alunos (manual)',test:'🧪 Teste WhatsApp'};
const UNITS={bike:'Bike Pop',gym:'Gym Pop',club:'Club Pop'};
const STATUS={sent:'✓ Enviado',failed:'✕ Erro',skipped:'⏸ Não enviado'};
// Error code → [what happened, what to do]. Matched in order against the stored error text.
const ERRORS=[
 [/SEM_CELULAR/,'Aluno sem celular cadastrado.','Cadastre o celular do aluno no EVO.'],
 [/CELULAR_AMBIGUO/,'O cadastro tem mais de um celular.','Deixe só um celular no cadastro do EVO.'],
 [/CONTATO_NAO_(CADASTRADO_NO_CHATPRO|ENCONTRADO)|MISSAO_CONTACT_MISSING|MISSAO_LOOKUP_FAILED/,'O número não existe como contato no ChatPro.','Cadastre o contato no ChatPro ou peça para o aluno mandar um "oi" para o WhatsApp do Club Pop.'],
 [/AUTORIZACAO_WHATSAPP_NECESSARIA/,'Sem autorização do aluno para criar o contato no ChatPro.','Confirme com o aluno que ele aceita receber mensagens.'],
 [/NOME_NECESSARIO/,'Faltou o nome para criar o contato no ChatPro.','Complete o nome no cadastro do aluno.'],
 [/WHATSAPP_NAO_CONFIGURADO|CHATPRO_UNIDADE_NAO_ATIVADA|CHATPRO_DESATIVADO|CHATPRO_NAO_ATIVADO|CHATPRO_NAO_CONFIGURADO|CHATPRO_INDISPONIVEL|URL_API_INVALIDA|CHAVE_CRIPTOGRAFIA/,'WhatsApp desligado ou não configurado para a unidade.','Em Configurações → ChatPro, confira a conexão e as unidades liberadas.'],
 [/CHATPRO_HTTP_40[13]/,'O ChatPro recusou a chave de acesso.','Atualize a chave da API do ChatPro em Configurações.'],
 [/FLUXO_NAO_ENCONTRADO|CHATPRO_HTTP_404/,'O fluxo ou o contato não foi encontrado no ChatPro.','Confira se o número do fluxo ainda existe no ChatPro.'],
 [/CHATPRO_HTTP_429/,'O ChatPro pediu para esperar (muitos envios seguidos).','Nada a fazer agora; os próximos envios seguem normalmente.'],
 [/CHATPRO_HTTP_5\d\d|timeout|TimeoutError|aborted|MISSAO_SEND_UNCERTAIN|fetch failed|network/i,'O ChatPro não respondeu ou ficou fora do ar.','Confira no ChatPro se a mensagem chegou antes de reenviar.'],
 [/Pedido expirado|PAUSAD|EDITAD|REMOVIDO|NAO_DESEJA|não deseja|ETAPA|MUDOU|CONSENT|BLOQUEAD/i,'Cancelado na checagem final (automação pausada/editada, aluno mudou de etapa ou pediu para não receber).','Nada a fazer: o sistema evitou um envio que não devia sair.']
];
function explain(error,status){
 const e=String(error||'');for(const [re,what,todo] of ERRORS)if(re.test(e))return {what,todo,code:e};
 if(status==='skipped')return {what:'Envio cancelado antes de sair.',todo:'Nada a fazer: o sistema decidiu não enviar.',code:e};
 return {what:'Falha no envio.',todo:'Veja o código do erro e, se repetir, avise o suporte.',code:e};
}
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=ms=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date(ms));
const when=ms=>{const d=new Date(ms),o={timeZone:'America/Sao_Paulo'};return {d:d.toLocaleDateString('pt-BR',{...o,day:'2-digit',month:'2-digit'}),t:d.toLocaleTimeString('pt-BR',{...o,hour:'2-digit',minute:'2-digit'})}};
async function get(params){
 const q=new URLSearchParams({route:'whatsapp-log'});for(const [k,v] of Object.entries(params))if(v!==''&&v!=null)q.set(k,v);
 const r=await fetch('/api/evo-config?'+q,{credentials:'same-origin',cache:'no-store'});const d=await r.json().catch(()=>({}));
 if(!r.ok||d.ok===false)throw Error(d.error==='NAO_AUTORIZADO'?'Somente administradores veem a Central do WhatsApp.':(d.error||'Não foi possível carregar os envios.'));
 return d;
}
function filters(){const back=Number($('fRange').value)||0;return {source:$('fSource').value,unit:$('fUnit').value,status:$('fStatus').value,q:$('fQ').value.trim(),from:day(Date.now()-back*86400000),to:day(Date.now())}}
function row(x){
 const w=when(x.created_at),why=x.status!=='sent'?explain(x.error,x.status):null;
 const what=[x.label,x.flow_id?'fluxo '+x.flow_id:'',x.kind==='image'?'imagem':''].filter(Boolean).join(' · ');
 return '<div class="wa-row"><div class="wa-when">'+esc(w.t)+'<small>'+esc(w.d)+'</small></div><div class="wa-who"><b>'+esc(x.name||'Contato sem nome')+'</b>'
  +'<small><span class="wa-src">'+esc(SOURCES[x.source]||x.source)+'</span>'+esc(x.unit?UNITS[x.unit]||x.unit:'')+(x.phone_mask?(x.unit?' · ':'')+'<span class="wa-ph">'+esc(x.phone_mask)+'</span>':'')+'</small>'
  +(what?'<small>'+esc(what)+(x.actor?' · por '+esc(x.actor):'')+'</small>':'')
  +(why?'<div class="wa-why'+(x.status==='skipped'?' skip':'')+'"><b>'+esc(why.what)+'</b><i>👉 '+esc(why.todo)+'</i>'+(why.code?'<small>Código: '+esc(why.code)+'</small>':'')+'</div>':'')
  +'</div><span class="wa-pill '+esc(x.status)+'">'+esc(STATUS[x.status]||x.status)+'</span></div>';
}
function kpis(o){return '<div class="wa-kpis"><div class="k-ok"><strong>'+o.sent+'</strong><small>enviados</small></div><div class="k-err"><strong>'+o.failed+'</strong><small>com erro</small></div><div class="k-skip"><strong>'+o.skipped+'</strong><small>não enviados</small></div></div>'}
function summary(s){
 const chips=Object.entries(s.week.by_source).sort((a,b)=>(b[1].sent+b[1].failed+b[1].skipped)-(a[1].sent+a[1].failed+a[1].skipped))
  .map(([k,v])=>'<button type="button" data-source="'+esc(k)+'">'+esc(SOURCES[k]||k)+' · '+(v.sent+v.failed+v.skipped)+(v.failed?'<em>'+v.failed+' erro'+(v.failed>1?'s':'')+'</em>':'')+'</button>').join('');
 $('waSummary').innerHTML='<div class="card"><div class="ey">HOJE</div>'+kpis(s.today)+'</div><div class="card"><div class="ey">ÚLTIMOS 7 DIAS</div>'+kpis(s.week)+'</div>'
  +(chips?'<div class="card" style="grid-column:1/-1"><div class="ey">POR ORIGEM (7 DIAS) · TOQUE PARA FILTRAR</div><div class="wa-chips">'+chips+'</div></div>':'');
 const b=$('errBadge');b.hidden=!s.week.failed;b.textContent=s.week.failed;
}
const state={sends:null,errors:null};
async function loadSends(more){
 const list=$('waList'),btn=$('waMore');
 if(!more){list.innerHTML='<p class="note">Carregando…</p>';state.sends={f:filters(),next:null}}
 try{
  const d=await get({...state.sends.f,before:more?state.sends.next:''});
  if(d.summary)summary(d.summary);
  const html=d.items.map(row).join('');
  if(more)list.insertAdjacentHTML('beforeend',html);else list.innerHTML=html||'<p class="note">Nenhum envio encontrado com esses filtros. Os envios aparecem aqui a partir da publicação desta Central.</p>';
  state.sends.next=d.next;btn.hidden=!d.more;
 }catch(e){list.innerHTML='<p class="note">⚠️ '+esc(e.message)+'</p>';btn.hidden=true}
}
async function loadErrors(code,more){
 const groups=$('errGroups'),list=$('errList'),btn=$('errMore');
 if(!more){state.errors={code:code||'',next:null,items:[]};list.innerHTML='<p class="note">Carregando…</p>'}
 try{
  const d=await get({status:'failed',from:day(Date.now()-6*86400000),to:day(Date.now()),before:more?state.errors.next:'',limit:100});
  state.errors.items=(more?state.errors.items:[]).concat(d.items);state.errors.next=d.next;
  if(!more){
   const by=new Map();for(const x of d.items){const ex=explain(x.error,x.status),k=ex.what;const g=by.get(k)||{ex,n:0};g.n++;by.set(k,g)}
   groups.innerHTML=[...by.values()].sort((a,b)=>b.n-a.n).map(g=>'<button type="button" class="err-g" data-err="'+esc(g.ex.what)+'" aria-pressed="'+(state.errors.code===g.ex.what)+'"><span>'+g.n+'</span><b>'+esc(g.ex.what)+'</b><small>👉 '+esc(g.ex.todo)+'</small></button>').join('')||'<p class="note">✓ Nenhum erro nos últimos 7 dias.</p>';
  }
  const shown=state.errors.items.filter(x=>!state.errors.code||explain(x.error,x.status).what===state.errors.code);
  $('errListTitle').textContent=state.errors.code?'AFETADOS: '+state.errors.code.toUpperCase():'ENVIOS COM ERRO';
  list.innerHTML=shown.map(row).join('')||(state.errors.items.length?'':'<p class="note">Nenhum envio com erro.</p>');
  btn.hidden=!d.more;
 }catch(e){groups.innerHTML='<p class="note">⚠️ '+esc(e.message)+'</p>';list.innerHTML='';btn.hidden=true}
}
function tab(id){
 for(const b of document.querySelectorAll('.wa-tabs [role=tab]')){const on=b.dataset.tab===id;b.setAttribute('aria-selected',String(on));$(b.dataset.tab).hidden=!on}
 if(id==='tabErrors'&&!state.errors)loadErrors();
}
function init(){
 $('fSource').insertAdjacentHTML('beforeend',Object.entries(SOURCES).map(([k,v])=>'<option value="'+k+'">'+esc(v)+'</option>').join(''));
 document.querySelector('.wa-tabs').addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b)tab(b.dataset.tab)});
 $('fApply').onclick=()=>loadSends();
 $('fQ').addEventListener('keydown',e=>{if(e.key==='Enter')loadSends()});
 $('fClear').onclick=()=>{for(const id of ['fSource','fUnit','fStatus','fQ'])$(id).value='';$('fRange').value='6';loadSends()};
 $('waMore').onclick=()=>loadSends(true);
 $('errMore').onclick=()=>loadErrors(state.errors?.code,true);
 $('waSummary').addEventListener('click',e=>{const b=e.target.closest('[data-source]');if(!b)return;$('fSource').value=b.dataset.source;loadSends()});
 $('errGroups').addEventListener('click',e=>{const b=e.target.closest('[data-err]');if(!b)return;const code=state.errors.code===b.dataset.err?'':b.dataset.err;state.errors.code=code;
  for(const x of document.querySelectorAll('#errGroups [data-err]'))x.setAttribute('aria-pressed',String(x.dataset.err===code));
  const shown=state.errors.items.filter(x=>!code||explain(x.error,x.status).what===code);$('errListTitle').textContent=code?'AFETADOS: '+code.toUpperCase():'ENVIOS COM ERRO';$('errList').innerHTML=shown.map(row).join('')});
 loadSends();
}
window.WhatsappCentral={explain,SOURCES};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
