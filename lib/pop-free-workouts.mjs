// Bike Pop Free · galeria de treinos do Popy. Fica no D1 para os professores criarem, copiarem e editarem.
// Formato dos trechos: "a5 r8 c2 ... v3" (tipo + minutos). Todo treino tem 45 min: começa com a5 e termina com v3.
export const DEFAULT_WORKOUTS=[
  {"id": "holanda", "name": "Retas na Holanda", "insp": "Estradas planas e vento: blocos longos de giro firme", "st": "retas", "b": "a5 r8 c2 r8 c2 r8 c2 r7 v3"},
  {"id": "belgica", "name": "Retas na Bélgica", "insp": "Clássicas belgas: ritmo forte com ataques curtos", "st": "retas", "b": "a5 r4 p1 r4 p1 c3 r4 p1 r4 p1 c3 r4 p1 r5 p1 v3"},
  {"id": "australia", "name": "Retas na Austrália", "insp": "Contra-relógio: dois blocos de 10 min no ritmo de prova", "st": "retas", "b": "a5 r12 c4 r12 c4 p1 c2 p1 c1 v3"},
  {"id": "paris", "name": "Retas em Paris", "insp": "Chegada nos Champs-Élysées: sequência de sprints", "st": "retas", "b": "a5 r7 p1 c1 p1 c1 p1 c2 r6 p1 c1 p1 c1 p1 c2 r7 p1 c1 p1 v3"},
  {"id": "franca", "name": "Subida na França", "insp": "Alpe d’Huez: 13,8 km, 21 curvas, 8% de média", "st": "subidas", "b": "a5 m6 s10 c2 s10 m6 c3 v3"},
  {"id": "italia", "name": "Subida na Itália", "insp": "Passo dello Stelvio: subida longa e constante", "st": "subidas", "b": "a5 m12 s10 c3 s8 c2 m2 v3"},
  {"id": "espanha", "name": "Subida na Espanha", "insp": "Angliru: rampas curtas e muito íngremes", "st": "subidas", "b": "a5 s4 c3 s4 c3 s4 c3 s4 c3 s4 c2 m3 v3"},
  {"id": "colombia", "name": "Subida na Colômbia", "insp": "Alto de Letras: a subida sem fim dos escaladores", "st": "subidas", "b": "a5 m16 c2 m14 s5 v3"},
  {"id": "brasil", "name": "Mesclado Brasil", "insp": "Serra do Rio do Rastro: sobe, desce e acelera", "st": "mesclado", "b": "a5 r6 m6 s5 c2 r6 p1 m6 s4 c1 v3"},
  {"id": "suica", "name": "Mesclado na Suíça", "insp": "Pirâmide alpina: a carga sobe e depois desce", "st": "mesclado", "b": "a5 r4 m5 s6 c2 s6 m5 r4 p1 c2 p1 c1 v3"},
  {"id": "portugal", "name": "Mesclado em Portugal", "insp": "Serra da Estrela: retas rápidas entre subidas", "st": "mesclado", "b": "a5 r5 m7 c2 r5 p1 s7 c2 r5 p1 c1 p1 v3"},
  {"id": "eua", "name": "Mesclado nos EUA", "insp": "Montanhas do Colorado: altitude e retas longas", "st": "mesclado", "b": "a5 m8 r8 p1 c2 s8 r8 p1 c1 v3"}];
