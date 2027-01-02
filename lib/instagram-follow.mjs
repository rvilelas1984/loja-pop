// Instagram follow-up: when the customer goes quiet after an answer of the robot, one question after some minutes and a
// last one some hours after the customer's last message. Never at night and never outside Meta's 24 h window.
const TZ='America/Sao_Paulo',MIN=60000,H=3600000,LAST=24*H-15*MIN,WPP='https://clubpopfit.com.br/whatsapp-pop';
export const FOLLOW_DEFAULT={enabled:0,minutes:30,hours:12,from_h:8,to_h:21,
 text1:'Oi! Ficou alguma dúvida? 💜 É só escrever por aqui que a gente te ajuda.',buttons1:'Aula experimental, Falar com a equipe',
 text2:'{saudação}! 💜 Passando para saber se ficou alguma dúvida.\n\nSe preferir, a nossa equipe te ajuda pelo WhatsApp: '+WPP,buttons2:'Aula experimental, Falar com a equipe'};
// Question of each flow, by the name of the flow. Put first in the order: "já agendei a aula experimental" is not a request.
export const BOOKED={title:'Já agendei',keywords:'já agendei, já marquei, agendei sim, consegui sim, consegui agendar sim',reply:'Que ótimo! 💜 Estamos te esperando! 🚴‍♀️\n\nChegue 20 minutos antes, que a nossa equipe ajusta a bike para você. Pode vir de tênis comum.',buttons:'Onde fica, Falar com a equipe'};
export const FOLLOW_SEED=[
 {title:'Aula experimental',follow:'E aí, conseguiu agendar a sua aula experimental? 🚴‍♀️💜',follow_buttons:'Já agendei, Horários, Falar com a equipe'},
 {title:'Planos e valores',follow:'Conseguiu ver os planos? Quer ajuda para escolher o melhor para você? 💜',follow_buttons:'Aula experimental, Falar com a equipe'}
];
// The hook: the person saw our last message and did not answer, so the robot goes back to the subject at once.
export const NUDGE_DEFAULT={seen_on:1,seen_text:'Estou por aqui! 💜 Ficou alguma dúvida? Me conta que a gente te ajuda.',seen_buttons:'Aula experimental, Planos e valores, Horários, Falar com a equipe'};
export const NUDGE_SEED=[
 {title:'Aula experimental',text:'Vamos escolher a sua aula? 💜🚴‍♀️ Posso te mostrar os horários, ou a nossa equipe te ajuda a agendar.',buttons:'Horários, Já agendei, Falar com a equipe'},
 {title:'Planos e valores',text:'Posso te ajudar a escolher! 💜 Quantas vezes por semana você quer treinar?',buttons:'Aula experimental, Horários, Falar com a equipe'},
 {title:'Horários',text:'Encontrou um horário bom para você? 💜🚴‍♀️ O próximo passo é agendar a sua aula experimental!',buttons:'Aula experimental, Planos e valores, Falar com a equipe'},
 {title:'Onde fica',text:'Ficou fácil de chegar? 💜 Que tal conhecer o studio em uma aula experimental?',buttons:'Aula experimental, Horários, Falar com a equipe'},
 {title:'TotalPass e Wellhub',text:'Você já usa TotalPass ou Wellhub? 💜 Posso te mostrar os horários das aulas!',buttons:'Horários, Onde fica, Falar com a equipe'},
 {title:'Boas-vindas',text:'Estou por aqui! 💜 O que você gostaria de saber primeiro?',buttons:'Aula experimental, Planos e valores, Horários, Onde fica, Falar com a equipe'}
];
const hour=t=>Number(new Date(t).toLocaleString('en-US',{timeZone:TZ,hour:'2-digit',hourCycle:'h23'}));
// The same moment when inside the allowed hours, otherwise the next opening hour.
export function awake(t,cfg){
 const open=x=>{const h=hour(x);return h>=cfg.from_h&&h<cfg.to_h};
 if(open(t))return t;
 let n=Math.ceil(t/H)*H;for(let i=0;i<24&&!open(n);i++)n+=H;return n;
}
// When each attempt is due, or 0 when it would fall outside Meta's window.
export function dueAt(step,now,lastIn,cfg){
 const t=awake(step===1?now+cfg.minutes*MIN:Math.max(lastIn+cfg.hours*H,now+2*H),cfg);
 return lastIn&&t<lastIn+LAST?t:0;
}
export const nextFollow=(step,now,lastIn,cfg)=>{for(let s=step;s<=2;s++){const at=dueAt(s,now,lastIn,cfg);if(at)return {step:s,at}}return {step:0,at:0}};
export const inWindow=(now,lastIn)=>now<lastIn+LAST;
