// Playlists especiais · imagem 9:16 para stories (1080×1920).
// Motor compartilhado: admin-playlists.html usa window.PlaylistStory; o protótipo em prototipos/ mostra todas as variações.
// Modelos × paletas × fundos × fontes × frases, com sorteio e rodízio semanal para a divulgação não ficar repetitiva.
(function(root){
const W=1080,H=1920;
// ---------- paletas ----------
const PALS=[
 {id:'roxo',name:'Roxo Bike Pop',b1:'#2a0e52',b2:'#7b3fd1',acc:'#ff8fd1',deep:'#5b23a8'},
 {id:'pink',name:'Pink',b1:'#8e0f57',b2:'#ff4fb6',acc:'#ffe14d',deep:'#c2186b'},
 {id:'neon',name:'Preto + Neon',b1:'#0d0c14',b2:'#251c3d',acc:'#c6ff3d',deep:'#6b2bd9'},
 {id:'azul',name:'Azul Club',b1:'#063e73',b2:'#18a8e0',acc:'#ffe14d',deep:'#0b5fa8'},
 {id:'claro',name:'Branco + Roxo',b1:'#ffffff',b2:'#efe6ff',acc:'#e8449b',deep:'#5b23a8',light:1},
 {id:'sunset',name:'Pôr do sol',b1:'#ff3d6e',b2:'#ffb347',acc:'#fff27a',deep:'#c2284f'},
 {id:'lima',name:'Verde lima',b1:'#0b3326',b2:'#1f8a5b',acc:'#d4ff3a',deep:'#0f6b45'},
 {id:'laranja',name:'Laranja',b1:'#ff5a00',b2:'#ff2e63',acc:'#fff04d',deep:'#c1272d'},
 {id:'creme',name:'Creme retrô',b1:'#fff4e0',b2:'#ffd9a8',acc:'#ff3d7f',deep:'#2b1a4a',light:1},
 {id:'holo',name:'Holográfico',b1:'#6a5cff',b2:'#4fd1c5',acc:'#fff27a',deep:'#3d2b8f'},
 {id:'rock',name:'Vermelho rock',b1:'#120000',b2:'#4a0b0b',acc:'#ff3b30',deep:'#b51414'},
 {id:'noite',name:'Noite pink',b1:'#000000',b2:'#1a1030',acc:'#ff2bd6',deep:'#8a1fff'}];
const BY_RHYTHM={funk:'pink',pop:'roxo',rock:'rock',sertanejo:'creme','eletrônica':'neon',eletronica:'neon','axé':'laranja',axe:'laranja',mpb:'lima',pagode:'sunset',samba:'sunset',hits:'holo'};
// ---------- fontes, fundos, frases ----------
const FAM={sans:'Inter, Roboto, system-ui, sans-serif',impacto:'Anton, "Bebas Neue", Impact, "Arial Narrow", sans-serif',marcador:'"Permanent Marker", "Comic Sans MS", cursive',retro:'"Archivo Black", "Arial Black", Inter, sans-serif',maquina:'"Space Mono", "Courier New", monospace'};
const FONTS=[['auto','Automática','do modelo'],['sans','Moderna','Inter'],['impacto','Impacto','condensada'],['retro','Retrô','pesada'],['marcador','Marcador','à mão'],['maquina','Máquina','mono']];
const BGS=[['gradiente','Gradiente'],['ondas','Ondas'],['grade','Grade'],['bolinhas','Bolinhas'],['raios','Raios'],['confete','Confete'],['listras','Listras'],['blobs','Manchas']];
const KICKS=['BIKE POP · PLAYLISTS ESPECIAIS','VOCÊ PEDIU, A GENTE TOCA','AULA TEMÁTICA NO BIKE POP','PREPARA O FÔLEGO','A TRILHA SONORA DO PEDAL','O RITMO QUE VOCÊ ESCOLHEU'];
const CTAS=['Garanta sua bike no app','Reserve sua bike no app','Corre que lota! Reserve no app','Sua bike te espera · reserve no app','Chama a turma e reserva no app'];
const MODELS=[
 {id:'cards',name:'Cartões',desc:'leitura fácil',per:5},
 {id:'lineup',name:'Line-up',desc:'cartaz de show',per:6,font:'impacto'},
 {id:'tickets',name:'Ingressos',desc:'cada aula um ingresso',per:5},
 {id:'hero',name:'Destaque',desc:'1 aula por imagem',per:1,font:'retro'},
 {id:'vinil',name:'Vinil',desc:'disco + lado A',per:4,font:'retro'},
 {id:'cassete',name:'Fita K7',desc:'nostalgia',per:4,font:'marcador'},
 {id:'setlist',name:'Setlist',desc:'papel de palco',per:5,font:'marcador'},
 {id:'poster',name:'Pôster',desc:'nome gigante',per:3,font:'impacto'},
 {id:'player',name:'Player',desc:'tocando agora',per:3,font:'sans'},
 {id:'calendario',name:'Calendário',desc:'dias marcados',per:4,font:'retro'},
 {id:'neon',name:'Neon',desc:'letreiro luminoso',per:4,font:'marcador'},
 {id:'revista',name:'Revista',desc:'capa de edição',per:4,font:'impacto'},
 {id:'contagem',name:'Contagem',desc:'faltam X dias',per:1,font:'impacto'},
 {id:'equalizador',name:'Equalizador',desc:'barras de som',per:5,font:'impacto'},
 {id:'conversa',name:'Conversa',desc:'balões de chat',per:2,font:'sans'}];

const WD=['DOM','SEG','TER','QUA','QUI','SEX','SÁB'],WDL=['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'],MO=['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'],MOL=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
function hash(s){let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function rng(seed){let a=hash(seed);return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function norm(t){const d=new Date(t.class_date+'T12:00:00');return{...t,d,wd:WD[d.getDay()],wdl:WDL[d.getDay()],day:t.class_date.slice(8,10),mon:MO[d.getMonth()],dm:t.class_date.slice(8,10)+'/'+t.class_date.slice(5,7),time:String(t.class_time||'').slice(0,5),who:t.evo_teacher||t.teacher_name||'',title:t.playlist_name||t.class_name,name:t.class_name||t.playlist_name||'',line:(t.class_name||t.playlist_name||'')+((t.evo_teacher||t.teacher_name)?' com '+(t.evo_teacher||t.teacher_name):''),meta:[t.rhythm,t.artists].filter(Boolean).join(' · ')}}
function palFor(id,list){if(id==='auto'){const r=String(list[0]?.rhythm||'').toLowerCase();id=BY_RHYTHM[r]||'roxo'}const P={...PALS.find(p=>p.id===id)||PALS[0]};P.head=P.light?'#1b1430':'#ffffff';P.sub=P.light?P.deep:'#ffffffde';P.ink='#1b1430';return P}
function mainTitle(list){const A=new Set(list.map(t=>t.artists)),N=new Set(list.map(t=>t.class_name));if(N.size===1&&list[0].class_name)return list[0].class_name;if(A.size===1&&list[0].artists&&!String(list[0].artists).includes(','))return list[0].artists;return 'Playlists especiais'}
function pagesOf(list,m){const per=MODELS.find(x=>x.id===m).per,P=[];for(let i=0;i<list.length;i+=per)P.push(list.slice(i,i+per));return P}
// ---------- motor de desenho ----------
function tools(x){
 const F=(w,s,f)=>w+' '+s+'px '+(f||FAM.sans);
 const T=(t,X,Y,s,col,w=800,al='left',f)=>{x.font=F(w,s,f);x.fillStyle=col;x.textAlign=al;x.fillText(t,X,Y)};
 const fit=(t,max,size,w=900,f,min=26)=>{let z=size;x.font=F(w,z,f);while(z>min&&x.measureText(t).width>max){z-=2;x.font=F(w,z,f)}return z};
 const ell=(t,max,size,w=600,f)=>{t=String(t);x.font=F(w,size,f);if(x.measureText(t).width<=max)return t;let s=t;while(s.length>3&&x.measureText(s+'…').width>max)s=s.slice(0,-1);return s.replace(/[,\s·]+$/,'')+'…'};
 const rr=(X,Y,w,h,r,col)=>{x.fillStyle=col;x.beginPath();x.roundRect(X,Y,w,h,r);x.fill()};
 const wrap=(t,maxW,size,w=800,f)=>{x.font=F(w,size,f);const ws=String(t||'').split(/\s+/),L=[];let c='';for(const wd of ws){const tt=c?c+' '+wd:wd;if(x.measureText(tt).width>maxW&&c){L.push(c);c=wd}else c=tt}if(c)L.push(c);return L};
 const circ=(X,Y,r,col)=>{x.fillStyle=col;x.beginPath();x.arc(X,Y,r,0,Math.PI*2);x.fill()};
 return{x,F,T,fit,ell,rr,wrap,circ};
}
function drawBg(G,P,kind,R){const{x}=G;const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,P.b1);g.addColorStop(1,P.b2);x.fillStyle=g;x.fillRect(0,0,W,H);
 const soft=P.light?P.deep+'14':'#ffffff14',soft2=P.light?P.deep+'22':'#ffffff22';
 if(kind==='gradiente'){x.fillStyle=soft;for(let i=0;i<8;i++){x.beginPath();x.arc(990-i*36,170+i*10,250-i*24,0,Math.PI*2);x.fill()}}
 else if(kind==='ondas'){x.lineWidth=6;for(let k=0;k<9;k++){x.strokeStyle=k%3?soft:soft2;x.beginPath();for(let X=-20;X<=W+20;X+=20){const Y=300+k*190+Math.sin(X/140+k)*50;X<0?x.moveTo(X,Y):x.lineTo(X,Y)}x.stroke()}}
 else if(kind==='grade'){x.strokeStyle=soft;x.lineWidth=2;for(let X=0;X<=W;X+=90){x.beginPath();x.moveTo(X,0);x.lineTo(X,H);x.stroke()}for(let Y=0;Y<=H;Y+=90){x.beginPath();x.moveTo(0,Y);x.lineTo(W,Y);x.stroke()}}
 else if(kind==='bolinhas'){for(let Y=20;Y<H;Y+=46)for(let X=20;X<W;X+=46){const r=2+10*Math.max(0,(X/W+Y/H)-.9);if(r>2.2)G.circ(X+(Y/46%2)*23,Y,r,soft2)}}
 else if(kind==='raios'){x.save();x.translate(W*.85,H*.12);x.fillStyle=soft;for(let i=0;i<24;i+=2){x.beginPath();x.moveTo(0,0);x.arc(0,0,2600,i*Math.PI/12,(i+1)*Math.PI/12);x.closePath();x.fill()}x.restore()}
 else if(kind==='confete'){const C=[P.acc,'#ffffff',P.deep,'#ffe14d','#4df3ff'];for(let i=0;i<70;i++){x.save();x.translate(R()*W,R()*H);x.rotate(R()*6.3);x.globalAlpha=.35+R()*.35;x.fillStyle=C[i%C.length];R()>.5?x.fillRect(-12,-5,24,10):(x.beginPath(),x.arc(0,0,7,0,7),x.fill());x.restore()}x.globalAlpha=1}
 else if(kind==='listras'){x.save();x.rotate(-Math.PI/5);x.fillStyle=soft;for(let i=-40;i<40;i++)x.fillRect(i*120,-3000,46,6000);x.restore()}
 else if(kind==='blobs'){const C=[P.acc,P.deep,'#ffffff'];for(let i=0;i<5;i++){const gx=R()*W,gy=R()*H,r=300+R()*350,rg=x.createRadialGradient(gx,gy,0,gx,gy,r);rg.addColorStop(0,C[i%3]+'55');rg.addColorStop(1,C[i%3]+'00');x.fillStyle=rg;x.fillRect(0,0,W,H)}}
}
function header(G,C,{title=true,y=150,size=110}={}){const{P}=C;G.T(C.kick,80,y,30,P.light?P.deep:P.acc,900);if(!title)return y;
 const z=G.fit(C.title,920,size,900,C.disp);G.T(G.ell(C.title,920,z,900,C.disp),80,y+z+12,z,P.head,900,'left',C.disp);
 const sub=C.label+' · '+C.count;G.T(sub,80,y+z+82,G.fit(sub,920,38,700),P.sub,700);return y+z+82}
function cta(G,C,y=1690){const{P}=C;G.rr(80,y,920,104,52,P.light?P.deep:'#ffffff');const z=G.fit(C.cta,860,40,900);G.T(C.cta,540,y+66,z,P.light?'#ffffff':P.deep,900,'center');G.T('Você escolheu. A gente pedala! · Bike Pop',540,y+150,28,P.sub,700,'center')}
function chipsRow(G,C,text,X,Y,max=920,bg,fg){const{x}=G;let xx=X;for(const a of String(text||'').split(/\s*[,;]\s*/).filter(Boolean).slice(0,4)){x.font=G.F(800,32);const w=x.measureText(a).width+56;if(xx+w>X+max)break;G.rr(xx,Y-44,w,64,32,bg);G.T(a,xx+28,Y,32,fg,800);xx+=w+14}}

const DRAW={
 cards(G,C,items){const{P,x}=C;header(G,C);const top=420,foot=1650,gap=24,h=Math.min(230,Math.floor((foot-top-gap*(items.length-1))/items.length)),y0=top+Math.max(0,Math.round((foot-top-(items.length*(h+gap)-gap))/2*.8));
  items.forEach((t,i)=>{const y=y0+i*(h+gap);G.rr(80,y,920,h,34,'#fff');G.rr(104,y+24,150,h-48,26,P.deep);G.T(t.wd,179,y+h/2-34,28,'#fff',800,'center');G.T(t.day,179,y+h/2+22,66,'#fff',900,'center');G.T(t.mon,179,y+h/2+62,26,'#fff',800,'center');
   let tw=690;if(t.rhythm){const tag=t.rhythm.toUpperCase();x.font=G.F(800,26);const w=x.measureText(tag).width+32,tx=976-w;G.rr(tx,y+32,w,46,12,P.deep+'18');G.T(tag,tx+w/2,y+64,26,P.deep,800,'center');tw=tx-304}
   const z=G.fit(t.title,tw,48,900,C.disp);G.T(G.ell(t.title,tw,z,900,C.disp),286,y+79,z,P.ink,900,'left',C.disp);G.T([t.time,t.who].join(' · '),286,y+130,32,P.deep,800);if(t.artists)G.T(G.ell('♫ '+t.artists,690,28),286,y+179,28,'#4a4160',600)})},
 lineup(G,C,items){const{P,x}=C;header(G,C);const top=440,h=200;items.forEach((t,i)=>{const y=top+i*h;x.fillStyle=P.light?P.deep+'33':'#ffffff3d';x.fillRect(80,y,920,3);
   G.T(t.time,80,y+100,84,P.light?P.deep:P.acc,900,'left',C.disp);G.T(t.wd+' '+t.dm,80,y+150,28,P.sub,800);G.T(G.ell(t.line,620,52,900,C.disp),360,y+92,G.fit(t.line,620,52,900,C.disp),P.head,900,'left',C.disp);if(t.meta)G.T(G.ell(t.meta,620,32),360,y+146,32,P.sub,600)})},
 tickets(G,C,items){const{P,x}=C;header(G,C);const top=440,gap=24,h=Math.min(220,Math.floor((1650-top-gap*(items.length-1))/items.length));items.forEach((t,i)=>{const y=top+i*(h+gap),ink=P.light?'#fff':P.ink,sub=P.light?'#f3ecff':P.deep;G.rr(80,y,920,h,30,P.light?P.deep:'#fff');
   G.circ(330,y,22,P.light?'#fff':P.b1);G.circ(330,y+h,22,P.light?'#fff':P.b2);x.setLineDash([12,12]);x.strokeStyle=P.light?'#ffffff80':P.deep+'66';x.lineWidth=3;x.beginPath();x.moveTo(330,y+30);x.lineTo(330,y+h-30);x.stroke();x.setLineDash([]);
   G.T(t.time,205,y+h/2+6,58,ink,900,'center',C.disp);G.T(t.wd+' '+t.dm,205,y+h/2+54,26,sub,800,'center');G.T(G.ell(t.name,600,48,900,C.disp),370,y+86,G.fit(t.name,600,48,900,C.disp),ink,900,'left',C.disp);G.T(G.ell((t.rhythm?t.rhythm+' · ':'')+'com '+t.who,600,30,700),370,y+130,30,sub,700);if(t.artists)G.T(G.ell('♫ '+t.artists,600,28),370,y+176,28,sub,600);
   G.T('ADMIT ONE',960,y+h-22,18,sub,800,'right')})},
 hero(G,C,[t]){const{P,x}=C;G.T(C.kick,80,150,30,P.light?P.deep:P.acc,900);x.save();x.translate(820,660);for(let r=420;r>60;r-=26){x.strokeStyle=P.light?P.deep+'1f':'#ffffff1c';x.lineWidth=10;x.beginPath();x.arc(0,0,r,0,7);x.stroke()}G.circ(0,0,90,P.acc);x.restore();
  G.T(t.wdl+', '+t.dm,80,1040,46,P.sub,800);G.T(t.time,80,1150,110,P.head,900,'left',C.disp);const L=G.wrap(t.line,920,110,900,C.disp).slice(0,3);L.forEach((l,k)=>G.T(l,80,1290+k*118,G.fit(l,920,110,900,C.disp),P.head,900,'left',C.disp));
  const y=1290+L.length*118;G.T(G.ell([t.rhythm,t.playlist_name&&t.playlist_name!==t.name?t.playlist_name:''].filter(Boolean).join(' · '),920,42,800),80,y,42,P.light?P.deep:P.acc,800);chipsRow(G,C,t.artists,80,y+90,920,P.light?P.deep+'1a':'#ffffff26',P.head)},
 vinil(G,C,items){const{P,x}=C;G.T(C.kick,540,140,30,P.light?P.deep:P.acc,900,'center');const cx=540,cy=640,R=410;
  x.save();x.shadowColor='#0007';x.shadowBlur=50;G.circ(cx,cy,R,'#111');x.restore();for(let r=R-14;r>170;r-=9){x.strokeStyle=r%2?'#ffffff12':'#00000040';x.lineWidth=2;x.beginPath();x.arc(cx,cy,r,0,7);x.stroke()}
  x.strokeStyle='#ffffff30';x.lineWidth=26;x.beginPath();x.arc(cx,cy,R-80,-2.4,-1.8);x.stroke();x.beginPath();x.arc(cx,cy,R-80,.7,1.3);x.stroke();
  G.circ(cx,cy,165,P.acc);G.circ(cx,cy,150,P.deep);G.T('BIKE POP',cx,cy-88,24,'#ffffffcc',900,'center');const z=G.fit(C.title,250,60,900,C.disp);G.T(C.title,cx,cy-22,z,'#fff',900,'center',C.disp);G.circ(cx,cy+28,12,P.b1);G.T('LADO A · '+C.count.toUpperCase(),cx,cy+92,G.fit('LADO A · '+C.count.toUpperCase(),240,18,800),'#ffffffcc',800,'center');
  G.T(C.label,540,1130,G.fit(C.label,920,36,700),P.sub,700,'center');const top=1180;items.forEach((t,i)=>{const y=top+i*112;x.fillStyle=P.light?P.deep+'2a':'#ffffff30';x.fillRect(80,y,920,2);
   G.T('A'+(i+1),80,y+70,44,P.light?P.deep:P.acc,900,'left',C.disp);G.T(G.ell(t.wd+' '+t.dm+' · '+t.time,560,40,900),190,y+56,40,P.head,900);G.T(G.ell(t.line+(t.rhythm?' · '+t.rhythm:'')+(t.artists&&t.artists!==C.title?' · '+t.artists:''),800,28,600),190,y+94,28,P.sub,600)})},
 cassete(G,C,items){const{P,x}=C;G.T(C.kick,80,150,30,P.light?P.deep:P.acc,900);G.T(C.label+' · '+C.count,80,210,G.fit(C.label+' · '+C.count,920,36,700),P.sub,700);
  x.save();x.translate(540,640);x.rotate(-.03);x.shadowColor='#0006';x.shadowBlur=40;G.rr(-450,-330,900,600,40,'#1e1b26');x.restore();x.save();x.translate(540,640);x.rotate(-.03);
  G.rr(-410,-290,820,270,20,'#fff6dc');x.fillStyle=P.acc;x.fillRect(-410,-120,820,26);x.strokeStyle='#d8c9a6';x.lineWidth=2;for(let k=0;k<3;k++){x.beginPath();x.moveTo(-380,-200+k*40);x.lineTo(380,-200+k*40);x.stroke()}
  const z=G.fit(C.title,740,96,900,FAM.marcador);G.T(C.title,0,-180,z,P.deep,900,'center',FAM.marcador);G.T('A',-380,-140,30,'#1e1b26',900);
  G.rr(-260,10,520,150,75,'#0d0c12');for(const X of [-170,170]){G.circ(X,85,62,'#f4f0e8');G.circ(X,85,26,'#1e1b26');x.fillStyle='#f4f0e8';for(let k=0;k<6;k++){x.save();x.translate(X,85);x.rotate(k*Math.PI/3);x.fillRect(-5,-30,10,10);x.restore()}}
  x.fillStyle='#ffffff20';x.fillRect(-90,40,180,90);x.beginPath();x.moveTo(-300,270);x.lineTo(-240,200);x.lineTo(240,200);x.lineTo(300,270);x.fillStyle='#2b2735';x.fill();x.restore();
  const top=1050;items.forEach((t,i)=>{const y=top+i*148;G.rr(80,y,920,128,24,P.light?P.deep+'12':'#ffffff1f');G.T(t.time,120,y+80,56,P.light?P.deep:P.acc,900,'left',C.disp);G.T(t.wd+' '+t.dm,320,y+56,34,P.head,900);G.T(G.ell(t.line+(t.rhythm?' · '+t.rhythm:''),640,28,600),320,y+98,28,P.sub,600)})},
 setlist(G,C,items){const{P,x}=C;G.T(C.kick,80,150,30,P.light?P.deep:P.acc,900);x.save();x.translate(540,960);x.rotate(-.025);x.shadowColor='#0005';x.shadowBlur=36;G.rr(-440,-700,880,1340,8,'#fffdf4');x.restore();
  x.save();x.translate(540,960);x.rotate(-.025);x.strokeStyle='#a8c8ff66';x.lineWidth=2;for(let Y=-420;Y<600;Y+=78){x.beginPath();x.moveTo(-400,Y);x.lineTo(400,Y);x.stroke()}x.strokeStyle='#ff8a8a88';x.beginPath();x.moveTo(-330,-690);x.lineTo(-330,630);x.stroke();
  for(const X of [-360,300]){x.save();x.translate(X,-700);x.rotate(X<0?-.3:.3);x.fillStyle=P.acc+'aa';x.fillRect(-70,-24,140,48);x.restore()}
  G.T('SETLIST · BIKE POP',-300,-600,30,'#8a7f9a',800,'left',FAM.maquina);const z=G.fit(C.title,700,96,900,C.disp);G.T(C.title,-300,-490,z,P.deep,900,'left',C.disp);G.T(C.label,-300,-430,30,'#6b6080',700,'left',FAM.maquina);
  items.forEach((t,i)=>{const Y=-330+i*190;G.T(String(i+1),-385,Y+10,54,P.acc,900,'left',FAM.marcador);G.T(t.wd+' '+t.dm+' — '+t.time,-300,Y,46,'#1b1430',900,'left',FAM.marcador);G.T(G.ell(t.line+(t.meta?' · '+t.meta:''),680,28,700,FAM.maquina),-300,Y+56,28,'#4a4160',700,'left',FAM.maquina)});
  x.save();x.translate(250,560);x.rotate(.2);x.strokeStyle=P.acc;x.lineWidth=6;x.beginPath();x.ellipse(0,0,150,52,0,0,7);x.stroke();G.T('ENCORE!',0,14,38,P.acc,900,'center',FAM.marcador);x.restore();x.restore()},
 poster(G,C,items){const{P,x}=C;G.T(C.kick,80,150,30,P.light?P.deep:P.acc,900);const word=C.title.toUpperCase(),z=G.fit(word,920,300,900,C.disp,60);let y=240+z*.85;
  for(let k=0;k<12&&y<1290;k++){x.font=G.F(900,z,C.disp);x.textAlign='left';if(k%2===0){x.fillStyle=k===2?P.acc:P.head;x.fillText(word,80,y)}else{x.strokeStyle=P.head;x.lineWidth=4;x.strokeText(word,80,y)}y+=z*.92}
  G.rr(0,1320,W,330,0,P.acc);const ink=P.light?'#fff':P.deep;const ink2=P.light?'#fff':P.b1;G.T(C.label.toUpperCase()+' · '+C.count.toUpperCase(),80,1380,28,ink2,900);
  items.forEach((t,i)=>G.T(G.ell(t.wd+' '+t.dm+' · '+t.time+' · '+t.who.toUpperCase(),920,64,900,C.disp),80,1470+i*80,G.fit(t.wd+' '+t.dm+' · '+t.time+' · '+t.who.toUpperCase(),920,64,900,C.disp),ink,900,'left',C.disp))},
 player(G,C,items){const{P,x}=C;const t0=items[0];G.T(C.kick,540,140,30,P.light?P.deep:P.acc,900,'center');G.T('TOCANDO NO BIKE POP',540,190,24,P.sub,800,'center');
  x.save();x.shadowColor='#0006';x.shadowBlur=60;G.rr(160,240,760,760,32,P.deep);x.restore();x.save();x.beginPath();x.roundRect(160,240,760,760,32);x.clip();
  const g=x.createLinearGradient(160,240,920,1000);g.addColorStop(0,P.deep);g.addColorStop(1,P.acc);x.fillStyle=g;x.fillRect(160,240,760,760);for(let r=60;r<900;r+=70){x.strokeStyle='#ffffff22';x.lineWidth=18;x.beginPath();x.arc(920,1000,r,0,7);x.stroke()}
  G.T('PLAYLIST ESPECIAL',210,320,28,'#ffffffd0',900);const L=G.wrap(C.title.toUpperCase(),660,130,900,C.disp).slice(0,3);L.forEach((l,k)=>G.T(l,210,450+k*130,G.fit(l,660,130,900,C.disp),'#fff',900,'left',C.disp));x.restore();
  G.T(G.ell(C.title,760,64,900,C.disp),160,1100,G.fit(C.title,760,64,900,C.disp),P.head,900,'left',C.disp);G.T(G.ell([t0.rhythm,'com '+t0.who].filter(Boolean).join(' · '),700,34,700),160,1150,34,P.sub,700);
  G.circ(880,1090,30,P.acc);G.T('♥',880,1102,34,P.light?'#fff':P.deep,900,'center');
  G.rr(160,1200,760,10,5,P.light?P.deep+'30':'#ffffff40');G.rr(160,1200,280,10,5,P.head);G.circ(440,1205,16,P.head);G.T(t0.wd+' '+t0.dm,160,1250,24,P.sub,700);G.T(t0.time,920,1250,24,P.sub,700,'right');
  const cy=1340;x.fillStyle=P.head;const tri=(X,dir,s)=>{x.beginPath();x.moveTo(X,cy-s);x.lineTo(X+dir*s*1.4,cy);x.lineTo(X,cy+s);x.fill()};tri(400,-1,22);x.fillRect(370,cy-22,7,44);tri(680,1,22);x.fillRect(703,cy-22,7,44);G.circ(540,cy,64,P.head);x.fillStyle=P.light?'#fff':P.deep;x.beginPath();x.moveTo(522,cy-28);x.lineTo(560,cy);x.lineTo(522,cy+28);x.fill();
  G.T('PRÓXIMAS AULAS',160,1460,26,P.light?P.deep:P.acc,900);items.forEach((t,i)=>G.T(G.ell(t.wd+' '+t.dm+' · '+t.time+' · '+t.line,760,32,700),160,1510+i*50,32,P.head,700))},
 calendario(G,C,items,all){const{P,x}=C;const by=header(G,C,{size:96});const d0=items[0].d,yr=d0.getFullYear(),mo=d0.getMonth(),first=new Date(yr,mo,1).getDay(),days=new Date(yr,mo+1,0).getDate();const marked=new Set(all.filter(t=>t.d.getMonth()===mo).map(t=>+t.day));
  const cw=130,x0=85,y0=by+70;['D','S','T','Q','Q','S','S'].forEach((d,i)=>G.T(d,x0+i*cw+cw/2,y0,28,P.sub,900,'center'));const ch=104;
  for(let dn=1;dn<=days;dn++){const k=first+dn-1,cx=x0+(k%7)*cw+cw/2,cy=y0+50+Math.floor(k/7)*ch+30;if(marked.has(dn)){G.circ(cx,cy-12,48,P.acc);G.T(dn,cx,cy+6,42,P.light?'#fff':P.deep,900,'center')}else G.T(dn,cx,cy+4,34,P.light?P.deep+'88':'#ffffff88',700,'center')}
  const rows=Math.ceil((first+days)/7),ly=y0+70+rows*ch+20;items.forEach((t,i)=>{const y=ly+i*104;if(y>1560)return;G.rr(80,y,920,88,44,P.light?P.deep+'14':'#ffffff22');G.rr(92,y+12,150,64,32,P.acc);G.T(t.dm,167,y+56,34,P.light?'#fff':P.deep,900,'center');G.T(G.ell(t.time+' · '+t.line,720,34,800),266,y+57,34,P.head,800)})},
 neon(G,C,items){const{P,x}=C;x.fillStyle='#000000a8';x.fillRect(0,0,W,H);const c1=P.acc,c2=P.light||P.id==='claro'?'#ff4fd8':(P.id==='neon'?'#ff4fd8':'#4df3ff');
  const glow=(fn,col,b=34)=>{x.save();x.shadowColor=col;x.shadowBlur=b;fn();x.shadowBlur=b/2;fn();x.restore()};
  glow(()=>{x.strokeStyle=c2;x.lineWidth=8;x.beginPath();x.roundRect(60,220,960,1400,40);x.stroke()},c2);
  glow(()=>G.T(C.kick,540,170,30,c1,900,'center'),c1,20);const z=G.fit(C.title,820,150,900,C.disp);glow(()=>{x.font=G.F(900,z,C.disp);x.textAlign='center';x.strokeStyle=c1;x.lineWidth=5;x.strokeText(C.title,540,460);x.fillStyle='#fffbe8';x.fillText(C.title,540,460)},c1,40);
  glow(()=>G.T(C.label.toUpperCase(),540,550,32,c2,800,'center'),c2,16);
  items.forEach((t,i)=>{const y=670+i*200;glow(()=>G.T(t.time,140,y+70,86,c2,900,'left',C.disp),c2,30);G.T(t.wd+' '+t.dm,140,y+118,28,'#ffffffcc',800);G.T(G.ell(t.line,520,44,900),440,y+50,44,'#fff',900);if(t.meta)G.T(G.ell('♫ '+t.meta,520,30),440,y+100,30,'#ffffffaa',600)});
  glow(()=>{x.strokeStyle=c1;x.lineWidth=6;x.beginPath();x.arc(900,1530,50,0,7);x.stroke();x.beginPath();x.arc(900,1530,15,0,7);x.stroke()},c1)},
 revista(G,C,items,all,R){const{P,x}=C;G.T('EDIÇÃO '+C.label.toUpperCase()+'  ·  GRÁTIS NO APP',80,110,24,P.sub,800);const mz=G.fit('BIKE POP',920,300,900,C.disp);G.T('BIKE POP',540,110+mz*.95,mz,P.head,900,'center',C.disp);
  x.fillStyle=P.acc;x.fillRect(80,140+mz,920,8);G.T(C.kick,80,200+mz,28,P.light?P.deep:P.acc,900);
  const tz=G.fit(C.title.split(' ').sort((a,b)=>b.length-a.length)[0],620,170,900,C.disp,60);const L=G.wrap(C.title,620,tz,900,C.disp).slice(0,2);L.forEach((l,k)=>G.T(l,80,262+mz+tz*.85+k*tz*.95,tz,P.head,900,'left',C.disp));
  x.save();x.translate(860,280+mz+tz*.5);x.rotate(.2);G.circ(0,0,120,P.acc);G.T(C.count.split(' ')[0],0,-6,90,P.light?'#fff':P.deep,900,'center',C.disp);G.T(C.count.split(' ').slice(1).join(' ').toUpperCase(),0,40,20,P.light?'#fff':P.deep,900,'center');x.restore();
  let y=350+mz+tz*.85+L.length*tz*.95;items.forEach((t,i)=>{G.T(t.wd+' '+t.dm+' · '+t.time,80,y,30,P.light?P.deep:P.acc,900);G.T(G.ell(i===0?'EXCLUSIVO: '+t.who+' comanda o pedal':t.line,900,46,900),80,y+56,46,P.head,900);y+=140});
  const bx=780,by=1520;G.rr(bx-20,by-20,240,150,8,'#fff');for(let X=bx;X<bx+200;){const w=1+Math.floor(R()*5);x.fillStyle='#111';x.fillRect(X,by,w,90);X+=w+1+Math.floor(R()*4)}G.T('7 891234 567890',bx+100,by+120,16,'#111',700,'center',FAM.maquina)},
 contagem(G,C,[t],all,R,today){const{P,x}=C;G.T(C.kick,80,150,30,P.light?P.deep:P.acc,900);const n=Math.round((t.d-today)/864e5);
  let top,big,bot;if(n<0){top='FOI DEMAIS!';big='♥';bot='VEM AÍ MAIS'}else if(n===0){top='É';big='HOJE';bot='SE PREPARA!'}else if(n===1){top='É';big='AMANHÃ';bot='SE PREPARA!'}else{top='FALTAM';big=String(n);bot='DIAS'}
  G.T(top,540,470,96,P.head,900,'center',C.disp);const bz=G.fit(big,920,560,900,C.disp,80);x.save();x.shadowColor='#0005';x.shadowBlur=30;G.T(big,540,520+bz*.82,bz,P.acc,900,'center',C.disp);x.restore();const yb=560+bz*.82;G.T(bot,540,yb+100,110,P.head,900,'center',C.disp);
  const tz=G.fit(t.name,920,66,900,C.disp);G.T(t.name,540,yb+240,tz,P.head,900,'center',C.disp);const ct=t.wdl+', '+t.dm+' · '+t.time+' · com '+t.who+(t.rhythm?' · '+t.rhythm:'');G.T(ct,540,yb+310,G.fit(ct,920,38,700),P.sub,700,'center')},
 equalizador(G,C,items,all,R){const{P,x}=C;const by=header(G,C);const base=by+520,n=22,bw=34,gap=(920-n*bw)/(n-1);for(let i=0;i<n;i++){const h=80+Math.abs(Math.sin(i*.7))*260+R()*120;const g=x.createLinearGradient(0,base-h,0,base);g.addColorStop(0,P.acc);g.addColorStop(1,P.light?P.deep:'#ffffff');x.fillStyle=g;for(let y=base-h;y<base;y+=22){x.beginPath();x.roundRect(80+i*(bw+gap),y,bw,16,4);x.fill()}}
  const top=base+60,rh=Math.min(150,Math.floor((1640-top)/items.length));items.forEach((t,i)=>{const y=top+i*rh;G.T(t.time,80,y+60,64,P.light?P.deep:P.acc,900,'left',C.disp);G.T(t.wd+' '+t.dm,80,y+96,24,P.sub,800);G.T(G.ell(t.line,640,42,900),330,y+50,42,P.head,900);if(t.meta)G.T(G.ell(t.meta,640,28),330,y+92,28,P.sub,600)})},
 conversa(G,C,items){const{P,x}=C;header(G,C,{size:96});const msgs=[['L','Quem pediu '+C.title+' na pesquisa? 👀'],['R','EUUU!! Quando vai ter?']];items.forEach(t=>msgs.push(['L',t.wdl+', '+t.dm+' às '+t.time+', com '+t.who+' 🚲']));msgs.push(['R','Já tô reservando minha bike 🔥'],['L','Corre que lota!']);
  let y=470;for(const [s,txt] of msgs){const L=G.wrap(txt,640,38,700),bh=L.length*50+40;if(y+bh>1640)break;let w=0;x.font=G.F(700,38);L.forEach(l=>w=Math.max(w,x.measureText(l).width));w+=60;const X=s==='L'?170:1000-w;
   if(s==='L'){G.circ(115,y+bh-36,34,P.acc);G.T('BP',115,y+bh-26,26,P.light?'#fff':P.deep,900,'center')}G.rr(X,y,w,bh,32,s==='L'?'#ffffff':P.acc);L.forEach((l,k)=>G.T(l,X+30,y+62+k*50,38,s==='L'?P.ink:(P.light?'#fff':P.deep),700));y+=bh+26}}
};

async function fontsReady(){try{await Promise.all(['900 40px Anton','900 40px "Archivo Black"','900 40px "Permanent Marker"','700 40px "Space Mono"','900 40px Inter'].map(f=>document.fonts.load(f)))}catch(e){}await document.fonts?.ready}
const teacherOf=t=>t.evo_teacher||t.teacher_name||'';
function teachersOf(list){const m=new Map();for(const t of list||[]){const n=teacherOf(t);if(n)m.set(n,(m.get(n)||0)+1)}return [...m].sort((a,b)=>a[0].localeCompare(b[0],'pt-BR')).map(([name,count])=>({name,count}))}
function byTeacher(list,teacher){return teacher?(list||[]).filter(t=>teacherOf(t)===teacher):(list||[]).slice()}
function sortList(list){return list.slice().sort((a,b)=>(a.class_date+(a.class_time||'')).localeCompare(b.class_date+(b.class_time||'')))}
function pageCount(list,model){return Math.max(1,pagesOf(list,model).length)}
// st: {model,pal,bg,font,kick,cta,page,label,today}; devolve o número de páginas.
function render(canvas,list,st){const all=sortList(list).map(norm),pages=pagesOf(all,st.model);if(!pages.length)return 0;const page=Math.min(st.page||0,pages.length-1),items=pages[page];const M=MODELS.find(m=>m.id===st.model)||MODELS[0];
 canvas.width=W;canvas.height=H;let P=palFor(st.pal,all);if(M.id==='neon'&&P.light)P={...P,light:0,b1:'#0d0c14',b2:'#251c3d',head:'#fff',sub:'#ffffffde'};
 const x=canvas.getContext('2d');x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,W,H);x.textBaseline='alphabetic';x.setLineDash([]);x.shadowBlur=0;const G=tools(x);const R=rng(all.map(t=>t.class_date+t.class_time).join()+M.id+st.bg+st.pal);
 const C={P,x,kick:KICKS[st.kick]||KICKS[0],cta:CTAS[st.cta]||CTAS[0],title:mainTitle(all),label:st.label||'',count:all.length+(all.length===1?' aula temática':' aulas temáticas'),disp:FAM[!st.font||st.font==='auto'?(M.font||'sans'):st.font]||FAM.sans};
 drawBg(G,P,st.bg||'gradiente',R);DRAW[M.id](G,C,items,all,R,st.today||new Date(Date.now()-3*3600e3));
 x.shadowBlur=0;if(pages.length>1)G.T((M.per===1?'Aula ':'Imagem ')+(page+1)+' de '+pages.length,540,1668,26,P.sub,700,'center');cta(G,C);return pages.length}
function toBlob(canvas){return new Promise(r=>canvas.toBlob(r,'image/png'))}
const pick=(R,a)=>a[Math.floor(R()*a.length)];
function combo(R){return{model:pick(R,MODELS).id,pal:pick(R,['auto',...PALS.map(p=>p.id)]),bg:pick(R,BGS)[0],font:'auto',kick:Math.floor(R()*KICKS.length),cta:Math.floor(R()*CTAS.length),page:0}}
function isoWeek(d){const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));const day=t.getUTCDay()||7;t.setUTCDate(t.getUTCDate()+4-day);const y0=new Date(Date.UTC(t.getUTCFullYear(),0,1));return[t.getUTCFullYear(),Math.ceil(((t-y0)/864e5+1)/7)]}
// Mesma semana → mesma combinação (rodízio automático, sem ninguém escolher).
function weekCombo(dateStr){const d=new Date(String(dateStr).slice(0,10)+'T12:00:00'),[y,w]=isoWeek(d);return{...combo(rng('bikepop-'+y+'-'+w)),week:w,year:y}}
function randomCombo(){return combo(rng(String(Math.random())))}
function describe(st){const M=MODELS.find(m=>m.id===st.model),P=PALS.find(p=>p.id===st.pal),B=BGS.find(b=>b[0]===st.bg);return [M?.name,P?P.name:'Por ritmo',B?.[1]].filter(Boolean).join(' · ')}
// ---------- Voucher de parceiro · imagem 9:16 para divulgar nos grupos de WhatsApp ----------
// v: {partner,title,value,desc,mode:'code'|'onsite',until:'YYYY-MM-DD'|'',freq:'once'|'daily',qty}
const VMODELS=[
 {id:'ingresso',name:'Ingresso',desc:'ticket com picote',font:'retro'},
 {id:'cartaz',name:'Cartaz',desc:'desconto gigante',font:'impacto'},
 {id:'cupom',name:'Cupom',desc:'recorte tracejado',font:'marcador'},
 {id:'explosao',name:'Explosão',desc:'selo estourado',font:'impacto'},
 {id:'conversa',name:'Conversa',desc:'balões de chat',font:'sans'},
 {id:'revista',name:'Revista',desc:'capa de edição',font:'impacto'}];
