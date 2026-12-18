// Busca o cadastro de um aluno na EVO pelo ID.
// A consulta de detalhe (/api/v2/members/ID) às vezes responde 400 sem explicação
// (ex.: aluno inativo ou cadastro incompleto); nesse caso tenta a consulta pela lista,
// a mesma que a sincronização geral usa. Só leitura: no máximo 2 requisições.
const BASE="https://evo-integracao.w12app.com.br";
async function reason(r){const raw=await r.text().catch(()=>"");let p={};try{p=JSON.parse(raw)}catch{}return String(p.message||p.error_description||p.error||"").slice(0,240)}
export async function fetchEvoMemberDetail(evo,id){
 const r=await evo.fetch(BASE+"/api/v2/members/"+encodeURIComponent(id));
 if(r.ok){const raw=await r.json(),x=Array.isArray(raw)?raw[0]:(raw?.data||raw?.member||raw);return x&&typeof x==="object"?{ok:true,member:x,requests:1,source:"detalhe"}:{ok:false,status:404,error:"ALUNO_NAO_ENCONTRADO",requests:1}}
 const detailReason=await reason(r);
 if(![400,404].includes(r.status))return {ok:false,status:502,error:"EVO_ALUNO_HTTP_"+r.status,requests:1,diagnostic:detailReason||"EVO retornou erro sem descrição",stage:"consulta_detalhe_evo"};
 const l=await evo.fetch(BASE+"/api/v2/members?idsMembers="+encodeURIComponent(id)+"&showMemberships=true&take=1&skip=0");
 if(!l.ok)return {ok:false,status:502,error:"EVO_ALUNO_HTTP_"+r.status,requests:2,diagnostic:(detailReason||"EVO retornou erro sem descrição")+" · lista: HTTP "+l.status,stage:"consulta_lista_evo"};
 const raw=await l.json().catch(()=>null),list=Array.isArray(raw)?raw:Array.isArray(raw?.data)?raw.data:Array.isArray(raw?.members)?raw.members:Array.isArray(raw?.items)?raw.items:[];
 const x=list.find(m=>String(m?.idMember??m?.id??"")===String(id));
 if(!x)return {ok:false,status:404,error:"ID_NAO_ENCONTRADO_NA_EVO",requests:2,diagnostic:"A EVO não retornou nenhum aluno com este ID. Confira o número.",stage:"consulta_lista_evo"};
 return {ok:true,member:x,requests:2,source:"lista"};
}
// O que falta no cadastro EVO para o aluno entrar no Club Pop / Pop Live.
export function missingEvoFields(x){
 const cpf=String(x?.document||x?.cpf||"").replace(/\D/g,""),birth=String(x?.birthDate||x?.dateBirth||x?.birthdate||x?.birthday||"").slice(0,10);
 return [...(/^\d{11}$/.test(cpf)?[]:["cpf"]),...(birth?[]:["birth_date"]),...(String(x?.lastName||"").trim()?[]:["last_name"])];
}
