// Instagram auto-replies: which rule answers a message and how a long answer is split.
export const normalize=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function keywordList(v){
 const seen=new Set();
 return String(v||'').split(/[,;\n]/).map(k=>k.trim().slice(0,60)).filter(k=>{const n=normalize(k);if(n.length<2||seen.has(n))return false;seen.add(n);return true});
}
// Accents and capitals do not matter. Keywords of 4+ letters also match longer forms ("aula" → "aulas"), always from
// the start of a word; shorter ones must be the whole word ("oi" does not match "oitava"). First rule in order wins.
// A button sends its own label as the message, so the exact name of a flow always opens it.
export function matchRule(text,rules){
 const t=' '+normalize(text)+' ';
 return rules.find(r=>r.title&&t.trim()&&normalize(r.title)===t.trim())||rules.find(r=>keywordList(r.keywords).some(k=>{const n=normalize(k);return t.includes(' '+n+(n.length>=4?'':' '))}))||null;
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
export const MAX_ROWS=40,MAX_BUTTONS=10,BUTTON_LEN=20,TZ='America/Sao_Paulo';
export const buttonList=v=>[...new Set(String(v||'').split(/[,;\n]/).map(b=>b.trim()).filter(Boolean))];
export const greeting=now=>{const h=Number(new Date(now).toLocaleString('en-US',{timeZone:TZ,hour:'2-digit',hourCycle:'h23'}));return h>=5&&h<12?'Bom dia':h>=12&&h<18?'Boa tarde':'Boa noite'};
export const fillText=(t,now)=>String(t||'').replace(/\{sauda[cç][aã]o\}/gi,greeting(now));
// Goodbye sent when a conversation is resolved. {nome} is the first name of the profile; without one, it is left out.
export const CLOSING_GYM='{nome}, muito obrigado pelo contato! 💜 Qualquer dúvida que precisar, pode nos chamar por aqui.';
export const CLOSING='{nome}, muito obrigado pelo contato! 💜 Qualquer dúvida que precisar, pode nos chamar por aqui. 🚴‍♀️';
export function closingText(t,name,now){
 const n=(String(name||'').normalize('NFC').match(/\p{L}{2,}/u)||[''])[0],first=n&&n[0].toUpperCase()+n.slice(1).toLowerCase();
 const s=fillText(t,now);if(first)return s.replace(/\{nome\}/gi,()=>first);
 const r=s.replace(/^\s*\{nome\}[\s,!.:]*/i,'').replace(/,?[ ]*\{nome\}/gi,'').trim();return r.charAt(0).toUpperCase()+r.slice(1);
}
// Only a thank-you or an emoji: it does not reopen a resolved conversation. Any other word, or a question mark, does.
const THANKS=new Set('obrigado obrigada obg obgd brigado brigada agradeco gratidao muito mto valeu vlw ok okay okey ta tá bom boa certo combinado perfeito blz beleza show otimo otima maravilha amem igualmente eu que de nada por tudo pelo atendimento pela atencao ajuda'.split(' ').map(normalize));
export function onlyThanks(t){
 const s=String(t||'');if(!s.trim()||/[?\d]/.test(s))return false;
 const w=normalize(s).split(' ').filter(Boolean);return w.length?w.length<=8&&w.every(x=>THANKS.has(x)):!/\p{L}/u.test(s);
}
// How people ask for a class without saying "experimental" (real messages of 2027-01-02). Added to the flow of both units.
export const BOOK_WORDS='como agendar, quero agendar, queria agendar, gostaria de agendar, posso agendar, agendar uma aula, agendar aula, marcar uma aula, marcar aula, experimentar, primeira aula, como começar';
// Nobody is left without an answer: said when no flow answered, while the team is called.
export const LOST={text:'Recebi a sua mensagem! 💜 A nossa equipe vai te responder por aqui.\n\nSe quiser adiantar, toque em uma opção. 👇',buttons:'Aula experimental, Planos e valores, Horários, Onde fica, Falar com a equipe'};
export const spToday=now=>new Date(now).toLocaleDateString('en-CA',{timeZone:TZ});
// Which messages go out. First message: the greeting always, then the flow of the keyword or, without one, the question
// with the buttons. Later messages: only the flow of the keyword. Flows past their date do not answer.
export function planReply(text,rules,first,now,max){
 const live=rules.filter(r=>!r.valid_until||r.valid_until>=spToday(now)),welcome=first&&live.find(r=>r.kind==='welcome')||null,flow=matchRule(text,live.filter(r=>r.kind!=='welcome'));
 const pack=(r,t,buttons)=>{const parts=splitReply(fillText(t,now),max);return parts.map((p,i)=>({rule:r,text:p,buttons:i===parts.length-1?buttonList(buttons):[]}))};
 return {welcome,flow,steps:[...(welcome?pack(welcome,welcome.reply,''):[]),...(flow?pack(flow,flow.reply,flow.buttons):welcome?pack(welcome,welcome.ask,welcome.buttons):[])]};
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
// Flows added on 2027-01-01 with what the owner told us. An untouched draft above is replaced by the one with its title.
const MENU='Aula experimental, Planos e valores, Horários, Falar com a equipe';
export const FLOW_SEED=[
 {title:'Boas-vindas',kind:'welcome',keywords:'',reply:'{saudação}! Seja bem-vindo(a) ao Studio Bike Pop! 💜🚴‍♀️\nSerá um prazer te atender.',ask:'Como podemos te ajudar hoje? Toque em uma opção ou escreva a sua dúvida. 👇',buttons:'Aula experimental, Planos e valores, Horários, Onde fica, TotalPass e Wellhub, Falar com a equipe'},
 {title:'Falar com a equipe',kind:'team',keywords:'falar com a equipe, atendente, falar com alguém, falar com uma pessoa, recepção',reply:'Combinado! 💜 Nossa equipe vai continuar com você por aqui.\n\n🕐 Atendimento: segunda a sexta, das 6h às 22h. Sábado e feriado, das 8h às 16h.\n\nSe preferir, chame no WhatsApp: '+WPP,buttons:''},
 {title:'TotalPass e Wellhub',keywords:'totalpass, total pass, wellhub, gympass, gym pass',reply:'Aceitamos sim! 💜\n\n✅ TotalPass: a partir do plano TP2+\n✅ Wellhub: a partir do plano Silver\n\nA reserva é feita direto no aplicativo do TotalPass ou do Wellhub. Chegue 20 minutos antes, que a gente ajusta a bike para você! 🚴‍♀️',buttons:'Horários, Onde fica, Falar com a equipe'},
 {title:'Planos e valores',old:'Preços e planos',keywords:'preço, valor, valores, quanto custa, quanto é, plano, mensalidade, pacote, avulsa',valid_until:'2027-01-31',reply:'Estamos com promoção até 31 de janeiro! 🎉\n\n💜 POP PASS (Bike Pop + Gym Pop, 1 aula por dia)\nPix recorrente: R$ 169,90/mês\nCartão recorrente: R$ 189,90/mês\nFidelidade de 6 meses\n\n🚴‍♀️ SEM FIDELIDADE\n12 aulas: R$ 189,90 (60 dias)\n8 aulas: R$ 149,90 (45 dias)\nAula avulsa: R$ 20,00 (15 dias)\n\nQuer garantir o seu? Chame no WhatsApp: '+WPP,buttons:MENU.replace('Planos e valores, ','')},
 {title:'Horários',keywords:'horário, grade, que horas, tem aula',reply:'Nossa grade de aulas 🚴‍♀️\n\nSegunda e quarta: 7h15, 8h30, 17h15, 18h15, 19h15, 20h15 e 21h15\nTerça e quinta: 6h15, 7h15, 18h15, 19h15 e 20h15\nSexta: 7h15, 8h30, 18h15 e 19h15\nSábado: 8h45, 10h e 11h15\n\nAs aulas duram 45 minutos e são para todos os níveis. Em feriados, confirme com a nossa equipe.',buttons:MENU.replace('Horários, ','')},
 {title:'Onde fica',old:'Endereço',keywords:'endereço, onde fica, onde vocês ficam, localização, como chegar, estacionamento',reply:'Estamos aqui 📍\n'+ADDRESS+'\n\n🚗 Estacionamento próprio e grátis!\n🚿 Vestiário com ducha e armários para usar durante a aula.',buttons:MENU}
];
