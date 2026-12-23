import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadLoyaltyWaKit,renderLoyaltyWaImage,decodePng,encodePng,loyaltyWaPick,firstName,LOYALTY_WA_PHRASES} from '../lib/loyalty-wa-image.mjs';
import {cleanupWhatsappImages} from '../lib/whatsapp-image-cleanup.mjs';

// PNG: grava e lê de volta igual.
const px=new Uint8Array(4*3*2);for(let i=0;i<px.length;i+=4){px[i]=i*7&255;px[i+1]=200;px[i+2]=i;px[i+3]=255}
const back=await decodePng(await encodePng({w:3,h:2,px}));assert.deepEqual([back.w,back.h,[...back.px]],[3,2,[...px]]);

// Modelo e frase: variam entre alunos, fixos para o mesmo aluno no mesmo mês.
assert.deepEqual(loyaltyWaPick('5:2026-12'),loyaltyWaPick('5:2026-12'));
const picks=new Set(Array.from({length:40},(_,i)=>JSON.stringify(loyaltyWaPick(i+':2026-12'))));assert.ok(picks.size>=6,'varia');
assert.ok(new Set([...picks].map(p=>JSON.parse(p).design)).size===3);
assert.equal(firstName('  maria de lourdes'),'Maria');assert.equal(firstName('JOÃO'),'João');

// Imagem 1080x1920 personalizada, nos 3 modelos.
const kit=await loadLoyaltyWaKit(async n=>readFileSync(new URL('../fidelidade-wa/'+n,import.meta.url)),'test');
for(const design of ['a','b','c']){
 const png=await renderLoyaltyWaImage(kit,{design,name:'Ana',phrase:LOYALTY_WA_PHRASES[0],missionName:'Fiel ao Pop',need:12,days:13,month:'2026-12',prize:'1 Pop Crédito',unit:'bike'});
 assert.deepEqual([png[0],png[1],png.at(-2),png.at(-1)],[0xff,0xd8,0xff,0xd9],'JPEG');assert.ok(png.length<600000,'tamanho razoável para WhatsApp');
 const img=await decodePng(await renderLoyaltyWaImage(kit,{design,name:'Ana',need:12,days:12,month:'2026-12',unit:'bike'},'png'));assert.deepEqual([img.w,img.h],[1080,1920]);
}
// Nome longo, 40 carimbos e Gym: cabe sem erro.
assert.ok((await renderLoyaltyWaImage(kit,{design:'c',name:'Maximiliana Bartolomeuzinha',missionName:'Uma missão com nome bem comprido demais para o cartão',need:40,days:40,month:'2027-01',prize:'Massagem relaxante de 30 minutos',unit:'gym'})).length>1000);

// Limpeza: apaga só imagens de parabéns com mais de 7 dias.
const now=Date.parse('2026-12-23T12:00:00Z'),day=86400000,store=new Map([['pop-live-win/a.jpg',now-10*day],['pop-live-win/b.jpg',now-2*day],['loyalty-wa/c.png',now-8*day],['loyalty-wa/d.png',now-day],['profile-photos/e.webp',now-90*day]]);
const bucket={async list({prefix}){return {objects:[...store].filter(([k])=>k.startsWith(prefix)).map(([key,t])=>({key,uploaded:new Date(t)})),truncated:false}},async delete(keys){for(const k of [].concat(keys))store.delete(k)}};
assert.deepEqual(await cleanupWhatsappImages(bucket,{now}),{ok:true,deleted:2,kept:2});
assert.deepEqual([...store.keys()].sort(),['loyalty-wa/d.png','pop-live-win/b.jpg','profile-photos/e.webp']);

// Worker: imagem enviada depois do texto, rota pública da imagem e limpeza diária no cron.
const wk=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8');
assert.match(wk,/state=send\.ok\?"sent":"send_uncertain";if\(state==="sent"&&payload\.image\)await missionWhatsappImage\(/);
assert.match(wk,/loyalty-wa\\\/img\\\/\[0-9a-f-\]\{36\}\\\.\(jpg\|png\)/);assert.match(wk,/crypto\.randomUUID\(\)\+"\.jpg"/);
assert.match(wk,/popDrawTick\(env\),whatsappImageCleanupTick\(env,event\.scheduledTime\)/);
// Reenvio só da imagem (sem repetir o texto).
assert.match(wk,/else if\(imageOnly\)state=await missionWhatsappImage\(/);assert.match(wk,/const imageOnly=payload\?\.imageOnly===true&&!!payload\?\.image;/);
console.log('PASS loyalty-wa-image');
