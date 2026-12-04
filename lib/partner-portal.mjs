// Portal do parceiro: o parceiro cria os próprios vouchers (sempre sujeitos à aprovação do admin),
// acompanha visualizações/códigos e confirma resgates. Rotas públicas /partner/* e admin /admin/partner-portal/*.
const fail=(error,status=400)=>{throw Object.assign(new Error(error),{status})};
const SETTINGS={max_active:{key:'partner_portal_max_active',def:2,min:1,max:10},max_quantity:{key:'partner_portal_max_quantity',def:10,min:1,max:500}};
const HEX=/^#[0-9a-f]{6}$/i,DATE=/^\d{4}-\d{2}-\d{2}$/;
const clean=(v,max)=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').trim().slice(0,max);
// Categorias dos vouchers (filtro dos alunos). "Outra" digitada pelo parceiro/admin fica salva em content.categories.
export const DEFAULT_CATEGORIES=['Saúde','Beleza','Alimentação','Bem-estar','Esportes','Moda','Eletrônicos','Produtos','Serviços','Educação','Lazer e Turismo'];
const fold=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
export function allCategories(c){const seen=new Map();for(const x of [...DEFAULT_CATEGORIES,...(Array.isArray(c?.categories)?c.categories:[]),...(c?.benefits||[]).map(b=>b.category)]){const n=clean(x,24);if(n&&!seen.has(fold(n)))seen.set(fold(n),n)}return [...seen.values()]}
export function normCategory(raw,c){const n=clean(raw,24).replace(/\s+/g,' ');if(n.length<2||!/^[\p{L}\p{N} &.\-\/]+$/u.test(n))return '';const known=allCategories(c).find(x=>fold(x)===fold(n));return known||n.charAt(0).toUpperCase()+n.slice(1)}
export function regCategory(c,cat){if(!cat)return;const n=normCategory(cat,c);if(!n)return;if(!DEFAULT_CATEGORIES.some(x=>fold(x)===fold(n))&&!(c.categories||[]).some(x=>fold(x)===fold(n))){c.categories=[...(c.categories||[]),n]}}
const normEmail=v=>clean(v,160).toLowerCase();
const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
const digits=v=>String(v||'').replace(/\D/g,'');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());

