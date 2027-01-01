// What the owner told us about Bike Pop on 2027-01-01. Only the starting point: the admin page edits it from here on.
const END='2027-01-31',WPP='https://clubpopfit.com.br/whatsapp-pop',TRIAL='https://www.clubpopfit.com.br/aula-experimental';
export const KNOWLEDGE_SEED=[
 {topic:'Pop Pass: preços da promoção',until:END,content:`O plano mais completo. Dá acesso ao Bike Pop e ao Gym Pop, com 1 check-in por dia.
- Pix recorrente: R$ 169,90 por mês
- Cartão de crédito recorrente: R$ 189,90 por mês
- Migração: R$ 149,90 por mês, só para quem cancelar o plano TotalPass ou Wellhub e migrar para o Pop Pass
O preço sem promoção é R$ 300,00. Chame de "promoção do Pop Pass", sem falar em Natal.`},
 {topic:'Pop Pass: regras',content:`- 1 aula por dia, em qualquer uma das duas unidades, sem acumular créditos. Para uma segunda aula no mesmo dia, compra um check-in adicional.
- Reserva obrigatória, com até 10 dias de antecedência, conforme as vagas.
- Cobrança mensal recorrente, com vencimento todo dia 5.
- Fidelidade mínima de 6 meses. Antes disso, multa de 10% sobre o saldo restante; depois, sem multa.
- Falta em aula agendada: 2 dias sem poder agendar.
- Trancamento só com atestado médico. Plano individual e intransferível.`},
 {topic:'Cancelar uma aula reservada',content:'Avisar com no mínimo 3 horas de antecedência em dias úteis e 12 horas em fins de semana e feriados.'},
 {topic:'Pacotes de aulas: preços da promoção',until:END,content:`Aulas de bike indoor, sem fidelidade:
- 12 aulas: de R$ 216,00 por R$ 189,90, validade de 60 dias
- 8 aulas: de R$ 169,90 por R$ 149,90, validade de 45 dias
- 4 aulas: de R$ 140,00 por R$ 99,90, validade de 30 dias
Só fale do pacote de 4 se a pessoa perguntar por ele. Se perguntarem qual compensa mais, seja sincera: 4 aulas avulsas saem mais baratas que o pacote de 4.`},
 {topic:'Aula avulsa: preço da promoção',until:END,content:'De R$ 40,00 por R$ 20,00, em qualquer dia e horário. Pode comprar quantas quiser; cada uma vale por 15 dias. Vale também para a primeira aula fora do horário da aula grátis.'},
 {topic:'Aula experimental',content:`- Primeira aula grátis: de manhã, de segunda a sexta, exceto feriados. Horários: segunda, quarta e sexta às 7h15 e 8h30; terça e quinta às 6h15 e 7h15.
- Pacote experimental: R$ 45,00 por 3 aulas (1 experimental + 2 bônus), em qualquer dia e horário.
Agendar em: ${TRIAL}
Quem pode de manhã: ofereça a aula grátis. Quem só pode em outro horário: ofereça a aula avulsa ou o pacote experimental.`},
 {topic:'Qual opção indicar',content:`- Quer conhecer: aula experimental.
- Uma ou poucas aulas: aula avulsa.
- 1 ou 2 vezes por semana, sem fidelidade: pacote de 8 ou 12 aulas.
- 3 vezes por semana ou mais: Pop Pass.`},
 {topic:'Como fechar um plano ou pacote',content:`Pelo WhatsApp da equipe: ${WPP}. Peça para a pessoa dizer que veio pelo Instagram e qual plano escolheu.`},
 {topic:'Grade de aulas',content:`Segunda e quarta: 7h15 (Will), 8h30 (Douglas), 17h15 (Will), 18h15 (Robinho), 19h15 (Robinho), 20h15 (Douglas), 21h15 (Will)
Terça e quinta: 6h15 (Douglas), 7h15 (Douglas), 18h15 (Douglas), 19h15 (Jessica), 20h15 (Douglas)
Sexta: 7h15 (Will), 8h30 (Douglas), 18h15 (Will), 19h15 (Robinho)
Sábado: 8h45, 10h e 11h15, com escala de professores
Domingo: sem aula.
Mais procuradas (sugira reservar antes): terça e quinta às 18h15 e, de segunda a sexta, às 19h15.
A grade de feriados não está aqui: confirme com a equipe.`},
 {topic:'Como é a aula e a primeira vez',content:'A aula dura 45 minutos e é para todos os níveis de condicionamento. Chegar 20 minutos antes: a equipe ajuda a ajustar a bike. Levar roupa confortável, toalha de rosto e garrafinha de água.'},
 {topic:'Tênis e sapatilha',content:'Tênis comum. Os pedais não são compatíveis com sapatilha.'},
 {topic:'Idade e altura',content:'Não tem idade mínima, mas é preciso ter a partir de 1,50 m de altura. Para menor de idade, chame a equipe.'},
 {topic:'Estrutura',content:'Estacionamento próprio e grátis, bebedouro, vestiário com ducha e armários individuais para usar durante a aula.'},
 {topic:'TotalPass e Wellhub',content:'Aceitamos TotalPass a partir do plano TP2+ e Wellhub a partir do plano Silver. A reserva é feita direto no aplicativo do TotalPass ou do Wellhub.'},
 {topic:'Endereço',content:'Av. General Teixeira Lott, 806, Centro, Carapicuíba, SP, CEP 06317-341. Ao lado da Padaria Viçosa.'},
 {topic:'Horário de atendimento da equipe',content:'Segunda a sexta, das 6h às 22h. Sábado e feriado, das 8h às 16h.'}
];
