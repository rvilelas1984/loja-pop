// Imagem do prêmio da Roleta Pop para o WhatsApp e os stories (1080x1920): roda, nome do aluno e prêmio.
// É montada no servidor com o prêmio registrado, então sai igual para todos e não depende do celular do aluno.
// Partes fixas em roleta-wa/ (tools/roleta-wa-assets.cjs); PNG, texto e JPEG reaproveitados da Missão Fidelidade.
import {encodeJpeg} from './jpeg-encode.mjs';
import {decodePng,encodePng,fillRR,blit,drawText,fitFont,measure,cleanText,firstName} from './loyalty-wa-image.mjs';
const W=1080,GIFT='1f381';
export const emojiKey=e=>[...String(e||'')].map(x=>x.codePointAt(0).toString(16)).filter(x=>x!=='fe0f').join('-');
let kit=null;
// load(nome) → bytes. O kit fica na memória da instância; o emoji é buscado só quando usado.
export async function loadRoletaWaKit(load){
 if(kit)return kit;
 const p=kit=(async()=>{const meta=JSON.parse(new TextDecoder().decode(await load('kit.json')));
  const fonts={};await Promise.all(Object.entries(meta.fonts).map(async([k,f])=>{fonts[k]={...f,img:await decodePng(await load('f-'+k+'.png'))}}));
  return {fonts,bg:await load('bg.png'),emojis:new Set(meta.emojis),load}})();
 p.catch(()=>{kit=null});return p;
}
// Uma linha grande; se não couber, duas linhas no maior tamanho possível.
function prizeLines(F,text,max){
 for(const k of ['900-92','900-72']){const t=cleanText(text,F[k].glyphs);if(measure(F[k],t)<=max)return {font:F[k],lines:[t]}}
 const words=cleanText(text,F['900-56'].glyphs).split(' ');
 for(const k of ['900-72','900-56','900-44']){const f=F[k];let best=null;for(let i=1;i<words.length;i++){const l=[words.slice(0,i).join(' '),words.slice(i).join(' ')],w=Math.max(...l.map(x=>measure(f,x)));if(w<=max&&(!best||w<best.w))best={w,l}}if(best)return {font:f,lines:best.l}}
 const one=fitFont(F,['900-56','900-44'],text,max);return {font:one.font,lines:[one.text]};
}
// d: {name, prize, emoji, unit}
export async function renderRoletaWaImage(k,d,format='jpeg'){
 const F=k.fonts,img=await decodePng(k.bg),key=k.emojis.has(emojiKey(d.emoji))?emojiKey(d.emoji):GIFT;
 drawText(img,F['800-42'],'CLUB POP · '+(d.unit==='gym'?'GYM POP':'BIKE POP'),W/2,170,'#ffffff');
 blit(img,await decodePng(await k.load('e-'+key+'.png')),W/2-125,770-125);
 const n=firstName(d.name),t=fitFont(F,['900-92','900-72','900-56','900-44'],(n||'Você')+' ganhou!',940);drawText(img,t.font,t.text,W/2,1305,'#ffffff');
 fillRR(img,80,1360,W-160,210,48,'#ffcf5b',1,'#ff8fc0');
 const p=prizeLines(F,String(d.prize||'Prêmio surpresa'),W-240),cap=p.font.asc/1.05*.727,gap=p.font.h*.86,first=1465+cap/2-(p.lines.length-1)*gap/2;
 p.lines.forEach((l,i)=>drawText(img,p.font,l,W/2,Math.round(first+i*gap),'#2b0b3d'));
 return format==='png'?encodePng(img):encodeJpeg(img,88);
}
