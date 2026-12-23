/* Club Pop · Missão Fidelidade: imagem para compartilhar (stories 1080x1920) quando o aluno completa o cartão.
   Tudo é desenhado no próprio celular (canvas); a foto escolhida não é enviada ao servidor. */
(function(){
"use strict";
const THEMES=[
 {id:"pop",name:"Pop",a:"#ff2f7d",b:"#7b2ff7",ink:"#fff",accent:"#ffe47e"},
 {id:"noite",name:"Noite",a:"#151923",b:"#4b2a86",ink:"#fff",accent:"#52dbe8"},
 {id:"sol",name:"Sol",a:"#ffb347",b:"#ff3f6c",ink:"#fff",accent:"#fff3b0"},
 {id:"verde",name:"Verde",a:"#0e4639",b:"#19a66e",ink:"#fff",accent:"#e4f16d"},
 {id:"azul",name:"Azul",a:"#12345a",b:"#1aa3d9",ink:"#fff",accent:"#f9d76c"}
];
const MONTHS=["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
function phrases(o){const m=(MONTHS[o.monthIndex]||"").toUpperCase();return ["CARTÃO COMPLETO! 🎉","FIEL AO POP 💜","MISSÃO CUMPRIDA! 💪",o.days+" AULAS EM "+m+"! 🔥"]}
function rr(g,x,y,w,h,r){g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}
function fit(g,text,max,size,weight){let s=size;do{g.font=weight+" "+s+"px system-ui,-apple-system,Segoe UI,Roboto,sans-serif";s-=2}while(g.measureText(text).width>max&&s>20);}
// o: {name, photo (HTMLImageElement|null), days, need, monthIndex, prize, unit, theme, phrase}
function draw(canvas,o){
 const W=1080,H=1920;canvas.width=W;canvas.height=H;const g=canvas.getContext("2d"),t=THEMES.find(x=>x.id===o.theme)||THEMES[0];
 const bg=g.createLinearGradient(0,0,W,H);bg.addColorStop(0,t.a);bg.addColorStop(1,t.b);g.fillStyle=bg;g.fillRect(0,0,W,H);
 // confete leve
 let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
 for(let i=0;i<70;i++){g.globalAlpha=.18+rnd()*.25;g.fillStyle=[t.accent,"#ffffff",t.a][i%3];const x=rnd()*W,y=rnd()*H*.55;g.save();g.translate(x,y);g.rotate(rnd()*3);g.fillRect(-9,-4,18,8);g.restore()}
 g.globalAlpha=1;g.textAlign="center";g.fillStyle=t.ink;
 g.font="800 40px system-ui,sans-serif";g.fillText("CLUB POP · "+(o.unit==="gym"?"GYM POP":"BIKE POP"),W/2,130);
 fit(g,o.phrase,940,96,"900");g.fillStyle=t.accent;g.fillText(o.phrase,W/2,265);
 // foto
 const cx=W/2,cy=560,R=210;g.save();g.beginPath();g.arc(cx,cy,R+18,0,Math.PI*2);g.fillStyle=t.accent;g.fill();g.beginPath();g.arc(cx,cy,R,0,Math.PI*2);g.clip();
 if(o.photo){const iw=o.photo.naturalWidth||o.photo.width,ih=o.photo.naturalHeight||o.photo.height,s=Math.max(2*R/iw,2*R/ih);g.drawImage(o.photo,cx-iw*s/2,cy-ih*s/2,iw*s,ih*s)}
 else{g.fillStyle="#ffffff33";g.fillRect(cx-R,cy-R,2*R,2*R);g.fillStyle="#fff";g.font="900 170px system-ui,sans-serif";g.textBaseline="middle";g.fillText(String(o.name||"?").trim().slice(0,1).toUpperCase(),cx,cy+8);g.textBaseline="alphabetic"}
 g.restore();
 g.fillStyle=t.ink;fit(g,String(o.name||"").toUpperCase(),940,72,"900");g.fillText(String(o.name||"").toUpperCase(),W/2,880);
 // cartão
 const cxl=90,cw=W-180,cyt=950,ch=610;g.save();g.shadowColor="#0005";g.shadowBlur=40;g.shadowOffsetY=16;rr(g,cxl,cyt,cw,ch,44);g.fillStyle="#ffffff";g.fill();g.restore();
 g.save();rr(g,cxl,cyt,cw,ch,44);g.clip();const hd=g.createLinearGradient(cxl,0,cxl+cw,0);hd.addColorStop(0,"#ffd84d");hd.addColorStop(1,"#ffb347");g.fillStyle=hd;g.fillRect(cxl,cyt,cw,110);g.restore();
 g.fillStyle="#4a1d6e";g.font="900 50px system-ui,sans-serif";g.fillText("★ CARTÃO FIDELIDADE ★",W/2,cyt+73);
 const n=Math.max(1,Math.min(40,o.need|0)),cols=n<=8?4:n<=15?5:6,rows=Math.ceil(n/cols),pad=60,gap=18,cell=Math.min((cw-2*pad-(cols-1)*gap)/cols,(ch-110-150-(rows-1)*gap)/rows);
 const gw=cols*cell+(cols-1)*gap,x0=W/2-gw/2,y0=cyt+140;
 for(let i=0;i<n;i++){const c=i%cols,r=Math.floor(i/cols),x=x0+c*(cell+gap)+cell/2,y=y0+r*(cell+gap)+cell/2,last=i===n-1;
  g.beginPath();g.arc(x,y,cell/2-4,0,Math.PI*2);g.fillStyle=last?"#ffe47e":"#f6f0ff";g.fill();g.lineWidth=7;g.strokeStyle=last?"#e0a800":t.b;g.stroke();g.font=Math.round(cell*.5)+"px serif";g.textBaseline="middle";g.fillText(last?"🎁":(o.unit==="gym"?"💪":"🚲"),x,y+2);g.textBaseline="alphabetic"}
 g.fillStyle="#3b2450";fit(g,(o.days||n)+" aulas em "+(MONTHS[o.monthIndex]||""),cw-80,46,"800");g.fillText((o.days||n)+" aulas em "+(MONTHS[o.monthIndex]||""),W/2,cyt+ch-50);
 // prêmio
 if(o.prize){g.fillStyle=t.ink;fit(g,"Ganhei "+o.prize+"! 🎁",940,56,"900");g.fillText("Ganhei "+o.prize+"! 🎁",W/2,1680)}
 g.globalAlpha=.85;g.font="700 36px system-ui,sans-serif";g.fillText(o.unit==="gym"?"STUDIO GYM POP":"STUDIO BIKE POP",W/2,1830);g.globalAlpha=1;
 return canvas;
}

// Tela de compartilhar (aprovada): cores e frases em cima, imagem no meio, foto/nome/compartilhar embaixo, sem rolar.
function open(d){
 d=d||{};const old=document.getElementById("loyShare");if(old)old.remove();
 let prof={};try{prof=JSON.parse(sessionStorage.getItem("clubpop")||"{}")}catch{}
 const st={theme:"pop",phrase:0,own:null,profile:null,name:[prof.firstName,prof.lastName].filter(Boolean).join(" ").trim()||"Aluno Pop"};
 const base={days:Number(d.days)||Number(d.need)||1,need:Number(d.need)||1,monthIndex:Number.isInteger(Number(d.mi))?Number(d.mi):new Date().getMonth(),prize:String(d.prize||""),unit:d.unit==="gym"?"gym":"bike"};
 const ps=phrases(base);
 const w=document.createElement("div");w.id="loyShare";w.setAttribute("role","dialog");w.setAttribute("aria-modal","true");w.setAttribute("aria-label","Compartilhar conquista");
 w.innerHTML='<style>#loyShare{position:fixed;inset:0;z-index:2147483000;background:#1d1240;color:#fff;font:15px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}#loyShare *{box-sizing:border-box;min-width:0}#loyShare .ls-app{height:100%;height:100dvh;max-width:520px;margin:0 auto;display:flex;flex-direction:column;gap:8px;padding:calc(10px + env(safe-area-inset-top)) 12px calc(10px + env(safe-area-inset-bottom))}#loyShare .ls-top,#loyShare .ls-bot{flex:none;display:grid;gap:8px}#loyShare .ls-row{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:3px;align-items:center}#loyShare .ls-row::-webkit-scrollbar{display:none}#loyShare .ls-chip{flex:none;width:36px;height:36px;border-radius:50%;border:2px solid #fff3;cursor:pointer;padding:0}#loyShare .ls-chip[aria-pressed=true]{outline:3px solid #fff;outline-offset:2px}#loyShare .ls-ph{flex:none;padding:8px 12px;border-radius:99px;border:0;background:#ffffff1f;color:#fff;font-weight:800;font-size:13px;cursor:pointer;min-height:36px;white-space:nowrap}#loyShare .ls-ph[aria-pressed=true]{background:#fff;color:#1d1240}#loyShare .ls-mid{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}#loyShare .ls-mid img{max-width:100%;max-height:100%;border-radius:16px;box-shadow:0 10px 30px #0008}#loyShare .ls-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}#loyShare .ls-btn{min-height:42px;padding:8px;border-radius:12px;border:1px solid #ffffff40;background:#ffffff14;color:#fff;font-weight:800;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;margin:0}#loyShare .ls-btn[aria-pressed=true]{border:2px solid #ffe47e;color:#ffe47e}#loyShare input[type=text]{width:100%;font-size:16px;padding:9px 12px;border:1px solid #ffffff40;border-radius:12px;color:#fff;background:#ffffff14;min-height:42px}#loyShare .ls-main{min-height:48px;border:0;border-radius:14px;background:linear-gradient(90deg,#ff2f7d,#7b2ff7);color:#fff;font-weight:900;font-size:16px;cursor:pointer}#loyShare .ls-x{position:absolute;top:calc(8px + env(safe-area-inset-top));right:10px;width:40px;height:40px;border-radius:50%;border:0;background:#ffffff26;color:#fff;font-size:22px;cursor:pointer;z-index:1}#loyShare .ls-msg{margin:0;text-align:center;font-size:12px;color:#cfc4ef;min-height:15px}@media(max-height:700px){#loyShare .ls-app{gap:6px}#loyShare .ls-btn,#loyShare input[type=text]{min-height:38px;padding:6px 10px}#loyShare .ls-main{min-height:44px}#loyShare .ls-chip{width:32px;height:32px}}</style>'
 +'<button class="ls-x" type="button" aria-label="Fechar">×</button><div class="ls-app"><div class="ls-top"><div class="ls-row" data-r="chips" style="justify-content:center;padding-right:48px;padding-left:48px"></div><div class="ls-row" data-r="phr"></div></div><div class="ls-mid"><img alt="Imagem para compartilhar com o cartão fidelidade completo"></div><div class="ls-bot"><div class="ls-two"><button class="ls-btn" type="button" data-a="perfil" aria-pressed="true">✓ Foto do perfil</button><label class="ls-btn">📷 Trocar foto<input type="file" accept="image/*" hidden></label></div><input type="text" maxlength="30" aria-label="Nome na imagem" placeholder="Seu nome"><button class="ls-main" type="button">↗ COMPARTILHAR</button><p class="ls-msg"></p></div></div>';
 const q=x=>w.querySelector(x),img=q(".ls-mid img"),name=q("input[type=text]"),msg=q(".ls-msg");name.value=st.name;
 q('[data-r="chips"]').innerHTML=THEMES.map(t=>'<button type="button" class="ls-chip" data-t="'+t.id+'" aria-label="Cor '+t.name+'" style="background:linear-gradient(135deg,'+t.a+','+t.b+')"></button>').join("");
 const pr=q('[data-r="phr"]');ps.forEach((t,i)=>{const b=document.createElement("button");b.type="button";b.className="ls-ph";b.dataset.i=i;b.textContent=t;pr.appendChild(b)});
 let canvas=document.createElement("canvas");
 const render=()=>{w.querySelectorAll("[data-t]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.t===st.theme));w.querySelectorAll("[data-i]").forEach(b=>b.setAttribute("aria-pressed",Number(b.dataset.i)===st.phrase));q('[data-a="perfil"]').setAttribute("aria-pressed",!st.own);
  draw(canvas,{...base,name:name.value.trim(),photo:st.own||st.profile,theme:st.theme,phrase:ps[st.phrase]});img.src=canvas.toDataURL("image/jpeg",.9)};
 const close=()=>{w.remove();document.removeEventListener("keydown",esc)},esc=e=>{if(e.key==="Escape")close()};
 q(".ls-x").onclick=close;document.addEventListener("keydown",esc);
 q('[data-r="chips"]').onclick=e=>{const b=e.target.closest("[data-t]");if(b){st.theme=b.dataset.t;render()}};
 pr.onclick=e=>{const b=e.target.closest("[data-i]");if(b){st.phrase=Number(b.dataset.i);render()}};
 q('[data-a="perfil"]').onclick=()=>{st.own=null;render();if(!st.profile)msg.textContent="Você ainda não tem foto no perfil. Toque em Trocar foto para escolher uma."};
 q('input[type=file]').onchange=e=>{const f=e.target.files[0];if(!f)return;const im=new Image();im.onload=()=>{st.own=im;msg.textContent="";render()};im.onerror=()=>{msg.textContent="Não consegui abrir essa foto. Tente outra."};im.src=URL.createObjectURL(f)};
 name.addEventListener("input",render);
 q(".ls-main").onclick=async()=>{msg.textContent="Preparando imagem...";try{const blob=await new Promise(r=>canvas.toBlob(r,"image/png"));if(!blob)throw Error("png");const file=new File([blob],"club-pop-cartao-fidelidade.png",{type:"image/png"});
  if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:"Meu Cartão Fidelidade Club Pop"});msg.textContent="Compartilhamento aberto."}
  else{const u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),5000);msg.textContent="Imagem salva. Poste nas suas redes!"}}
  catch(e){msg.textContent=e&&e.name==="AbortError"?"Compartilhamento cancelado.":"Não foi possível compartilhar. Segure o dedo na imagem para salvar."}};
 document.body.appendChild(w);render();
 (async()=>{try{const token=sessionStorage.getItem("clubpop_token");if(!token)return;const r=await fetch("/api/auth?route=profile-photo",{headers:{Authorization:"Bearer "+token},cache:"no-store"});if(!r.ok)return;const j=await r.json();if(!j.ok||!/^\/api\/profile-photo\/image\/[0-9a-f-]{36}$/i.test(String(j.photoUrl||"")))return;const im=new Image();im.src=j.photoUrl;await im.decode();st.profile=im;if(document.body.contains(w))render()}catch{}})();
}
window.LoyaltyShare={THEMES,phrases,draw,open};
})();
