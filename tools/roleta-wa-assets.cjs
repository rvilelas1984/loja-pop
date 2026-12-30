// Gera as partes fixas da imagem do prêmio da Roleta Pop (WhatsApp/stories, 1080x1920):
// fundo com a roda, letras e emojis dos prêmios. Uso: node tools/roleta-wa-assets.cjs → pasta roleta-wa/.
// O servidor junta com o nome do aluno e o prêmio em lib/roleta-wa-image.mjs.
const {chromium}=require('playwright');const fs=require('fs'),path=require('path');
const EMOJIS=['🎁','🏆','🩻','🪙','💆‍♀️','💆','💆‍♂️','💜','💎','⭐','🌟','🎉','🥤','🥛','💧','🚲','🚴','🚴‍♀️','💪','🏋️','🏋️‍♀️','🧘','🧘‍♀️','👕','🎽','🧢','👟','🎟️','🎫','🍫','🍌','🍎','☕','🧃','💰','💸','🔥','❤️','🥇','🏅','👑','🎧','🛍️','🧴','🍀','📸'];
(async()=>{const b=await chromium.launch();const p=await b.newPage();
const kit=await p.evaluate(async EMOJIS=>{
 const W=1080,H=1920,FONT='Inter,system-ui,sans-serif',png=c=>c.toDataURL('image/png').split(',')[1],canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return [c,c.getContext('2d')]};
 const [c,g]=canvas(W,H);let l=g.createLinearGradient(0,0,W,H);l.addColorStop(0,'#3a0a63');l.addColorStop(.55,'#1b0730');l.addColorStop(1,'#4a0a52');g.fillStyle=l;g.fillRect(0,0,W,H);
 const cx=W/2,cy=770,R=390;
 l=g.createRadialGradient(cx,cy,100,cx,cy,820);l.addColorStop(0,'#ff31c999');l.addColorStop(1,'#ff31c900');g.fillStyle=l;g.fillRect(0,0,W,H);
 let s=17;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
 for(let i=0;i<150;i++){g.globalAlpha=.45+rnd()*.5;g.fillStyle=['#ffe061','#ff41c7','#1bd6c5','#5b8cff','#ffffff'][i%5];const px=rnd()*W,py=rnd()*H;if([[110,340],[1200,1340],[1580,1810]].some(([a,b])=>py>a&&py<b)&&px>110&&px<970)continue;g.save();g.translate(px,py);g.rotate(rnd()*3);g.fillRect(-12,-6,24,12);g.restore()}g.globalAlpha=1;
 g.textAlign='center';g.font='italic 900 124px '+FONT;const a='ROLETA ',z='POP',wa=g.measureText(a).width,wz=g.measureText(z).width,x0=W/2-(wa+wz)/2;g.textAlign='left';
 for(const [dy,c1,c2] of [[8,'#5d116f','#5d116f'],[0,'#ffffff','#ff62d2']]){g.fillStyle=c1;g.fillText(a,x0,312+dy);g.fillStyle=c2;g.fillText(z,x0+wa,312+dy)}
 g.shadowColor='#ff31c9';g.shadowBlur=60;l=g.createLinearGradient(cx-R,cy-R,cx+R,cy+R);for(const [o,v] of [[0,'#fff1b2'],[.2,'#e69d21'],[.4,'#ffec9b'],[.55,'#aa5a0e'],[.72,'#ffe88c'],[.88,'#c57b0b'],[1,'#fff5be']])l.addColorStop(o,v);
 g.fillStyle=l;g.beginPath();g.arc(cx,cy,R,0,7);g.fill();g.shadowBlur=0;
 const cols=['#ef199e','#0862db','#f58b05','#8b3ce8','#009d9c','#e5003f'],n=12;for(let i=0;i<n;i++){g.fillStyle=cols[i%6];g.beginPath();g.moveTo(cx,cy);g.arc(cx,cy,R-44,i*2*Math.PI/n-Math.PI/2,(i+1)*2*Math.PI/n-Math.PI/2);g.fill()}
 g.lineWidth=5;g.strokeStyle='#fff2b1';g.beginPath();g.arc(cx,cy,R-44,0,7);g.stroke();
 for(let i=0;i<24;i++){const t=i*Math.PI/12;g.shadowColor='#fff8b7';g.shadowBlur=18;g.fillStyle='#fffbe0';g.beginPath();g.arc(cx+(R-22)*Math.cos(t),cy+(R-22)*Math.sin(t),9,0,7);g.fill()}
 g.shadowColor='#0009';g.shadowBlur=30;g.fillStyle='#ffe78d';g.beginPath();g.arc(cx,cy,196,0,7);g.fill();g.shadowBlur=0;l=g.createRadialGradient(cx-60,cy-80,20,cx,cy,190);l.addColorStop(0,'#ffffff');l.addColorStop(1,'#ffd9f3');g.fillStyle=l;g.beginPath();g.arc(cx,cy,180,0,7);g.fill();
 g.shadowColor='#0008';g.shadowBlur=14;g.fillStyle='#ffe061';g.beginPath();g.moveTo(cx-44,cy-R-34);g.lineTo(cx+44,cy-R-34);g.lineTo(cx,cy-R+62);g.fill();g.shadowBlur=0;
 g.textAlign='center';g.fillStyle='#ffe061';g.font='800 44px '+FONT;g.fillText('Treinou ontem? Hoje tem prêmio!',cx,1640);
 g.fillStyle='#ffffff26';g.beginPath();g.roundRect(cx-260,1710,520,84,42);g.fill();g.fillStyle='#fff';g.font='800 38px '+FONT;g.fillText('clubpopfit.com.br',cx,1765);
 const chars=[...new Set([...Array.from({length:95},(_,i)=>String.fromCharCode(32+i)),...'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ·ºª–'])],fonts={};
 for(const [wt,size] of [[800,42],[900,92],[900,72],[900,56],[900,44]]){const key=wt+'-'+size,f=wt+' '+size+'px '+FONT,m=canvas(1,1)[1];m.font=f;
  const asc=Math.ceil(size*1.05),h=asc+Math.ceil(size*.35),glyphs={},cells=[];let x=0;for(const ch of chars){const t=m.measureText(ch),lft=Math.floor(-t.actualBoundingBoxLeft)-2,w=Math.max(1,Math.ceil(t.actualBoundingBoxRight-lft)+3);cells.push([ch,x,lft]);glyphs[ch]=[x,w,lft,Math.round(t.width*100)/100];x+=w+2}
  const [fc,fg]=canvas(x,h);fg.font=f;fg.fillStyle='#fff';for(const [ch,cx0,lft] of cells)fg.fillText(ch,cx0-lft,asc);fonts[key]={asc,h,glyphs,png:png(fc)}}
 const emojis=EMOJIS.map(e=>{const [ec,eg]=canvas(250,250);eg.font='190px "Noto Color Emoji",serif';eg.textAlign='center';const t=eg.measureText(e);eg.fillText(e,125,125+(t.actualBoundingBoxAscent-t.actualBoundingBoxDescent)/2);return [[...e].map(x=>x.codePointAt(0).toString(16)).filter(x=>x!=='fe0f').join('-'),png(ec)]});
 return {bg:png(c),fonts,emojis};
},EMOJIS);
await b.close();
const dir=path.join(__dirname,'..','roleta-wa');fs.mkdirSync(dir,{recursive:true});const put=(n,v)=>fs.writeFileSync(path.join(dir,n),Buffer.from(v,'base64'));
put('bg.png',kit.bg);const fonts={};for(const [k,f] of Object.entries(kit.fonts)){put('f-'+k+'.png',f.png);fonts[k]={asc:f.asc,h:f.h,glyphs:f.glyphs}}
for(const [k,v] of kit.emojis)put('e-'+k+'.png',v);
fs.writeFileSync(path.join(dir,'kit.json'),JSON.stringify({v:1,fonts,emojis:kit.emojis.map(x=>x[0])}));
})();
