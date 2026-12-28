// Pop Live remote control: an administrator controls a running class from another phone.
// The tablet that started the class stays the only device that reads the sensors and saves results;
// the phone only sends requests (start a challenge, add a bike) or uses the same class routes the
// tablet uses (look up, add and switch students). Every phone request needs the Club Pop
// administrator login, checked on the server.
//
// D1 reads: the tablet asks for requests only while a phone has the remote screen open
// (remote_until on pop_live_sessions, returned with the participants poll the tablet already does).
// Each tablet ask = 1 indexed read on pop_live_commands; each phone refresh = 2 primary-key reads.
const ADMIN_AUTH='https://loja-pop-green.vercel.app/api/admin-auth';
export const REMOTE_WINDOW_MS=60000;
export const COMMAND_KINDS=new Set(['challenge-draw','challenge-start','challenge-pause','challenge-resume','challenge-stop','challenge-close','bike-add','rider-remove','screen-view','tv-screen','hiit-start','hiit-pause','hiit-resume','hiit-stop','class-start','class-go','class-stop','class-close','session-finish']);
const PROXY=/^\/pop-live\/remote\/sessions\/(\d+)\/(participants|suggested|lookup|select-member|assign-device|devices|switch-bike|members\/\d+\/health)$/;
const verified=new Map();

