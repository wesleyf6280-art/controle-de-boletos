import {
  addMonthsClamped, formatBrazilianWhatsApp, maskBrazilianWhatsAppInput, moneyToCents,
  normalizeBrazilianWhatsApp, normalizeSales, splitCents, whatsappChargeLink
} from './domain.js';

const $ = id => document.getElementById(id);
const apiBase = String(window.BOLETOS_CONFIG?.apiBase || '').replace(/\/$/, '');
const money = value => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

function localToday() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
function fmtDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR');
}
function loadSales() {
  try { return normalizeSales(JSON.parse(localStorage.getItem('boletos-sales') || '[]')); }
  catch { return []; }
}
function loadSync() {
  try { return JSON.parse(localStorage.getItem('boletos-sync-v1') || '{}'); }
  catch { return {}; }
}

let sales = loadSales();
let sync = { revision: 0, dirty: false, ...loadSync() };
let filter = 'all';
let pendingServer = null;
let syncTimer = null;
let syncing = false;

function persistSync() { localStorage.setItem('boletos-sync-v1', JSON.stringify(sync)); }
function persistSales({ dirty = true } = {}) {
  localStorage.setItem('boletos-sales', JSON.stringify(sales));
  if (dirty) {
    sync.dirty = true;
    persistSync();
    scheduleSync();
  }
}
function setSyncStatus(text) { $('syncStatus').textContent = text; }
function setNotifyStatus(text) { $('notifyStatus').textContent = text; }

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
  if (sync.token) headers.authorization = `Bearer ${sync.token}`;
  const response = await fetch(`${apiBase}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Erro ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function sameSales(a, b) {
  return JSON.stringify(normalizeSales(a)) === JSON.stringify(normalizeSales(b));
}

function showConflict(serverState) {
  pendingServer = serverState;
  $('conflictBox').hidden = false;
  setSyncStatus('⚠️ Escolha quais dados valem para continuar a sincronização.');
}

async function uploadSales(baseRevision = sync.revision || 0) {
  const result = await api('/api/state', {
    method: 'PUT',
    body: JSON.stringify({ baseRevision, sales })
  });
  sync.revision = result.revision;
  sync.dirty = false;
  sync.lastSyncAt = new Date().toISOString();
  persistSync();
  setSyncStatus('✅ Conectado e sincronizado.');
  return result;
}

async function reconcile(serverState) {
  $('conflictBox').hidden = true;
  pendingServer = null;
  if (sameSales(sales, serverState.sales)) {
    sync.revision = serverState.revision;
    sync.dirty = false;
    persistSync();
    setSyncStatus('✅ Conectado e sincronizado.');
  } else if (!sales.length && serverState.sales.length) {
    sales = normalizeSales(serverState.sales);
    sync.revision = serverState.revision;
    persistSales({ dirty: false });
    sync.dirty = false;
    persistSync();
    render();
    setSyncStatus('✅ Dados baixados do servidor.');
  } else if (sales.length && !serverState.sales.length) {
    await uploadSales(serverState.revision);
  } else if (!sales.length && !serverState.sales.length) {
    sync.revision = serverState.revision;
    sync.dirty = false;
    persistSync();
    setSyncStatus('✅ Conectado. Cadastre a primeira venda.');
  } else {
    showConflict(serverState);
  }
}

async function syncNow() {
  if (!sync.token || syncing || pendingServer) return;
  if (!navigator.onLine) {
    setSyncStatus('📴 Sem internet. As alterações ficam neste celular e sincronizam depois.');
    return;
  }
  syncing = true;
  try {
    if (sync.dirty) {
      try {
        await uploadSales();
      } catch (error) {
        if (error.status === 409 && error.data?.sales) showConflict(error.data);
        else throw error;
      }
    } else {
      await reconcile(await api('/api/state'));
    }
  } catch (error) {
    if (error.status === 401) {
      delete sync.token;
      persistSync();
      updateConnectionUi();
      setSyncStatus('A conexão deste celular expirou. Digite o código novamente.');
    } else {
      setSyncStatus('⚠️ Não consegui sincronizar agora. Seus dados continuam salvos neste celular.');
    }
  } finally {
    syncing = false;
  }
}

function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 700);
}

function updateConnectionUi() {
  const connected = Boolean(sync.token);
  $('pairBox').hidden = connected;
  $('notificationActions').hidden = !connected;
  if (!connected) setSyncStatus('Conecte este celular para sincronizar e receber avisos com o app fechado.');
  updateNotificationUi();
}

function isIos() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function updateNotificationUi() {
  if (!sync.token) {
    setNotifyStatus('');
    return;
  }
  if (isIos() && !isStandalone()) {
    $('notifyBtn').disabled = true;
    setNotifyStatus('No iPhone: toque em Compartilhar → Adicionar à Tela de Início, abra pelo ícone e volte aqui para ativar.');
    return;
  }
  if (!pushSupported()) {
    $('notifyBtn').disabled = true;
    setNotifyStatus('Este navegador não oferece notificações push para este app.');
    return;
  }
  $('notifyBtn').disabled = false;
  if (Notification.permission === 'denied') {
    setNotifyStatus('⚠️ Notificações bloqueadas nas configurações do celular/navegador.');
  } else if (Notification.permission === 'granted') {
    const registration = await navigator.serviceWorker.ready.catch(() => null);
    const subscription = await registration?.pushManager.getSubscription().catch(() => null);
    setNotifyStatus(subscription
      ? '✅ Notificações ativadas neste celular: avisos 2 dias e 1 dia antes.'
      : 'Permissão concedida. Toque em “Ativar notificações” para concluir.');
    $('notifyBtn').textContent = subscription ? 'Reativar notificações' : 'Ativar notificações';
  } else {
    setNotifyStatus('Toque em “Ativar notificações” e permita quando o celular perguntar.');
  }
}

function savePushContext() {
  return new Promise(resolve => {
    const request = indexedDB.open('boletos-push', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onerror = () => resolve();
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ apiBase, token: sync.token || '' }, 'context');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    };
  });
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

async function registerSubscription() {
  const config = await api('/api/config');
  if (!config.vapidPublicKey) throw new Error('Servidor ainda sem chave de notificação.');
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey)
    });
  }
  await savePushContext();
  await api('/api/subscriptions', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
  return subscription;
}

$('pairBtn').onclick = async () => {
  const code = $('pairCode').value.trim();
  if (!code) return;
  $('pairBtn').disabled = true;
  setSyncStatus('Conectando…');
  try {
    const result = await api('/api/pair', {
      method: 'POST',
      body: JSON.stringify({ code, deviceName: navigator.userAgent.slice(0, 80) })
    });
    sync.token = result.token;
    sync.dirty = sales.length > 0;
    persistSync();
    await savePushContext();
    $('pairCode').value = '';
    updateConnectionUi();
    await reconcile(await api('/api/state'));
  } catch (error) {
    setSyncStatus(error.status === 401 ? 'Código incorreto. Confira e tente de novo.' : 'Não consegui conectar agora.');
  } finally {
    $('pairBtn').disabled = false;
  }
};

$('useLocalBtn').onclick = async () => {
  if (!pendingServer) return;
  const revision = pendingServer.revision;
  pendingServer = null;
  $('conflictBox').hidden = true;
  try { await uploadSales(revision); } catch { setSyncStatus('⚠️ Não consegui enviar os dados deste celular.'); }
};
$('useServerBtn').onclick = () => {
  if (!pendingServer) return;
  sales = normalizeSales(pendingServer.sales);
  sync.revision = pendingServer.revision;
  sync.dirty = false;
  pendingServer = null;
  $('conflictBox').hidden = true;
  persistSales({ dirty: false });
  persistSync();
  render();
  setSyncStatus('✅ Dados do servidor restaurados neste celular.');
};

$('notifyBtn').onclick = async () => {
  try {
    if (isIos() && !isStandalone()) return updateNotificationUi();
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return updateNotificationUi();
    await registerSubscription();
    await updateNotificationUi();
  } catch {
    setNotifyStatus('⚠️ Não consegui ativar agora. Confira a conexão e tente novamente.');
  }
};
$('testNotifyBtn').onclick = async () => {
  try {
    if (Notification.permission === 'granted') await registerSubscription();
    const result = await api('/api/push/test', { method: 'POST', body: '{}' });
    setNotifyStatus(result.sent ? 'Teste enviado. Veja a notificação do celular.' : 'O teste não foi entregue.');
  } catch (error) {
    setNotifyStatus(error.message || 'Não consegui enviar o teste.');
  }
};

function preview() {
  const amount = Number($('amount').value) || 0;
  const commission = Number($('commission').value) || 0;
  if (amount <= 0) {
    $('preview').textContent = 'Preencha valor e comissão para ver as 3 parcelas.';
    return;
  }
  const parts = splitCents(moneyToCents(amount));
  const commissions = splitCents(moneyToCents(commission));
  $('preview').innerHTML =
    `3 parcelas de <b>${money(parts[0] / 100)}</b>${parts[2] !== parts[0] ? ` (última ${money(parts[2] / 100)})` : ''}<br>` +
    `Você ganha <b>${money(commission)}</b> de comissão no total — ${money(commissions[0] / 100)} por parcela` +
    `${commissions[2] !== commissions[0] ? ` (última ${money(commissions[2] / 100)})` : ''}.`;
}
['amount', 'commission'].forEach(id => $(id).addEventListener('input', preview));
$('whatsapp').addEventListener('input', event => {
  event.target.value = maskBrazilianWhatsAppInput(event.target.value);
  event.target.setCustomValidity('');
});
$('due').value = localToday();

$('form').addEventListener('submit', event => {
  event.preventDefault();
  let whatsapp;
  try {
    whatsapp = normalizeBrazilianWhatsApp($('whatsapp').value);
  } catch (error) {
    $('whatsapp').setCustomValidity(error.message);
    $('whatsapp').reportValidity();
    return;
  }
  const amountCents = moneyToCents($('amount').value);
  const commissionCents = moneyToCents($('commission').value);
  const parts = splitCents(amountCents);
  const commissions = splitCents(commissionCents);
  sales.unshift({
    id: crypto.randomUUID(),
    client: $('client').value.trim(),
    whatsapp,
    product: $('product').value.trim(),
    amount: amountCents / 100,
    commission: commissionCents / 100,
    installments: parts.map((value, index) => ({
      value: value / 100,
      commission: commissions[index] / 100,
      due: addMonthsClamped($('due').value, index),
      paid: false,
      paidAt: null
    }))
  });
  persistSales();
  event.target.reset();
  $('due').value = localToday();
  preview();
  render();
});

window.toggleInstallment = (saleId, index) => {
  const sale = sales.find(item => item.id === saleId);
  if (!sale) return;
  const installment = sale.installments[index];
  installment.paid = !installment.paid;
  installment.paidAt = installment.paid ? localToday() : null;
  persistSales();
  render();
};
window.removeSale = saleId => {
  if (!confirm('Excluir esta venda?')) return;
  sales = sales.filter(item => item.id !== saleId);
  persistSales();
  render();
};

document.querySelectorAll('.filters button').forEach(button => {
  button.onclick = () => {
    filter = button.dataset.f;
    document.querySelectorAll('.filters button').forEach(item => item.classList.toggle('on', item === button));
    render();
  };
});
$('search').addEventListener('input', render);

function daysUntil(dateStr, today) {
  return Math.round((Date.parse(`${dateStr}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
}

