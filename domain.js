export const TIME_ZONE = 'America/Sao_Paulo';

export function splitCents(totalCents) {
  if (!Number.isInteger(totalCents) || totalCents < 0) throw new Error('valor inválido');
  const first = Math.floor(totalCents / 3);
  return [first, first, totalCents - first * 2];
}

export function moneyToCents(value) {
  const cents = Math.round(Number(value) * 100);
  if (!Number.isFinite(cents) || cents < 0 || Math.abs(Number(value) * 100 - cents) > 0.001) {
    throw new Error('valor monetário inválido');
  }
  return cents;
}

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function addMonthsClamped(dateStr, months) {
  if (!isValidDate(dateStr)) throw new Error('data inválida');
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export function addDays(dateStr, days) {
  if (!isValidDate(dateStr)) throw new Error('data inválida');
  const date = new Date(`${dateStr}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function dateTimeInTimeZone(now = new Date(), timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now);
  const get = type => parts.find(part => part.type === type)?.value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
    minute: Number(get('minute'))
  };
}

export function normalizeSales(input) {
  if (!Array.isArray(input) || input.length > 1000) throw new Error('lista de vendas inválida');
  const ids = new Set();
  return input.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('venda inválida');
    const id = String(raw.id ?? '').trim();
    const client = String(raw.client ?? '').trim();
    const product = String(raw.product ?? '').trim();
    if (!id || id.length > 100 || ids.has(id)) throw new Error('id de venda inválido ou duplicado');
    if (!client || client.length > 160 || !product || product.length > 160) throw new Error('cliente/produto inválido');
    ids.add(id);
    const amountCents = moneyToCents(raw.amount);
    const commissionCents = moneyToCents(raw.commission);
    if (!Array.isArray(raw.installments) || raw.installments.length !== 3) throw new Error('venda precisa ter 3 parcelas');
    let installmentTotal = 0;
    let installmentCommissionTotal = 0;
    const installments = raw.installments.map(item => {
      if (!item || typeof item !== 'object' || !isValidDate(item.due)) throw new Error('parcela inválida');
      const valueCents = moneyToCents(item.value);
      const itemCommissionCents = moneyToCents(item.commission);
      installmentTotal += valueCents;
      installmentCommissionTotal += itemCommissionCents;
      const paid = item.paid === true;
      const paidAt = paid && isValidDate(item.paidAt) ? item.paidAt : null;
      return {
        value: valueCents / 100,
        commission: itemCommissionCents / 100,
        due: item.due,
        paid,
        paidAt
      };
    });
    if (installmentTotal !== amountCents || installmentCommissionTotal !== commissionCents) {
      throw new Error('parcelas não fecham com valor/comissão total');
    }
    return {
      id,
      client,
      product,
      amount: amountCents / 100,
      commission: commissionCents / 100,
      installments
    };
  });
}

export function dueReminders(sales, today) {
  const targets = new Map([[addDays(today, 2), 2], [addDays(today, 1), 1]]);
  const reminders = [];
  for (const sale of normalizeSales(sales)) {
    sale.installments.forEach((installment, index) => {
      const offsetDays = targets.get(installment.due);
      if (!installment.paid && offsetDays) {
        reminders.push({ sale, installment, index, offsetDays });
      }
    });
  }
  return reminders;
}
