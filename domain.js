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

// WhatsApp brasileiro: aceita formatos flexíveis e guarda só dígitos com DDI 55.
// Ex.: "(11) 98765-4321", "+55 11 99999 9999", "5511999999999", "011999999999".
export function normalizeBrazilianWhatsApp(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  let digits = String(value).replace(/\D/g, '');
  if (digits.startsWith('0055')) digits = digits.slice(2);
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1); // zero de tronco: 0 + DDD + número
  }
  if (digits.length !== 10 && digits.length !== 11) {
    throw new Error('WhatsApp inválido: informe DDD + número, ex.: (11) 98765-4321');
  }
  const ddd = digits.slice(0, 2);
  const subscriber = digits.slice(2);
  if (!/^[1-9][1-9]$/.test(ddd)) {
    throw new Error('WhatsApp inválido: confira o DDD');
  }
  if (subscriber.length === 9 && !subscriber.startsWith('9')) {
    throw new Error('WhatsApp inválido: celular com 9 dígitos começa com 9');
  }
  if (subscriber.length === 8 && !/^[2-9]/.test(subscriber)) {
    throw new Error('WhatsApp inválido: confira o número');
  }
  if (/^(\d)\1+$/.test(subscriber)) {
    throw new Error('WhatsApp inválido: confira o número');
  }
  return `55${digits}`;
}

export function formatBrazilianWhatsApp(value) {
  const digits = normalizeBrazilianWhatsApp(value);
  if (!digits) return '';
  const ddd = digits.slice(2, 4);
  const subscriber = digits.slice(4);
  const splitAt = subscriber.length === 9 ? 5 : 4;
  return `+55 (${ddd}) ${subscriber.slice(0, splitAt)}-${subscriber.slice(splitAt)}`;
}

// Máscara progressiva para o campo enquanto a pessoa digita.
export function maskBrazilianWhatsAppInput(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('0055')) digits = digits.slice(4);
  else if (digits.startsWith('55') && digits.length > 11) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length > 11) digits = digits.slice(1);
  digits = digits.slice(0, 11);
  if (digits.length <= 2) return digits ? `(${digits}` : '';
  const ddd = digits.slice(0, 2);
  const subscriber = digits.slice(2);
  if (subscriber.length <= 4) return `(${ddd}) ${subscriber}`;
  const splitAt = subscriber.length > 8 ? 5 : 4;
  return `(${ddd}) ${subscriber.slice(0, splitAt)}-${subscriber.slice(splitAt)}`;
}

function formatDateBr(dateStr) {
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

function formatMoneyBr(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function whatsappChargeMessage(sale, installmentIndex, today) {
  const installment = sale?.installments?.[installmentIndex];
  if (!installment) throw new Error('parcela inválida');
  const dueText = formatDateBr(installment.due);
  const when = today && installment.due < today
    ? `venceu em ${dueText}`
    : today && installment.due === today
      ? `vence hoje, ${dueText}`
      : `vence em ${dueText}`;
  return [
    `Olá, ${sale.client}! Tudo bem?`,
    '',
    `Passando para lembrar da parcela ${installmentIndex + 1}/3 da compra de ${sale.product}, no valor de ${formatMoneyBr(installment.value)}, que ${when}.`,
    '',
    'Se já tiver pago, pode desconsiderar esta mensagem. Agradeço desde já! 💜'
  ].join('\n');
}

// Link wa.me com a mensagem pronta. Quem envia é a pessoa, tocando em enviar no WhatsApp;
// nada é disparado automaticamente pelo app.
export function whatsappChargeLink(sale, installmentIndex, today) {
  const phone = normalizeBrazilianWhatsApp(sale?.whatsapp);
  if (!phone) return '';
  const text = encodeURIComponent(whatsappChargeMessage(sale, installmentIndex, today));
  return `https://wa.me/${phone}?text=${text}`;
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
    // Vendas antigas não têm whatsapp: vira '' e continuam válidas.
    const whatsapp = normalizeBrazilianWhatsApp(raw.whatsapp);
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
      whatsapp,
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
