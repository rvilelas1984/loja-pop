// Central do Aluno · aba Pop Crédito: saldo, origem de cada crédito, movimentação e ajustes manuais.
(()=>{
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when=v=>{if(!v)return'—';const t=String(v);const d=new Date(t.replace(' ','T')+(/[zZ]|[+-]\d\d:\d\d$/.test(t)?'':'Z'));return isNaN(d)?t:d.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'})};
const day=v=>v?when(v).slice(0,8):'Sem validade';
const ERR={INFORME_O_MOTIVO:'Escreva o motivo (mínimo 3 letras).',QUANTIDADE_INVALIDA:'Quantidade deve ser de 1 a 20.',VALIDADE_INVALIDA:'Validade deve ser de 0 a 365 dias.',CREDITO_SEM_SALDO:'Este crédito não tem saldo para remover.',SEM_PERMISSAO:'Só administradores podem ajustar créditos.',ALUNO_SEM_CADASTRO_BIKE:'Este aluno não tem cadastro no Bike Pop / Club Pop.',NAO_AUTORIZADO:'Entre novamente no painel.'};
const say=e=>ERR[e]||e||'Falha na consulta';
const STATUS={active:['Com saldo','#176f45'],finished:['Usado','#6b7784'],expired:['Expirado','#b42318'],invalid:['Pedido não aprovado','#b42318']};
let current=null,data=null,busy=false;
const panel=()=>$('#panel-popcredito');
if(!document.getElementById('pc-style')){const st=document.createElement('style');st.id='pc-style';st.textContent=`
#panel-popcredito .pc-tag{display:inline-block;padding:3px 8px;border-radius:7px;font-size:11px;font-weight:800;color:#fff}
#panel-popcredito .pc-plus{color:#176f45;font-weight:800}#panel-popcredito .pc-minus{color:#b42318;font-weight:800}
#panel-popcredito .pc-form{display:grid;gap:10px;margin-top:12px}#panel-popcredito .pc-form label{display:grid;gap:5px;font-size:12px;font-weight:750;color:#344054}
#panel-popcredito .pc-form input[type=number],#panel-popcredito .pc-form input[type=text]{border:1px solid #dce4ee;border-radius:10px;padding:10px;font:inherit}
#panel-popcredito .pc-check{display:flex!important;flex-direction:row!important;gap:10px;align-items:center;font-weight:600!important}#panel-popcredito .pc-check input{width:18px!important;height:18px;flex:0 0 18px;margin:0}
#panel-popcredito .pc-msg{font-size:12px;margin-top:8px}#panel-popcredito .pc-msg.err{color:#b42318}#panel-popcredito .pc-msg.ok{color:#176f45}
#panel-popcredito .pc-remove{margin-top:14px;padding:14px;border:1px solid #f3c7c2;border-radius:12px;background:#fff8f7}
#panel-popcredito .card+.card{margin-top:16px}#panel-popcredito .btn.sm{padding:6px 10px;font-size:11px}`;document.head.appendChild(st)}

async function call(method,body){const r=await fetch('/api/evo-config?route=student-center-pop-credits&id='+encodeURIComponent(current),{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw Error(d.error||'HTTP_'+r.status);return d}

function render(msg){
 const p=panel();if(!p)return;const d=data;
 const received=d.grants.reduce((n,g)=>n+g.credits,0),used=d.grants.reduce((n,g)=>n+g.used,0),removed=d.grants.reduce((n,g)=>n+g.removed,0);
 const metric=(sym,v,label)=>'<div class="metric"><div class="symbol">'+sym+'</div><b>'+v+'</b><small>'+label+'</small></div>';
 const grants=d.grants.length?d.grants.map(g=>{const s=STATUS[g.status]||[g.status,'#6b7784'];return '<tr><td><b>'+esc(g.origin.label)+'</b>'+(g.origin.detail?'<br><small>'+esc(g.origin.detail)+'</small>':'')+'<br><small>'+esc(g.service||'')+' · '+esc(when(g.createdAt))+'</small></td><td>'+g.credits+' recebido'+(g.credits>1?'s':'')+'<br><small>'+g.used+' usado'+(g.used===1?'':'s')+(g.removed?' · '+g.removed+' removido'+(g.removed>1?'s':''):'')+'</small></td><td><b>'+g.remaining+'</b></td><td>'+esc(day(g.expiresAt))+'</td><td><span class="pc-tag" style="background:'+s[1]+'">'+esc(s[0])+'</span></td><td>'+(d.canWrite&&g.remaining>0?'<button class="btn sm" data-pc-remove="'+esc(g.id)+'">− Remover 1</button>':'')+'</td></tr>'}).join(''):'<tr><td colspan="6">Nenhum Pop Crédito registrado para este aluno.</td></tr>';
 const moves=d.movements.length?d.movements.map(m=>'<tr><td>'+esc(when(m.at))+'</td><td><b>'+esc(m.title)+'</b></td><td>'+esc(m.detail||'—')+(m.service?'<br><small>'+esc(m.service)+'</small>':'')+'</td><td class="'+(m.delta>0?'pc-plus':m.delta<0?'pc-minus':'')+'">'+(m.delta>0?'+'+m.delta:m.delta<0?String(m.delta).replace('-','−'):'0')+'</td><td>'+esc(m.by||'')+'</td></tr>').join(''):'<tr><td colspan="5">Sem movimentação.</td></tr>';
 const add=d.canWrite?'<article class="card"><h2>➕ Adicionar Pop Crédito</h2><p class="note">O crédito adicionado aqui não gera venda na EVO: a reserva usa o plano do aluno.</p><form class="pc-form" id="pcAdd"><label>1. Quantidade de créditos<input type="number" name="credits" min="1" max="20" value="1" required></label><label>2. Validade em dias (0 = sem validade)<input type="number" name="days" min="0" max="365" value="30" required></label><label>3. Motivo<input type="text" name="reason" maxlength="240" placeholder="Ex.: cortesia, compensação de aula cancelada" required></label><button class="btn primary" type="submit">4. Adicionar crédito</button></form></article>':'<article class="card"><p class="note">Somente administradores podem adicionar ou remover Pop Créditos.</p></article>';
 p.innerHTML='<div class="metric-grid">'+metric('🎟️',d.balance,'Saldo disponível')+metric('➕',received,'Créditos recebidos')+metric('🚴',used,'Usados em aulas')+metric('➖',removed,'Removidos manualmente')+'</div>'
  +(msg?'<div class="pc-msg '+msg[0]+'" style="margin:0 0 12px">'+esc(msg[1])+'</div>':'')
  +'<article class="card"><h2>🎟️ Pop Créditos e origem</h2><div class="table-wrap"><table><thead><tr><th>Origem</th><th>Créditos</th><th>Saldo</th><th>Validade</th><th>Situação</th><th></th></tr></thead><tbody>'+grants+'</tbody></table></div><div id="pcRemoveBox"></div></article>'
  +add
  +'<article class="card"><h2>🕘 Movimentação</h2><div class="table-wrap"><table><thead><tr><th>Data</th><th>Movimento</th><th>Detalhe</th><th>Crédito</th><th>Por</th></tr></thead><tbody>'+moves+'</tbody></table></div></article>';
 p.querySelectorAll('[data-pc-remove]').forEach(b=>b.onclick=()=>openRemove(b.dataset.pcRemove));
 const f=$('#pcAdd');if(f)f.onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(f));if(!confirm('Adicionar '+v.credits+' Pop Crédito(s) para este aluno?'))return;await act({action:'add',credits:Number(v.credits),days:Number(v.days),reason:v.reason},'Crédito adicionado.')};
}

function openRemove(id){
 const g=data.grants.find(x=>x.id===id);if(!g)return;const box=$('#pcRemoveBox');
 box.innerHTML='<div class="pc-remove"><b>Remover 1 Pop Crédito</b><br><small>'+esc(g.origin.label)+(g.service?' · '+esc(g.service):'')+' · saldo atual '+g.remaining+'</small><form class="pc-form" id="pcRemove"><label>1. Motivo<input type="text" name="reason" maxlength="240" placeholder="Ex.: aula lançada direto na EVO pela recepção" required></label><label class="pc-check"><input type="checkbox" name="evo"> 2. O aluno já fez a aula lançada direto na EVO (a venda "Check-in Adicional" já foi usada lá)</label><div style="display:flex;gap:8px"><button class="btn" type="button" id="pcRemoveCancel">Voltar</button><button class="btn primary" type="submit" style="margin-top:0">3. Confirmar remoção</button></div></form><p class="note" style="margin-top:8px">Nada é alterado na EVO. Para cancelar o recebimento da venda, use a tela de Resgates.</p></div>';
 box.scrollIntoView({behavior:'smooth',block:'nearest'});
 $('#pcRemoveCancel').onclick=()=>box.innerHTML='';
 const f=$('#pcRemove');f.onsubmit=async e=>{e.preventDefault();const v=new FormData(f);await act({action:'remove',grantId:id,reason:v.get('reason'),usedAtEvo:v.get('evo')==='on'},'Crédito removido.')};
}

async function act(body,ok){if(busy)return;busy=true;panel().querySelectorAll('button').forEach(b=>b.disabled=true);
 try{data=await call('POST',body);render(['ok',ok])}catch(e){render(['err',say(e.message)])}finally{busy=false}}

window.loadPopCredits=async bikeId=>{
 const p=panel();if(!p)return;current=bikeId?String(bikeId):null;data=null;
 if(!current){p.innerHTML='<article class="card"><h2>🎟️ Pop Crédito</h2><p>Este aluno não tem cadastro no Bike Pop, onde os Pop Créditos são usados.</p></article>';return}
 p.innerHTML='<article class="card"><h2>🎟️ Pop Crédito</h2><p>Carregando…</p></article>';const id=current;
 try{const d=await call('GET');if(id!==current)return;data=d;render()}catch(e){if(id===current)p.innerHTML='<article class="card"><h2>🎟️ Pop Crédito</h2><p class="pc-msg err">'+esc(say(e.message))+'</p></article>'}
};
})();
