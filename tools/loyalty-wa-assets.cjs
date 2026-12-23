// Gera as partes fixas da imagem de parabéns da Missão Fidelidade (WhatsApp, 1080x1920):
// fundos dos 3 modelos (sem texto variável), carimbos e o atlas de letras.
// Uso: node tools/loyalty-wa-assets.cjs  → escreve a pasta fidelidade-wa/ (arquivos estáticos do site).
// O servidor busca esses arquivos uma vez e guarda na memória (lib/loyalty-wa-image.mjs).
const {chromium}=require('playwright');const fs=require('fs'),path=require('path');
(async()=>{const b=await chromium.launch();const p=await b.newPage();
const kit=await p.evaluate(async()=>{
 const W=1080,H=1920,FONT='system-ui,-apple-system,Segoe UI,Roboto,sans-serif';
 const png=c=>c.toDataURL('image/png').split(',')[1];
 const rr=(g,x,y,w,h,r)=>{g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()};
 const confetti=(g,colors,n,yMax,seed)=>{let s=seed;const R=()=>(s=(s*16807)%2147483647)/2147483647;for(let i=0;i<n;i++){g.globalAlpha=.35+R()*.5;g.fillStyle=colors[i%colors.length];g.save();g.translate(R()*W,R()*yMax);g.rotate(R()*3);g.fillRect(-12,-5,24,10);g.restore()}g.globalAlpha=1};
 const fit=(g,t,max,size,wt)=>{let s=size;do{g.font=wt+' '+s+'px '+FONT;s-=2}while(g.measureText(t).width>max&&s>20)};
 const pill=(g,y,bg,fg)=>{rr(g,W/2-260,y,520,84,42);g.fillStyle=bg;g.fill();g.fillStyle=fg;g.font='800 38px '+FONT;g.textAlign='center';g.fillText('clubpopfit.com.br',W/2,y+55)};
 const bgs={};
 {const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d');const bg=g.createLinearGradient(0,0,W,H);bg.addColorStop(0,'#ff2f7d');bg.addColorStop(1,'#7b2ff7');g.fillStyle=bg;g.fillRect(0,0,W,H);confetti(g,['#ffe47e','#fff','#52dbe8'],120,H,11);
  g.textAlign='center';g.font='260px serif';g.fillStyle='#fff';g.fillText('🏆',W/2,470);g.fillStyle='#ffe47e';fit(g,'PARABÉNS!',940,150,'900');g.fillText('PARABÉNS!',W/2,660);pill(g,1760,'#ffffff26','#fff');bgs.a=png(c)}
 {const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d');const bg=g.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#120b2c');bg.addColorStop(1,'#3a1670');g.fillStyle=bg;g.fillRect(0,0,W,H);
  const gl=g.createRadialGradient(W/2,520,40,W/2,520,600);gl.addColorStop(0,'#ff2f7d88');gl.addColorStop(1,'#ff2f7d00');g.fillStyle=gl;g.fillRect(0,0,W,H);confetti(g,['#52dbe8','#ff2f7d','#ffe47e'],90,1100,11);
  g.textAlign='center';g.fillStyle='#fff';fit(g,'CARTÃO',940,170,'900');g.fillText('CARTÃO',W/2,360);g.fillStyle='#ffe47e';fit(g,'COMPLETO!',940,170,'900');g.fillText('COMPLETO!',W/2,530);pill(g,1760,'#ff2f7d','#fff');bgs.b=png(c)}
 {const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d');g.fillStyle='#fff7e0';g.fillRect(0,0,W,H);g.fillStyle='#ffd84d';g.beginPath();g.arc(W/2,-200,900,0,7);g.fill();confetti(g,['#ff2f7d','#7b2ff7','#19a66e'],80,H,11);
  g.textAlign='center';g.font='220px serif';g.fillStyle='#000';g.fillText('🎉',W/2,420);g.fillStyle='#4a1d6e';fit(g,'MISSÃO CUMPRIDA!',940,110,'900');g.fillText('MISSÃO CUMPRIDA!',W/2,580);pill(g,1760,'#4a1d6e','#fff');bgs.c=png(c)}
 // Carimbos (100px) e emojis pequenos.
 const sprite=(draw,w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'));return png(c)};
 const stamp=(ring,fill,emoji)=>sprite(g=>{g.beginPath();g.arc(52,52,46,0,7);g.fillStyle=fill;g.fill();g.lineWidth=7;g.strokeStyle=ring;g.stroke();g.font='50px serif';g.textAlign='center';g.textBaseline='middle';g.fillText(emoji,52,55)},104,104);
 const sprites={
  a_bike:stamp('#7b2ff7','#f6f0ff','🚲'),a_gym:stamp('#7b2ff7','#f6f0ff','💪'),a_gift:stamp('#e0a800','#ffe47e','🎁'),
  b_bike:stamp('#52dbe8','#1d1240','🚲'),b_gym:stamp('#52dbe8','#1d1240','💪'),b_gift:stamp('#e0a800','#ffe47e','🎁'),
  c_bike:stamp('#ffe47e','#ffffff','🚲'),c_gym:stamp('#ffe47e','#ffffff','💪'),c_gift:stamp('#e0a800','#ffe47e','🎁'),
  e_gift:sprite(g=>{g.font='60px serif';g.textBaseline='middle';g.fillText('🎁',0,38)},70,72),
  e_heart:sprite(g=>{g.font='44px serif';g.textBaseline='middle';g.fillText('💜',0,28)},52,54),
  e_fire:sprite(g=>{g.font='44px serif';g.textBaseline='middle';g.fillText('🔥',0,28)},52,54)};
 // Atlas de letras: brancas com transparência; a cor entra na montagem.
 const chars=[...new Set([...Array.from({length:95},(_,i)=>String.fromCharCode(32+i)),...'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ★·ºª'])];
 const fonts={},specs={'800-42':[800,42],'900-50':[900,50],'800-46':[800,46],'700-42':[700,42]};for(const s of [72,64,56,48,40])specs['900-'+s]=[900,s];for(const s of [62,54,46])specs['900p-'+s]=[900,s];
 for(const [key,[wt,size]] of Object.entries(specs)){
  const m=document.createElement('canvas').getContext('2d');m.font=wt+' '+size+'px '+FONT;
  const asc=Math.ceil(size*1.05),desc=Math.ceil(size*.35),hh=asc+desc,glyphs={};let x=0;const cells=[];
  for(const ch of chars){const mt=m.measureText(ch),adv=mt.width,l=Math.floor(-mt.actualBoundingBoxLeft)-2,w=Math.ceil(mt.actualBoundingBoxRight-l)+3;cells.push({ch,adv,l,w:Math.max(1,w),x});x+=Math.max(1,w)+2}
  const c=document.createElement('canvas');c.width=x;c.height=hh;const g=c.getContext('2d');g.font=wt+' '+size+'px '+FONT;g.fillStyle='#fff';g.textBaseline='alphabetic';
  for(const k of cells){g.fillText(k.ch,k.x-k.l,asc);glyphs[k.ch]=[k.x,k.w,k.l,Math.round(k.adv*100)/100]}
  fonts[key]={asc,h:hh,glyphs,png:png(c)};
 }
 return {bgs,sprites,fonts};
});
await b.close();
const dir=path.join(__dirname,'..','fidelidade-wa');fs.mkdirSync(dir,{recursive:true});
const put=(name,b64)=>fs.writeFileSync(path.join(dir,name),Buffer.from(b64,'base64'));
for(const [k,v] of Object.entries(kit.bgs))put('bg-'+k+'.png',v);
for(const [k,v] of Object.entries(kit.sprites))put('s-'+k+'.png',v);
const fonts={};for(const [k,f] of Object.entries(kit.fonts)){put('f-'+k+'.png',f.png);fonts[k]={asc:f.asc,h:f.h,glyphs:f.glyphs}}
fs.writeFileSync(path.join(dir,'kit.json'),JSON.stringify({v:1,sprites:Object.keys(kit.sprites),fonts}));
console.log(fs.readdirSync(dir).map(f=>f+':'+fs.statSync(path.join(dir,f)).size).join(' '));
})();