export const STYLES=new Set(["retas","subidas","mesclado"]);
const KINDS=new Set(["r","m","s","p","c"]);
export async function ensureWorkouts(db){
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_free_workouts(id TEXT PRIMARY KEY,name TEXT NOT NULL,insp TEXT NOT NULL DEFAULT '',style TEXT NOT NULL,blocks TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,sort INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT)").run();
  const n=await db.prepare("SELECT COUNT(*) n FROM pop_free_workouts").first();
  if(!Number(n?.n))for(const [i,w] of DEFAULT_WORKOUTS.entries())
    await db.prepare("INSERT OR IGNORE INTO pop_free_workouts(id,name,insp,style,blocks,sort,updated_by) VALUES(?,?,?,?,?,?,'Club Pop')").bind(w.id,w.name,w.insp,w.st,w.b,i).run();
}
// Valida os trechos: aquecimento de 5 min, volta à calma de 3 min e 37 min de treino entre eles (1 a 30 min por trecho).
export function checkBlocks(b){
  const t=String(b||"").trim().split(/\s+/);
  if(t.length<3||t.length>60||t[0]!=="a5"||t[t.length-1]!=="v3")return "TRECHOS_INVALIDOS";
  let total=0;
  for(const x of t.slice(1,-1)){const m=/^([a-z])(\d{1,2})$/.exec(x);if(!m||!KINDS.has(m[1])||+m[2]<1||+m[2]>30)return "TRECHOS_INVALIDOS";total+=+m[2]}
  return total===37?null:"TREINO_DEVE_TER_45_MIN";
}
const clean=(v,n)=>String(v||"").replace(/[<>\u0000-\u001f]/g," ").replace(/\s+/g," ").trim().slice(0,n);
// Id só com letras (é o que o Pop Fit guarda para contar "Realizado Nx").
function slug(name){const s=clean(name,60).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z]/g,"").slice(0,16);return s.length>=3?s:("treino"+s).slice(0,16)}
const out=r=>({id:r.id,name:r.name,insp:r.insp,st:r.style,b:r.blocks,sort:Number(r.sort)||0,updated_at:r.updated_at,updated_by:r.updated_by||""});

export async function listWorkouts(db){
  await ensureWorkouts(db);
  return ((await db.prepare("SELECT * FROM pop_free_workouts WHERE active=1 ORDER BY sort,name").all()).results||[]).map(out);
}
export async function saveWorkout(db,w,by){
  await ensureWorkouts(db);
  const name=clean(w?.name,40),insp=clean(w?.insp,90),style=String(w?.st||w?.style||""),blocks=String(w?.b||w?.blocks||"").trim().split(/\s+/).join(" ");
  if(name.length<3)return {error:"NOME_OBRIGATORIO",status:400};
  if(!STYLES.has(style))return {error:"ESTILO_INVALIDO",status:400};
  const bad=checkBlocks(blocks);if(bad)return {error:bad,status:400};
  const dup=await db.prepare("SELECT id FROM pop_free_workouts WHERE active=1 AND lower(name)=lower(?) AND id<>?").bind(name,String(w?.id||"")).first();
  if(dup)return {error:"NOME_JA_EXISTE",status:409};
  const who=clean(by,80);
  if(w?.id){
    const r=await db.prepare("UPDATE pop_free_workouts SET name=?,insp=?,style=?,blocks=?,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=? AND active=1 RETURNING *").bind(name,insp,style,blocks,who,String(w.id)).first();
    return r?{workout:out(r)}:{error:"TREINO_NAO_ENCONTRADO",status:404};
  }
  // Treino novo (ou cópia): id novo, nunca reaproveita o de um treino apagado.
  let base=slug(name),id=base,i=0;const letters="bcdefghijklmnopqrstuvwxyz";
  while(await db.prepare("SELECT 1 FROM pop_free_workouts WHERE id=?").bind(id).first()){id=base.slice(0,16)+letters[Math.floor(i/25)%25]+letters[i%25];i++;if(i>600)return {error:"ID_INDISPONIVEL",status:409}}
  const max=await db.prepare("SELECT COALESCE(MAX(sort),0)+1 n FROM pop_free_workouts").first();
  const r=await db.prepare("INSERT INTO pop_free_workouts(id,name,insp,style,blocks,sort,updated_by) VALUES(?,?,?,?,?,?,?) RETURNING *").bind(id,name,insp,style,blocks,Number(max?.n)||0,who).first();
  return {workout:out(r),created:true};
}
// Excluir esconde o treino da galeria; o histórico dos alunos no Pop Fit continua com o nome.
export async function deleteWorkout(db,id,by){
  await ensureWorkouts(db);
  const left=await db.prepare("SELECT COUNT(*) n FROM pop_free_workouts WHERE active=1").first();
  if(Number(left?.n)<=5)return {error:"MINIMO_5_TREINOS",status:409};
  const r=await db.prepare("UPDATE pop_free_workouts SET active=0,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=? AND active=1 RETURNING id").bind(clean(by,80),String(id||"")).first();
  return r?{deleted:r.id}:{error:"TREINO_NAO_ENCONTRADO",status:404};
}