const VKICKS=['NOVO PARCEIRO NO CLUB POP','VOUCHER DE PARCEIRO','BENEFÍCIO EXCLUSIVO PARA ALUNOS','CHEGOU VOUCHER NOVO','PARCEIRO NOVO, VANTAGEM NOVA'];
const VCTAS=['Resgate no Club Pop','Abra o Club Pop e resgate','Garanta o seu no app','Corra e resgate o seu voucher','Resgate agora no Club Pop'];
const clean=t=>String(t||'').replace(/\*/g,'').replace(/\s+/g,' ').trim();
function vnorm(v){const u=/^\d{4}-\d{2}-\d{2}$/.test(v.until||'')?v.until.split('-').reverse().join('/'):'';return{partner:clean(v.partner)||'Parceiro Club Pop',title:clean(v.title),value:clean(v.value)||'BENEFÍCIO',desc:clean(v.desc),mode:v.mode==='onsite'?'onsite':'code',until:u,freq:v.freq==='daily'?'1 vez por dia':'1 vez por aluno',qty:Number(v.qty)||0}}
function vwhy(V){return V.mode==='code'?'Gere seu código no app e fale com o parceiro pelo WhatsApp':'Mostre o voucher no balcão do parceiro'}
function vchips(V){const a=[V.freq];if(V.until)a.push('até '+V.until);if(V.qty)a.push(V.qty+' vouchers');return a}
function vcta(G,C,y=1690){const{P}=C;G.rr(80,y,920,104,52,P.light?P.deep:'#ffffff');const z=G.fit(C.cta,860,40,900);G.T(C.cta,540,y+66,z,P.light?'#ffffff':P.deep,900,'center');G.T('CLUB POP · app.clubpopfit.com.br',540,y+150,28,P.sub,700,'center')}
function vkick(G,C,y=150,x0=80,al='left'){G.T(C.kick,x0,y,30,C.P.light?C.P.deep:C.P.acc,900,al)}
function vchipsRow(G,C,V,Y,x0=80,max=920,bg,fg){const{x}=G;let xx=x0;for(const a of vchips(V)){x.font=G.F(800,30);const w=x.measureText(a).width+52;if(xx+w>x0+max){xx=x0;Y+=76}G.rr(xx,Y-42,w,60,30,bg);G.T(a,xx+26,Y-2,30,fg,800);xx+=w+14}return Y}
function vlines(G,text,max,size,w,f,n){let L=G.wrap(text,max,size,w,f);if(L.length>n){L=L.slice(0,n);L[n-1]=G.ell(L[n-1]+' …',max,size,w,f)}return L}
const VDRAW={
 ingresso(G,C,V){const{P,x}=C;vkick(G,C);G.T(G.ell(V.partner,920,G.fit(V.partner,920,92,900,C.disp),900,C.disp),80,300,G.fit(V.partner,920,92,900,C.disp),P.head,900,'left',C.disp);
  const y=380,h=1090,ink=P.light?'#fff':P.ink;G.rr(80,y,920,h,44,P.light?P.deep:'#fff');G.circ(80,y+470,36,P.light?'#fff':P.b1);G.circ(1000,y+470,36,P.light?'#fff':P.b1);
  x.setLineDash([16,14]);x.strokeStyle=P.light?'#ffffff80':P.deep+'66';x.lineWidth=4;x.beginPath();x.moveTo(130,y+470);x.lineTo(950,y+470);x.stroke();x.setLineDash([]);
  G.T('VOUCHER',540,y+110,34,P.light?'#f3ecff':P.deep,900,'center');const z=G.fit(V.value,820,190,900,C.disp,60);G.T(V.value,540,y+300,z,P.light?'#fff':P.deep,900,'center',C.disp);
  G.T(G.ell(V.title,820,44,800),540,y+390,G.fit(V.title,820,44,800),ink,800,'center');
  const L=vlines(G,V.desc,800,40,600,undefined,5);L.forEach((l,i)=>G.T(l,540,y+590+i*58,40,P.light?'#f3ecff':'#4a4160',600,'center'));
  vchipsRow(G,C,V,y+h-150,110,860,P.light?'#ffffff26':P.deep+'18',P.light?'#fff':P.deep);G.T(vwhy(V),540,y+h-52,28,P.light?'#f3ecff':'#4a4160',700,'center')},
 cartaz(G,C,V){const{P,x}=C;vkick(G,C);const z0=G.fit(V.partner.toUpperCase(),920,84,900,C.disp);G.T(V.partner.toUpperCase(),80,260,z0,P.head,900,'left',C.disp);
  x.save();x.translate(540,720);x.rotate(-0.06);const z=G.fit(V.value,980,330,900,C.disp,90);G.T(V.value,0,0,z,P.light?P.deep:P.acc,900,'center',C.disp);x.restore();
  G.rr(80,860,920,10,5,P.light?P.deep:P.acc);vlines(G,V.title,920,66,900,C.disp,3).forEach((l,i)=>G.T(l,80,990+i*84,66,P.head,900,'left',C.disp));
  vlines(G,V.desc,920,42,600,undefined,5).forEach((l,i)=>G.T(l,80,1290+i*62,42,P.sub,600));vchipsRow(G,C,V,1590,80,920,P.light?P.deep+'1c':'#ffffff26',P.light?P.deep:'#fff');vcta(G,C)},
 cupom(G,C,V){const{P,x}=C;vkick(G,C,150,540,'center');const y=250,h=1300;G.rr(80,y,920,h,40,P.light?'#fff':'#fff');x.setLineDash([22,16]);x.strokeStyle=P.deep;x.lineWidth=7;x.beginPath();x.roundRect(110,y+30,860,h-60,28);x.stroke();x.setLineDash([]);
  G.T('✂ CUPOM EXCLUSIVO',540,y+130,34,P.deep,900,'center');G.T(G.ell(V.partner,780,56,900,C.disp),540,y+230,G.fit(V.partner,780,56,900,C.disp),P.ink,900,'center',C.disp);
  G.circ(540,y+520,230,P.deep);G.circ(540,y+520,206,P.acc);const z=G.fit(V.value,360,150,900,C.disp,40);G.T(V.value,540,y+520+z*.34,z,P.deep,900,'center',C.disp);
  vlines(G,V.title,780,50,900,C.disp,2).forEach((l,i)=>G.T(l,540,y+850+i*60,50,P.ink,900,'center',C.disp));
  vlines(G,V.desc,780,34,600,undefined,3).forEach((l,i)=>G.T(l,540,y+990+i*46,34,'#4a4160',600,'center'));vchipsRow(G,C,V,y+1180,140,800,P.deep+'18',P.deep);vcta(G,C)},
 explosao(G,C,V){const{P,x}=C;vkick(G,C,150,540,'center');G.T(G.ell(V.partner,920,G.fit(V.partner,920,86,900,C.disp),900,C.disp),540,290,G.fit(V.partner,920,86,900,C.disp),P.head,900,'center',C.disp);
  x.save();x.translate(540,860);const sp=22,R1=430,R2=330;x.beginPath();for(let i=0;i<sp*2;i++){const r=i%2?R2:R1,a=i*Math.PI/sp-Math.PI/2;x.lineTo(Math.cos(a)*r,Math.sin(a)*r)}x.closePath();x.fillStyle=P.acc;x.fill();x.restore();
  const z=G.fit(V.value,560,170,900,C.disp,50);G.T(V.value,540,860+z*.34,z,P.light?'#fff':P.deep,900,'center',C.disp);
  vlines(G,V.title,920,56,900,C.disp,2).forEach((l,i)=>G.T(l,540,1390+i*70,56,P.head,900,'center',C.disp));vlines(G,V.desc,860,38,600,undefined,3).forEach((l,i)=>G.T(l,540,1540+i*52,38,P.sub,600,'center'));
  const cy=1700;vcta(G,C,1720)},
 conversa(G,C,V){const{P,x}=C;vkick(G,C);G.T('Grupo Club Pop',80,240,44,P.head,900,'left',C.disp);
  const bub=(txt,y,w,mine,size=40,w2=700)=>{const L=vlines(G,txt,w-72,size,w2,undefined,4),h=L.length*(size+16)+56;G.rr(mine?1000-w:80,y,w,h,36,mine?(P.light?P.deep:P.acc):'#fff');L.forEach((l,i)=>G.T(l,(mine?1000-w:80)+36,y+58+i*(size+16),size,mine?(P.light?'#fff':P.deep):P.ink,w2));return y+h+26};
  let y=320;y=bub('Gente, parceiro novo no Club Pop! 🎉',y,760,false);y=bub(V.partner+' liberou um voucher para os alunos',y,860,false);
  y=bub(V.value+' · '+V.title,y,920,true,48,900);y=bub(V.desc||'Aproveite essa vantagem exclusiva.',y,900,false);y=bub(vwhy(V)+'.',y,900,true,38);
  vchipsRow(G,C,V,Math.max(y+60,1500),80,920,P.light?P.deep+'1c':'#ffffff26',P.light?P.deep:'#fff');vcta(G,C)},
 revista(G,C,V){const{P,x}=C;G.T('CLUB POP',80,170,60,P.head,900,'left',C.disp);G.T(V.partner.toUpperCase().slice(0,26)+' · EDIÇÃO PARCEIROS',80,222,28,P.sub,800);x.fillStyle=P.light?P.deep+'55':'#ffffff55';x.fillRect(80,250,920,4);
  const z=G.fit(V.partner.toUpperCase(),920,170,900,C.disp,60);vlines(G,V.partner.toUpperCase(),920,z,900,C.disp,2).forEach((l,i)=>G.T(l,80,430+i*(z+10),z,P.head,900,'left',C.disp));
  G.circ(830,1000,190,P.acc);const zz=G.fit(V.value,300,110,900,C.disp,36);G.T(V.value,830,1000+zz*.34,zz,P.light?'#fff':P.deep,900,'center',C.disp);
  vlines(G,V.title,640,64,900,C.disp,4).forEach((l,i)=>G.T(l,80,880+i*80,64,P.head,900,'left',C.disp));vlines(G,V.desc,860,40,600,undefined,4).forEach((l,i)=>G.T(l,80,1270+i*58,40,P.sub,600));
  vchipsRow(G,C,V,1560,80,920,P.light?P.deep+'1c':'#ffffff26',P.light?P.deep:'#fff');vcta(G,C)}};
