/* Pop Live: frases e versículos dos cartões de aula (biscoito da sorte). {n} = primeiro nome do aluno.
   A escolha é estável para o mesmo aluno, dia e aula, e muda de um cartão para outro. */
(function(){
 var F=[
  ['{n}, você chegou até aqui. Agora faça o seu melhor! ❤️'],
  ['{n}, o treino de hoje é o seu melhor presente para amanhã.'],
  ['Cada gota de suor de hoje vira força amanhã, {n}.'],
  ['{n}, você não precisa ser perfeito. Só precisa começar.'],
  ['Seu corpo aguenta quase tudo. É a sua cabeça que você precisa convencer, {n}.'],
  ['{n}, vai com calma, mas vai com vontade.'],
  ['Hoje você está mais forte do que ontem, {n}. É só continuar.'],
  ['{n}, um passo de cada vez ainda é um passo.'],
  ['Quem aparece vence metade da batalha. E você apareceu, {n}!'],
  ['{n}, respire fundo, sorria e aproveite cada minuto.'],
  ['Sua única competição é quem você foi ontem, {n}.'],
  ['{n}, a vontade de desistir passa. O orgulho de ter concluído fica.'],
  ['Disciplina é fazer mesmo sem vontade. Você consegue, {n}!'],
  ['{n}, você é capaz de mais do que imagina.'],
  ['Mais uma aula, mais uma vitória, {n}.'],
  ['{n}, treinar é cuidar de você. Você merece esse cuidado.'],
  ['Pequenos esforços de todo dia constroem grandes mudanças, {n}.'],
  ['{n}, deixe o cansaço do dia lá fora. Aqui é a sua hora.'],
  ['O resultado vem da constância, {n}. Hoje é mais um tijolo.'],
  ['{n}, quando ficar difícil, lembre por que você começou.'],
  ['Acredite: o seu esforço está sendo notado, {n}, principalmente por você.'],
  ['{n}, a energia que você coloca aqui volta para você em dobro.'],
  ['Hoje é dia de se superar, {n}. Sem pressa, sem desculpas.'],
  ['{n}, seu futuro eu vai agradecer por esta aula.'],
  ['Foco, fôlego e coração, {n}. O resto o treino resolve.'],
  ['{n}, ninguém se arrependeu de ter treinado. Vamos nessa!'],
  ['Você é mais forte do que a desculpa que aparece, {n}.'],
  ['{n}, sinta o ritmo, aproveite a música e deixe o corpo falar.'],
  ['Progresso não é pressa. É presença, {n}.'],
  ['{n}, hoje você vence a preguiça de novo!'],
  ['Cada repetição conta, {n}. Cada uma delas.'],
  ['{n}, confie no processo. Ele está funcionando.'],
  ['Mais um dia para ser a sua melhor versão, {n}.'],
  ['{n}, quem treina com alegria vai mais longe.'],
  ['Seu coração está batendo forte porque você está vivo e em movimento, {n}!'],
  ['{n}, grandes resultados começam com uma decisão simples: estar aqui.'],
  ['Não pare quando estiver cansado. Pare quando terminar, {n}.'],
  ['{n}, você faz parte da família Pop. Estamos juntos nessa!'],
  ['A sua dedicação inspira quem treina ao seu lado, {n}.'],
  ['{n}, hoje o seu melhor já é suficiente.'],
  ['Quem persiste, conquista. E você persiste, {n}!'],
  ['{n}, transforme o cansaço em orgulho.'],
  ['Respeite o seu ritmo e supere os seus limites, {n}.'],
  ['{n}, a aula é só uma hora. O benefício é para o dia todo.'],
  ['Você já venceu a parte mais difícil: sair de casa, {n}!'],
  ['{n}, bora fazer essa aula valer a pena!'],
  ['Saúde é o maior tesouro, {n}. Hoje você investe nela.'],
  ['{n}, sorria: seu corpo está agradecendo.'],
  ['Persistir hoje é colher amanhã, {n}.'],
  ['{n}, cada treino é uma promessa cumprida com você mesmo.'],
  ['Tudo posso naquele que me fortalece.','Filipenses 4:13'],
  ['Sê forte e corajoso; não temas, nem te espantes.','Josué 1:9'],
  ['Os que esperam no Senhor renovam as suas forças.','Isaías 40:31'],
  ['Combati o bom combate, acabei a carreira, guardei a fé.','2 Timóteo 4:7'],
  ['Sede fortes, e revigore-se o vosso coração.','Salmos 31:24'],
  ['Deus não nos deu espírito de covardia, mas de poder, de amor e de moderação.','2 Timóteo 1:7'],
  ['Não nos cansemos de fazer o bem, pois no tempo próprio colheremos.','Gálatas 6:9'],
  ['O Senhor é a minha força e o meu escudo.','Salmos 28:7'],
  ['Entrega o teu caminho ao Senhor; confia nele, e ele o fará.','Salmos 37:5'],
  ['Tudo o que fizerem, façam de todo o coração.','Colossenses 3:23'],
  ['Corramos com perseverança a corrida que nos é proposta.','Hebreus 12:1'],
  ['O choro pode durar uma noite, mas a alegria vem pela manhã.','Salmos 30:5'],
  ['Eu sei os planos que tenho para vocês: planos de paz, para dar esperança e futuro.','Jeremias 29:11'],
  ['O Senhor é o meu pastor; nada me faltará.','Salmos 23:1'],
  ['Em tudo somos mais que vencedores, por aquele que nos amou.','Romanos 8:37'],
  ['Não temas, porque eu sou contigo; não te assombres, porque eu sou o teu Deus.','Isaías 41:10'],
  ['Alegrem-se na esperança, sejam pacientes na tribulação, perseverem na oração.','Romanos 12:12'],
  ['Sejam firmes e constantes, sempre dedicados à obra do Senhor.','1 Coríntios 15:58'],
  ['Aquele que começou boa obra em vós há de completá-la.','Filipenses 1:6'],
  ['A alegria do Senhor é a nossa força.','Neemias 8:10']
 ];
 function h(s){var x=2166136261;for(var i=0;i<s.length;i++){x^=s.charCodeAt(i);x=Math.imul(x,16777619)>>>0}return x>>>0}
 function fill(t,n){
  if(n)return t.replace(/\{n\}/g,n);
  t=t.replace(/\{n\},\s*/g,'').replace(/,\s*\{n\}/g,'').replace(/\{n\}/g,'');
  return t.charAt(0).toUpperCase()+t.slice(1);
 }
 var css=document.createElement('style');css.textContent='.fc{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}.fcb{display:inline-flex;align-items:center;gap:8px;border:1.5px dashed #ffd34a;background:#ffd34a1f;color:#ffe9a8;border-radius:999px;padding:9px 14px;font:800 14px system-ui;cursor:pointer}.fcb span{font-size:20px;display:inline-block}.fc.open .fcb span{animation:fcShake .7s ease-in-out}.fc .fcq{margin:0;font:600 italic 15.5px/1.35 system-ui;color:#f6e9ff;animation:fcIn .6s ease-out both;position:relative;width:100%}.fcq small{display:block;margin-top:4px;font:700 12px system-ui;font-style:normal;color:#ffb3dc}.fcq:before{content:"✨";position:absolute;right:0;top:-18px;animation:fcSpark 1.2s ease-out both}@keyframes fcShake{0%,100%{transform:rotate(0)}15%{transform:rotate(-18deg) scale(1.15)}35%{transform:rotate(16deg) scale(1.25)}55%{transform:rotate(-12deg) scale(1.3)}75%{transform:rotate(8deg) scale(1.2)}}@keyframes fcIn{from{opacity:0;transform:translateY(8px) scale(.96)}to{opacity:1;transform:none}}@keyframes fcSpark{0%{opacity:0;transform:scale(.4)}50%{opacity:1}100%{opacity:0;transform:scale(1.6) translateY(-6px)}}@media(prefers-reduced-motion:reduce){.fc.open .fcb span,.fc .fcq,.fcq:before{animation:none}}';document.head.appendChild(css);
 function day(){return new Date(Date.now()-3*3600e3).toISOString().slice(0,10)}
 function key(seed){return 'pl_cookie2_'+day()+'_'+seed}
 function seen(seed){try{return localStorage.getItem(key(seed))==='1'}catch(e){return false}}
 function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
 function phrase(name,seed){var q=window.PopLiveFrases.pick(name,seed);return '<p class="fcq">“'+esc(q.text)+'”'+(q.ref?'<small>'+esc(q.ref)+'</small>':'')+'</p>'}
 function fit(root){(root||document).querySelectorAll('.fcq').forEach(function(q){var box=q.parentNode,s=15.5;q.style.fontSize=s+'px';while(box.scrollHeight>box.clientHeight+1&&s>11){s-=.5;q.style.fontSize=s+'px'}})}
 window.PopLiveFrases={all:F,dailySeed:function(){return 'dia-'+day()},saved:function(name,seed,show){return show!==false&&seen(seed)?'<div class="fc">'+phrase(name,seed)+'</div>':'<span style="flex:1"></span>'},isOpen:seen,markOpen:function(seed){try{localStorage.setItem(key(seed),'1')}catch(e){}},cookie:function(name,seed){return '<div class="fc" data-name="'+esc(name||'')+'" data-seed="'+esc(seed)+'">'+(seen(seed)?phrase(name,seed):'<button type="button" class="fcb" data-fc><span aria-hidden="true">🥠</span> Abrir meu biscoito da sorte</button>')+'</div>'},fit:fit,bind:function(root){(root||document).addEventListener('click',function(e){var b=e.target.closest('[data-fc]');if(!b)return;var box=b.parentNode,name=box.dataset.name,seed=box.dataset.seed;box.classList.add('open');b.disabled=true;try{localStorage.setItem(key(seed),'1')}catch(x){}setTimeout(function(){box.innerHTML=phrase(name,seed);fit(box.parentNode)},750)})},pick:function(name,seed){
  var n=String(name||'').trim().split(/\s+/)[0],f=F[h(String(n)+'|'+String(seed||''))%F.length];
  return {text:fill(f[0],n),ref:f[1]||''};
 }};
})();
