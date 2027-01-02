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
const NUDGE_MORE=['E aí, conseguiu ver a nossa mensagem? 💜 Como posso te ajudar?','Posso te ajudar com mais alguma coisa? 💜 É só me contar!'];
// One text per line: each time one of them is drawn.
export const hookLines=t=>[...new Set(String(t||'').split('\n').map(x=>x.trim()).filter(Boolean))];
export const hookTexts=x=>[x.text||x.seen_text,...(x.more||NUDGE_MORE)].join('\n');
export const NUDGE_SEED=[
 {title:'Aula experimental',more:['E aí, conseguiu escolher o dia da sua aula experimental? 💜🚴‍♀️','Qual horário fica melhor para você: manhã, tarde ou noite? 💜','Ficou alguma dúvida sobre a aula experimental? 💜 Me conta que a gente te ajuda a agendar!'],
  text:'Vamos escolher a sua aula? 💜🚴‍♀️ Posso te mostrar os horários, ou a nossa equipe te ajuda a agendar.',buttons:'Horários, Já agendei, Falar com a equipe'},
 {title:'Planos e valores',more:['E aí, viu os nossos planos? 💜 Algum combina com a sua rotina?','Quer ajuda para escolher o melhor plano para você? 💜 Me conta quantas aulas por semana você pensa em fazer.','Antes de escolher o plano, que tal experimentar uma aula? 💜🚴‍♀️'],
  text:'Posso te ajudar a escolher! 💜 Quantas vezes por semana você quer treinar?',buttons:'Aula experimental, Horários, Falar com a equipe'},
 {title:'Horários',more:['E aí, viu os nossos horários? 💜 Gostou de alguma aula? 🚴‍♀️','Você prefere treinar de manhã ou à noite? 💜','Algum desses horários cabe na sua rotina? 💜 Me conta que a gente te ajuda a agendar!'],
  text:'Encontrou um horário bom para você? 💜🚴‍♀️ O próximo passo é agendar a sua aula experimental!',buttons:'Aula experimental, Planos e valores, Falar com a equipe'},
 {title:'Onde fica',more:['E aí, conseguiu encontrar onde a gente está? 💜📍','Você mora ou trabalha aqui perto? 💜','Conseguiu ver o endereço? 💜 Se precisar de ajuda para chegar, é só me chamar!'],
  text:'Ficou fácil de chegar? 💜 Que tal conhecer o studio em uma aula experimental?',buttons:'Aula experimental, Horários, Falar com a equipe'},
 {title:'TotalPass e Wellhub',more:['Qual é o seu plano no TotalPass ou no Wellhub? 💜','E aí, conseguiu ver se o seu plano é aceito? 💜 Se tiver dúvida, me conta que a gente te ajuda.'],
  text:'Você já usa TotalPass ou Wellhub? 💜 Posso te mostrar os horários das aulas!',buttons:'Horários, Onde fica, Falar com a equipe'},
 {title:'Boas-vindas',more:['Me conta: o que te trouxe até a gente? 💜','Você já conhece o Bike Pop ou seria a sua primeira vez? 💜🚴‍♀️','Posso te ajudar com os horários, os planos ou a aula experimental. 💜 Por onde começamos?'],
  text:'Estou por aqui! 💜 O que você gostaria de saber primeiro?',buttons:'Aula experimental, Planos e valores, Horários, Onde fica, Falar com a equipe'}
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
