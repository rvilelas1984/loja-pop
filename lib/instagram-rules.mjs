// Instagram auto-replies: which rule answers a message and how a long answer is split.
export const normalize=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function keywordList(v){
 const seen=new Set();
 return String(v||'').split(/[,;\n]/).map(k=>k.trim().slice(0,60)).filter(k=>{const n=normalize(k);if(n.length<2||seen.has(n))return false;seen.add(n);return true});
}
// Accents and capitals do not matter. Keywords of 4+ letters also match longer forms ("aula" → "aulas"), always from
// the start of a word; shorter ones must be the whole word ("oi" does not match "oitava"). First rule in order wins.
export function matchRule(text,rules){
 const t=' '+normalize(text)+' ';
 return rules.find(r=>keywordList(r.keywords).some(k=>{const n=normalize(k);return t.includes(' '+n+(n.length>=4?'':' '))}))||null;
}
// Meta accepts up to 1000 bytes per message (emojis and accents count more). Cuts at paragraphs, then lines, then words.
export function splitReply(text,max){
 const size=s=>new TextEncoder().encode(s).length,out=[];
 const pack=(t,seps)=>{
  t=t.trim();if(!t)return;
  if(size(t)<=max){out.push(t);return}
  const [sep,...rest]=seps,units=sep===undefined?[...t]:t.split(sep);let cur='';
  for(const u of units){
   const next=cur?cur+(sep??'')+u:u;if(size(next)<=max){cur=next;continue}
   if(cur)out.push(cur.trim());cur='';
   if(size(u)<=max)cur=u;else pack(u,rest);
  }
  if(cur.trim())out.push(cur.trim());
 };
 pack(String(text||'').replace(/\r/g,''),['\n\n','\n',' ']);return out;
}
// First answer written by the owner (2027-01-01). The other two are drafts built from the same facts, switched off.
const LINK='https://www.clubpopfit.com.br/aula-experimental',WPP='https://clubpopfit.com.br/whatsapp-pop',ADDRESS='Av. General Teixeira Lott, 806 – Centro, Carapicuíba – CEP 06317-341. Ao lado da Padaria Viçosa.';
export const SEED_RULES=[
 {id:1,title:'Aula experimental',enabled:true,keywords:'experimental, aula teste, quero mais informações, mais informações, informação, informações, saber mais, quero conhecer, quero começar',
  reply:`Olá! Feliz 2027! 🎉🥳
Se você chegou até aqui, é porque deseja transformar sua vida fitness, e o Bike Pop quer fazer parte dessa transformação! 💜🚴‍♀️
Que tal começar o ano com mais saúde, disposição e energia, em um ambiente contagiante e cheio de motivação?
Em poucos minutos, você agenda sua aula experimental e dá o primeiro passo para um novo estilo de vida!

🚴‍♀️ Agende sua aula experimental aqui: ${LINK}

💬 Ficou com alguma dúvida? Fale conosco pelo WhatsApp: ${WPP}

📍 Onde estamos? ${ADDRESS}

✨ Não espere a motivação chegar. Dê o primeiro passo e deixe o Bike Pop te surpreender!
Que o seu 2027 seja incrível! 🎉🚴‍♀️🔥💜`},
 {id:2,title:'Endereço',enabled:false,keywords:'endereço, onde fica, onde vocês ficam, localização, como chegar',
  reply:`Oi! 💜 Estamos aqui:\n📍 ${ADDRESS}\n\nQuer conhecer? Agende sua aula experimental: ${LINK}`},
 {id:3,title:'Preços e planos',enabled:false,keywords:'preço, valor, quanto custa, plano, mensalidade',
  reply:`Oi! 💜 Que bom o seu interesse! Nossa equipe já vai te passar os planos por aqui. Se preferir, fale com a gente pelo WhatsApp: ${WPP}\n\nEnquanto isso, que tal agendar sua aula experimental? 🚴‍♀️ ${LINK}`}
];