export async function ensurePartnerTables(db){
 const stmts=[
  "CREATE TABLE IF NOT EXISTS partner_accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,partner_id TEXT,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,whatsapp TEXT NOT NULL,whatsapp_optin INTEGER NOT NULL DEFAULT 0,pin_hash TEXT NOT NULL,pin_salt TEXT NOT NULL,failed_attempts INTEGER NOT NULL DEFAULT 0,locked_until TEXT,status TEXT NOT NULL DEFAULT 'ACTIVE',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS partner_sessions(token_hash TEXT PRIMARY KEY,account_id INTEGER NOT NULL,expires_at TEXT NOT NULL,revoked_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS partner_voucher_submissions(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',payload_json TEXT NOT NULL,benefit_id TEXT,unit TEXT,reject_reason TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,reviewed_at TEXT,reviewed_by TEXT)",
  "CREATE TABLE IF NOT EXISTS partner_portal_notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,text TEXT NOT NULL,sub TEXT,ref_id INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,read_at TEXT)",
  "CREATE TABLE IF NOT EXISTS partner_portal_attempts(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,key_hash TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS club_settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
 ];
 for(const s of stmts)await db.prepare(s).run();
}
async function setting(db,name){const d=SETTINGS[name],r=await db.prepare('SELECT value FROM club_settings WHERE key=?').bind(d.key).first();const n=Number(r?.value);return Number.isInteger(n)&&n>=d.min&&n<=d.max?n:d.def}
async function loadContent(db){const row=await db.prepare("SELECT content_json FROM app_content WHERE content_key='club-pop' LIMIT 1").first();let c={};try{c=JSON.parse(row?.content_json||'{}')}catch{}c.partners=Array.isArray(c.partners)?c.partners:[];c.benefits=Array.isArray(c.benefits)?c.benefits:[];return {c,raw:row?.content_json||null}}
// Compare-and-swap para não sobrescrever uma edição simultânea feita pelo admin.
async function mutateContent(db,fn){
 for(let i=0;i<4;i++){
  const {c,raw}=await loadContent(db);const out=fn(c);const next=JSON.stringify(c);
  const r=raw===null?await db.prepare("INSERT INTO app_content(content_key,content_json) VALUES('club-pop',?) ON CONFLICT(content_key) DO NOTHING").bind(next).run()
   :await db.prepare("UPDATE app_content SET content_json=?,updated_at=CURRENT_TIMESTAMP WHERE content_key='club-pop' AND content_json=?").bind(next,raw).run();
  if(r.meta?.changes)return out;
 }
 fail('CONTEUDO_EM_EDICAO_TENTE_NOVAMENTE',409);
}
export function validateVoucher(b,maxQuantity,content){
 const o={};
 o.cat=b.cat==null||b.cat===''?'Serviços':(normCategory(b.cat,content)||fail('CATEGORIA_INVALIDA'));
 o.title=clean(b.title,50);if(o.title.length<8)fail('TITULO_INVALIDO');
 o.dtype=['percent','fixed','gift'].includes(b.dtype)?b.dtype:fail('DESCONTO_INVALIDO');
 if(o.dtype==='gift'){o.call=clean(b.call,22);if(!o.call)fail('CHAMADA_INVALIDA');o.dval=0}
 else{o.dval=Number(b.dval);if(!Number.isFinite(o.dval)||o.dval<=0||(o.dtype==='percent'?o.dval>100:o.dval>100000))fail('VALOR_DESCONTO_INVALIDO');o.dval=Math.round(o.dval*100)/100;o.call=''}
 o.desc=clean(b.desc,140);if(o.desc.length<15)fail('DESCRICAO_INVALIDA');
 o.use=clean(b.use,160);if(o.use.length<10)fail('COMO_UTILIZAR_INVALIDO');
 o.qty=Number(b.qty);if(!Number.isInteger(o.qty)||o.qty<1)fail('QUANTIDADE_INVALIDA');if(o.qty>maxQuantity)fail('QUANTIDADE_ACIMA_DO_LIMITE:'+maxQuantity);
 o.freq=b.freq==='daily'?'daily':'once';
 o.start=DATE.test(b.start||'')?b.start:'';o.end=DATE.test(b.end||'')?b.end:'';if(o.start&&o.end&&o.end<o.start)fail('PRAZO_INVALIDO');
 o.mode=b.mode==='onsite'?'onsite':'code';
 o.wa=digits(b.wa);if(!/^\d{10,11}$/.test(o.wa))fail('WHATSAPP_INVALIDO');
 o.link=clean(b.link,200);if(o.link&&!/^https:\/\/[^\s]+$/i.test(o.link))fail('LINK_INVALIDO');
 const c=Array.isArray(b.colors)?b.colors:[];if(c.length!==4||!c.every(x=>HEX.test(x)))fail('CORES_INVALIDAS');o.colors=c.map(x=>x.toLowerCase());
 o.image=clean(b.image,300);if(o.image&&!/^https:\/\/[^\s/]+\/tv\/files\/partners\/[a-f0-9-]{36}\.(jpg|webp)$/.test(o.image))fail('IMAGEM_INVALIDA');
 return o;
}
export function toBenefit(sub,payload,account,partner,unit,status){
 const p=payload;
 return {id:sub.benefit_id||'benefit-'+Date.now()+'-'+sub.id,unit,partner:partner?.name||account.name,partnerId:partner?.id||'',title:p.title,description:p.desc,category:p.cat||'Serviços',type:'Voucher',call:p.call||'',
  start:p.start,end:p.end,howToUse:p.use,contact:p.link||p.wa,imageUrl:p.image||'',status,featured:false,submissionId:sub.id,
  partnerVoucher:{discountType:p.dtype==='fixed'?'fixed':'percent',discountValue:p.dtype==='gift'?'0':String(p.dval),quantity:String(p.qty),frequency:p.freq,redemptionMode:p.mode,whatsapp:p.wa,eligibility:'everyone',eligibleContracts:'',whatsappMessage:'',
   partnerLinkEnabled:!!p.link,partnerLinkUrl:p.link,partnerLinkLabel:'Conheça nosso parceiro',colors:{background:p.colors[0],text:p.colors[1],badge:p.colors[2],button:p.colors[3]}}};
}