let ready=false;
export async function ensureRemoteTables(db){
 if(ready)return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS pop_live_commands(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id INTEGER NOT NULL,
  kind TEXT NOT NULL,payload_json TEXT NOT NULL DEFAULT '{}',actor TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_pop_live_commands_session ON pop_live_commands(session_id,id)').run();
 await db.prepare('CREATE TABLE IF NOT EXISTS pop_live_remote_state(session_id INTEGER PRIMARY KEY,state_json TEXT NOT NULL,ack INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL)').run();
 for(const col of ['remote_until','tv_until'])try{await db.prepare('ALTER TABLE pop_live_sessions ADD COLUMN '+col+' INTEGER').run()}catch(e){if(!/duplicate column/i.test(String(e?.message||e)))throw e}
 ready=true;
}

// Club Pop administrator login (same credentials and cookie as the admin pages).
export async function remoteLogin(body,fetcher=fetch){
 const email=String(body?.email||'').trim().toLowerCase(),password=String(body?.password||'');
 if(!password||password.length>200||email.length>200)return {status:400,error:'DADOS_INVALIDOS'};
 let r;try{r=await fetcher(ADMIN_AUTH+'?route=login',{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(email?{email,password}:{password})})}catch{return {status:502,error:'LOGIN_INDISPONIVEL'}}
 const d=await r.json().catch(()=>({}));
 if(!r.ok||!d.ok)return {status:401,error:'SENHA_INVALIDA'};
 if(d.role!=='admin')return {status:403,error:'ACESSO_EXCLUSIVO_ADMIN'};
 const raw=(typeof r.headers.getSetCookie==='function'?r.headers.getSetCookie():[r.headers.get('set-cookie')||'']).join(',');
 const m=/(?:^|[,\s])clubpop_admin=([^;,\s]+)/.exec(raw);
 if(!m)return {status:502,error:'LOGIN_SEM_SESSAO'};
 return {status:200,ok:true,cookie:'clubpop_admin='+m[1],name:String(d.name||'Administrador'),expires_at:Date.now()+8*3600000};
}

export async function remoteAdmin(cookie,fetcher=fetch,now=Date.now()){
 if(!/^clubpop_admin=[A-Za-z0-9._-]{10,2000}$/.test(cookie||''))return false;
 const hit=verified.get(cookie);if(hit&&hit>now)return true;
 try{const r=await fetcher(ADMIN_AUTH+'?route=me',{headers:{Cookie:cookie,Accept:'application/json'},cache:'no-store'});const d=await r.json().catch(()=>({}));
  if(r.ok&&d.role==='admin'){if(verified.size>200)verified.clear();verified.set(cookie,now+60000);return true}}catch{}
 return false;
}

async function appToken(db,request){
 const token=(request.headers.get('authorization')||'').replace(/^Bearer /i,'').trim();
 if(!/^[0-9a-f-]{36}$/i.test(token))return false;
 return !!(await db.prepare('SELECT active FROM pop_live_app_tokens WHERE token=?').bind(token).first())?.active;
}

function safeJson(v,limit){const t=JSON.stringify(v??{});return t.length<=limit?t:null}

// Tablet side: while a phone has the remote open, the tablet sends its summary and receives requests.
export async function tabletPoll(db,sid,b,now=Date.now()){
 const s=await db.prepare('SELECT id,status,remote_until,tv_until FROM pop_live_sessions WHERE id=?').bind(sid).first();
 if(!s)return {status:404,error:'SESSAO_NAO_ENCONTRADA'};
 const after=Math.max(0,Math.floor(Number(b?.after)||0)),ack=Math.max(0,Math.floor(Number(b?.ack)||0));
 const save=(key,json)=>db.prepare(`INSERT INTO pop_live_remote_state(session_id,state_json,ack,updated_at) VALUES(?,?,?,?)
  ON CONFLICT(session_id) DO UPDATE SET state_json=excluded.state_json,ack=excluded.ack,updated_at=excluded.updated_at`).bind(key,json,ack,now).run();
 if(b?.state){const state=safeJson(b.state,60000);if(state)await save(sid,state)}
 // Prévia do telão (Central Pop Live): o mesmo estado que o tablet manda ao projetor, guardado na linha -id.
 const tvWanted=Number(s.tv_until||0)>now;
 if(tvWanted&&b?.tv&&typeof b.tv==='object'){const tv=safeJson(b.tv,TV_LIMIT);if(tv)await save(-sid,tv)}
 const list=(await db.prepare("SELECT id,kind,payload_json,CAST((julianday('now')-julianday(created_at))*86400 AS INTEGER) age_s FROM pop_live_commands WHERE session_id=? AND id>? ORDER BY id LIMIT 20").bind(sid,after).all()).results||[];
 return {status:200,ok:true,remote_active:Number(s.remote_until||0)>now,tv_wanted:tvWanted,commands:list.map(c=>({id:c.id,kind:c.kind,payload:JSON.parse(c.payload_json||'{}'),age_s:Number(c.age_s)||0}))};
}

// Prévia do telão na Central Pop Live: enquanto a prévia está aberta, o tablet manda o estado do telão a cada ~3 s.
// A janela é renovada no máximo a cada ~20 s (1 escrita), e cada consulta da página = 1 leitura por chave primária
// + 1 da aula. Aula em preparação ou em andamento, Bike ou Gym.
export const TV_LIMIT=150000;
export async function tvPreview(db,s,now=Date.now()){
 if(Number(s.tv_until||0)<now+REMOTE_WINDOW_MS-20000)await db.prepare('UPDATE pop_live_sessions SET remote_until=MAX(COALESCE(remote_until,0),?),tv_until=? WHERE id=?').bind(now+REMOTE_WINDOW_MS,now+REMOTE_WINDOW_MS,s.id).run();
 const r=await db.prepare('SELECT state_json,updated_at FROM pop_live_remote_state WHERE session_id=?').bind(-s.id).first();
 return {status:200,ok:true,unit:s.unit,phase:s.status,tv:r?JSON.parse(r.state_json):null,tv_age_ms:r?Math.max(0,now-Number(r.updated_at)):null};
}

// Phone side: class summary sent by the tablet; keeps the tablet listening for the next minute.
export async function remoteState(db,sid,now=Date.now()){
 const s=await db.prepare('SELECT id,unit,status,started_at,source,source_class_id FROM pop_live_sessions WHERE id=?').bind(sid).first();
 if(!s)return {status:404,error:'SESSAO_NAO_ENCONTRADA'};
 if(s.status==='running')await db.prepare('UPDATE pop_live_sessions SET remote_until=? WHERE id=?').bind(now+REMOTE_WINDOW_MS,sid).run();
 const r=await db.prepare('SELECT state_json,ack,updated_at FROM pop_live_remote_state WHERE session_id=?').bind(sid).first();
 return {status:200,ok:true,session:{id:s.id,unit:s.unit,status:s.status,started_at:s.started_at},state:r?JSON.parse(r.state_json):null,ack:r?Number(r.ack):0,state_age_ms:r?Math.max(0,now-Number(r.updated_at)):null};
}

export async function remoteCommand(db,sid,b,actor,now=Date.now()){
 const kind=String(b?.kind||'');
 if(!COMMAND_KINDS.has(kind))return {status:400,error:'PEDIDO_INVALIDO'};
 const payload=safeJson(b?.payload,4000);if(payload===null)return {status:400,error:'PEDIDO_INVALIDO'};
 if(kind==='bike-add'&&!(Number.isInteger(b?.payload?.bike)&&b.payload.bike>=1&&b.payload.bike<=34))return {status:400,error:'BIKE_INVALIDA'};
 // Remove a student (member_id) or a bike without a student (bike): the tablet does it, so the
 // student also leaves the screen and the class results.
 if(kind==='rider-remove'){const m=b?.payload?.member_id,n=b?.payload?.bike;if(!((typeof m==='string'&&/^\d{1,12}$/.test(m))||(Number.isInteger(n)&&n>=1&&n<=34)))return {status:400,error:'PEDIDO_INVALIDO'}}
 // Telas do telão no desafio do autódromo: escolher a tela (track/split/tower) e/ou fixar.
 if(kind==='screen-view'){const p=b?.payload||{};if(!((p.pick===undefined||['track','split','tower'].includes(p.pick))&&(p.lock===undefined||typeof p.lock==='boolean')&&(p.pick!==undefined||p.lock!==undefined)))return {status:400,error:'PEDIDO_INVALIDO'}}
 // Tela do telão na aula (como os botões NO TELÃO do tablet): cards dos alunos, pista 2D ou pista 3D.
 if(kind==='tv-screen'&&!['cards','track','track3d'].includes(b?.payload?.screen))return {status:400,error:'PEDIDO_INVALIDO'};
 // Desafio rápido HIIT: tiro e recuperação de 10 s a 5 min, 1 a 20 repetições (mesmos limites do tablet).
 if(kind==='class-start'){const p=b?.payload||{};if(!(p.kind==='survival'&&p.cfg&&typeof p.cfg==='object'&&!Array.isArray(p.cfg)||p.kind==='relay'&&Number(p.km)>=0.1&&Number(p.km)<=200&&Number.isInteger(p.size)&&p.size>=2&&p.size<=17))return {status:400,error:'PEDIDO_INVALIDO'}}
 if(kind==='hiit-start'){const p=b?.payload||{},ok=(v,a,z)=>Number.isInteger(v)&&v>=a&&v<=z;if(!(ok(p.work,10,300)&&ok(p.rest,10,300)&&ok(p.reps,1,20)))return {status:400,error:'PEDIDO_INVALIDO'}}
 const s=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(sid).first();
 if(!s)return {status:404,error:'SESSAO_NAO_ENCONTRADA'};
 if(s.status!=='running'||s.unit!=='bike')return {status:409,error:'AULA_NAO_ESTA_EM_ANDAMENTO'};
 const r=await db.prepare('INSERT INTO pop_live_commands(session_id,kind,payload_json,actor) VALUES(?,?,?,?)').bind(sid,kind,payload,String(actor||'admin').slice(0,80)).run();
 await db.prepare('UPDATE pop_live_sessions SET remote_until=? WHERE id=?').bind(now+REMOTE_WINDOW_MS,sid).run();
 return {status:200,ok:true,id:Number(r.meta?.last_row_id)||null};
}

// Routes. operation = popLiveOperation, used for the class routes the tablet already has.
export async function popLiveRemote(request,env,url,json,{operation,fetcher=fetch}={}){
 const db=env.DB,path=url.pathname,send=r=>{const {status,...body}=r;return json(r.ok?body:{ok:false,error:r.error},status||200)};
 const readBody=async()=>{try{return await request.clone().json()}catch{return {}}};
 if(!(await appToken(db,request)))return json({ok:false,error:'APP_NAO_AUTORIZADO'},401);
 const poll=path.match(/^\/pop-live\/sessions\/(\d+)\/remote-poll$/);
 if(poll){if(request.method!=='POST')return json({ok:false,error:'METODO_INVALIDO'},405);await ensureRemoteTables(db);return send(await tabletPoll(db,Number(poll[1]),await readBody()))}
 if(path==='/pop-live/remote/login'){if(request.method!=='POST')return json({ok:false,error:'METODO_INVALIDO'},405);return send(await remoteLogin(await readBody(),fetcher))}
 const cookie=request.headers.get('x-clubpop-admin-cookie')||'';
 if(!(await remoteAdmin(cookie,fetcher)))return json({ok:false,error:'LOGIN_ADMIN_NECESSARIO'},401);
 await ensureRemoteTables(db);
 const state=path.match(/^\/pop-live\/remote\/sessions\/(\d+)$/);
 if(state&&request.method==='GET')return send(await remoteState(db,Number(state[1])));
 const cmd=path.match(/^\/pop-live\/remote\/sessions\/(\d+)\/command$/);
 if(cmd&&request.method==='POST')return send(await remoteCommand(db,Number(cmd[1]),await readBody(),'admin'));
 const proxy=path.match(PROXY);
 if(proxy&&operation){
  const s=await db.prepare('SELECT status FROM pop_live_sessions WHERE id=?').bind(Number(proxy[1])).first();
  if(s?.status!=='running')return json({ok:false,error:'AULA_NAO_ESTA_EM_ANDAMENTO'},409);
  const inner=new URL(url.toString());inner.pathname=path.replace('/pop-live/remote/','/pop-live/');
  return operation(request,env,inner,json);
 }
 return json({ok:false,error:'ROTA_INVALIDA'},404);
}
