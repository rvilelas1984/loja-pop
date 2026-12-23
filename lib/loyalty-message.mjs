// Mensagem de parabéns da Missão Fidelidade: texto do admin com {nome}, {missao}, {premio}, {dias}, {mes}.
export const LOYALTY_DEFAULT_TEXT = 'Parabéns, {nome}! 🎉 Você completou o Cartão Fidelidade de {mes} com {dias} aulas e ganhou {premio}! Ele já está disponível no Club Pop: é só abrir o app e reservar sua próxima aula. 🚲💜';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function loyaltyMessageText(template, { member, mission, days, month }) {
  const goal = (mission?.goals || [])[0] || {}, r = (goal.rewards || [])[0] || {};
  const prize = r.type === 'pop_credit' ? (Number(r.amount || 1) === 1 ? '1 Pop Crédito' : Number(r.amount) + ' Pop Créditos')
    : String(r.rewardName || goal.rewardName || 'seu prêmio').replace(/^\S+\s/, m => /[\p{L}\d]/u.test(m) ? m : '').replace(/\s*·\s*(Bike|Gym) Pop$/, '');
  const mi = Number(String(month || '').slice(5, 7)) - 1;
  return String(template || LOYALTY_DEFAULT_TEXT).slice(0, 1000)
    .replace(/\{nome\}/g, String(member?.first_name || '').trim().split(/\s+/)[0] || 'aluno')
    .replace(/\{missao\}/g, String(mission?.name || 'Missão Fidelidade'))
    .replace(/\{premio\}/g, prize).replace(/\{dias\}/g, String(days ?? ''))
    .replace(/\{mes\}/g, MONTHS[mi] || 'este mês');
}