export async function partnerPortal(request,env,url,json,deps){
 const db=env.DB,path=url.pathname;
 try{
  await ensurePartnerTables(db);
  const ip=await deps.sha256(String(request.headers.get('CF-Connecting-IP')||'unknown'));
  const limited=async(kind,key,max)=>{const h=await deps.sha256(kind+':'+key);const n=await db.prepare("SELECT COUNT(*) n FROM partner_portal_attempts WHERE kind=? AND key_hash=? AND created_at>datetime('now','-1 hour')").bind(kind,h).first();if(Number(n?.n||0)>=max)fail('MUITAS_TENTATIVAS',429);await db.prepare('INSERT INTO partner_portal_attempts(kind,key_hash) VALUES(?,?)').bind(kind,h).run()};
  const notify=(kind,text,sub,ref)=>db.prepare('INSERT INTO partner_portal_notifications(kind,text,sub,ref_id) VALUES(?,?,?,?)').bind(kind,text,sub||'',ref||null).run();
  const newSession=async id=>{const token=deps.randomToken(32),th=await deps.sha256(token),exp=new Date(Date.now()+30*86400e3).toISOString();await db.prepare('INSERT INTO partner_sessions(token_hash,account_id,expires_at) VALUES(?,?,?)').bind(th,id,exp).run();return {token,expiresAt:exp}};
  const body=request.method==='POST'?await deps.readJson(request):{};

  // ===================== PÚBLICO =====================
  if(path==='/partner/lookup'&&request.method==='POST'){
   await limited('lookup',ip,30);
   const email=normEmail(body.email);if(!validEmail(email))fail('EMAIL_INVALIDO');
   if(await db.prepare('SELECT 1 x FROM partner_accounts WHERE email=?').bind(email).first())return json({ok:true,state:'has_account'});
   const {c}=await loadContent(db),p=c.partners.find(x=>normEmail(x.email)===email&&x.active!==false);
   return json(p?{ok:true,state:'registry',name:String(p.name||'').slice(0,80)}:{ok:true,state:'new'});
  }
  if(path==='/partner/signup'&&request.method==='POST'){
   await limited('signup',ip,10);
   const email=normEmail(body.email),name=clean(body.name,80),wa=digits(body.whatsapp),pin=String(body.pin||'');
   if(!validEmail(email))fail('EMAIL_INVALIDO');if(name.length<3)fail('NOME_INVALIDO');if(!/^\d{10,11}$/.test(wa))fail('WHATSAPP_INVALIDO');if(!/^\d{6}$/.test(pin))fail('PIN_INVALIDO');
   if(await db.prepare('SELECT 1 x FROM partner_accounts WHERE email=?').bind(email).first())fail('EMAIL_JA_CADASTRADO',409);
   // Vínculo automático só quando e-mail E WhatsApp conferem com o cadastro do admin.
   const {c}=await loadContent(db),p=c.partners.find(x=>normEmail(x.email)===email&&x.active!==false);
   const reg=digits(p?.whatsapp).slice(-9),linked=!!(p&&reg.length>=8&&wa.endsWith(reg));
   const salt=deps.randomToken(16),hash=await deps.hashPin(pin,salt);
   const r=await db.prepare('INSERT INTO partner_accounts(partner_id,name,email,whatsapp,whatsapp_optin,pin_hash,pin_salt) VALUES(?,?,?,?,?,?,?)').bind(linked?p.id:null,name,email,wa,body.optin===true?1:0,hash,salt).run();
   const id=r.meta?.last_row_id;
   await notify(linked?'partner_linked':'partner_new',linked?'✅ <b>'+esc(name)+'</b> acessou o portal (vinculado a '+esc(p.name)+')':'👋 <b>Novo parceiro cadastrado:</b> '+esc(name),linked?'Vinculado pelo e-mail e WhatsApp':(p?'E-mail conhecido, WhatsApp diferente: confira o vínculo':'Vincule na aprovação do voucher'),id);
   await deps.audit(env,'PARTNER',String(id),'PARTNER_SIGNUP');
   return json({ok:true,linked,...await newSession(id),account:{name,email}});
  }
  if(path==='/partner/login'&&request.method==='POST'){
   const email=normEmail(body.email),pin=String(body.pin||'');
   await limited('login',ip+email,20);
   const a=await db.prepare("SELECT * FROM partner_accounts WHERE email=? AND status='ACTIVE'").bind(email).first();
   const bad=()=>fail('CREDENCIAIS_INVALIDAS',401);
   if(!a)return bad();
   if(a.locked_until&&Date.parse(a.locked_until.replace(' ','T')+(a.locked_until.includes('Z')?'':'Z'))>Date.now())fail('ACESSO_TEMPORARIAMENTE_BLOQUEADO',423);
   if(await deps.hashPin(pin,a.pin_salt)!==a.pin_hash){
    const n=Number(a.failed_attempts||0)+1;
    await db.prepare("UPDATE partner_accounts SET failed_attempts=?,locked_until=? WHERE id=?").bind(n>=5?0:n,n>=5?new Date(Date.now()+15*60e3).toISOString():null,a.id).run();
    return bad();
   }
   await db.prepare('UPDATE partner_accounts SET failed_attempts=0,locked_until=NULL WHERE id=?').bind(a.id).run();
   return json({ok:true,...await newSession(a.id),account:{name:a.name,email:a.email}});
  }
  if(path==='/partner/recover-pin'&&request.method==='POST'){
   const generic=()=>json({ok:true,message:'Se o e-mail estiver cadastrado, você receberá um PIN provisório no WhatsApp.'});
   const email=normEmail(body.email);if(!validEmail(email))return generic();
   try{await limited('recover',ip,10);await limited('recover-mail',email,3)}catch{return generic()}
   const a=await db.prepare("SELECT * FROM partner_accounts WHERE email=? AND status='ACTIVE'").bind(email).first();
   if(!a)return generic();
   const b=new Uint32Array(1);crypto.getRandomValues(b);const pin=String(100000+(b[0]%900000));
   const message=['🔐 *CLUB POP | Recuperação de acesso*','','Olá! Recebemos uma solicitação de novo PIN para o seu acesso de parceiro ao Club Pop.','','🔑 *Seu PIN provisório:* '+pin,'','Use esse código para entrar na página de parceiros.','','🔒 Não compartilhe seu PIN com outras pessoas. Se não foi você, avise nossa equipe.','','*Equipe Club Pop* 💜'].join('\n');
   try{
    await deps.sendWhatsApp('55'+a.whatsapp,message,{name:a.name,optIn:a.whatsapp_optin===1});
    const salt=deps.randomToken(16),hash=await deps.hashPin(pin,salt);
    await db.batch([db.prepare("UPDATE partner_accounts SET pin_hash=?,pin_salt=?,failed_attempts=0,locked_until=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(hash,salt,a.id),db.prepare('UPDATE partner_sessions SET revoked_at=CURRENT_TIMESTAMP WHERE account_id=? AND revoked_at IS NULL').bind(a.id)]);
    await deps.audit(env,'PARTNER',String(a.id),'PARTNER_PIN_RECOVERY');
   }catch(e){console.error('PARTNER_PIN_RECOVERY',String(e.message||e).slice(0,100))}
   return generic();
  }

  // ===================== PARCEIRO AUTENTICADO =====================
  if(path.startsWith('/partner/')){
   const token=(request.headers.get('authorization')||'').replace(/^Bearer /i,'').trim();
   if(!/^[A-Za-z0-9_-]{20,}$/.test(token))fail('SESSAO_INVALIDA',401);
   const sess=await db.prepare('SELECT account_id,expires_at,revoked_at FROM partner_sessions WHERE token_hash=?').bind(await deps.sha256(token)).first();
   if(!sess||sess.revoked_at||Date.parse(sess.expires_at)<Date.now())fail('SESSAO_INVALIDA',401);
   const acc=await db.prepare("SELECT * FROM partner_accounts WHERE id=? AND status='ACTIVE'").bind(sess.account_id).first();
   if(!acc)fail('SESSAO_INVALIDA',401);
   const maxActive=await setting(db,'max_active'),maxQuantity=await setting(db,'max_quantity');
   const mySubs=async()=>(await db.prepare("SELECT * FROM partner_voucher_submissions WHERE account_id=? AND status<>'deleted' ORDER BY id DESC").bind(acc.id).all()).results||[];
   const activeCount=async()=>{const {c}=await loadContent(db),t=today();let n=0;for(const s of await mySubs()){if(s.status==='pending')n++;else if(s.status==='approved'){const b=c.benefits.find(x=>x.id===s.benefit_id);if(b&&b.status==='Ativo'&&(!b.end||b.end>=t))n++}}return n};
   if(path==='/partner/me'){const used=await activeCount();return json({ok:true,account:{name:acc.name,email:acc.email,whatsapp:acc.whatsapp,linked:!!acc.partner_id},rules:{maxActive,maxQuantity,used},categories:allCategories((await loadContent(db)).c)})}
   if(path==='/partner/logout'&&request.method==='POST'){await db.prepare('UPDATE partner_sessions SET revoked_at=CURRENT_TIMESTAMP WHERE token_hash=?').bind(await deps.sha256(token)).run();return json({ok:true})}
   if(path==='/partner/upload-image'&&request.method==='PUT'){
    if(!env.MEDIA_BUCKET)fail('ARMAZENAMENTO_INDISPONIVEL',503);
    await limited('upload','acc'+acc.id,20);
    const buf=new Uint8Array(await request.arrayBuffer());
    if(buf.length<200||buf.length>1.6*1024*1024)fail('IMAGEM_TAMANHO_INVALIDO');
    const jpg=buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff,webp=String.fromCharCode(...buf.slice(0,4))==='RIFF'&&String.fromCharCode(...buf.slice(8,12))==='WEBP';
    if(!jpg&&!webp)fail('FORMATO_INVALIDO');
    const key='partners/'+crypto.randomUUID()+(jpg?'.jpg':'.webp');
    await env.MEDIA_BUCKET.put(key,buf,{httpMetadata:{contentType:jpg?'image/jpeg':'image/webp'}});
    return json({ok:true,url:url.origin+'/tv/files/'+key});
   }
   if(path==='/partner/vouchers'&&request.method==='POST'){
    if(!clean(body.cat,24))fail('CATEGORIA_INVALIDA');
    const {c:cc}=await loadContent(db);const p=validateVoucher(body,maxQuantity,cc);
    if(await activeCount()>=maxActive)fail('LIMITE_DE_VOUCHERS:'+maxActive,409);
    const key=clean(body.idempotency_key,64);
    if(key){const dup=await db.prepare("SELECT id FROM partner_voucher_submissions WHERE account_id=? AND payload_json LIKE ?").bind(acc.id,'%"idem":"'+key.replace(/[%_"\\]/g,'')+'"%').first();if(dup)return json({ok:true,id:dup.id,duplicate:true})}
    const r=await db.prepare("INSERT INTO partner_voucher_submissions(account_id,payload_json) VALUES(?,?)").bind(acc.id,JSON.stringify({...p,idem:key.replace(/[%_"\\]/g,'')})).run();
    const id=r.meta?.last_row_id;
    await notify('voucher_submitted','🎟️ <b>'+esc(acc.name)+'</b> enviou o voucher “'+esc(p.title.replace(/\*/g,''))+'”','Aguardando sua aprovação',id);
    await deps.audit(env,'PARTNER',String(acc.id),'PARTNER_VOUCHER_SUBMITTED','VOUCHER',String(id));
    return json({ok:true,id,remaining:Math.max(0,maxActive-await activeCount())});
   }
   if(path==='/partner/vouchers'&&request.method==='GET'){
    const {c}=await loadContent(db),list=[];
    for(const s of await mySubs()){
     let p={};try{p=JSON.parse(s.payload_json)}catch{}
     const item={id:s.id,status:s.status,title:p.title,value:p.dtype==='gift'?p.call:p.dtype==='fixed'?'R$ '+p.dval+' OFF':p.dval+'% OFF',colors:p.colors,mode:p.mode,reason:s.reject_reason||'',views:0,clicks:0,codes:[]};
     if(s.status==='approved'&&s.benefit_id){
      const b=c.benefits.find(x=>x.id===s.benefit_id);if(b){item.title=b.title;item.mode=b.partnerVoucher?.redemptionMode||item.mode;item.published=b.status==='Ativo'}
      const ev=(await db.prepare("SELECT event_type,COUNT(*) n FROM partner_campaign_events WHERE benefit_id=? GROUP BY event_type").bind(s.benefit_id).all().catch(()=>({results:[]}))).results||[];
      for(const e of ev){if(e.event_type==='view')item.views=e.n;if(e.event_type==='partner_click')item.clicks=e.n}
      const codes=(await db.prepare("SELECT code,member_name first_name,created_at,used_at FROM partner_code_vouchers WHERE benefit_id=? ORDER BY created_at DESC LIMIT 300").bind(s.benefit_id).all().catch(()=>({results:[]}))).results||[];
      item.codes=codes.map(x=>({code:x.code,name:String(x.first_name||'Aluno').split(/\s+/)[0],at:x.created_at,used:!!x.used_at,usedAt:x.used_at||''}));
      const once=await db.prepare("SELECT COUNT(*) n FROM partner_once_redemptions WHERE benefit_id=?").bind(s.benefit_id).first().catch(()=>null),daily=await db.prepare("SELECT COUNT(*) n FROM partner_daily_redemptions WHERE benefit_id=?").bind(s.benefit_id).first().catch(()=>null);
      item.onsiteUses=Number(once?.n||0)+Number(daily?.n||0);
     }
     list.push(item);
    }
    return json({ok:true,vouchers:list,rules:{maxActive,maxQuantity,used:await activeCount()}});
   }
   if(path==='/partner/confirm-redeem'&&request.method==='POST'){
    const code=clean(body.code,16).toUpperCase();if(!/^[A-Z0-9]{6,12}$/.test(code))fail('CODIGO_INVALIDO');
    await limited('confirm','acc'+acc.id,120);
    const mine=(await mySubs()).filter(s=>s.status==='approved'&&s.benefit_id).map(s=>s.benefit_id);
    const v=await db.prepare('SELECT benefit_id,used_at FROM partner_code_vouchers WHERE code=?').bind(code).first();
    if(!v||!mine.includes(v.benefit_id))fail('CODIGO_NAO_ENCONTRADO',404);
    if(v.used_at)fail('CODIGO_JA_UTILIZADO',409);
    const r=await db.prepare("UPDATE partner_code_vouchers SET used_at=CURRENT_TIMESTAMP WHERE code=? AND used_at IS NULL").bind(code).run();
    if(!r.meta?.changes)fail('CODIGO_JA_UTILIZADO',409);
    await deps.audit(env,'PARTNER',String(acc.id),'PARTNER_REDEEM_CONFIRMED','VOUCHER',code);
    return json({ok:true,code});
   }
   fail('ROTA_INVALIDA',404);
  }

  // ===================== ADMIN =====================
  if(path.startsWith('/admin/partner-portal/')){
   const admin=await deps.requireAdmin(request);if(!admin)fail('NAO_AUTORIZADO',403);
   const act=path.slice('/admin/partner-portal/'.length);
   const adminName=String(admin.name||admin.id||'admin');
   if(act==='overview'&&request.method==='GET'){
    const {c}=await loadContent(db);
    const subs=(await db.prepare("SELECT s.*,a.name aname,a.email aemail,a.whatsapp awhatsapp,a.partner_id apartner FROM partner_voucher_submissions s JOIN partner_accounts a ON a.id=s.account_id WHERE s.status<>'deleted' ORDER BY (s.status='pending') DESC,s.id DESC LIMIT 200").all()).results||[];
    const accounts=(await db.prepare("SELECT id,name,email,whatsapp,partner_id,created_at FROM partner_accounts ORDER BY id DESC LIMIT 200").all()).results||[];
    const notes=(await db.prepare("SELECT * FROM partner_portal_notifications ORDER BY id DESC LIMIT 40").all()).results||[];
    return json({ok:true,settings:{maxActive:await setting(db,'max_active'),maxQuantity:await setting(db,'max_quantity')},
     submissions:subs.map(s=>{let p={};try{p=JSON.parse(s.payload_json)}catch{}const {idem,...pp}=p;const bn=s.benefit_id&&c.benefits.find(x=>x.id===s.benefit_id);if(bn?.category)pp.cat=bn.category;return {id:s.id,status:s.status,benefitId:s.benefit_id,unit:s.unit,reason:s.reject_reason,createdAt:s.created_at,account:{id:s.account_id,name:s.aname,email:s.aemail,whatsapp:s.awhatsapp,partnerId:s.apartner},payload:pp}}),
     accounts:accounts.map(a=>({id:a.id,name:a.name,email:a.email,whatsapp:a.whatsapp,partnerId:a.partner_id,partnerName:c.partners.find(x=>x.id===a.partner_id)?.name||null})),
     partners:c.partners.filter(x=>x.active!==false).map(x=>({id:x.id,name:x.name,email:x.email||''})),categories:allCategories(c),
     notifications:notes.map(n=>({id:n.id,kind:n.kind,text:n.text,sub:n.sub,refId:n.ref_id,createdAt:n.created_at,read:!!n.read_at})),unread:notes.filter(n=>!n.read_at).length});
   }
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   if(act==='settings'){
    const out={};for(const [k,d] of Object.entries(SETTINGS)){const raw=body[k==='max_active'?'maxActive':'maxQuantity'];const n=Number(raw);if(!Number.isInteger(n)||n<d.min||n>d.max)fail('CONFIGURACAO_INVALIDA');out[k]=n}
    for(const [k,d] of Object.entries(SETTINGS))await db.prepare("INSERT INTO club_settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(d.key,String(out[k])).run();
    await deps.audit(env,'ADMIN',adminName,'PARTNER_PORTAL_SETTINGS','SETTINGS',null,JSON.stringify(out));
    return json({ok:true,settings:{maxActive:out.max_active,maxQuantity:out.max_quantity}});
   }
   if(act==='notifications-read'){
    if(body.all===true)await db.prepare("UPDATE partner_portal_notifications SET read_at=CURRENT_TIMESTAMP WHERE read_at IS NULL").run();
    else if(Number.isInteger(body.id))await db.prepare("UPDATE partner_portal_notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND read_at IS NULL").bind(body.id).run();
    return json({ok:true});
   }
   if(act==='link'){
    const accountId=Number(body.accountId),partnerId=body.partnerId?String(body.partnerId):null;
    const {c}=await loadContent(db);if(partnerId&&!c.partners.some(x=>x.id===partnerId))fail('PARCEIRO_NAO_ENCONTRADO',404);
    await db.prepare('UPDATE partner_accounts SET partner_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(partnerId,accountId).run();
    return json({ok:true});
   }
   if(act==='edit'){
    // O administrador corrige texto/valores do voucher enviado (e do publicado, se já aprovado).
    const id=Number(body.id);const s=await db.prepare("SELECT * FROM partner_voucher_submissions WHERE id=? AND status<>'deleted'").bind(id).first();if(!s)fail('ENVIO_NAO_ENCONTRADO',404);
    let old={};try{old=JSON.parse(s.payload_json)}catch{}
    const {c:cc}=await loadContent(db);const next=validateVoucher({...old,...body,image:body.image??old.image,colors:body.colors||old.colors},500,cc);
    next.image=old.image||'';if(old.idem)next.idem=old.idem;
    await db.prepare('UPDATE partner_voucher_submissions SET payload_json=? WHERE id=?').bind(JSON.stringify(next),id).run();
    if(s.benefit_id){const a=await db.prepare('SELECT * FROM partner_accounts WHERE id=?').bind(s.account_id).first();
     await mutateContent(db,c=>{const i=c.benefits.findIndex(x=>x.id===s.benefit_id);if(i<0)return;const cur=c.benefits[i],fresh=toBenefit(s,next,a,c.partners.find(x=>x.id===cur.partnerId),cur.unit,cur.status);c.benefits[i]={...fresh,id:cur.id,unit:cur.unit,status:cur.status,partnerId:cur.partnerId,partner:cur.partner,featured:cur.featured,category:fresh.category};regCategory(c,fresh.category)})}
    await deps.audit(env,'ADMIN',adminName,'PARTNER_VOUCHER_EDITED','VOUCHER',String(id));
    return json({ok:true,payload:{...next,idem:undefined}});
   }
   if(act==='draft'||act==='review'){
    const id=Number(body.id);const s=await db.prepare("SELECT * FROM partner_voucher_submissions WHERE id=? AND status<>'deleted'").bind(id).first();if(!s)fail('ENVIO_NAO_ENCONTRADO',404);
    const a=await db.prepare('SELECT * FROM partner_accounts WHERE id=?').bind(s.account_id).first();let payload={};try{payload=JSON.parse(s.payload_json)}catch{}
    const unit=['bike','gym'].includes(body.unit)?body.unit:(s.unit||'bike');
    const resolvePartner=c=>{let pid=body.partnerId||a.partner_id,p=pid&&c.partners.find(x=>x.id===pid);
     if(!p&&body.createPartner===true){p={id:'partner-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),name:a.name,whatsapp:a.whatsapp,email:a.email,responsible:'',site:'',instagram:'',notes:'',active:true};c.partners.push(p)}
     else if(p&&!p.email)p.email=a.email;
     return p||null};
    if(act==='draft'){
     const bid=await mutateContent(db,c=>{const p=resolvePartner(c);const ex=s.benefit_id&&c.benefits.find(x=>x.id===s.benefit_id);if(ex)return ex.id;const b=toBenefit(s,payload,a,p,unit,'Inativo');c.benefits.push(b);regCategory(c,b.category);return b.id});
     if(a&&!a.partner_id){const {c}=await loadContent(db),p=c.partners.find(x=>normEmail(x.email)===a.email);if(p)await db.prepare('UPDATE partner_accounts SET partner_id=? WHERE id=?').bind(p.id,a.id).run()}
     await db.prepare('UPDATE partner_voucher_submissions SET benefit_id=?,unit=? WHERE id=?').bind(bid,unit,id).run();
     return json({ok:true,benefitId:bid});
    }
    const decision=body.decision;
    if(decision==='approve'){
     if(s.status==='approved')return json({ok:true,benefitId:s.benefit_id});
     const bid=await mutateContent(db,c=>{const p=resolvePartner(c);let b=s.benefit_id&&c.benefits.find(x=>x.id===s.benefit_id);if(b){b.status='Ativo';if(p){b.partnerId=p.id;b.partner=p.name}}else{b=toBenefit(s,payload,a,p,unit,'Ativo');c.benefits.push(b);regCategory(c,b.category)}return b.id});
     if(!a.partner_id){const {c}=await loadContent(db),b=c.benefits.find(x=>x.id===bid);if(b?.partnerId)await db.prepare('UPDATE partner_accounts SET partner_id=? WHERE id=?').bind(b.partnerId,a.id).run()}
     await db.prepare("UPDATE partner_voucher_submissions SET status='approved',benefit_id=?,unit=?,reviewed_at=CURRENT_TIMESTAMP,reviewed_by=?,reject_reason=NULL WHERE id=?").bind(bid,unit,adminName,id).run();
     await deps.audit(env,'ADMIN',adminName,'PARTNER_VOUCHER_APPROVED','VOUCHER',String(id));
     return json({ok:true,benefitId:bid});
    }
    if(decision==='reject'||decision==='delete'){
     if(s.benefit_id)await mutateContent(db,c=>{c.benefits=c.benefits.filter(x=>x.id!==s.benefit_id||(x.status==='Ativo'&&s.status==='approved'&&decision==='reject'?true:false))});
     const st=decision==='reject'?'rejected':'deleted';
     await db.prepare("UPDATE partner_voucher_submissions SET status=?,reject_reason=?,reviewed_at=CURRENT_TIMESTAMP,reviewed_by=? WHERE id=?").bind(st,clean(body.reason,200)||null,adminName,id).run();
     await deps.audit(env,'ADMIN',adminName,'PARTNER_VOUCHER_'+st.toUpperCase(),'VOUCHER',String(id));
     return json({ok:true});
    }
    fail('DECISAO_INVALIDA');
   }
   fail('ROTA_INVALIDA',404);
  }
  fail('ROTA_INVALIDA',404);
 }catch(e){
  const status=e.status||500;
  if(status===500)console.error('PARTNER_PORTAL',String(e.message||e).slice(0,200));
  return json({ok:false,error:status===500?'ERRO_INTERNO':String(e.message||'ERRO')},status);
 }
}
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
