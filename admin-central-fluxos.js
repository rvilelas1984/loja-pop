// Central de Resgates: filas + passo a passo por pedido.
// Usa as mesmas ações da tela antiga (pixAct, pixManual, fiscalSale, pixCheck) e as rotas
// de vendas na EVO; nada de regra financeira nova aqui, só a ordem e a clareza dos passos.
(() => {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = c => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
  const when = v => { if (!v) return '—'; const raw = String(v), iso = raw.includes('T') ? raw : raw.replace(' ', 'T'); const d = new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + 'Z'); return isNaN(d) ? raw : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
  const brDay = d => String(d || '').split('-').reverse().join('/');
  // The new Central starts clean: older orders (many with old errors) stay in the old screen below.
  const SINCE = '2026-12-08 03:00:00'; // 08/12/2026 00:00 in São Paulo, in UTC like createdAt
  const recent = o => String(o.createdAt || '').replace('T', ' ').slice(0, 19) >= SINCE;
  let evoSales = [], credits = [], evoLoaded = false, queue = 'todos', sel = null, mode = null, busy = false;
  const ERR = { VENDA_EM_USO_CANCELE_A_RESERVA: 'A venda está numa reserva ativa. Cancele a reserva antes.', VENDA_SENDO_ENVIADA: 'A venda ainda está sendo enviada à EVO. Tente em alguns minutos.', CANCELE_A_VENDA_ANTES: 'Cancele o recebimento na EVO antes.', CANCELAMENTO_TARDIO: 'Fora do prazo de cancelamento.', AULA_JA_INICIADA: 'A aula já começou: a reserva não pode mais ser cancelada.', RESERVA_NAO_ATIVA: 'A reserva já não está ativa.', EVO_INDISPONIVEL: 'EVO indisponível. Tente de novo.', SEM_PERMISSAO: 'Seu acesso não permite esta ação.', NAO_AUTORIZADO: 'Entre novamente no painel.' };
  const notify = (t, title, m) => (window.cpNotify ? window.cpNotify(t, title, m) : alert(m));

  async function loadEvo() {
    try {
      const r = await fetch('/api/redemption?route=evo-sales', { cache: 'no-store' }), d = await r.json();
      if (r.ok && d.ok) { evoSales = d.sales || []; credits = d.credits || []; }
    } catch {}
    evoLoaded = true; render();
  }
  async function evoAction(action, id, extra = {}) {
    const r = await fetch('/api/redemption?route=evo-sales&action=' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...extra }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw Object.assign(Error(ERR[d.error] || d.error || 'Falha'), { code: d.error });
    return d;
  }

  // Everything the Central knows about one order, in plain words.
  function view(o) {
    const credit = credits.find(c => c.orderId === o.id) || null;
    const sales = evoSales.filter(s => s.orderId === o.id && s.state !== 'deleted');
    const allSales = evoSales.filter(s => s.orderId === o.id);
    const pix = Number(o.amountCents) > 0, coins = Number(o.currencyQuantity) > 0;
    const isCredit = !!credit, delivered = o.deliveryState === 'completed';
    const closed = ['cancelled', 'refunded'].includes(o.status) || o.deliveryState === 'cancelled';
    const coinsBack = o.externalState === 'refunded';
    // Sale already out of EVO (or Fitcoins back) but the order still holds the student's money.
    const refundMissing = !closed && o.status !== 'refund_pending' && (allSales.some(s => ['cancelled', 'cancel_pending', 'deleted'].includes(s.state)) || (coins && coinsBack));
    const cancelling = !closed && (refundMissing || o.status === 'refund_pending' || (coins && coinsBack && o.status === 'approved') || sales.some(s => ['cancelling', 'cancelled', 'cancel_pending'].includes(s.state)));
    const attention = o.status === 'paid_pending_coins' || ['review', 'failed', 'running', 'refunding'].includes(o.externalState) || sales.some(s => ['failed', 'uncertain', 'cancel_pending'].includes(s.state));
    const evoOpen = allSales.some(s => ['cancelled', 'cancel_pending'].includes(s.state));
    let q = 'feito';
    if (attention) q = 'atencao';
    else if (cancelling || (closed && evoOpen)) q = 'cancelar';
    else if (o.status === 'approved' && !isCredit && !delivered) q = 'entregar';
    else if (o.status === 'approved' && !o.fiscalRegisteredAt) q = 'nota';
    const payTxt = [pix ? money(o.amountCents) + ' no Pix' : '', coins ? o.currencyQuantity + ' Fitcoins' : ''].filter(Boolean).join(' + ') || 'Sem valor';
    const tag = { atencao: ['Precisa de atenção', 'red'], cancelar: refundMissing ? ['Falta estornar', 'amber'] : ['Cancelamento em andamento', 'amber'], entregar: ['Aguardando entrega', 'blue'], nota: ['Falta lançar a venda', 'blue'], feito: [closed ? 'Cancelado' : 'Concluído', 'green'] }[q];
    return { o, credit, sales, allSales, pix, coins, refundMissing, isCredit, delivered, closed, coinsBack, q, payTxt, tag, cancelMode: q === 'cancelar' || (closed && evoOpen) };
  }

  function stepsNormal(v) {
    const o = v.o, s = [];
    s.push({ title: 'Pagamento confirmado', desc: v.payTxt, done: ['approved', 'refund_pending'].includes(o.status) || v.closed, auto: true });
    if (v.isCredit) {
      s.push({ title: 'Pop Crédito liberado', desc: v.credit.used ? 'Já usado em ' + v.credit.used + ' reserva(s).' : 'Automático. O aluno já pode reservar a bike.', done: true, auto: true });
      const sale = v.sales[0];
      s.push({ title: 'Venda registrada na EVO', desc: sale ? (sale.evoSaleId ? 'Venda ' + sale.evoSaleId + ' • ' + money(sale.value * 100) : 'Sem número da EVO') + (sale.error && ['failed', 'uncertain'].includes(sale.state) ? ' • erro: ' + sale.error : '') : 'Sem venda na EVO ainda: ela é feita na reserva.', done: !sale || sale.state === 'sold', auto: true,
        warn: sale && ['failed', 'uncertain'].includes(sale.state) ? 'A venda não foi confirmada pela EVO. Ela será tentada de novo na reserva; se preferir, confira na EVO.' : '' });
    } else {
      s.push({ title: 'Entregar ao aluno', desc: 'Confira o nome do aluno e entregue o produto.', done: v.delivered, btn: 'Confirmar entrega', run: () => pixAct(o.id, 'confirm') });
    }
    s.push({ title: 'Lançar a venda (nota fiscal)', desc: o.fiscalRegisteredAt ? 'Lançada em ' + when(o.fiscalRegisteredAt) : 'Registre a venda no sistema fiscal e marque aqui.', done: !!o.fiscalRegisteredAt, btn: 'Venda lançada', run: () => fiscalSale(o.id) });
    return s;
  }

  function stepsCancel(v) {
    const o = v.o, s = [];
    const active = v.credit?.activeBookings || [];
    if (v.isCredit) s.push({ title: 'Cancelar a reserva', desc: active.length ? active.map(b => brDay(b.date) + ' ' + b.time + ' • bike ' + b.bike).join(', ') : 'Nenhuma reserva ativa com este crédito.', done: !active.length, btn: 'Cancelar reserva', danger: true,
      run: async () => { const b = active[0]; if (!confirm('Cancelar a reserva de ' + brDay(b.date) + ' às ' + b.time + ' (bike ' + b.bike + ')?')) return; try { await evoAction('cancel-booking', b.id); } catch (e) { if (e.code !== 'CANCELAMENTO_TARDIO' || !confirm('Fora do prazo de cancelamento. Cancelar mesmo assim? O crédito fica consumido.')) throw e; await evoAction('cancel-booking', b.id, { acceptLate: true }); } notify('success', 'Reserva', 'Reserva cancelada.'); } });
    if (v.delivered && !v.isCredit) s.push({ title: 'Receber o produto de volta', desc: 'Só se o produto já foi entregue. Não devolve dinheiro.', done: false, btn: 'Produto devolvido', run: () => pixManual(o.id, 'undo_delivery') });
    if (v.coins) {
      const review = ['review', 'running', 'refunding', 'failed'].includes(o.externalState);
      s.push({ title: 'Devolver os Fitcoins', desc: o.currencyQuantity + ' Fitcoins voltam para o saldo do aluno.' + (review ? ' Débito em conferência na EVO.' : ''), done: v.coinsBack || v.closed, btn: review ? 'Conferir débito' : 'Devolver Fitcoins', danger: !review, run: () => review ? pixManual(o.id, 'coins_check') : pixAct(o.id, 'coins') });
    }
    if (v.pix) {
      const pending = o.status === 'refund_pending';
      s.push({ title: 'Devolver o Pix', desc: money(o.amountCents) + ' pelo Mercado Pago.' + (pending ? ' Estorno pedido: confira se já foi processado.' : ''), done: v.closed, btn: pending ? 'Conferir estorno' : 'Devolver Pix', danger: !pending, run: () => pending ? pixCheck(o.id) : pixAct(o.id, 'pix'), extra: pending ? { btn: 'Pedir de novo', run: () => pixAct(o.id, 'pix', true) } : null });
    } else {
      s.push({ title: 'Encerrar o pedido', desc: 'Sem Pix para devolver: o pedido é fechado como cancelado.', done: v.closed, btn: 'Encerrar pedido', danger: true, run: () => pixManual(o.id, 'cancel_sale') });
    }
    for (const sale of v.allSales.filter(x => x.evoSaleId || x.state !== 'deleted')) {
      const tag = sale.evoSaleId ? 'venda ' + sale.evoSaleId : 'venda sem número da EVO';
      s.push({ title: 'Cancelar o recebimento na EVO', desc: (sale.cancelNote && sale.state === 'cancel_pending' ? sale.cancelNote : 'O Club Pop cancela o recebimento da ' + tag + ' e o que a EVO reabrir.'), done: ['cancelled', 'deleted'].includes(sale.state), btn: sale.state === 'cancel_pending' ? 'Tentar de novo' : 'Cancelar recebimento', danger: true,
        run: async () => { if (!confirm('Cancelar o recebimento da ' + tag + ' na EVO?')) return; const d = await evoAction('cancel', sale.id); notify(d.state === 'cancel_pending' ? 'error' : 'success', 'EVO', d.note || 'Recebimento cancelado.'); },
        extra: sale.state === 'cancel_pending' ? { btn: 'Resolvi na EVO', run: async () => { if (!confirm('Você cancelou o recebimento e excluiu a ' + tag + ' na EVO?')) return; await evoAction('deleted', sale.id); } } : null });
      s.push({ title: 'Excluir a venda na EVO', desc: 'Feito por você na tela da EVO (a API não exclui venda).' + (o.fiscalRegisteredAt ? ' Se a nota já foi emitida, cancele a nota também.' : '') + ' Depois confirme aqui.', done: sale.state === 'deleted', btn: 'Já excluí na EVO', run: async () => { if (!confirm('Confirma que a ' + tag + ' já foi excluída na EVO?')) return; await evoAction('deleted', sale.id); } });
    }
    return s;
  }

  function stepHtml(st, i, cur) {
    const state = st.done ? 'done' : i === cur ? 'current' : 'locked';
    const dot = { done: '#176f45', current: '#168ed1', locked: '#9aa6b2' }[state];
    const badge = st.done ? (st.auto ? 'Automático' : 'Feito') : state === 'current' ? 'Agora' : 'Depois';
    const btn = (label, k, danger) => '<button type="button" class="cpf-btn' + (danger ? ' cpf-danger' : '') + '" data-step="' + i + '" data-k="' + k + '">' + esc(label) + '</button>';
    return '<li class="cpf-step cpf-' + state + '"><span class="cpf-dot" style="background:' + dot + '" aria-hidden="true">' + (st.done ? '✓' : i + 1) + '</span><div class="cpf-stxt"><div><strong>Passo ' + (i + 1) + ' • ' + esc(st.title) + '</strong> <span class="cpf-badge cpf-b-' + state + '">' + badge + '</span></div><div class="cpf-desc">' + esc(st.desc) + '</div>' + (st.warn ? '<div class="cpf-warn">' + esc(st.warn) + '</div>' : '') + '</div>' +
      (state === 'current' && st.btn ? '<div class="cpf-acts">' + btn(st.btn, 'run', st.danger) + (st.extra ? btn(st.extra.btn, 'extra', false) : '') + '</div>' : '') + '</li>';
  }

  let steps = [];
  function render() {
    const host = $('cpFlow'); if (!host) return;
    const orders = (typeof pixOrders !== 'undefined' ? pixOrders : []).filter(recent).filter(o => !['selected', 'superseded', 'expired', 'created', 'pending'].includes(o.status) || ['running', 'review', 'confirmed', 'refunding'].includes(o.externalState));
    const term = ($('cpfQ')?.value || '').toLowerCase();
    const views = orders.map(view).filter(v => !term || [v.o.memberName, v.o.itemName, v.o.itemId, v.o.id].some(x => String(x || '').toLowerCase().includes(term)));
    const queues = [['todos', 'Tudo para fazer', 'Pedidos abertos'], ['entregar', 'Para entregar', 'Produto pago, aluno vai retirar'], ['nota', 'Para lançar a venda', 'Venda sem nota lançada'], ['cancelar', 'Cancelamentos em andamento', 'Devoluções não concluídas'], ['atencao', 'Precisa de atenção', 'Erro na EVO, no Pix ou nos Fitcoins'], ['feito', 'Concluídos', 'Entregues, lançados ou cancelados']];
    const inQ = (v, q) => q === 'todos' ? v.q !== 'feito' : v.q === q;
    $('cpfQueues').innerHTML = queues.map(([id, label, hint]) => '<button type="button" class="cpf-q' + (queue === id ? ' on' : '') + '" data-q="' + id + '"><span class="cpf-ql">' + label + '</span><span class="cpf-qn">' + views.filter(v => inQ(v, id)).length + '</span><span class="cpf-qh">' + hint + '</span></button>').join('');
    const list = views.filter(v => inQ(v, queue));
    if (!list.some(v => v.o.id === sel)) { sel = list[0]?.o.id || null; mode = null; }
    $('cpfListTitle').textContent = queues.find(q => q[0] === queue)[1] + ' • ' + list.length;
    $('cpfList').innerHTML = list.map(v => '<button type="button" class="cpf-row' + (v.o.id === sel ? ' on' : '') + '" data-id="' + esc(v.o.id) + '"><span class="cpf-r1"><strong>' + esc(v.o.memberName || 'Aluno ' + v.o.memberId) + '</strong><small>' + when(v.o.createdAt) + '</small></span><span class="cpf-r2">' + esc(v.o.itemName || v.o.itemId) + '</span><span class="cpf-r3"><span class="cpf-chip">' + esc(v.payTxt) + '</span><span class="cpf-tag cpf-t-' + v.tag[1] + '">' + v.tag[0] + '</span></span></button>').join('') || '<p class="cpf-empty">' + (typeof pixOrders === 'undefined' || !evoLoaded ? 'Carregando pedidos…' : 'Nada nesta fila. Tudo em dia.') + '</p>';
    const v = list.find(x => x.o.id === sel);
    if (!v) { $('cpfDetail').innerHTML = '<div class="cpf-card"><p class="cpf-empty">Escolha um pedido na lista.</p></div>'; return; }
    const m = mode || (v.cancelMode ? 'cancelar' : 'normal');
    steps = m === 'cancelar' ? stepsCancel(v) : stepsNormal(v);
    const cur = steps.findIndex(s => !s.done), doneN = steps.filter(s => s.done).length;
    const facts = [['Pagamento', v.payTxt], ['Pedido', v.o.id.slice(0, 8)], ['Situação', v.tag[0]]];
    if (v.credit) facts.push(['Pop Crédito', v.credit.credits + ' crédito(s) • ' + v.credit.used + ' usado(s)']);
    for (const s of v.allSales) facts.push(['Venda na EVO', (s.evoSaleId || 'sem número') + ' • ' + money(s.value * 100)]);
    const canCancel = !v.closed || v.cancelMode;
    $('cpfDetail').innerHTML = '<div class="cpf-card"><div class="cpf-head"><div><div class="cpf-muted">' + when(v.o.createdAt) + ' • ' + (v.o.unit === 'gym' ? 'Gym Pop' : 'Bike Pop') + '</div><h2>' + esc(v.o.memberName || 'Aluno ' + v.o.memberId) + '</h2><div>' + esc(v.o.itemName || v.o.itemId) + '</div></div><span class="cpf-tag cpf-t-' + v.tag[1] + '">' + v.tag[0] + '</span></div>' +
      (v.refundMissing ? '<div class="cpf-warn">Falta estornar: a venda já saiu da EVO' + (v.coinsBack ? ' ou os Fitcoins já voltaram' : '') + ', mas o pedido ainda não foi devolvido ao aluno. Siga os passos de "Cancelar e devolver".</div>' : '') + '<div class="cpf-facts">' + facts.map(f => '<div><b>' + esc(f[0]) + '</b><span>' + esc(f[1]) + '</span></div>').join('') + '</div>' +
      '<div class="cpf-modes"><button type="button" class="cpf-mode' + (m === 'normal' ? ' on' : '') + '" data-mode="normal">' + (v.isCredit ? 'Ver andamento' : 'Entregar') + '</button>' + (canCancel ? '<button type="button" class="cpf-mode cpf-mode-red' + (m === 'cancelar' ? ' on' : '') + '" data-mode="cancelar">Cancelar e devolver</button>' : '') + '</div></div>' +
      '<div class="cpf-card"><div class="cpf-head"><h3>' + (m === 'cancelar' ? 'Cancelar e devolver' : v.isCredit ? 'Andamento do Pop Crédito' : 'Entrega do produto') + '</h3><span class="cpf-muted">' + doneN + ' de ' + steps.length + ' concluídos</span></div><p class="cpf-muted">' + (m === 'cancelar' ? 'Siga na ordem: primeiro a reserva, depois o dinheiro (Fitcoins e Pix), por último a EVO. Cada passo só libera depois do anterior.' : 'Os passos automáticos já vêm marcados. Faça só o que estiver em destaque.') + '</p><ol class="cpf-steps">' + steps.map((s, i) => stepHtml(s, i, cur)).join('') + '</ol>' +
      (cur === -1 ? '<div class="cpf-ok">' + (m === 'cancelar' ? 'Cancelamento concluído.' : 'Pedido concluído.') + ' Ele sai da fila e fica em "Concluídos".</div>' : '') + '</div>';
  }

  async function runStep(i, k) {
    if (busy) return; const st = steps[i]; if (!st) return;
    const fn = k === 'extra' ? st.extra?.run : st.run; if (!fn) return;
    busy = true;
    try { await fn(); } catch (e) { notify('error', 'Central', e.message); }
    finally { busy = false; }
    await Promise.all([loadEvo(), typeof loadPix === 'function' ? loadPix() : null]);
  }

  document.addEventListener('click', e => {
    const q = e.target.closest('#cpFlow [data-q]'); if (q) { queue = q.dataset.q; sel = null; mode = null; return render(); }
    const r = e.target.closest('#cpFlow [data-id]'); if (r) { sel = r.dataset.id; mode = null; return render(); }
    const md = e.target.closest('#cpFlow [data-mode]'); if (md) { mode = md.dataset.mode; return render(); }
    const b = e.target.closest('#cpFlow [data-step]'); if (b) runStep(Number(b.dataset.step), b.dataset.k);
  });
  document.addEventListener('input', e => { if (e.target.id === 'cpfQ') render(); });
  $('cpfReload')?.addEventListener('click', () => { loadEvo(); if (typeof loadPix === 'function') loadPix(); });
  // The old screen re-renders after every action: keep the new one in step.
  if (typeof renderPix === 'function') { const old = renderPix; renderPix = function () { old.apply(this, arguments); render(); }; }
  loadEvo();
})();
