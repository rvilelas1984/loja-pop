// Mensagem de parabéns da Missão Fidelidade: texto do admin com {nome}, {missao}, {premio}, {dias}, {mes}, {link}.
export const CLUB_LINK = 'https://clubpopfit.com.br/';
// Missões criadas antes desta opção ficam com a mensagem ligada (só desliga se o admin desligar).
export function loyaltyMessageConfig(mission) {
  const lm = mission?.loyaltyMessage;
  if (lm && lm.enabled === false) return null;
  const text = String(lm?.text || '').trim() || LOYALTY_DEFAULT_TEXT;
  return { text, image: lm?.image !== false };
}
export const LOYALTY_DEFAULT_TEXT = 'Parabéns, {nome}! 🎉 Você completou o Cartão Fidelidade de {mes} com {dias} aulas e ganhou {premio}! 🎁\n\nSeu prêmio já está no Club Pop. Entre agora para ver seu saldo e reservar sua próxima aula 👉 {link}\n\nAproveite para conferir as novidades do clube! 🚲💜';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function loyaltyPrizeText(mission) {
  const goal = (mission?.goals || [])[0] || {}, r = (goal.rewards || [])[0] || {};
  return r.type === 'pop_credit' ? (Number(r.amount || 1) === 1 ? '1 Pop Crédito' : Number(r.amount) + ' Pop Créditos')
    : String(r.rewardName || goal.rewardName || 'seu prêmio').replace(/^\S+\s/, m => /[\p{L}\d]/u.test(m) ? m : '').replace(/\s*·\s*(Bike|Gym) Pop$/, '');
}
export function loyaltyMessageText(template, { member, mission, days, month }) {
  const prize = loyaltyPrizeText(mission);
  const mi = Number(String(month || '').slice(5, 7)) - 1;
  return String(template || LOYALTY_DEFAULT_TEXT).slice(0, 1000)
    .replace(/\{nome\}/g, String(member?.first_name || '').trim().split(/\s+/)[0] || 'aluno')
    .replace(/\{missao\}/g, String(mission?.name || 'Missão Fidelidade'))
    .replace(/\{premio\}/g, prize).replace(/\{dias\}/g, String(days ?? ''))
    .replace(/\{mes\}/g, MONTHS[mi] || 'este mês')
    .replace(/\{link\}/g, CLUB_LINK);
}
