// Contatos do cadastro EVO guardado no D1 (evo_member_master.contacts_json) vêm em dois formatos:
// - lista [{contactType:'Cellphone',description:'(21) 9…'}, …] (cadastros sincronizados recentemente);
// - objeto {email, phone} (cadastros antigos). O phone pode ter mais de um número separado por vírgula,
//   normalmente o mesmo repetido com e sem o 55.
// evoContacts devolve sempre a lista, para todo código que procura o celular ou o e-mail ler os dois.
export function evoContacts(json){
 let x;try{x=typeof json==='string'?JSON.parse(json||'[]'):json}catch{return []}
 if(Array.isArray(x))return x;
 if(!x||typeof x!=='object')return [];
 const seen=new Set(),out=[];
 for(const part of String(x.phone||x.cellphone||x.cellPhone||x.mobile||'').split(/[,;/|]/)){
  let d=part.replace(/\D/g,'');if(d.length>=12&&d.startsWith('55'))d=d.slice(2);
  if(d.length<10||seen.has(d))continue;seen.add(d);out.push({contactType:'Cellphone',description:d});
 }
 if(x.email)out.push({contactType:'E-mail',description:String(x.email)});
 return out;
}
