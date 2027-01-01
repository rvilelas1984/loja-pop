// Images the admin approved (price table, class schedule…): one library for the flows, for Popy and for the team.
// The file lives in R2 under a random name and is public, because Meta downloads it from its address.
// A message of the chat keeps the file name, so a replaced or deleted image still shows in old conversations.
import {spToday} from './instagram-rules.mjs';
export const IMAGE_BASE='https://club-pop-api.renato-vilelas-personal.workers.dev/instagram/image/';
export const MAX_IMAGE_BYTES=3*1024*1024,MAX_IMAGES=30,MAX_FLOW_IMAGES=3,MAX_POPY_IMAGES=2,MARK='🖼️ ';
const COLS='id,title,use_when,file,valid_until,enabled,popy,uses',R2='instagram-image/';
export const imageLabel=i=>MARK+i.title,sentFile=a=>String(a||'').startsWith('img:')?a.slice(4):null;
export async function ensureImages(db,mark){
 if(await db.prepare("SELECT at FROM club_instagram_state WHERE name='images'").first())return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS club_instagram_images(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,use_when TEXT NOT NULL DEFAULT '',file TEXT NOT NULL,
  valid_until TEXT,enabled INTEGER NOT NULL DEFAULT 1,popy INTEGER NOT NULL DEFAULT 1,uses INTEGER NOT NULL DEFAULT 0,updated_by TEXT,updated_at INTEGER NOT NULL)`).run();
 await db.prepare('ALTER TABLE club_instagram_rules ADD COLUMN images TEXT').run().catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
 await mark(db,'images',Date.now());
}
export const allImages=async db=>(await db.prepare(`SELECT ${COLS} FROM club_instagram_images ORDER BY title`).all()).results;
// Switched on and not past their date.
export const liveImages=async(db,now)=>(await db.prepare(`SELECT ${COLS} FROM club_instagram_images WHERE enabled=1 AND (valid_until IS NULL OR valid_until>=?) ORDER BY id`).bind(spToday(now)).all()).results;
export const idList=v=>[...new Set((Array.isArray(v)?v:String(v||'').split(',')).map(Number).filter(n=>Number.isInteger(n)&&n>0))];
export async function flowImages(db,rule,now){const ids=idList(rule?.images);if(!ids.length)return [];const all=await liveImages(db,now);return ids.map(id=>all.find(i=>i.id===id)).filter(Boolean)}
export const usedImage=(db,id)=>db.prepare('UPDATE club_instagram_images SET uses=uses+1 WHERE id=?').bind(id).run();
// What Popy reads, and which of her choices go out: never an image already sent in this conversation in the last 24 h.
export const popyImages=(images,turns,now)=>{const sent=new Set(turns.filter(t=>t.direction==='out'&&!(t.created_at<now-86400000)).map(t=>sentFile(t.attachment)));return images.filter(i=>i.popy&&!sent.has(i.file))};
export const chosen=(ids,images)=>idList(ids).map(id=>images.find(i=>i.id===id)).filter(Boolean).slice(0,MAX_POPY_IMAGES);

const isJpeg=b=>b[0]===0xff&&b[1]===0xd8&&b[2]===0xff,isPng=b=>[0x89,0x50,0x4e,0x47].every((x,i)=>b[i]===x);
// Admin: image_save, image_delete. Returns {error} or the body of the answer.
export async function imagesAction(env,input,actor,now){
 const db=env.DB,id=Number(input.id)||0;
 if(input.action==='image_delete'){await db.prepare('DELETE FROM club_instagram_images WHERE id=?').bind(id).run();return {}}
 if(input.action!=='image_save')return {error:'ACAO_INVALIDA'};
 const title=String(input.title||'').trim().slice(0,60),when=String(input.use_when||'').trim().slice(0,300),until=String(input.valid_until||'');
 if(!title)return {error:'FALTA_NOME_IMAGEM'};if(until&&!/^\d{4}-\d\d-\d\d$/.test(until))return {error:'DATA_INVALIDA'};
 const popy=input.popy===false||input.popy===0?0:1;if(popy&&!when)return {error:'FALTA_QUANDO_IMAGEM'};
 let file=null;
 if(input.data){
  let b;try{b=Uint8Array.from(atob(String(input.data)),c=>c.charCodeAt(0))}catch{return {error:'IMAGEM_INVALIDA'}}
  const jpg=isJpeg(b);if(!jpg&&!isPng(b))return {error:'IMAGEM_INVALIDA'};if(b.length>MAX_IMAGE_BYTES)return {error:'IMAGEM_GRANDE'};
  if(!env.MEDIA_BUCKET)return {error:'ARMAZENAMENTO_INDISPONIVEL'};
  file=crypto.randomUUID()+(jpg?'.jpg':'.png');await env.MEDIA_BUCKET.put(R2+file,b,{httpMetadata:{contentType:jpg?'image/jpeg':'image/png',cacheControl:'public, max-age=31536000, immutable'}});
 }
 const v=[title,when,until||null,input.enabled===false||input.enabled===0?0:1,popy,String(actor.name||'Administrador').slice(0,80),now];
 if(id){const r=await db.prepare('UPDATE club_instagram_images SET title=?,use_when=?,valid_until=?,enabled=?,popy=?,updated_by=?,updated_at=?,file=COALESCE(?,file) WHERE id=?').bind(...v,file,id).run();return r.meta?.changes?{id}:{error:'IMAGEM_NAO_ENCONTRADA'}}
 if(!file)return {error:'FALTA_IMAGEM'};
 if((await db.prepare('SELECT COUNT(*) n FROM club_instagram_images').first()).n>=MAX_IMAGES)return {error:'MUITAS_IMAGENS'};
 await db.prepare('INSERT INTO club_instagram_images(title,use_when,valid_until,enabled,popy,updated_by,updated_at,file) VALUES(?,?,?,?,?,?,?,?)').bind(...v,file).run();return {};
}
// Public address, read by Meta and by the admin page.
export async function serveImage(env,path){
 const file=path.match(/^\/instagram\/image\/([0-9a-f-]{36}\.(?:jpg|png))$/)?.[1],o=file&&await env.MEDIA_BUCKET?.get(R2+file);
 if(!o)return new Response('Not found',{status:404});
 return new Response(o.body,{headers:{'Content-Type':o.httpMetadata?.contentType||'image/jpeg','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'}});
}
