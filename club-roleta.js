// Roleta Pop do aluno: abre sozinha no meio da tela quando há giro disponível.
// O resultado vem sempre do servidor; a animação só para no prêmio já sorteado.
(function(){
const CSS=`
.crl{position:fixed;inset:0;z-index:99990;display:flex;overflow-y:auto;overscroll-behavior:contain;padding:max(14px,env(safe-area-inset-top)) 14px max(14px,env(safe-area-inset-bottom));background:#0a0216cc;-webkit-backdrop-filter:blur(9px);backdrop-filter:blur(9px);animation:crlFade .3s ease;color:#fff;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
.crl[hidden],.crl [hidden],.crl-fab[hidden]{display:none!important}
.crl *{box-sizing:border-box}
.crl-box{position:relative;margin:auto;width:100%;max-width:430px;padding:26px 16px 22px;border-radius:32px;text-align:center;border:2px solid #ff58db;background:radial-gradient(ellipse at 90% 25%,#85007470,transparent 45%),radial-gradient(ellipse at 0 10%,#a500b760,transparent 40%),linear-gradient(155deg,#2b003d,#150526 60%,#2a0036);box-shadow:0 0 45px #f216cb70,0 24px 60px #000a;animation:crlPop .65s cubic-bezier(.16,1.4,.4,1)}
.crl-x{position:absolute;right:12px;top:12px;width:44px;height:44px;border:0;border-radius:50%;background:#ffffff22;color:#fff;font:700 24px/1 system-ui;cursor:pointer;z-index:12}
.crl-x:disabled{opacity:.25}
.crl h2{margin:0;padding:0 38px;white-space:nowrap;font-size:clamp(28px,9.4vw,44px);line-height:1.05;font-weight:900;font-style:italic;letter-spacing:-.05em;color:#fff;filter:drop-shadow(0 5px 0 #5d116f) drop-shadow(0 0 14px #f216cb80)}
.crl h2 b{color:#ff62d2;font-weight:900}
.crl-sub{margin:12px auto 18px;font-size:15px;font-weight:700;line-height:1.35;color:#ffe04d;text-wrap:balance}
.crl-wheel{--a:0deg;container-type:inline-size;position:relative;width:min(100%,360px,56vh);min-width:230px;aspect-ratio:1;margin:0 auto;animation:crlWheelIn .9s .1s cubic-bezier(.2,1.2,.4,1) both;filter:drop-shadow(0 0 15px #f00ba2aa)}
.crl-rim{position:absolute;inset:0;border-radius:50%;background:linear-gradient(130deg,#fff1b2,#e69d21 20%,#ffec9b 39%,#aa5a0e 55%,#ffe88c 72%,#c57b0b 88%,#fff5be);box-shadow:0 0 0 3px #ffb941,0 0 0 7px #a90e80,inset 0 0 14px #6e2600}
.crl-light{position:absolute;width:2.8%;aspect-ratio:1;border-radius:50%;background:#fffbd6;box-shadow:0 0 6px 2px #fff8b7;transform:translate(-50%,-50%);z-index:3;animation:crlBlink 1s infinite alternate}
.crl-light:nth-child(even){animation-delay:-1s}
.crl-disc{position:absolute;inset:5.5%;border-radius:50%;overflow:hidden;border:3px solid #fff2b1;transform:rotate(var(--a));will-change:transform}
.crl-seg{position:absolute;width:23%;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%) rotate(calc(var(--a) * -1));font-weight:800;line-height:1.08;color:#fff;text-shadow:0 1px 3px #000c,0 0 2px #000}
.crl-seg i{font-style:normal;font-size:7cqw;line-height:1.1}
.crl-seg span{font-size:3.2cqw;overflow-wrap:break-word;max-width:100%}
.crl-shade{position:absolute;inset:5.5%;border-radius:50%;background:radial-gradient(circle at 30% 17%,#fff3,transparent 38%);box-shadow:inset 0 0 24px #0008;pointer-events:none}
.crl-pin{position:absolute;top:-3.5%;left:50%;transform:translateX(-50%);z-index:8;border:solid transparent;border-width:clamp(30px,9cqw,44px) clamp(14px,4.4cqw,22px) 0;border-top-color:#ffe061;filter:drop-shadow(0 3px 0 #bc6c06) drop-shadow(0 0 6px #ffd95b)}
.crl-go{position:absolute;left:50%;top:50%;width:27%;aspect-ratio:1;transform:translate(-50%,-50%);z-index:7;padding:0;border:4px solid #ffe78d;border-radius:50%;background:radial-gradient(circle at 28% 18%,#f74bbd,#a61b9e 55%,#44005d);color:#fff;font:900 5.2cqw/1 Inter,system-ui,sans-serif;cursor:pointer;touch-action:manipulation;animation:crlBreathe 1.8s infinite}
.crl-go:disabled{cursor:wait;animation:none}
.crl-msg{min-height:22px;margin:18px 4px 0;font-size:15px;font-weight:600;line-height:1.4;color:#f8dcf5}
.crl-cta{display:block;width:100%;min-height:54px;margin-top:14px;padding:14px;border:2px solid #ffe78a;border-radius:18px;background:linear-gradient(90deg,#ffcf5b,#ff8fc0);color:#250b33;font:900 18px/1.2 Inter,system-ui,sans-serif;cursor:pointer}
.crl-cta:disabled{opacity:.6;cursor:wait}
.crl-win{position:absolute;inset:0;z-index:10;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:28px 22px;border-radius:30px;background:radial-gradient(circle at 50% 10%,#7a2696,#2d1044 60%,#1a082c);animation:crlPop .5s cubic-bezier(.16,1.4,.4,1);overflow:hidden}
.crl-win .ico{font-size:84px;line-height:1.1;animation:crlBounce 1s infinite alternate ease-in-out}
.crl-win h3{margin:14px 0 6px;font-size:28px;line-height:1.1;font-weight:900;color:#ffe27b!important}
.crl-win strong{font-size:30px;line-height:1.15;font-weight:900;color:#fff}
.crl-win p{margin:14px 0 6px;font-size:15px;line-height:1.45;color:#f4d9f2}
.crl-conf{position:absolute;top:-20px;width:9px;height:15px;border-radius:2px;pointer-events:none;animation:crlFall linear forwards}
.crl-fab{position:fixed;right:16px;bottom:calc(112px + env(safe-area-inset-bottom));z-index:9000;width:64px;height:64px;padding:0;border:3px solid #ffe061;border-radius:50%;cursor:pointer;background:conic-gradient(#ef199e 0 60deg,#0862db 0 120deg,#f58b05 0 180deg,#65009e 0 240deg,#009d9c 0 300deg,#e5003f 0);box-shadow:0 0 18px #ff4ddaaa,0 6px 16px #0008;animation:crlSpin 7s linear infinite}
.crl-fab span{position:absolute;inset:16px;border-radius:50%;background:#fff;color:#5b1c74;display:grid;place-items:center;font:900 15px system-ui;animation:crlSpin 7s linear infinite reverse}
@keyframes crlFade{from{opacity:0}}
@keyframes crlPop{from{opacity:0;transform:scale(.6) translateY(40px)}}
@keyframes crlWheelIn{from{transform:rotate(-220deg) scale(.3);opacity:0}}
@keyframes crlBlink{to{opacity:.35}}
@keyframes crlBreathe{50%{box-shadow:0 0 0 6px #f85bcc88,0 0 26px #ff93e7}}
@keyframes crlBounce{to{transform:translateY(-10px) scale(1.06)}}
@keyframes crlFall{to{transform:translateY(720px) rotate(720deg);opacity:.2}}
@keyframes crlSpin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.crl,.crl *,.crl-fab,.crl-fab *{animation:none!important}}
`;
const calm=()=>window.matchMedia?.("(prefers-reduced-motion:reduce)").matches;
const token=()=>sessionStorage.getItem("clubpop_token");
const today=()=>new Date(Date.now()-3*36e5).toISOString().slice(0,10);
const store={get(){try{return sessionStorage.getItem("clubpop_roleta_fechada")}catch{return null}},set(){try{sessionStorage.setItem("clubpop_roleta_fechada",today())}catch{}}};
let root,fab,state=null,angle=0,busy=false,raf=0,lastFocus=null,overflow="",waiting=false;
const $=s=>root.querySelector(s);
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};

async function api(route,opt={}){
 const t=token();if(!t)throw Error("Faça login para girar.");
 const r=await fetch("/api/auth?route="+route,{...opt,headers:{Authorization:"Bearer "+t,"Content-Type":"application/json"},cache:"no-store"});
 const d=await r.json().catch(()=>({}));
 if(!r.ok||!d.ok){const e=Error(d.message||"Não foi possível consultar a Roleta agora.");e.refused=r.status>=400&&r.status<500;throw e}
 return d;
}
function mount(){
 if(root)return;
 const st=el("style");st.textContent=CSS;document.head.append(st);
 root=el("div","crl");root.id="clubRoleta";root.hidden=true;root.setAttribute("role","dialog");root.setAttribute("aria-modal","true");root.setAttribute("aria-label","Roleta Pop");
 root.innerHTML='<div class="crl-box"><button type="button" class="crl-x" aria-label="Fechar">×</button><h2>ROLETA <b>POP</b></h2><div class="crl-sub"></div><div class="crl-wheel"><div class="crl-rim"></div><div class="crl-lights"></div><div class="crl-disc"></div><div class="crl-shade"></div><button type="button" class="crl-go">GIRAR</button><div class="crl-pin"></div></div><p class="crl-msg" role="status"></p><button type="button" class="crl-cta" data-spin>GIRAR AGORA</button><div class="crl-win" hidden></div></div>';
 document.body.append(root);
 const lights=$(".crl-lights");for(let i=0;i<20;i++){const a=i*Math.PI/10,l=el("div","crl-light");l.style.left=50+47.2*Math.cos(a)+"%";l.style.top=50+47.2*Math.sin(a)+"%";lights.append(l)}
 $(".crl-x").onclick=close;$(".crl-go").onclick=spin;$("[data-spin]").onclick=spin;
 root.addEventListener("click",e=>{if(e.target===root)close()});
 document.addEventListener("keydown",e=>{if(root.hidden)return;if(e.key==="Escape")close();if(e.key==="Tab"){const f=[...root.querySelectorAll("button")].filter(b=>!b.disabled&&b.offsetParent);if(!f.length)return;const i=f.indexOf(document.activeElement);if(e.shiftKey?i<=0:i===f.length-1||i<0){e.preventDefault();f[e.shiftKey?f.length-1:0].focus()}}});
 fab=el("button","crl-fab");fab.type="button";fab.hidden=true;fab.setAttribute("aria-label","Abrir a Roleta Pop");fab.append(el("span"));fab.onclick=open;document.body.append(fab);
}
function draw(){
 const w=state.wheel,n=w.length,step=360/n,disc=$(".crl-disc");
 disc.style.background="conic-gradient("+w.map((p,i)=>`${/^#[0-9a-f]{6}$/i.test(p.color)?p.color:"#9b2ba6"} ${i*step}deg ${(i+1)*step}deg`).join(",")+")";
 disc.replaceChildren(...w.map((p,i)=>{const a=((i+.5)*step-90)*Math.PI/180,s=el("div","crl-seg");s.style.left=50+35*Math.cos(a)+"%";s.style.top=50+35*Math.sin(a)+"%";s.append(el("i","",p.emoji||"🎁"),el("span","",p.name));return s}));
 $(".crl-sub").textContent=state.subtitle||"Treinou ontem? Hoje tem prêmio!";
}
const turn=a=>{angle=a;$(".crl-wheel").style.setProperty("--a",a+"deg")};
function lock(on){busy=on;root.querySelectorAll(".crl-go,.crl-x,[data-spin]").forEach(b=>b.disabled=on)}
function ready(){
 draw();const n=state.spinsAvailable;$(".crl-win").hidden=true;lock(false);
 $(".crl-msg").textContent=n>0?(n===1?"Você tem 1 giro. Ele vale só hoje!":"Você tem "+n+" giros. Eles valem só hoje!"):"Você já usou seus giros de hoje.";
 root.querySelectorAll(".crl-go,[data-spin]").forEach(b=>b.disabled=n<1);
}
function open(){
 if(!state)return;lastFocus=document.activeElement;ready();fab.hidden=true;root.hidden=false;overflow=document.body.style.overflow;document.body.style.overflow="hidden";$("[data-spin]").focus({preventScroll:true});
}
function close(){
 if(busy||root.hidden)return;root.hidden=true;document.body.style.overflow=overflow;store.set();badge();lastFocus?.focus?.({preventScroll:true});
}
function badge(){const n=state?.spinsAvailable||0;fab.hidden=n<1||!root.hidden;fab.firstChild.textContent=n}
// Gira sem parar enquanto o servidor sorteia e depois desacelera, sem tranco, até o prêmio.
const SPEED=.72;
function cruise(){let last=performance.now();const f=t=>{turn(angle+Math.max(0,t-last)*SPEED);last=t;raf=requestAnimationFrame(f)};raf=requestAnimationFrame(f)}
function land(target){
 cancelAnimationFrame(raf);const from=angle,delta=((target-from)%360+360)%360;
 if(calm()){turn(target);return Promise.resolve()}
 const dist=1080+delta,time=3*dist/SPEED,t0=performance.now();
 return new Promise(ok=>{const f=t=>{const k=Math.min(1,Math.max(0,t-t0)/time);turn(from+dist*(1-(1-k)**3));k<1?raf=requestAnimationFrame(f):ok()};raf=requestAnimationFrame(f)});
}
async function spin(){
 if(busy||!state||state.spinsAvailable<1)return;
 lock(true);$(".crl-win").hidden=true;$(".crl-msg").textContent="✨ A sorte está girando...";if(!calm())cruise();
 let d;
 try{d=await api("roleta-spin",{method:"POST",body:"{}"})}
 catch(e){
  cancelAnimationFrame(raf);let ok=false;try{state={...state,...await api("roleta-status")};ok=true}catch{}
  ready();$(".crl-msg").textContent=e.refused?e.message:ok&&state.spinsAvailable>0?"A conexão falhou. Confira seus giros e tente de novo.":"A conexão falhou no meio do giro. Se ele foi registrado, a recepção verá o seu prêmio.";return;
 }
 const same=p=>p.name===String(d.prizeName||"").trim();let i=state.wheel.findIndex(p=>p.i===d.prizeIndex&&same(p));if(i<0)i=state.wheel.findIndex(same);const step=360/state.wheel.length;
 await land(i<0?Math.random()*360:360-(i+.5)*step+(Math.random()-.5)*step*.6);
 let left=Math.max(0,state.spinsAvailable-1+(d.retry?1:0));
 try{const n=await api("roleta-status");left=Number(n.spinsAvailable);if(n.wheel?.length>1)state.wheel=n.wheel}catch{}
 state.spinsAvailable=left;await new Promise(r=>setTimeout(r,500));result(d);
}
function result(d){
 const w=$(".crl-win"),again=state.spinsAvailable>0,won=d.prizeType==="prize";
 w.replaceChildren(el("div","ico",d.emoji||(won?"🎉":"🙂")),el("h3","",won?"VOCÊ GANHOU!":d.retry?"MAIS UMA CHANCE!":"QUASE!"),el("strong","",d.prizeName),
  el("p","",won?"Seu prêmio já está registrado. A recepção vai lançar ou entregar para você.":d.retry?"Você ganhou outro giro. Boa sorte!":"Treine hoje e volte amanhã para girar de novo!"));
 const b=el("button","crl-cta",again?"GIRAR DE NOVO":"CONTINUAR");b.type="button";b.onclick=again?()=>{ready();spin()}:close;w.append(b);
 if(won&&!calm())for(let i=0;i<40;i++){const c=el("div","crl-conf");c.style.cssText=`left:${Math.random()*100}%;background:${["#ffe061","#ff41c7","#1bd6c5","#5b8cff","#fff"][i%5]};animation-duration:${1.8+Math.random()*2}s;animation-delay:${Math.random()*.8}s`;w.append(c)}
 lock(false);w.hidden=false;b.focus({preventScroll:true});
}
// Primeiro a abertura e o tutorial de primeiro acesso; só depois a roleta.
function afterSplash(fn){if(document.readyState==="loading"||window.clubPopTourPending?.())return void setTimeout(()=>afterSplash(fn),500);const s=document.getElementById("club-pop-splash");if(!s||s.classList.contains("closing"))return setTimeout(fn,s?800:350);setTimeout(()=>afterSplash(fn),300)}
async function check(){
 mount();if(busy||!root.hidden)return;
 try{
  const d=await api("roleta-status");
  if(!d.enabled||!d.spinsReady||!(d.spinsAvailable>0)||!Array.isArray(d.wheel)||d.wheel.length<2){state=null;fab.hidden=true;return}
  state=d;
  if(store.get()===today())return badge();
  if(waiting)return;waiting=true;
  afterSplash(()=>{waiting=false;if(state&&token()&&root.hidden)open()});
 }catch{state=null;fab.hidden=true}
}
window.ClubRoleta={check,hide(){if(!root)return;cancelAnimationFrame(raf);state=null;busy=false;if(!root.hidden)document.body.style.overflow=overflow;root.hidden=true;fab.hidden=true}};
})();