// Botão de cobrança: abre o WhatsApp com a mensagem pronta; o envio é manual.
function chargeButton(sale, installment, index, today) {
  if (installment.paid) return '';
  const link = whatsappChargeLink(sale, index, today);
  if (!link) {
    return `<button class="whats" type="button" disabled title="Cadastre o WhatsApp do cliente numa nova venda para cobrar por aqui">Cobrar no WhatsApp</button>`;
  }
  const urgent = daysUntil(installment.due, today) <= 2;
  return `<a class="whats${urgent ? ' urgent' : ''}" href="${escapeHtml(link)}" target="_blank" rel="noopener">Cobrar no WhatsApp</a>`;
}

// Deep link da notificação (?cobrar=<venda>&parcela=<0-2>): abre já na parcela
// vencendo, com o botão "Cobrar no WhatsApp" destacado para a dona confirmar o envio.
const deepLinkParams = new URLSearchParams(location.search);
const deepLink = deepLinkParams.get('cobrar')
  ? { saleId: deepLinkParams.get('cobrar'), index: Number(deepLinkParams.get('parcela') || 0) }
  : null;
let deepLinkApplied = false;

function applyDeepLink() {
  if (!deepLink || deepLinkApplied) return;
  const element = document.getElementById(`inst-${deepLink.saleId}-${deepLink.index}`);
  if (!element) return; // venda ainda não sincronizou; tenta de novo após o sync
  deepLinkApplied = true;
  element.classList.add('highlight');
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const charge = element.querySelector('a.whats');
  if (charge) {
    charge.classList.add('urgent');
    charge.focus({ preventScroll: true });
  }
}

