// Diz se um número digitado como "ID EVO de aluno" é, na verdade, de um visitante
// (prospect da aula experimental). Só consultas indexadas: (unit,evo_member_id) e
// trial_prospect_identity (unit,prospect_id,activity_date).
export async function prospectInfo(db,unit,id){
 const key=String(id||"").replace(/\D/g,"");
 if(!["bike","gym"].includes(unit)||!key)return {prospect:false};
 // Já é aluno conhecido: segue a sincronização normal.
 const member=await db.prepare("SELECT 1 found FROM evo_member_master WHERE unit=? AND evo_member_id=? LIMIT 1").bind(unit,key).first().catch(()=>null);
 if(member)return {prospect:false};
 const p=await db.prepare("SELECT member_name,activity_date,start_time,activity_name FROM evo_prospect_reservations WHERE unit=? AND prospect_id=? ORDER BY activity_date DESC LIMIT 1").bind(unit,key).first().catch(()=>null);
 if(!p)return {prospect:false};
 return {prospect:true,name:String(p.member_name||"").trim(),date:p.activity_date||null,time:String(p.start_time||"").slice(0,5)||null,activity:p.activity_name||null};
}