function renderVoucher(canvas,v,st){const V=vnorm(v),M=VMODELS.find(m=>m.id===st.model)||VMODELS[0];canvas.width=W;canvas.height=H;let P=palFor(st.pal==='auto'?'roxo':st.pal,[]);
 const x=canvas.getContext('2d');x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,W,H);x.textBaseline='alphabetic';x.setLineDash([]);x.shadowBlur=0;const G=tools(x),R=rng(V.partner+V.title+M.id+st.bg+st.pal);
 const C={P,x,kick:VKICKS[st.kick]||VKICKS[0],cta:VCTAS[st.cta]||VCTAS[0],disp:FAM[!st.font||st.font==='auto'?(M.font||'sans'):st.font]||FAM.sans};drawBg(G,P,st.bg||'gradiente',R);VDRAW[M.id](G,C,V);x.shadowBlur=0}
function vcombo(R){return{model:pick(R,VMODELS).id,pal:pick(R,PALS).id,bg:pick(R,BGS)[0],font:'auto',kick:Math.floor(R()*VKICKS.length),cta:Math.floor(R()*VCTAS.length)}}
function randomVoucherCombo(){return vcombo(rng(String(Math.random())))}
function voucherCombo(seed){return vcombo(rng('voucher-'+seed))}
function describeVoucher(st){const M=VMODELS.find(m=>m.id===st.model),P=PALS.find(p=>p.id===st.pal),B=BGS.find(b=>b[0]===st.bg);return [M?.name,P?.name,B?.[1]].filter(Boolean).join(' · ')}
const api={VMODELS,VKICKS,VCTAS,renderVoucher,randomVoucherCombo,voucherCombo,describeVoucher,W,H,MODELS,PALS,BGS,FONTS,FAM,KICKS,CTAS,render,toBlob,fontsReady,pagesOf,pageCount,teachersOf,byTeacher,teacherOf,sortList,mainTitle,weekCombo,randomCombo,isoWeek,describe};
root.PlaylistStory=api;
})(typeof window!=='undefined'?window:globalThis);