function render() {
  const today = localToday();
  let open = 0, late = 0, paid = 0, commission = 0, commissionPaid = 0;
  for (const sale of sales) {
    commission += sale.commission;
    for (const installment of sale.installments) {
      if (installment.paid) {
        paid += installment.value;
        commissionPaid += installment.commission;
      } else {
        open += installment.value;
        if (installment.due < today) late += installment.value;
      }
    }
  }
  $('totalOpen').textContent = money(open);
  $('totalLate').textContent = money(late);
  $('totalPaid').textContent = money(paid);
  $('totalComm').textContent = money(commission);
  $('commPaid').textContent = `já garantida: ${money(commissionPaid)}`;

  const query = $('search').value.toLowerCase();
  const visible = sales.filter(sale => {
    if (query && !`${sale.client} ${sale.product} ${sale.whatsapp || ''} ${formatBrazilianWhatsApp(sale.whatsapp)}`.toLowerCase().includes(query)) return false;
    if (filter === 'open') return sale.installments.some(item => !item.paid);
    if (filter === 'late') return sale.installments.some(item => !item.paid && item.due < today);
    if (filter === 'paid') return sale.installments.every(item => item.paid);
    return true;
  });

  $('list').innerHTML = visible.length ? visible.map(sale => `
    <article class="sale">
      <div class="row">
        <div style="flex:3"><h3>${escapeHtml(sale.client)}</h3>
        <div class="sub">${escapeHtml(sale.product)} · ${money(sale.amount)} · comissão ${money(sale.commission)}<br>
        ${sale.whatsapp ? `WhatsApp ${escapeHtml(formatBrazilianWhatsApp(sale.whatsapp))}` : 'Sem WhatsApp cadastrado — cadastre o número numa nova venda para cobrar por aqui.'}</div></div>
        <button class="danger" type="button" onclick="removeSale('${escapeHtml(sale.id)}')">Excluir</button>
      </div>
      ${sale.installments.map((installment, index) => `
        <div class="inst${!installment.paid && daysUntil(installment.due, today) <= 2 ? ' due-soon' : ''}" id="inst-${escapeHtml(sale.id)}-${index}">
          <div><b>${index + 1}ª parcela · ${money(installment.value)}</b>
          <small>Vence ${fmtDate(installment.due)} · comissão ${money(installment.commission)}${installment.paid && installment.paidAt ? ` · paga em ${fmtDate(installment.paidAt)}` : ''}</small>
          ${installment.paid ? '<span class="paid">Paga</span>' : installment.due < today ? '<span class="late">Atrasada</span>' : daysUntil(installment.due, today) <= 2 ? '<span class="late">Vence em breve</span>' : '<span>Em aberto</span>'}</div>
          <div class="inst-actions">
            ${chargeButton(sale, installment, index, today)}
            <button class="${installment.paid ? 'ghost' : 'primary inline'}" type="button"
              onclick="toggleInstallment('${escapeHtml(sale.id)}',${index})">${installment.paid ? 'Desfazer' : 'Marcar paga'}</button>
          </div>
        </div>`).join('')}
    </article>`).join('')
    : '<div class="empty">Nenhuma venda aqui ainda.<br>Cadastre a primeira acima. 💜</div>';
  applyDeepLink();
}

$('exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify({
    app: 'controle-de-boletos', version: 3, exportedAt: new Date().toISOString(), sales
  }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `backup-boletos-${localToday()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('importBtn').onclick = () => $('importFile').click();
$('importFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const imported = normalizeSales(Array.isArray(data) ? data : data.sales);
    if (!confirm(`Restaurar ${imported.length} venda(s)? Isso substitui os dados atuais e sincroniza o backup.`)) return;
    sales = imported;
    persistSales();
    render();
    alert('Backup restaurado com sucesso. 💜');
  } catch {
    alert('Esse arquivo não é um backup válido do Controle de Boletos. Nada foi alterado.');
  }
});

let deferredInstall;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstall = event;
  $('installBox').hidden = false;
});
$('installBtn').onclick = async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  $('installBox').hidden = true;
};
window.addEventListener('online', syncNow);

if (deepLink) {
  filter = 'all';
  $('search').value = '';
  document.querySelectorAll('.filters button').forEach(item => item.classList.toggle('on', item.dataset.f === 'all'));
}
render();
updateConnectionUi();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(async () => {
    await savePushContext();
    if (sync.token && Notification.permission === 'granted' && pushSupported() && (!isIos() || isStandalone())) {
      registerSubscription().catch(() => {});
    }
    updateNotificationUi();
  }).catch(() => setNotifyStatus('Não consegui preparar o app para notificações neste navegador.'));
}
if (sync.token) syncNow();
