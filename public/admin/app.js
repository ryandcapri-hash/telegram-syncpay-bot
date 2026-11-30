(() => {
  const PRODUCTION_API = 'https://telegram-syncpay-bot.vercel.app';
  const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);
  const API_ORIGIN = localHost ? PRODUCTION_API : '';
  const TOKEN_KEY = 'syncpay-admin-session-token';
  const CANVAS_WIDTH = 2400;
  const CANVAS_HEIGHT = 1400;
  const MAX_CANVAS_SIZE = 30000;
  const MIN_ZOOM = 0.08;
  const MAX_ZOOM = 2;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  function loadFlowModePreferences() {
    try {
      const saved = JSON.parse(localStorage.getItem('black-hot-flow-modes') || '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  }
  const state = {
    token: '', authenticated: false, overview: null, funnel: null, funnels: [], activeFunnelId: '', currentFunnelId: '', selectedNodeId: '', days: 30, zoom: 1, canvasWidth: CANVAS_WIDTH, canvasHeight: CANVAS_HEIGHT,
    flowView: localStorage.getItem('black-hot-flow-view') === 'simple' ? 'simple' : 'canvas',
    flowModeByFunnel: loadFlowModePreferences(), pendingFunnelId: '', pendingFlowView: 'canvas',
    lastAutoFitFunnelId: '',
    currentPage: ['overview', 'funnels', 'funnel', 'performance'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview', inspectorTab: 'editor',
    pendingOutput: null, selectedEdge: null, dirty: false, mediaUploadTarget: '', profiles: [],
    profileId: localStorage.getItem('black-hot-profile') || '', weather: null,
    weatherProfileId: '', weatherFetchedAt: 0, voiceEnabled: localStorage.getItem('black-hot-voice') === 'true',
    voiceURI: localStorage.getItem('black-hot-voice-uri') || '',
    simulator: { messages: [], choices: [], context: { offerItems: [] }, waitingNodeId: '', done: false, started: false },
    lastSpokenSnapshot: '',
  };
  const adminNotifications = { items: [], seenIds: new Set(), initialized: false, busy: false, registration: null, subscription: null };

  const nodeMeta = {
    start: { label: 'ENTRADA', title: 'Início', icon: '↘', color: 'start' },
    plans: { label: 'ESCOLHA', title: 'Planos', icon: '☷', color: 'plans' },
    message: { label: 'MENSAGEM', title: 'Mensagem', icon: '▤', color: 'message' },
    offer: { label: 'OFERTA', title: 'Oferta', icon: '◇', color: 'offer' },
    condition: { label: 'CONDIÇÃO', title: 'Condição', icon: '⑂', color: 'condition' },
    wait: { label: 'AGUARDAR', title: 'Aguardar resposta', icon: '◷', color: 'wait' },
    tag: { label: 'ETIQUETA', title: 'Etiqueta', icon: '⌑', color: 'tag' },
    payment: { label: 'PAGAMENTO', title: 'Pix SyncPay', icon: 'R$', color: 'payment' },
    end: { label: 'FIM', title: 'Fim', icon: '◉', color: 'end' },
  };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function showLogin(error = '') {
    $('#loginScreen').hidden = false;
    $('#appLayout').hidden = true;
    $('#loginError').textContent = error;
  }

  function showApp() {
    $('#loginScreen').hidden = true;
    $('#appLayout').hidden = false;
  }

  function setPage(page, updateHash = true) {
    const validPages = new Set(['overview', 'funnels', 'funnel', 'performance']);
    if (!validPages.has(page)) page = 'overview';
    state.currentPage = page;
    for (const section of $$('.page-section')) section.hidden = section.id !== page;
    $$('[data-nav]').forEach((link) => link.classList.toggle('active', link.dataset.nav === page));
    $('#pageTitle').textContent = ({ overview: 'Visão geral', funnels: 'Funis', funnel: 'Construtor', performance: 'Desempenho' })[page];
    $('#appLayout').classList.toggle('flow-mode', page === 'funnel');
    if (updateHash && location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
    if (page === 'funnel') requestAnimationFrame(() => { renderFlow(); renderEdges(); renderSimulator(); });
  }

  function setInspectorTab(tab) {
    const allowed = new Set(['editor', 'simulator', 'media']);
    if (!allowed.has(tab)) return;
    state.inspectorTab = tab;
    $$('[data-inspector-tab]').forEach((button) => {
      const selected = button.dataset.inspectorTab === tab;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
    $$('[data-inspector-panel]').forEach((panel) => { panel.hidden = panel.dataset.inspectorPanel !== tab; });
    if (tab === 'simulator') renderSimulator();
  }

  async function api(path, options = {}) {
    const response = await fetch(`${API_ORIGIN}${path}`, {
      ...options,
      headers: {
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) throw Object.assign(new Error('Token inválido'), { auth: true });
    if (!response.ok) throw new Error(payload.error || 'Não consegui falar com o painel.');
    return payload;
  }

  function hasAdminSession() {
    return Boolean(state.authenticated || state.token);
  }

  function notificationStatus(message, error = false) {
    const element = $('#notificationStatus');
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('error', Boolean(error));
  }

  function renderAdminNotifications(items = adminNotifications.items) {
    adminNotifications.items = Array.isArray(items) ? items : [];
    const feed = $('#notificationFeed');
    if (!feed) return;
    if (!adminNotifications.items.length) {
      feed.innerHTML = '<div class="notification-empty">Os próximos Pix gerados e pagamentos confirmados aparecerão aqui.</div>';
      return;
    }
    const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    feed.innerHTML = adminNotifications.items.map((item) => {
      const kind = item.kind === 'sale' ? 'sale' : 'pix';
      const amount = Number.isSafeInteger(Number(item.amountCents)) && item.amountCents != null
        ? ` · ${currency.format(Number(item.amountCents) / 100)}` : '';
      const reference = item.orderReference ? `Pedido …${escapeHtml(item.orderReference)}` : (kind === 'sale' ? 'Pagamento aprovado' : 'Aguardando confirmação');
      const timestamp = new Date(item.createdAt || Date.now());
      const when = Number.isNaN(timestamp.getTime()) ? '' : dateFormat.format(timestamp);
      return `<article class="admin-notification-item" data-kind="${kind}"><span class="admin-notification-icon" aria-hidden="true">${kind === 'sale' ? '✓' : '¤'}</span><div class="admin-notification-copy"><strong>${escapeHtml(item.title || (kind === 'sale' ? 'Venda confirmada' : 'Pix gerado'))}${amount}</strong><span>${reference}</span></div><time>${when}</time></article>`;
    }).join('');
  }

  function updateNotificationControls(subscription = adminNotifications.subscription) {
    adminNotifications.subscription = subscription || null;
    const permission = 'Notification' in window ? Notification.permission : 'unsupported';
    const active = Boolean(subscription && permission === 'granted');
    const stateLabel = $('#notificationPermissionStatus');
    if (stateLabel) {
      stateLabel.textContent = active ? 'Ativas neste aparelho' : permission === 'denied' ? 'Bloqueadas no navegador' : 'Desativadas';
      stateLabel.classList.toggle('enabled', active);
    }
    $('#enableNotificationsButton').hidden = active;
    $('#disableNotificationsButton').hidden = !active;
    $('#testNotificationsButton').disabled = !active;
  }

  async function playSaleNotificationSound() {
    const audio = $('#saleNotificationSound');
    if (!audio) return;
    try {
      audio.currentTime = 0;
      await audio.play();
    } catch {
      notificationStatus('Para ouvir o som das vendas, toque uma vez em “Ouvir som de venda” neste aparelho.');
    }
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from(raw, (character) => character.charCodeAt(0));
  }

  function isIosDevice() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isStandaloneApp() {
    return navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  }

  async function refreshAdminNotifications() {
    if (!hasAdminSession() || adminNotifications.busy || !state.overview?.persistentStorage) return;
    adminNotifications.busy = true;
    try {
      const response = await api('/api/admin/notifications?limit=40');
      const items = Array.isArray(response.notifications) ? response.notifications : [];
      const newestFirst = items;
      const unseen = adminNotifications.initialized
        ? newestFirst.filter((item) => item.id && !adminNotifications.seenIds.has(String(item.id)))
        : [];
      for (const item of newestFirst) {
        if (item.id) adminNotifications.seenIds.add(String(item.id));
      }
      if (!adminNotifications.initialized) adminNotifications.initialized = true;
      renderAdminNotifications(newestFirst);
      if (unseen.some((item) => item.kind === 'sale')) void playSaleNotificationSound();
      if (!adminNotifications.registration && 'serviceWorker' in navigator) {
        adminNotifications.registration = await navigator.serviceWorker.register('/service-worker.js');
      }
      if ('serviceWorker' in navigator) {
        const registration = adminNotifications.registration || await navigator.serviceWorker.ready;
        adminNotifications.registration = registration;
        updateNotificationControls(await registration.pushManager?.getSubscription?.());
      } else {
        updateNotificationControls(null);
      }
    } catch (error) {
      if (error.auth) return;
      notificationStatus(error.message || 'Não foi possível atualizar os alertas.', true);
    } finally {
      adminNotifications.busy = false;
    }
  }

  async function enableAdminNotifications() {
    const button = $('#enableNotificationsButton');
    button.disabled = true;
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('Este navegador não oferece notificações push. Atualize o navegador ou use Safari no iPhone.');
      }
      if (isIosDevice() && !isStandaloneApp()) {
        notificationStatus('No iPhone, primeiro adicione o painel à Tela de Início no Safari e abra pelo ícone.');
        return;
      }
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Permissão de notificações negada. Libere nas configurações do navegador e tente novamente.');
      const registration = await navigator.serviceWorker.register('/service-worker.js');
      await navigator.serviceWorker.ready;
      const settings = await api('/api/admin/notifications');
      if (!settings.publicKey) throw new Error('Falta configurar as chaves de notificação no servidor.');
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(settings.publicKey),
        });
      }
      await api('/api/admin/notifications', { method: 'POST', body: JSON.stringify({ action: 'subscribe', subscription: subscription.toJSON() }) });
      adminNotifications.registration = registration;
      updateNotificationControls(subscription);
      notificationStatus('Alertas ativos neste aparelho. O PC e cada iPhone precisam ser ativados separadamente.');
    } catch (error) {
      notificationStatus(error.message || 'Não foi possível ativar as notificações.', true);
    } finally {
      button.disabled = false;
    }
  }

  async function disableAdminNotifications() {
    const subscription = adminNotifications.subscription;
    if (!subscription) return updateNotificationControls(null);
    const button = $('#disableNotificationsButton');
    button.disabled = true;
    try {
      await api('/api/admin/notifications', { method: 'POST', body: JSON.stringify({ action: 'unsubscribe', endpoint: subscription.endpoint }) });
      await subscription.unsubscribe();
      updateNotificationControls(null);
      notificationStatus('Alertas desativados neste aparelho.');
    } catch (error) {
      notificationStatus(error.message || 'Não foi possível desativar os alertas.', true);
    } finally {
      button.disabled = false;
    }
  }

  async function sendNotificationTest() {
    const subscription = adminNotifications.subscription;
    if (!subscription) return;
    const button = $('#testNotificationsButton');
    button.disabled = true;
    try {
      await api('/api/admin/notifications', { method: 'POST', body: JSON.stringify({ action: 'test', subscription: subscription.toJSON() }) });
      notificationStatus('Alerta de teste enviado só para este aparelho. Nenhuma venda ou pedido foi criado.');
    } catch (error) {
      notificationStatus(error.message || 'Não foi possível enviar o alerta de teste.', true);
    } finally {
      button.disabled = false;
    }
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type !== 'black-hot-push') return;
      const notification = event.data.notification || {};
      const id = String(notification.id || '');
      if (id && !adminNotifications.seenIds.has(id)) {
        adminNotifications.seenIds.add(id);
        if (notification.kind === 'sale') void playSaleNotificationSound();
        void refreshAdminNotifications();
      }
    });
  }

  function getStats() {
    return state.overview?.stats || {};
  }

  function renderOverview() {
    const data = state.overview;
    if (!data) return;
    const stats = getStats();
    const revenue = Number(stats.revenue_cents || 0);
    const paid = Number(stats.paid_orders || 0);
    const pix = Number(stats.pix_created || 0);
    const spend = Number(stats.ad_spend_cents || 0);
    const spendKnown = Object.hasOwn(stats, 'ad_spend_cents');
    const net = revenue - spend;
    const roi = spend > 0 ? ((revenue - spend) / spend) * 100 : null;
    $('#todayRevenue').textContent = currency.format(revenue / 100);
    $('#todayOrders').textContent = paid.toLocaleString('pt-BR');
    $('#todayPix').textContent = pix.toLocaleString('pt-BR');
    $('#todayAverage').textContent = currency.format(paid ? revenue / paid / 100 : 0);
    $('#todayNet').textContent = spendKnown ? currency.format(net / 100) : '—';
    $('#todayROI').textContent = roi === null ? '—' : `${roi.toFixed(1).replace('.', ',')}%`;
    if (document.activeElement !== $('#adSpendInput')) $('#adSpendInput').value = (spend / 100).toFixed(2);
    $('#saveSpendButton').disabled = !data.persistentStorage;
    $('#saveSpendButton').title = data.persistentStorage ? '' : 'Conecte o Redis para salvar';
    $('#todayLabel').textContent = data.date || 'Hoje';
    $('#dataState').textContent = data.persistentStorage ? 'Redis conectado' : 'Memória local';
    $('#storageNotice').hidden = Boolean(data.persistentStorage);
    $('#saveFunnelButton').disabled = !data.persistentStorage || !state.dirty;
    $('#saveFunnelButton').title = data.persistentStorage ? '' : 'Conecte o Redis para salvar as alterações';
    renderRevenueChart(data.history || []);
    renderJarvis();
    renderFunnelManager();
    renderFlow();
  }

  function renderRevenueChart(history) {
    const svg = $('#revenueChart');
    const valid = Array.isArray(history) ? history : [];
    const values = valid.map((item) => Number(item.revenueCents || 0) / 100);
    const spendValues = valid.map((item) => Number(item.adSpendCents || 0) / 100);
    const totalRevenue = values.reduce((sum, value) => sum + value, 0);
    const totalSpend = spendValues.reduce((sum, value) => sum + value, 0);
    const periodRoi = totalSpend > 0 ? ((totalRevenue - totalSpend) / totalSpend) * 100 : null;
    $('#periodRevenue').textContent = currency.format(totalRevenue);
    $('#periodSpend').textContent = currency.format(totalSpend);
    $('#periodROI').textContent = periodRoi === null ? '—' : `${periodRoi.toFixed(1).replace('.', ',')}%`;
    if (!valid.length) { svg.innerHTML = ''; return; }
    const w = 900, left = 18, right = 880, top = 20, bottom = 220;
    const max = Math.max(...values, ...spendValues, 1) * 1.2;
    const toPoints = (series) => series.map((value, index) => ({
      x: left + (values.length === 1 ? 0 : (index / (values.length - 1)) * (right - left)),
      y: bottom - (value / max) * (bottom - top),
      value,
    }));
    const points = toPoints(values);
    const spendPoints = toPoints(spendValues);
    const area = `M ${points[0].x} ${bottom} L ${points.map((point) => `${point.x} ${point.y}`).join(' L ')} L ${points.at(-1).x} ${bottom} Z`;
    const grid = [0, 1, 2, 3].map((step) => {
      const y = top + (step / 3) * (bottom - top);
      return `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="#33323b" stroke-width="1" stroke-dasharray="3 6"/>`;
    }).join('');
    const makeDots = (series, color) => series.filter((point, index) => values.length <= 12 || index === 0 || index === series.length - 1 || index % Math.ceil(series.length / 6) === 0)
      .map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3.5" fill="${color}" stroke="#18181f" stroke-width="2"><title>${currency.format(point.value)}</title></circle>`).join('');
    svg.innerHTML = `<defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#b6f36c" stop-opacity=".22"/><stop offset="100%" stop-color="#b6f36c" stop-opacity="0"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#chartFill)"/><polyline points="${points.map((point) => `${point.x},${point.y}`).join(' ')}" fill="none" stroke="#b6f36c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><polyline points="${spendPoints.map((point) => `${point.x},${point.y}`).join(' ')}" fill="none" stroke="#79c9fb" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5 4"/>${makeDots(points, '#b6f36c')}${makeDots(spendPoints, '#79c9fb')}`;
    const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' });
    $('#chartStart').textContent = dateFmt.format(new Date(`${valid[0].date}T12:00:00Z`));
    $('#chartEnd').textContent = dateFmt.format(new Date(`${valid.at(-1).date}T12:00:00Z`));
  }

  function selectedProfile() {
    return state.profiles.find((profile) => profile.id === state.profileId) || state.profiles[0] || null;
  }

  function localGreeting(profile) {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: profile.timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const greeting = hour < 12 && hour >= 5 ? 'Bom dia' : hour < 18 && hour >= 12 ? 'Boa tarde' : 'Boa noite';
    const clock = new Intl.DateTimeFormat(profile.locale || 'pt-BR', { timeZone: profile.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date());
    return { greeting, clock };
  }

  function jarvisText(profile) {
    const stats = getStats();
    const revenue = Number(stats.revenue_cents || 0);
    const sales = Number(stats.paid_orders || 0);
    const spend = Number(stats.ad_spend_cents || 0);
    const spendKnown = Object.hasOwn(stats, 'ad_spend_cents');
    const roi = spend > 0 ? ((revenue - spend) / spend) * 100 : null;
    const { greeting } = localGreeting(profile);
    const temp = state.weather && Number.isFinite(state.weather.temperatureC)
      ? ` Agora, ${Math.round(state.weather.temperatureC)} graus em ${state.weather.location}.`
      : '';
    const starts = [
      'Painel no ar. Vamos aos números.',
      'Sistema pronto. Relatório da operação atualizado.',
      'Tudo em ordem no painel. Aqui está o resumo.',
    ];
    const index = (new Date().getDate() + sales) % starts.length;
    if (!spendKnown) return `${greeting}, ${profile.name}. ${starts[index]} Hoje são ${sales} vendas e ${currency.format(revenue / 100)} em faturamento. Informe o gasto de anúncios para calcular o ROI.${temp}`;
    if (spend === 0) return `${greeting}, ${profile.name}. ${starts[index]} Hoje são ${sales} vendas e ${currency.format(revenue / 100)} em faturamento. O investimento em anúncios está em zero; ROI não calculado.${temp}`;
    if (revenue >= spend) {
      const positive = ['A operação está acima do investimento em mídia.', 'O painel está no positivo após anúncios.', 'Boa cadência: a receita já superou a mídia.'];
      return `${greeting}, ${profile.name}. ${positive[index]} ${sales} vendas, ${currency.format(revenue / 100)} em vendas, ${currency.format(spend / 100)} em mídia e ROI estimado de ${roi.toFixed(1).replace('.', ',')} por cento.${temp}`;
    }
    const negative = ['O investimento em mídia está acima da receita de hoje.', 'Hoje a mídia passou as vendas; acompanhe os próximos pagamentos.', 'O saldo após anúncios está negativo neste momento.'];
    return `${greeting}, ${profile.name}. ${negative[index]} ${sales} vendas, ${currency.format(revenue / 100)} em vendas, ${currency.format(spend / 100)} em mídia e ROI estimado de ${roi.toFixed(1).replace('.', ',')} por cento.${temp}`;
  }

  function renderJarvis() {
    const profile = selectedProfile();
    if (!profile) return;
    const { greeting, clock } = localGreeting(profile);
    $('#greetingTitle').textContent = `${greeting}, ${profile.name}`;
    $('#profileAvatar').textContent = profile.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
    $('#profileAvatar').title = `Perfil: ${profile.name}`;
    $('#profileLocation').textContent = `${profile.location} · ${clock}`;
    $('#jarvisMessage').textContent = jarvisText(profile);
    $('#voiceToggle').checked = state.voiceEnabled;
    $('#weatherRefresh').disabled = !hasAdminSession();
  }

  function renderProfiles() {
    if (!state.profiles.length) return;
    if (!state.profiles.some((profile) => profile.id === state.profileId)) state.profileId = state.profiles[0].id;
    const select = $('#profileSelect');
    select.innerHTML = state.profiles.map((profile) => `<option value="${escapeHtml(profile.id)}" ${profile.id === state.profileId ? 'selected' : ''}>${escapeHtml(profile.name)}</option>`).join('');
    localStorage.setItem('black-hot-profile', state.profileId);
  }

  function speakJarvis() {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      showToast('A voz do navegador não está disponível neste dispositivo.');
      return;
    }
    const profile = selectedProfile();
    if (!profile) return;
    const stats = getStats();
    state.lastSpokenSnapshot = [state.profileId, stats.paid_orders || 0, stats.revenue_cents || 0, stats.ad_spend_cents || 0].join(':');
    const utterance = new SpeechSynthesisUtterance(jarvisText(profile));
    utterance.lang = profile.locale || 'pt-BR';
    utterance.rate = 0.95;
    utterance.pitch = 0.86;
    utterance.volume = 0.92;
    const languagePrefix = utterance.lang.toLowerCase().slice(0, 5);
    const voices = speechSynthesis.getVoices();
    const portugueseVoices = voices.filter((item) => item.lang.toLowerCase().startsWith('pt'));
    const preferredVoice = portugueseVoices.find((item) => /antonio|daniel|masculino/i.test(item.name))
      || portugueseVoices.find((item) => /natural|online|neural/i.test(item.name))
      || portugueseVoices.find((item) => /google/i.test(item.name))
      || portugueseVoices.find((item) => item.lang.toLowerCase().startsWith(languagePrefix))
      || portugueseVoices[0];
    const voice = voices.find((item) => item.voiceURI === state.voiceURI) || preferredVoice;
    if (voice) utterance.voice = voice;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }

  function renderVoiceOptions() {
    const select = $('#voiceSelect');
    const voices = 'speechSynthesis' in window
      ? speechSynthesis.getVoices().filter((item) => item.lang.toLowerCase().startsWith('pt'))
      : [];
    const preferred = voices.find((item) => /antonio|daniel|masculino/i.test(item.name))
      || voices.find((item) => /natural|online|neural/i.test(item.name))
      || voices.find((item) => /google/i.test(item.name))
      || voices.find((item) => item.lang.toLowerCase().startsWith('pt-br'))
      || voices[0];
    if (!voices.some((item) => item.voiceURI === state.voiceURI)) state.voiceURI = preferred?.voiceURI || '';
    select.replaceChildren();
    if (!voices.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Voz padrão do aparelho';
      select.append(option);
      select.disabled = true;
      $('#voiceHelp').textContent = 'O navegador não disponibilizou vozes portuguesas para seleção.';
      return;
    }
    for (const voice of voices) {
      const option = document.createElement('option');
      option.value = voice.voiceURI;
      option.textContent = `${voice.name} · ${voice.lang}`;
      select.append(option);
    }
    select.value = state.voiceURI;
    select.disabled = voices.length < 2;
    $('#voiceHelp').textContent = voices.length > 1
      ? `${voices.length} vozes portuguesas disponíveis. Escolha uma para ouvir a prévia.`
      : 'Só há uma voz portuguesa instalada neste navegador.';
    localStorage.setItem('black-hot-voice-uri', state.voiceURI);
  }

  function speakIfSummaryChanged() {
    if (!state.voiceEnabled || !('speechSynthesis' in window)) return;
    const stats = getStats();
    const snapshot = [state.profileId, stats.paid_orders || 0, stats.revenue_cents || 0, stats.ad_spend_cents || 0].join(':');
    if (snapshot === state.lastSpokenSnapshot) return;
    speakJarvis();
  }

  async function refreshWeather(force = false) {
    const profile = selectedProfile();
    if (!profile || !hasAdminSession()) return;
    if (!force && state.weatherProfileId === profile.id && Date.now() - state.weatherFetchedAt < 15 * 60 * 1000) return;
    state.weatherProfileId = profile.id;
    state.weatherFetchedAt = Date.now();
    $('#weatherCondition').textContent = 'Atualizando…';
    $('#weatherPlace').textContent = profile.location;
    try {
      const data = await api(`/api/admin/weather?profile=${encodeURIComponent(profile.id)}`);
      state.weather = data;
      $('#weatherTemp').textContent = `${Math.round(data.temperatureC)}°C`;
      $('#weatherCondition').textContent = data.condition;
      $('#weatherPlace').textContent = data.location;
    } catch (error) {
      state.weather = null;
      $('#weatherTemp').textContent = '—°';
      $('#weatherCondition').textContent = error.message;
      $('#weatherPlace').textContent = profile.location;
    }
    renderJarvis();
  }

  function flowNodes() { return state.funnel?.flow?.nodes || []; }
  function getNode(id) { return flowNodes().find((node) => node.id === id); }

  function outputPorts(node) {
    if (node.type === 'offer') return [{ id: 'accept', label: 'Aceitou', tone: 'accept', target: node.acceptNextNodeId }, { id: 'decline', label: 'Recusou', tone: 'decline', target: node.declineNextNodeId }];
    if (node.type === 'condition') return [{ id: 'true', label: 'Verdadeiro', tone: 'accept', target: node.trueNextNodeId }, { id: 'false', label: 'Falso', tone: 'decline', target: node.falseNextNodeId }];
    if (node.type === 'message' && node.buttons?.length) return node.buttons.map((button) => ({ id: `button:${button.id}`, label: button.label, tone: 'message', target: button.nextNodeId }));
    if (['start', 'plans', 'message', 'wait', 'tag'].includes(node.type)) return [{ id: 'next', label: node.type === 'wait' ? 'Resposta' : 'Próxima etapa', tone: 'message', target: node.nextNodeId }];
    return [];
  }

  function outgoingEdges(node) {
    return outputPorts(node).filter((port) => port.target).map((port) => ({ from: node.id, port: port.id, to: port.target, tone: port.tone }));
  }

  function nodePreview(node) {
    if (node.type === 'plans') return `${state.funnel.plans.filter((plan) => plan.active).length} planos · ${node.media?.type && node.media.type !== 'none' ? node.media.type : 'sem mídia'}`;
    if (node.type === 'offer') return `${currency.format(Number(node.amount || 0))} adicional · ${node.active ? 'ativa' : 'pausada'}`;
    if (node.type === 'message') return node.message?.trim() ? escapeHtml(node.message.trim().replace(/<[^>]*>/g, '').slice(0, 86)) : 'Mensagem sem texto';
    if (node.type === 'condition') return `${node.field || 'lastChoice'} ${node.operator || 'equals'} ${node.value || '…'}`;
    if (node.type === 'wait') return 'Continua quando a pessoa responder';
    if (node.type === 'tag') return `Adicionar etiqueta “${escapeHtml(node.tag || 'novo')}”`;
    if (node.type === 'payment') return 'Gera cobrança Pix pela SyncPay';
    if (node.type === 'end') return 'Finaliza a conversa';
    return 'Entrada do bot';
  }

  function funnelStatusLabel(status) {
    return status === 'active' ? 'ATIVO' : status === 'draft' ? 'RASCUNHO' : 'DESATIVADO';
  }

  function renderFunnelManager() {
    const list = $('#funnelList');
    if (!list) return;
    const funnels = Array.isArray(state.funnels) ? state.funnels : [];
    const active = funnels.find((item) => item.id === state.activeFunnelId);
    list.innerHTML = funnels.length ? funnels.map((item) => {
      const isActive = item.id === state.activeFunnelId;
      const isCurrent = item.id === state.currentFunnelId;
      const primaryMode = state.flowModeByFunnel[item.id] || state.flowView;
      const status = isActive ? 'ATIVO NO BOT' : item.status === 'draft' ? 'RASCUNHO' : 'PAUSADO';
      const statusClass = isActive ? 'active' : item.status === 'draft' ? 'draft' : 'paused';
      const subtitle = isCurrent ? 'Aberto no construtor' : item.updatedAt
        ? `Atualizado ${new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(item.updatedAt))}`
        : 'Ainda não salvo';
      const action = isActive ? 'deactivate' : 'activate';
      const actionLabel = isActive ? 'Pausar no bot' : 'Ativar no bot';
      return `
        <article class="funnel-row funnel-library-card ${isCurrent ? 'selected' : ''} ${isActive ? 'is-active' : ''}">
          <div class="funnel-library-card-top">
            <div class="funnel-library-card-title"><strong>${escapeHtml(item.name)}</strong><span class="funnel-row-status ${statusClass}">${status}</span></div>
            <small>${escapeHtml(subtitle)}</small>
            <small class="funnel-primary-mode">Modo principal: ${primaryMode === 'simple' ? 'Lista 2D' : 'Canvas'}</small>
          </div>
          <div class="funnel-library-card-actions">
            <button class="button subtle compact" type="button" data-select-funnel="${escapeHtml(item.id)}">Selecionar e escolher modo</button>
            <button class="button ${isActive ? 'danger' : 'primary'} compact" type="button" data-funnel-action="${action}" data-funnel-id="${escapeHtml(item.id)}" ${!state.overview?.persistentStorage || state.dirty ? 'disabled' : ''}>${actionLabel}</button>
          </div>
        </article>`;
    }).join('') : '<div class="funnel-list-empty">Nenhum funil ainda. Crie um rascunho para começar.</div>';
    const current = funnels.find((item) => item.id === state.currentFunnelId);
    const nameInput = $('#funnelNameInput');
    if (nameInput && document.activeElement !== nameInput) nameInput.value = current?.name || '';
    $('#newFunnelButton').disabled = !state.overview?.persistentStorage || state.dirty || funnels.length >= 25;
    $('#duplicateFunnelButton').disabled = !state.overview?.persistentStorage || state.dirty || !current || funnels.length >= 25;
    $('#renameFunnelButton').disabled = !state.overview?.persistentStorage || state.dirty || !current;
    $('#funnelBotStatus').textContent = active ? `ATIVO · ${active.name}` : 'BOT PAUSADO';
    $('#funnelBotStatus').classList.toggle('is-paused', !active);
    $('#funnelCurrentName').textContent = current?.name || 'Nenhum funil selecionado';
    $('#funnelModeNote').textContent = state.dirty
      ? 'Há alterações sem salvar. Salve antes de sair deste funil.'
      : !current
        ? 'Escolha um funil na lista para editar.'
        : current.id === state.activeFunnelId
          ? 'Este funil está ativo. Ao salvar, o bot usará as alterações nas próximas entradas.'
          : active
            ? `Este rascunho não altera o bot. O funil ativo é “${active.name}”.`
            : 'O bot está pausado. Ative um funil na lista para receber novas entradas.';
    $('#saveFunnelButton').textContent = current?.id === state.activeFunnelId ? 'Salvar funil ativo' : 'Salvar rascunho';
  }

  function telegramPreviewMarkup(value) {
    const parsed = new DOMParser().parseFromString(String(value || ''), 'text/html');
    const allowed = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'INS', 'CODE', 'PRE']);
    const render = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.nodeValue);
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const content = [...node.childNodes].map(render).join('');
      if (node.tagName === 'BR') return '<br>';
      return allowed.has(node.tagName) ? `<${node.tagName.toLowerCase()}>${content}</${node.tagName.toLowerCase()}>` : content;
    };
    return [...parsed.body.childNodes].map(render).join('').replace(/\n/g, '<br>');
  }

  function renderSimulator() {
    const simulator = state.simulator;
    const messages = $('#simulatorMessages');
    if (!messages) return;
    messages.innerHTML = simulator.messages.map((item) => `<div class="telegram-sim-message ${item.role === 'user' ? 'from-user' : item.role === 'system' ? 'from-system' : 'from-bot'}">${item.mediaType ? `<div class="telegram-sim-media">${item.mediaType === 'image' ? '▧' : item.mediaType === 'gif' ? 'GIF' : '▶'} <span>${escapeHtml(item.mediaLabel || 'Mídia da etapa')}</span></div>` : ''}${item.html ? telegramPreviewMarkup(item.text) : escapeHtml(item.text).replace(/\n/g, '<br>')}</div>`).join('');
    const choices = $('#simulatorChoices');
    choices.innerHTML = simulator.choices.map((choice, index) => `<button type="button" class="telegram-sim-choice" data-sim-choice="${index}">${escapeHtml(choice.label)}</button>`).join('');
    $('#simulatorReplyForm').hidden = !simulator.waitingNodeId;
    if (!simulator.started) {
      messages.innerHTML = '<div class="simulator-empty">Clique em <strong>Reiniciar</strong> para percorrer este funil de teste.</div>';
    }
    messages.scrollTop = messages.scrollHeight;
  }

  function simulatorMessage(text, options = {}) {
    state.simulator.messages.push({ role: options.role || 'bot', text: String(text || ''), html: Boolean(options.html), mediaType: options.mediaType || '', mediaLabel: options.mediaLabel || '' });
  }

  function simulatorMedia(node) {
    const type = node.media?.type;
    return type && type !== 'none' && node.media?.fileId
      ? { mediaType: type, mediaLabel: `${type === 'image' ? 'Imagem' : type === 'gif' ? 'GIF' : 'Vídeo'} anexado (prévia)` }
      : {};
  }

  function advanceSimulation(nodeId) {
    const simulator = state.simulator;
    const flow = state.funnel?.flow;
    simulator.choices = [];
    simulator.waitingNodeId = '';
    let currentId = nodeId;
    for (let step = 0; step < 40 && currentId; step += 1) {
      const node = flow?.nodes?.find((item) => item.id === currentId);
      if (!node) {
        simulatorMessage('Este caminho termina numa etapa que não existe.', { role: 'system' });
        simulator.done = true;
        break;
      }
      if (node.type === 'start') { currentId = node.nextNodeId; continue; }
      if (node.type === 'plans') {
        simulatorMessage(node.message || 'Escolha um plano:', { html: true, ...simulatorMedia(node) });
        simulator.choices = state.funnel.plans.filter((plan) => plan.active).map((plan) => ({
          label: `${plan.title} · ${currency.format(Number(plan.amount) || 0)}`,
          run: () => {
            simulator.context.planId = plan.id;
            simulator.context.lastChoice = plan.id;
            advanceSimulation(node.nextNodeId);
          },
        }));
        break;
      }
      if (node.type === 'message') {
        simulatorMessage(node.message || node.title || 'Mensagem', { html: true, ...simulatorMedia(node) });
        if (node.buttons?.length) {
          simulator.choices = node.buttons.map((button) => ({ label: button.label || 'Continuar', run: () => {
            const context = simulator.context;
            if (button.action === 'select_plan') {
              const plan = state.funnel.plans.find((item) => item.id === button.planId && item.active);
              if (plan) context.planId = plan.id;
            } else if (button.action === 'add_offer' && Number(button.amount) > 0) {
              context.offerItems.push({ id: `${node.id}_${button.id}`, title: button.itemTitle || button.label, amount: Number(button.amount) });
            }
            context.lastChoice = button.action === 'accept' ? 'accepted' : button.action === 'decline' ? 'declined' : button.action === 'continue' ? button.id : context.lastChoice;
            advanceSimulation(button.nextNodeId);
          } }));
          break;
        }
        currentId = node.nextNodeId;
        continue;
      }
      if (node.type === 'offer') {
        if (!node.active) { simulator.context.lastChoice = 'declined'; currentId = node.declineNextNodeId; continue; }
        simulatorMessage(node.message || node.title || 'Oferta', { html: true, ...simulatorMedia(node) });
        simulator.choices = [
          { label: node.acceptLabel || 'Adicionar', run: () => {
            simulator.context.lastChoice = 'accepted';
            simulator.context.offerItems.push({ id: node.id, offerKey: node.offerKey || '', title: node.title || 'Adicional', amount: Number(node.amount) || 0 });
            advanceSimulation(node.acceptNextNodeId);
          } },
          { label: node.declineLabel || 'Continuar', run: () => { simulator.context.lastChoice = 'declined'; advanceSimulation(node.declineNextNodeId); } },
        ];
        break;
      }
      if (node.type === 'condition') {
        const context = simulator.context;
        let actual = node.field === 'lastChoice' ? context.lastChoice || ''
          : node.field === 'hasPlan' ? context.planId || ''
            : node.field === 'hasOffer' ? (context.offerItems.some((item) => !node.value || item.id === node.value || item.offerKey === node.value || item.title === node.value) ? node.value || 'true' : '')
              : node.field === 'lastReply' ? context.lastReply || '' : '';
        const expected = String(node.value || '').toLowerCase();
        actual = String(actual).toLowerCase();
        const passed = node.operator === 'not_empty' ? Boolean(actual) : node.operator === 'contains' ? actual.includes(expected) : actual === expected;
        currentId = passed ? node.trueNextNodeId : node.falseNextNodeId;
        continue;
      }
      if (node.type === 'wait') {
        simulatorMessage(node.message || 'Envie uma resposta para continuar.', { html: true, ...simulatorMedia(node) });
        simulator.waitingNodeId = node.id;
        break;
      }
      if (node.type === 'tag') {
        simulator.context.lastTag = node.tag || 'novo';
        simulatorMessage(`Etiqueta registrada: ${simulator.context.lastTag}`, { role: 'system' });
        currentId = node.nextNodeId;
        continue;
      }
      if (node.type === 'payment') {
        const plan = state.funnel.plans.find((item) => item.id === simulator.context.planId && item.active);
        if (!plan) simulatorMessage('Prévia do checkout: nenhum plano ativo foi selecionado.', { role: 'system' });
        else {
          const extras = simulator.context.offerItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
          simulatorMessage(`PRÉVIA DO CHECKOUT\n${plan.title}: ${currency.format(Number(plan.amount) || 0)}\nAdicionais: ${currency.format(extras)}\nTotal ilustrativo: ${currency.format((Number(plan.amount) || 0) + extras)}\nNenhum Pix foi criado.`, { role: 'system' });
        }
        simulator.done = true;
        break;
      }
      if (node.type === 'end') {
        if (node.message) simulatorMessage(node.message, { html: true, ...simulatorMedia(node) });
        else simulatorMessage('Fim deste caminho.', { role: 'system' });
        simulator.done = true;
        break;
      }
      currentId = node.nextNodeId || '';
    }
    if (!currentId && !simulator.done && !simulator.waitingNodeId && !simulator.choices.length) {
      simulatorMessage('O caminho chegou ao fim.', { role: 'system' });
      simulator.done = true;
    }
    renderSimulator();
  }

  function restartSimulation() {
    if (!state.funnel?.flow?.startNodeId) return;
    state.simulator = { messages: [], choices: [], context: { offerItems: [] }, waitingNodeId: '', done: false, started: true };
    simulatorMessage('/start', { role: 'user' });
    advanceSimulation(state.funnel.flow.startNodeId);
  }

  async function loadFunnelById(id, { discardChanges = false, navigate = false } = {}) {
    if (!id) return false;
    if (state.dirty && !discardChanges && !window.confirm('Há alterações não salvas. Descartar e trocar de funil?')) return false;
    try {
      const result = await api(`/api/admin/funnel?id=${encodeURIComponent(id)}`);
      state.dirty = false;
      state.currentFunnelId = result.funnelId;
      state.funnel = result.funnel;
      state.funnel.flow ||= { startNodeId: 'start', nodes: [] };
      state.funnel.flow.nodes ||= [];
      state.selectedNodeId = state.funnel.flow.startNodeId;
      localStorage.setItem('black-hot-current-funnel', state.currentFunnelId);
      state.simulator = { messages: [], choices: [], context: { offerItems: [] }, waitingNodeId: '', done: false, started: false };
      $('#saveFeedback').textContent = '';
      renderOverview();
      renderSimulator();
      if (navigate) setPage('funnel');
      return true;
    } catch (error) { showToast(error.message); return false; }
  }

  function renderFlowModeChoices() {
    $$('[data-primary-flow-mode]').forEach((button) => {
      const selected = button.dataset.primaryFlowMode === state.pendingFlowView;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function openFunnelModeDialog(id) {
    const funnel = state.funnels.find((item) => item.id === id);
    if (!funnel) return;
    state.pendingFunnelId = id;
    state.pendingFlowView = state.flowModeByFunnel[id] || state.flowView;
    $('#flowModeFunnelName').textContent = funnel.name;
    renderFlowModeChoices();
    $('#flowModeDialog').showModal();
  }

  async function confirmFunnelMode() {
    const id = state.pendingFunnelId;
    const mode = state.pendingFlowView;
    if (!id || !['canvas', 'simple'].includes(mode)) return;
    const button = $('#confirmFlowModeDialog');
    button.disabled = true;
    try {
      let loaded = true;
      if (id === state.currentFunnelId) setPage('funnel');
      else loaded = await loadFunnelById(id, { navigate: true });
      if (!loaded) return;
      state.flowModeByFunnel[id] = mode;
      localStorage.setItem('black-hot-flow-modes', JSON.stringify(state.flowModeByFunnel));
      setFlowView(mode);
      $('#flowModeDialog').close();
      showToast(`Modo principal salvo: ${mode === 'canvas' ? 'Canvas' : 'Lista 2D'}.`);
    } catch (error) {
      showToast(error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function funnelAction(action, extra = {}) {
    const { keepCurrent = false, ...payload } = extra;
    if (state.dirty) {
      showToast('Salve as alterações deste funil antes de continuar.');
      return null;
    }
    const result = action === 'create' || action === 'duplicate'
      ? await api('/api/admin/funnels', { method: 'POST', body: JSON.stringify({ action, ...payload }) })
      : await api('/api/admin/funnels', { method: 'PATCH', body: JSON.stringify({ action, id: payload.id || state.currentFunnelId, ...payload }) });
    state.funnels = result.registry?.funnels || result.funnels || state.funnels;
    state.activeFunnelId = result.registry?.activeFunnelId ?? result.activeFunnelId ?? '';
    if (result.funnel?.id && !keepCurrent) {
      state.currentFunnelId = result.funnel.id;
      state.funnel = result.funnelConfig;
      state.funnel.flow ||= { startNodeId: 'start', nodes: [] };
      state.funnel.flow.nodes ||= [];
      state.selectedNodeId = state.funnel.flow.startNodeId;
      localStorage.setItem('black-hot-current-funnel', state.currentFunnelId);
      state.simulator = { messages: [], choices: [], context: { offerItems: [] }, waitingNodeId: '', done: false, started: false };
      $('#saveFeedback').textContent = '';
    }
    state.dirty = false;
    if (state.overview) {
      state.overview.funnels = state.funnels;
      state.overview.activeFunnelId = state.activeFunnelId;
    }
    renderOverview();
    return result;
  }

  function renderFlow({ preserveEditor = false } = {}) {
    if (!state.funnel?.flow) return;
    if (state.selectedEdge) {
      const source = getNode(state.selectedEdge.from);
      if (!source || !outputPorts(source).some((port) => port.id === state.selectedEdge.port && port.target === state.selectedEdge.to)) state.selectedEdge = null;
    }
    $('#nodeCount').textContent = `${flowNodes().length} ${flowNodes().length === 1 ? 'etapa' : 'etapas'}`;
    const layer = $('#flowLayer');
    updateCanvasDimensions();
    layer.style.transform = `scale(${state.zoom})`;
    $('#zoomLabel').textContent = `${Math.round(state.zoom * 100)}%`;
    $('#flowNodes').innerHTML = flowNodes().map((node) => {
      const meta = nodeMeta[node.type] || nodeMeta.message;
      const selected = state.selectedNodeId === node.id ? ' selected' : '';
      const disabled = node.type === 'offer' && !node.active ? ' disabled' : '';
      const locked = ['start', 'plans'].includes(node.type) ? ' locked' : '';
      const ports = outputPorts(node).map((port) => `<div class="port-row"><span>${escapeHtml(port.label || 'Saída')}</span><button class="port-dot ${port.tone}${state.pendingOutput?.nodeId === node.id && state.pendingOutput?.port === port.id ? ' pending' : ''}" type="button" title="Conectar saída: ${escapeHtml(port.label)}" data-output-node="${escapeHtml(node.id)}" data-output-port="${escapeHtml(port.id)}" aria-label="Saída ${escapeHtml(port.label)}"></button></div>`).join('');
      const lock = locked ? '<span class="node-lock" title="Etapa estrutural">◆</span>' : `<button class="node-delete" type="button" title="Excluir etapa" data-delete-node="${escapeHtml(node.id)}" aria-label="Excluir etapa">×</button>`;
      const badge = node.type === 'offer' ? `<span class="node-active ${node.active ? 'on' : ''}">${node.active ? 'ATIVA' : 'PAUSADA'}</span>` : '';
      return `<article class="flow-node-card ${meta.color}${selected}${disabled}" data-node-id="${escapeHtml(node.id)}" style="left:${Number(node.x) || 0}px;top:${Number(node.y) || 0}px">
        <button class="node-input" type="button" title="Entrada · clique após selecionar uma saída" data-input-node="${escapeHtml(node.id)}" aria-label="Entrada de ${escapeHtml(node.title)}"></button>
        <div class="node-head" data-drag-handle="${escapeHtml(node.id)}"><span class="node-icon">${meta.icon}</span><span class="node-heading"><span class="node-type-label">${meta.label}</span><strong>${escapeHtml(node.title || meta.title)}</strong></span>${badge}${lock}</div>
        <div class="node-content">${nodePreview(node)}</div>
        ${ports ? `<div class="node-ports">${ports}</div>` : ''}
      </article>`;
    }).join('');
    updateCanvasDimensions();
    renderSimpleFlow();
    syncFlowView();
    if (!preserveEditor) renderNodeEditor();
    attachNodeDragging();
    renderSimulator();
    requestAnimationFrame(renderEdges);
    if (state.currentPage === 'funnel' && state.currentFunnelId && flowNodes().length && state.lastAutoFitFunnelId !== state.currentFunnelId) {
      state.lastAutoFitFunnelId = state.currentFunnelId;
      requestAnimationFrame(fitCanvas);
    }
  }

  function simpleFlowOrder() {
    const nodes = flowNodes();
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const ordered = [];
    const seen = new Set();
    const start = byId.get(state.funnel?.flow?.startNodeId) || nodes[0];
    const queue = start ? [start] : [];
    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node.id)) continue;
      seen.add(node.id);
      ordered.push(node);
      for (const edge of outgoingEdges(node)) {
        const next = byId.get(edge.to);
        if (next && !seen.has(next.id)) queue.push(next);
      }
    }
    return ordered.concat(nodes.filter((node) => !seen.has(node.id)).sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0)));
  }

  function renderSimpleFlow() {
    const container = $('#flowSimple');
    if (!container) return;
    const ordered = simpleFlowOrder();
    const cards = ordered.map((node, index) => {
      const meta = nodeMeta[node.type] || nodeMeta.message;
      const selected = state.selectedNodeId === node.id ? ' selected' : '';
      const routes = outputPorts(node).map((port) => {
        const target = getNode(port.target);
        return target
          ? `<button class="flow-simple-route ${port.tone}" type="button" data-simple-target="${escapeHtml(target.id)}" title="Abrir etapa ${escapeHtml(target.title || 'sem título')}"><span>${escapeHtml(port.label || 'Próxima')}</span><b>→ ${escapeHtml(target.title || nodeMeta[target.type]?.title || 'Etapa')}</b></button>`
          : `<span class="flow-simple-route empty ${port.tone}"><span>${escapeHtml(port.label || 'Próxima')}</span><b>Sem conexão</b></span>`;
      }).join('');
      return `<article class="flow-simple-card${selected}">
        <button class="flow-simple-open" type="button" data-simple-node="${escapeHtml(node.id)}">
          <span class="flow-simple-number">${index + 1}</span><span class="node-icon ${meta.color}">${meta.icon}</span>
          <span class="flow-simple-title"><small>${meta.label}</small><strong>${escapeHtml(node.title || meta.title)}</strong></span>
          <span class="flow-simple-preview">${nodePreview(node)}</span><span class="flow-simple-edit">Editar etapa →</span>
        </button>
        ${routes ? `<div class="flow-simple-routes">${routes}</div>` : ''}
      </article>`;
    }).join('') || '<div class="empty-editor"><h3>Este funil ainda não tem etapas.</h3><p>Use os botões acima para adicionar a primeira etapa.</p></div>';
    container.innerHTML = `<div class="flow-simple-intro"><strong>Lista 2D · sequência simples</strong><span>As etapas aparecem em linha para leitura e edição. Para personalizar ou remover caminhos, use o Canvas.</span></div><div class="flow-simple-grid">${cards}</div>`;
  }

  function syncFlowView() {
    const simple = state.flowView === 'simple';
    if (simple) state.selectedEdge = null;
    $('#flowSpace').hidden = simple;
    $('#flowSimple').hidden = !simple;
    $('#canvasControls').hidden = simple;
    $('#flowViewport').classList.toggle('simple-mode', simple);
    $$('[data-flow-view]').forEach((button) => {
      const active = button.dataset.flowView === state.flowView;
      button.classList.toggle('selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (!state.pendingOutput) {
      $('#connectionHint').innerHTML = simple
        ? '<span class="help-mark">i</span> Visão 2D simples: clique numa etapa para editar e numa rota para abrir o destino. Volte ao Canvas Flow para arrastar ou conectar etapas.'
        : '<span class="help-mark">i</span> Arraste o fundo para mover o canvas · role para aproximar/afastar · arraste o cabeçalho do nó para reposicioná-lo · conecte saída e entrada.';
    }
  }

  function setFlowView(view) {
    if (!['canvas', 'simple'].includes(view)) return;
    state.flowView = view;
    localStorage.setItem('black-hot-flow-view', view);
    if (state.currentFunnelId) {
      state.flowModeByFunnel[state.currentFunnelId] = view;
      localStorage.setItem('black-hot-flow-modes', JSON.stringify(state.flowModeByFunnel));
    }
    syncFlowView();
    renderFunnelManager();
    if (view === 'canvas') {
      renderFlow({ preserveEditor: true });
      requestAnimationFrame(() => { fitCanvas(); renderEdges(); });
    }
  }

  function updateCanvasDimensions() {
    const space = $('#flowSpace');
    const layer = $('#flowLayer');
    if (!space || !layer) return;
    let width = CANVAS_WIDTH;
    let height = CANVAS_HEIGHT;
    for (const node of flowNodes()) {
      const x = Math.max(0, Number(node.x) || 0);
      const y = Math.max(0, Number(node.y) || 0);
      const card = $(`[data-node-id="${CSS.escape(String(node.id))}"]`);
      width = Math.max(width, x + Math.max(card?.offsetWidth || 300, 300) + 100);
      height = Math.max(height, y + Math.max(card?.offsetHeight || 240, 200) + 100);
    }
    state.canvasWidth = Math.min(MAX_CANVAS_SIZE, Math.ceil(width));
    state.canvasHeight = Math.min(MAX_CANVAS_SIZE, Math.ceil(height));
    space.style.width = `${state.canvasWidth * state.zoom}px`;
    space.style.height = `${state.canvasHeight * state.zoom}px`;
    layer.style.width = `${state.canvasWidth}px`;
    layer.style.height = `${state.canvasHeight}px`;
  }

  function renderEdges() {
    const svg = $('#flowEdges');
    const layer = $('#flowLayer');
    if (!svg || !layer) return;
    svg.setAttribute('viewBox', `0 0 ${state.canvasWidth} ${state.canvasHeight}`);
    svg.setAttribute('width', state.canvasWidth);
    svg.setAttribute('height', state.canvasHeight);
    const layerRect = layer.getBoundingClientRect();
    const edges = flowNodes().flatMap(outgoingEdges);
    svg.innerHTML = edges.map((edge) => {
      const from = $(`[data-output-node="${CSS.escape(edge.from)}"][data-output-port="${CSS.escape(edge.port)}"]`);
      const target = $(`[data-input-node="${CSS.escape(edge.to)}"]`);
      if (!from || !target) return '';
      const a = from.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      const x1 = (a.left + a.width / 2 - layerRect.left) / state.zoom;
      const y1 = (a.top + a.height / 2 - layerRect.top) / state.zoom;
      const x2 = (b.left + b.width / 2 - layerRect.left) / state.zoom;
      const y2 = (b.top + b.height / 2 - layerRect.top) / state.zoom;
      const bend = Math.max(55, Math.abs(x2 - x1) * 0.42);
      const selected = state.selectedEdge?.from === edge.from && state.selectedEdge?.port === edge.port && state.selectedEdge?.to === edge.to ? ' selected' : '';
      const sourceNode = getNode(edge.from);
      const portLabel = outputPorts(sourceNode).find((port) => port.id === edge.port)?.label || 'saída';
      const targetNode = getNode(edge.to);
      const path = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
      const attributes = `data-edge-from="${escapeHtml(edge.from)}" data-edge-port="${escapeHtml(edge.port)}" data-edge-to="${escapeHtml(edge.to)}"`;
      return `<path class="edge-hit" ${attributes} d="${path}" tabindex="0" role="button" aria-label="Caminho ${escapeHtml(portLabel)} para ${escapeHtml(targetNode?.title || 'etapa')}. Selecione e pressione Delete para remover."/><path class="edge-path ${edge.tone}${selected}" d="${path}" marker-end="url(#arrow-${edge.tone})" aria-hidden="true"/>`;
    }).join('');
    svg.insertAdjacentHTML('afterbegin', `<defs>
      <marker id="arrow-message" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#52aee7"/></marker>
      <marker id="arrow-accept" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#43c79a"/></marker>
      <marker id="arrow-decline" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#df747e"/></marker>
    </defs>`);
  }

  function mediaField(node) {
    const media = node.media || { type: 'none', fileId: '' };
    return `<div class="field media-editor">
      <label>Mídia da etapa</label>
      <div class="media-row"><select data-node-prop="media.type" aria-label="Tipo de mídia"><option value="none" ${media.type === 'none' ? 'selected' : ''}>Sem mídia</option><option value="image" ${media.type === 'image' ? 'selected' : ''}>Imagem</option><option value="video" ${media.type === 'video' ? 'selected' : ''}>Vídeo MP4</option><option value="gif" ${media.type === 'gif' ? 'selected' : ''}>GIF</option></select><button type="button" class="button subtle compact" data-action="upload-media">Enviar arquivo</button></div>
      <input type="text" data-node-prop="media.fileId" maxlength="255" value="${escapeHtml(media.fileId || '')}" placeholder="file_id do Telegram ou URL pública">
      <span class="hint">Para arquivos maiores que 2,8 MB, envie no chat privado conectado e cole o file_id.</span>
    </div>`;
  }

  function connectionHint(node, ports = outputPorts(node)) {
    const editable = state.flowView === 'canvas';
    const rows = ports.map((port) => {
      const target = getNode(port.target);
      const remove = editable && target ? `<button class="connection-remove" type="button" data-action="disconnect-edge" data-node-id="${escapeHtml(node.id)}" data-edge-port="${escapeHtml(port.id)}" title="Excluir caminho" aria-label="Excluir caminho ${escapeHtml(port.label || 'próximo')}">×</button>` : '';
      return `<div class="editor-connection-row"><span><strong>${escapeHtml(port.label || 'Saída')}</strong><span>${target ? `→ ${escapeHtml(target.title || nodeMeta[target.type]?.title || 'Etapa')}` : 'Sem conexão'}</span></span>${remove}</div>`;
    }).join('');
    const hint = editable ? 'Clique numa linha ou use × para remover um caminho. Salve para aplicar a alteração no bot.' : 'A Lista 2D é somente uma visão simples. Para personalizar caminhos, volte ao Canvas.';
    return `<div class="editor-connections"><strong>Conexões de saída</strong><div class="editor-connection-list">${rows || '<span>Esta etapa não tem saídas.</span>'}</div><small>${hint}</small></div>`;
  }

  function planEditorRows() {
    return state.funnel.plans.map((plan, index) => `<div class="plan-editor-row" data-plan-id="${escapeHtml(plan.id)}">
      <span class="plan-row-index">${index + 1}</span><input type="text" data-plan-prop="title" value="${escapeHtml(plan.title)}" maxlength="80" aria-label="Nome do plano">
      <label class="currency-input"><span>R$</span><input type="number" data-plan-prop="amount" value="${Number(plan.amount).toFixed(2)}" min="0.01" max="10000" step="0.01" aria-label="Preço do plano"></label>
      <label class="mini-toggle" title="Plano ativo"><input type="checkbox" data-plan-prop="active" ${plan.active ? 'checked' : ''}><span></span></label><button type="button" class="small-icon danger" data-action="delete-plan" data-plan-id="${escapeHtml(plan.id)}" aria-label="Excluir plano">×</button>
    </div>`).join('');
  }

  function renderNodeEditor() {
    const panel = $('#editorPanel');
    const node = getNode(state.selectedNodeId);
    if (!node) {
      panel.innerHTML = '<div class="empty-editor"><span>⌘</span><h3>Selecione uma etapa</h3><p>O editor da etapa aparecerá aqui.</p><small>Arraste um tipo do topo para criar uma nova etapa.</small></div>';
      return;
    }
    const meta = nodeMeta[node.type] || nodeMeta.message;
    const head = `<div class="editor-heading"><span class="node-icon ${meta.color}">${meta.icon}</span><div><span class="eyebrow">${meta.label}</span><h3>${escapeHtml(node.title || meta.title)}</h3><p>As alterações ficam no rascunho até você salvar o fluxo.</p></div></div>`;
    let fields = '';
    if (node.type === 'start') {
      fields = `<div class="locked-info"><span>↘</span><div><strong>Entrada do bot</strong><p>Esta etapa é fixa. A saída inicia o fluxo quando alguém abre o bot com /start.</p></div></div>${connectionHint(node)}`;
    } else if (node.type === 'plans') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div>
        <div class="field"><label>Mensagem junto aos planos</label><textarea data-node-prop="message" maxlength="3500">${escapeHtml(node.message || '')}</textarea><span class="hint">Esta mensagem aparece acima dos botões de plano.</span></div>${mediaField(node)}
        <div class="editor-subhead"><div><strong>Planos exibidos</strong><small>Os preços são somados ao checkout.</small></div><button class="button subtle compact" type="button" data-action="add-plan">+ Plano</button></div><div class="plan-editor-list">${planEditorRows()}</div>${connectionHint(node)}`;
    } else if (node.type === 'message') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div>
        <div class="field"><label>Mensagem</label><textarea data-node-prop="message" maxlength="3500">${escapeHtml(node.message || '')}</textarea><span class="hint">Telegram HTML básico · até 3.500 caracteres.</span></div>${mediaField(node)}
        <div class="editor-subhead"><div><strong>Botões</strong><small>Até 8 botões. Cada botão pode seguir uma saída diferente.</small></div><button class="button subtle compact" type="button" data-action="add-button">+ Botão</button></div>
        <div class="button-editor-list">${(node.buttons || []).map((button, index) => renderButtonEditor(button, index)).join('') || '<div class="empty-list">Nenhum botão. Use uma conexão padrão para seguir automaticamente.</div>'}</div>${connectionHint(node)}`;
    } else if (node.type === 'offer') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div>
        <div class="editor-grid"><div class="field"><label>Preço adicional (R$)</label><input data-node-prop="amount" type="number" min="0.01" max="10000" step="0.01" value="${Number(node.amount || 0).toFixed(2)}"></div><label class="toggle-field inline-toggle"><span><strong>Oferta ativa</strong><small>Desligada, segue pela saída “Recusou”.</small></span><input data-node-prop="active" type="checkbox" ${node.active ? 'checked' : ''}></label></div>
        <div class="field"><label>Mensagem da oferta</label><textarea data-node-prop="message" maxlength="3500">${escapeHtml(node.message || '')}</textarea></div>${mediaField(node)}
        <div class="editor-grid"><div class="field"><label>Botão de aceite</label><input data-node-prop="acceptLabel" maxlength="55" value="${escapeHtml(node.acceptLabel || '')}"></div><div class="field"><label>Botão de recusa</label><input data-node-prop="declineLabel" maxlength="55" value="${escapeHtml(node.declineLabel || '')}"></div></div>
        <div class="price-note">O valor adicional é somado ao Pix e aparece no total antes do pagamento.</div>${connectionHint(node)}`;
    } else if (node.type === 'condition') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div>
        <div class="field"><label>Verificar</label><select data-node-prop="field"><option value="lastChoice" ${node.field === 'lastChoice' ? 'selected' : ''}>Última escolha</option><option value="hasPlan" ${node.field === 'hasPlan' ? 'selected' : ''}>Plano selecionado</option><option value="hasOffer" ${node.field === 'hasOffer' ? 'selected' : ''}>Adicional aceito</option><option value="lastReply" ${node.field === 'lastReply' ? 'selected' : ''}>Texto da resposta</option></select></div>
        <div class="editor-grid"><div class="field"><label>Condição</label><select data-node-prop="operator"><option value="equals" ${node.operator === 'equals' ? 'selected' : ''}>É igual a</option><option value="contains" ${node.operator === 'contains' ? 'selected' : ''}>Contém</option><option value="not_empty" ${node.operator === 'not_empty' ? 'selected' : ''}>Não está vazio</option></select></div><div class="field"><label>Valor comparado</label><input data-node-prop="value" value="${escapeHtml(node.value || '')}" maxlength="80" ${node.operator === 'not_empty' ? 'disabled' : ''}></div></div>${connectionHint(node)}`;
    } else if (node.type === 'wait') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div><div class="field"><label>Mensagem antes de aguardar</label><textarea data-node-prop="message" maxlength="3500">${escapeHtml(node.message || '')}</textarea></div>${mediaField(node)}<div class="wait-note">O fluxo continua quando a pessoa enviar uma nova mensagem. O bot não agenda um envio futuro automático.</div>${connectionHint(node)}`;
    } else if (node.type === 'tag') {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div><div class="field"><label>Etiqueta a registrar</label><input data-node-prop="tag" value="${escapeHtml(node.tag || '')}" maxlength="32" placeholder="ex.: aceitou_upsell"></div><div class="tag-note">A etiqueta é guardada no Redis para este usuário do Telegram.</div>${connectionHint(node)}`;
    } else if (node.type === 'payment') {
      fields = `<div class="locked-info payment-info"><span>R$</span><div><strong>Checkout SyncPay</strong><p>Gera um Pix com o plano selecionado e os adicionais aceitos no caminho até aqui. A cobrança mostra descrição e total antes da confirmação.</p></div></div><div class="price-note">Se adicionar mais de um nó Pix, cada saída pode cobrar no ponto correspondente do fluxo.</div>`;
    } else {
      fields = `<div class="field"><label>Nome da etapa</label><input data-node-prop="title" value="${escapeHtml(node.title)}" maxlength="80"></div><div class="field"><label>Mensagem final (opcional)</label><textarea data-node-prop="message" maxlength="3500">${escapeHtml(node.message || '')}</textarea></div>${mediaField(node)}<div class="end-note">Encerra a conversa automatizada deste caminho.</div>`;
    }
    panel.innerHTML = `${head}<div class="editor-fields" data-editor-node="${escapeHtml(node.id)}">${fields}</div>`;
  }

  function renderButtonEditor(button, index) {
    const plans = state.funnel.plans.map((plan) => `<option value="${escapeHtml(plan.id)}" ${button.planId === plan.id ? 'selected' : ''}>${escapeHtml(plan.title)}</option>`).join('');
    return `<div class="button-editor-row" data-button-index="${index}">
      <div class="button-editor-top"><span>Botão ${index + 1}</span><button type="button" class="small-icon danger" data-action="delete-button" data-button-index="${index}" aria-label="Excluir botão">×</button></div>
      <div class="field"><label>Texto do botão</label><input data-button-prop="label" data-button-index="${index}" value="${escapeHtml(button.label)}" maxlength="55"></div>
      <div class="field"><label>Ação ao clicar</label><select data-button-prop="action" data-button-index="${index}"><option value="continue" ${button.action === 'continue' ? 'selected' : ''}>Continuar para a próxima etapa</option><option value="select_plan" ${button.action === 'select_plan' ? 'selected' : ''}>Selecionar plano</option><option value="add_offer" ${button.action === 'add_offer' ? 'selected' : ''}>Adicionar item ao pedido</option><option value="accept" ${button.action === 'accept' ? 'selected' : ''}>Registrar aceite</option><option value="decline" ${button.action === 'decline' ? 'selected' : ''}>Registrar recusa</option></select></div>
      ${button.action === 'select_plan' ? `<div class="field"><label>Plano</label><select data-button-prop="planId" data-button-index="${index}">${plans}</select></div>` : ''}
      ${button.action === 'add_offer' ? `<div class="editor-grid"><div class="field"><label>Item do pedido</label><input data-button-prop="itemTitle" data-button-index="${index}" value="${escapeHtml(button.itemTitle || '')}" maxlength="80"></div><div class="field"><label>Adicional (R$)</label><input data-button-prop="amount" data-button-index="${index}" type="number" min="0" max="10000" step="0.01" value="${Number(button.amount || 0).toFixed(2)}"></div></div>` : ''}
      <div class="button-route"><span class="route-dot">↗</span><span>Saída: ${escapeHtml(button.nextNodeId || 'sem conexão')}</span><small>Conecte pela bolinha do nó no canvas.</small></div>
    </div>`;
  }

  function setNestedValue(object, path, value) {
    const keys = path.split('.');
    let current = object;
    for (const key of keys.slice(0, -1)) current = current[key] ||= {};
    current[keys.at(-1)] = value;
  }

  function markDirty(message = 'Alterações não salvas') {
    state.dirty = true;
    $('#saveFeedback').textContent = message;
    $('#saveFunnelButton').disabled = !state.overview?.persistentStorage;
    renderFunnelManager();
  }

  function connectOutput(nodeId, port, targetId) {
    const node = getNode(nodeId);
    if (!node || !targetId || nodeId === targetId) return;
    if (port.startsWith('button:')) {
      const button = node.buttons?.find((item) => item.id === port.slice(7));
      if (button) button.nextNodeId = targetId;
    } else if (port === 'accept') node.acceptNextNodeId = targetId;
    else if (port === 'decline') node.declineNextNodeId = targetId;
    else if (port === 'true') node.trueNextNodeId = targetId;
    else if (port === 'false') node.falseNextNodeId = targetId;
    else node.nextNodeId = targetId;
    state.pendingOutput = null;
    state.selectedEdge = null;
    $('#connectionHint').classList.remove('connecting');
    $('#connectionHint').innerHTML = '<span class="help-mark">i</span> Conexão criada. Salve o fluxo para aplicar no bot.';
    markDirty();
    renderFlow();
  }

  function handleCanvasClick(event) {
    const output = event.target.closest('[data-output-node]');
    if (output) {
      event.preventDefault();
      event.stopPropagation();
      state.pendingOutput = { nodeId: output.dataset.outputNode, port: output.dataset.outputPort };
      $('#connectionHint').classList.add('connecting');
      $('#connectionHint').innerHTML = `<span class="help-mark">↗</span> Selecione agora a entrada do nó de destino para “${escapeHtml(output.parentElement.querySelector('span')?.textContent || 'saída')}”.`;
      renderFlow();
      return;
    }
    const input = event.target.closest('[data-input-node]');
    if (input) {
      event.preventDefault();
      event.stopPropagation();
      if (!state.pendingOutput) {
        $('#connectionHint').innerHTML = '<span class="help-mark">i</span> Primeiro selecione uma saída colorida à direita de um nó.';
        return;
      }
      connectOutput(state.pendingOutput.nodeId, state.pendingOutput.port, input.dataset.inputNode);
      return;
    }
    const remove = event.target.closest('[data-delete-node]');
    if (remove) {
      event.stopPropagation();
      deleteNode(remove.dataset.deleteNode);
      return;
    }
    const card = event.target.closest('[data-node-id]');
    if (card) {
      state.selectedNodeId = card.dataset.nodeId;
      setInspectorTab('editor');
      renderFlow();
    }
  }

  function handleEdgeClick(event) {
    const edge = event.target.closest('[data-edge-from][data-edge-port][data-edge-to]');
    if (!edge) return;
    event.preventDefault();
    event.stopPropagation();
    state.selectedEdge = { from: edge.dataset.edgeFrom, port: edge.dataset.edgePort, to: edge.dataset.edgeTo };
    state.selectedNodeId = edge.dataset.edgeFrom;
    setInspectorTab('editor');
    renderFlow();
  }

  function disconnectOutput(nodeId, port) {
    const node = getNode(nodeId);
    if (!node || !port) return;
    let connected = false;
    if (port.startsWith('button:')) {
      const button = node.buttons?.find((item) => item.id === port.slice(7));
      if (button?.nextNodeId) { button.nextNodeId = ''; connected = true; }
    } else {
      const properties = { accept: 'acceptNextNodeId', decline: 'declineNextNodeId', true: 'trueNextNodeId', false: 'falseNextNodeId', next: 'nextNodeId' };
      const property = properties[port];
      if (property && node[property]) { node[property] = ''; connected = true; }
    }
    if (!connected) return;
    state.pendingOutput = null;
    state.selectedEdge = null;
    state.selectedNodeId = node.id;
    $('#connectionHint').classList.remove('connecting');
    markDirty('Caminho removido. Salve para aplicar.');
    renderFlow();
    showToast('Caminho removido do rascunho.');
  }

  function handleDeleteSelectedEdge(event) {
    if (!state.selectedEdge || state.currentPage !== 'funnel' || state.flowView !== 'canvas' || !['Delete', 'Backspace'].includes(event.key)) return;
    if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    disconnectOutput(state.selectedEdge.from, state.selectedEdge.port);
  }

  function deleteNode(id) {
    const node = getNode(id);
    if (!node || ['start', 'plans'].includes(node.type)) return;
    state.funnel.flow.nodes = flowNodes().filter((item) => item.id !== id);
    for (const item of flowNodes()) {
      if (item.nextNodeId === id) item.nextNodeId = '';
      if (item.acceptNextNodeId === id) item.acceptNextNodeId = '';
      if (item.declineNextNodeId === id) item.declineNextNodeId = '';
      if (item.trueNextNodeId === id) item.trueNextNodeId = '';
      if (item.falseNextNodeId === id) item.falseNextNodeId = '';
      for (const button of item.buttons || []) if (button.nextNodeId === id) button.nextNodeId = '';
    }
    state.selectedNodeId = '';
    state.selectedEdge = null;
    markDirty('Etapa removida. Salve para aplicar.');
    renderFlow();
  }

  function newNode(type) {
    const id = `${type}_${Math.random().toString(36).slice(2, 8)}`;
    const viewport = $('#flowViewport');
    const x = state.flowView === 'simple' ? 100
      : Math.max(0, Math.round((viewport.scrollLeft + viewport.clientWidth / 2) / state.zoom - 150));
    const y = state.flowView === 'simple' ? Math.max(100, ...flowNodes().map((node) => (Number(node.y) || 0) + 320))
      : Math.max(0, Math.round((viewport.scrollTop + viewport.clientHeight / 2) / state.zoom - 100));
    const base = { id, type, title: nodeMeta[type]?.title || 'Etapa', x, y };
    if (type === 'message') Object.assign(base, { message: '', media: { type: 'none', fileId: '' }, buttons: [], nextNodeId: '' });
    if (type === 'plans') Object.assign(base, { message: '', media: { type: 'none', fileId: '' }, nextNodeId: '' });
    if (type === 'offer') Object.assign(base, { message: '', amount: 1.99, active: true, media: { type: 'none', fileId: '' }, acceptLabel: 'Adicionar', declineLabel: 'Continuar', acceptNextNodeId: '', declineNextNodeId: '' });
    if (type === 'condition') Object.assign(base, { field: 'lastChoice', operator: 'equals', value: 'accepted', trueNextNodeId: '', falseNextNodeId: '' });
    if (type === 'wait') Object.assign(base, { message: '', media: { type: 'none', fileId: '' }, nextNodeId: '' });
    if (type === 'tag') Object.assign(base, { tag: 'novo', nextNodeId: '' });
    if (type === 'payment') Object.assign(base, {});
    if (type === 'end') Object.assign(base, { message: '', media: { type: 'none', fileId: '' }, nextNodeId: '' });
    state.funnel.flow.nodes.push(base);
    state.selectedNodeId = id;
    setInspectorTab('editor');
    markDirty('Etapa adicionada. Arraste para posicionar e salve.');
    renderFlow();
  }

  function attachNodeDragging() {
    $$('.node-head[data-drag-handle]').forEach((handle) => {
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.target.closest('button')) return;
        const node = getNode(handle.dataset.dragHandle);
        const card = handle.closest('[data-node-id]');
        if (!node || !card) return;
        const startX = event.clientX;
        const startY = event.clientY;
        const originX = Number(node.x) || 0;
        const originY = Number(node.y) || 0;
        handle.setPointerCapture(event.pointerId);
        let moved = false;
        const onMove = (moveEvent) => {
          const dx = (moveEvent.clientX - startX) / state.zoom;
          const dy = (moveEvent.clientY - startY) / state.zoom;
          if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
          if (!moved) return;
          node.x = Math.max(0, Math.min(MAX_CANVAS_SIZE - 400, Math.round(originX + dx)));
          node.y = Math.max(0, Math.min(MAX_CANVAS_SIZE - 400, Math.round(originY + dy)));
          card.style.left = `${node.x}px`;
          card.style.top = `${node.y}px`;
          updateCanvasDimensions();
          renderEdges();
        };
        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          if (moved) markDirty('Posição alterada. Salve para aplicar.');
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });
    });
  }

  function handleEditorChange(event) {
    const target = event.target;
    const node = getNode(state.selectedNodeId);
    if (!node) return;
    if (target.dataset.nodeProp) {
      const raw = target.type === 'checkbox' ? target.checked : target.value;
      const value = target.type === 'number' ? Number(raw) : raw;
      setNestedValue(node, target.dataset.nodeProp, value);
    } else if (target.dataset.buttonProp !== undefined) {
      const button = node.buttons?.[Number(target.dataset.buttonIndex)];
      if (!button) return;
      const raw = target.type === 'number' ? Number(target.value) : target.value;
      button[target.dataset.buttonProp] = raw;
      if (target.dataset.buttonProp === 'action') {
        if (raw === 'select_plan' && !button.planId) button.planId = state.funnel.plans.find((plan) => plan.active)?.id || '';
        renderNodeEditor();
      }
    } else if (target.dataset.planProp) {
      const plan = state.funnel.plans.find((item) => item.id === target.closest('[data-plan-id]')?.dataset.planId);
      if (!plan) return;
      plan[target.dataset.planProp] = target.type === 'checkbox' ? target.checked : target.dataset.planProp === 'amount' ? Number(target.value) : target.value;
    } else return;
    markDirty();
    renderFlow();
  }

  function handleEditorInput(event) {
    const target = event.target;
    if (target.type === 'checkbox' || target.tagName === 'SELECT') return;
    const node = getNode(state.selectedNodeId);
    if (!node) return;
    if (target.dataset.nodeProp) {
      const raw = target.value;
      setNestedValue(node, target.dataset.nodeProp, target.type === 'number' ? Number(raw) : raw);
    } else if (target.dataset.buttonProp !== undefined) {
      const button = node.buttons?.[Number(target.dataset.buttonIndex)];
      if (!button) return;
      button[target.dataset.buttonProp] = target.type === 'number' ? Number(target.value) : target.value;
    } else if (target.dataset.planProp) {
      const plan = state.funnel.plans.find((item) => item.id === target.closest('[data-plan-id]')?.dataset.planId);
      if (!plan) return;
      plan[target.dataset.planProp] = target.dataset.planProp === 'amount' ? Number(target.value) : target.value;
    } else return;
    markDirty();
    renderFlow({ preserveEditor: true });
  }

  function handleEditorClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'disconnect-edge') {
      disconnectOutput(button.dataset.nodeId, button.dataset.edgePort);
      return;
    }
    const node = getNode(state.selectedNodeId);
    if (action === 'add-button' && node?.type === 'message') {
      if (node.buttons.length >= 8) return showToast('Cada mensagem aceita até 8 botões.');
      node.buttons.push({ id: `b_${Math.random().toString(36).slice(2, 8)}`, label: 'Continuar', action: 'continue', planId: '', itemTitle: 'Adicional', amount: 0, nextNodeId: '' });
    } else if (action === 'delete-button' && node?.type === 'message') {
      node.buttons.splice(Number(button.dataset.buttonIndex), 1);
    } else if (action === 'add-plan') {
      if (state.funnel.plans.length >= 10) return showToast('O limite é de 10 planos.');
      const id = `plan_extra_${Math.random().toString(36).slice(2, 7)}`;
      state.funnel.plans.push({ id, title: `Plano ${state.funnel.plans.length + 1}`, amount: 1.99, active: true });
    } else if (action === 'delete-plan') {
      if (state.funnel.plans.length <= 1) return showToast('Mantenha pelo menos um plano.');
      const planId = button.dataset.planId;
      state.funnel.plans = state.funnel.plans.filter((plan) => plan.id !== planId);
      for (const item of flowNodes()) for (const flowButton of item.buttons || []) if (flowButton.planId === planId) flowButton.planId = '';
    } else if (action === 'upload-media') {
      state.mediaUploadTarget = node?.id || '';
      $('#mediaFileInput').value = '';
      $('#mediaFileInput').click();
      return;
    } else return;
    markDirty();
    renderFlow();
  }

  async function uploadMedia(file) {
    const node = getNode(state.mediaUploadTarget || state.selectedNodeId);
    if (!node) return;
    if (file.size > 2_800_000) return showToast('O limite do envio pelo painel é 2,8 MB.');
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4'].includes(file.type)) {
      return showToast('Formato aceito: JPG, PNG, WEBP, GIF ou MP4.');
    }
    const connection = await refreshTelegramConnection();
    if (connection !== true) {
      return showToast(connection === false
        ? 'O bot pode estar ativo, mas falta vincular seu chat ao painel: abra Mídia → Conectar Telegram e envie /start.'
        : 'Não consegui confirmar o vínculo de mídia agora. Atualize o painel e tente de novo.');
    }
    const uploadButton = $('[data-action="upload-media"]', $('#editorPanel'));
    if (uploadButton) { uploadButton.disabled = true; uploadButton.textContent = 'Enviando…'; }
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Não consegui ler esse arquivo.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(file);
      });
      const result = await api('/api/admin/media', { method: 'POST', body: JSON.stringify({ fileName: file.name, mimeType: file.type, base64 }) });
      node.media ||= { type: 'none', fileId: '' };
      node.media.type = result.mediaType;
      node.media.fileId = result.fileId;
      markDirty(`${file.name} enviado ao Telegram. Salve o fluxo para usar essa mídia.`);
      showToast('Mídia enviada ao Telegram');
      renderFlow();
    } catch (error) {
      showToast(error.message);
      if (uploadButton) { uploadButton.disabled = false; uploadButton.textContent = 'Enviar arquivo'; }
    }
  }

  function renderTelegramConnection(connected) {
    const status = $('#telegramMediaStatus');
    status.dataset.connected = String(Boolean(connected));
    status.textContent = connected ? 'Chat do painel vinculado · você pode enviar mídia por aqui.' : 'Vincule seu chat privado ao painel para enviar mídia.';
    $('#connectTelegramButton').hidden = Boolean(connected);
    $('#disconnectTelegramButton').hidden = !connected;
    if (connected) {
      $('#openTelegramLink').hidden = true;
      $('#openTelegramLink').removeAttribute('href');
    }
  }

  async function refreshTelegramConnection() {
    try {
      const result = await api('/api/admin/telegram-link');
      renderTelegramConnection(result.connected);
      return result.connected;
    } catch (error) {
      $('#telegramMediaStatus').dataset.connected = 'false';
      $('#telegramMediaStatus').textContent = error.message;
      return null;
    }
  }

  async function connectTelegram() {
    const button = $('#connectTelegramButton');
    button.disabled = true;
    button.textContent = 'Gerando link…';
    try {
      const result = await api('/api/admin/telegram-link', { method: 'POST', body: '{}' });
      if (result.connected) {
        renderTelegramConnection(true);
        showToast('Chat do painel já está vinculado.');
        return;
      }
      const link = $('#openTelegramLink');
      link.href = result.link;
      link.hidden = false;
      $('#telegramMediaStatus').textContent = 'Abra o link e envie /start ao bot para confirmar o vínculo.';
      showToast('Link de conexão criado');
      let attempts = 0;
      const poll = async () => {
        if (attempts++ > 36) return;
        if (await refreshTelegramConnection()) return;
        setTimeout(poll, 5000);
      };
      setTimeout(poll, 5000);
    } catch (error) {
      showToast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Vincular chat';
    }
  }

  async function disconnectTelegram() {
    const button = $('#disconnectTelegramButton');
    button.disabled = true;
    try {
      await api('/api/admin/telegram-link', { method: 'DELETE' });
      renderTelegramConnection(false);
      showToast('Telegram desconectado');
    } catch (error) { showToast(error.message); }
    finally { button.disabled = false; }
  }

  async function loadData() {
    if (!hasAdminSession()) return showLogin();
    if (state.dirty) {
      showToast('Salve o rascunho do fluxo antes de atualizar os dados.');
      return;
    }
    $('#dataState').textContent = 'Atualizando';
    try {
      const data = await api(`/api/admin/overview?days=${state.days}`);
      state.overview = data;
      state.funnels = Array.isArray(data.funnels) ? data.funnels : [];
      state.activeFunnelId = data.activeFunnelId || '';
      const rememberedId = localStorage.getItem('black-hot-current-funnel') || '';
      const funnelId = state.funnels.some((item) => item.id === rememberedId)
        ? rememberedId
        : data.funnelId || state.activeFunnelId || state.funnels[0]?.id || '';
      const selected = funnelId && funnelId !== data.funnelId
        ? await api(`/api/admin/funnel?id=${encodeURIComponent(funnelId)}`)
        : { funnel: data.funnel, funnelId };
      state.currentFunnelId = selected.funnelId || funnelId;
      state.funnel = selected.funnel;
      const savedMode = state.flowModeByFunnel[state.currentFunnelId];
      if (['canvas', 'simple'].includes(savedMode)) {
        state.flowView = savedMode;
        localStorage.setItem('black-hot-flow-view', savedMode);
      }
      if (state.currentFunnelId) localStorage.setItem('black-hot-current-funnel', state.currentFunnelId);
      state.profiles = Array.isArray(data.profiles) ? data.profiles : [];
      if (state.funnel) {
        state.funnel.flow ||= { startNodeId: 'start', nodes: [] };
        state.funnel.flow.nodes ||= [];
      }
      renderProfiles();
      if (!state.selectedNodeId || !getNode(state.selectedNodeId)) state.selectedNodeId = state.funnel?.flow?.startNodeId || '';
      showApp();
      setPage(state.currentPage, false);
      setInspectorTab(state.inspectorTab);
      renderOverview();
      speakIfSummaryChanged();
      void refreshWeather();
      await refreshTelegramConnection();
      void refreshAdminNotifications();
    } catch (error) {
      if (error.auth) {
        state.token = '';
        state.authenticated = false;
        sessionStorage.removeItem(TOKEN_KEY);
        return showLogin('Código incorreto. Confira o token do painel e tente de novo.');
      }
      $('#dataState').textContent = 'Sem conexão';
      showToast(error.message);
      if (!state.overview) showLogin(error.message);
    }
  }

  async function saveFunnel() {
    if (!state.funnel) return;
    for (const node of flowNodes()) {
      if (node.type === 'offer' && node.offerKey && state.funnel.offers[node.offerKey]) {
        Object.assign(state.funnel.offers[node.offerKey], {
          title: node.title, message: node.message, amount: Number(node.amount), active: Boolean(node.active),
          acceptLabel: node.acceptLabel, declineLabel: node.declineLabel,
        });
      }
    }
    const button = $('#saveFunnelButton');
    button.disabled = true;
    button.textContent = 'Salvando…';
    try {
      const result = await api('/api/admin/funnel', { method: 'PUT', body: JSON.stringify({ funnel: state.funnel, funnelId: state.currentFunnelId }) });
      state.funnel = result.funnel;
      state.funnels = result.registry?.funnels || state.funnels;
      state.activeFunnelId = result.registry?.activeFunnelId || '';
      state.overview.funnel = result.funnel;
      state.overview.funnels = state.funnels;
      state.overview.activeFunnelId = state.activeFunnelId;
      state.dirty = false;
      $('#saveFeedback').textContent = state.currentFunnelId === state.activeFunnelId
        ? 'Funil ativo salvo. Novas entradas já usam esta versão.'
        : 'Rascunho salvo. O bot continua usando o funil ativo.';
      renderOverview();
      showToast(state.currentFunnelId === state.activeFunnelId ? 'Funil ativo atualizado' : 'Rascunho salvo');
    } catch (error) {
      showToast(error.message);
      $('#saveFeedback').textContent = `Não foi possível salvar: ${error.message}`;
    } finally {
      renderFunnelManager();
      button.disabled = !state.overview?.persistentStorage || !state.dirty;
    }
  }

  async function saveAdSpend() {
    const button = $('#saveSpendButton');
    const amount = Number($('#adSpendInput').value);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
      showToast('Informe um gasto entre R$ 0,00 e R$ 1.000.000,00.');
      return;
    }
    button.disabled = true;
    button.textContent = 'Salvando…';
    try {
      await api('/api/admin/spend', { method: 'PUT', body: JSON.stringify({ amount }) });
      showToast('Investimento de hoje salvo');
      await loadData();
    } catch (error) {
      showToast(error.message);
    } finally {
      button.textContent = 'Salvar';
      button.disabled = !state.overview?.persistentStorage;
    }
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('visible'), 3000);
  }

  function setZoom(value) {
    zoomCanvas(value);
  }

  function zoomCanvas(value, anchor = null) {
    const viewport = $('#flowViewport');
    const rect = viewport.getBoundingClientRect();
    const anchorX = Math.max(0, Math.min(viewport.clientWidth, anchor ? anchor.x - rect.left : viewport.clientWidth / 2));
    const anchorY = Math.max(0, Math.min(viewport.clientHeight, anchor ? anchor.y - rect.top : viewport.clientHeight / 2));
    const worldX = (viewport.scrollLeft + anchorX) / state.zoom;
    const worldY = (viewport.scrollTop + anchorY) / state.zoom;
    state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
    renderFlow({ preserveEditor: true });
    requestAnimationFrame(() => viewport.scrollTo({
      left: Math.max(0, worldX * state.zoom - anchorX),
      top: Math.max(0, worldY * state.zoom - anchorY),
      behavior: 'auto',
    }));
  }

  function fitCanvas() {
    const viewport = $('#flowViewport');
    const nodes = flowNodes();
    if (!nodes.length) return;
    const bounds = nodes.reduce((result, node) => {
      const card = $(`[data-node-id="${CSS.escape(String(node.id))}"]`);
      const x = Math.max(0, Number(node.x) || 0);
      const y = Math.max(0, Number(node.y) || 0);
      result.minX = Math.min(result.minX, x);
      result.minY = Math.min(result.minY, y);
      result.maxX = Math.max(result.maxX, x + (card?.offsetWidth || 300));
      result.maxY = Math.max(result.maxY, y + (card?.offsetHeight || 240));
      return result;
    }, { minX: Infinity, minY: Infinity, maxX: 0, maxY: 0 });
    const width = Math.max(1, bounds.maxX - bounds.minX);
    const height = Math.max(1, bounds.maxY - bounds.minY);
    const margin = 48;
    state.zoom = Math.max(MIN_ZOOM, Math.min(1.5,
      (viewport.clientWidth - margin * 2) / width,
      (viewport.clientHeight - margin * 2) / height));
    renderFlow({ preserveEditor: true });
    requestAnimationFrame(() => viewport.scrollTo({
      left: Math.max(0, (bounds.minX + width / 2) * state.zoom - viewport.clientWidth / 2),
      top: Math.max(0, (bounds.minY + height / 2) * state.zoom - viewport.clientHeight / 2),
      behavior: 'smooth',
    }));
  }

  function attachCanvasNavigation() {
    const viewport = $('#flowViewport');
    let zoomFrame = 0;
    let pendingZoomFactor = 1;
    let pendingZoomAnchor = null;

    viewport.addEventListener('wheel', (event) => {
      if (state.flowView !== 'canvas') return;
      event.preventDefault();
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * viewport.clientHeight
          : event.deltaY;
      pendingZoomFactor *= Math.exp(-delta * 0.0015);
      pendingZoomAnchor = { x: event.clientX, y: event.clientY };
      if (zoomFrame) return;
      zoomFrame = requestAnimationFrame(() => {
        zoomFrame = 0;
        const factor = pendingZoomFactor;
        pendingZoomFactor = 1;
        zoomCanvas(state.zoom * factor, pendingZoomAnchor);
      });
    }, { passive: false });

    viewport.addEventListener('pointerdown', (event) => {
      if (state.flowView !== 'canvas') return;
      if (event.pointerType !== 'mouse' || ![0, 1].includes(event.button)) return;
      if (event.target.closest('.flow-node-card,button,input,textarea,select,a,[contenteditable="true"]')) return;
      const rect = viewport.getBoundingClientRect();
      if (event.clientX >= rect.left + viewport.clientWidth || event.clientY >= rect.top + viewport.clientHeight) return;
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const startLeft = viewport.scrollLeft;
      const startTop = viewport.scrollTop;
      viewport.classList.add('is-panning');
      viewport.setPointerCapture(event.pointerId);
      const onMove = (moveEvent) => {
        viewport.scrollLeft = startLeft - (moveEvent.clientX - startX);
        viewport.scrollTop = startTop - (moveEvent.clientY - startY);
      };
      const onEnd = () => {
        viewport.classList.remove('is-panning');
        viewport.removeEventListener('pointermove', onMove);
        viewport.removeEventListener('pointerup', onEnd);
        viewport.removeEventListener('pointercancel', onEnd);
        if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
      };
      viewport.addEventListener('pointermove', onMove);
      viewport.addEventListener('pointerup', onEnd);
      viewport.addEventListener('pointercancel', onEnd);
    });
  }

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    state.token = $('#accessToken').value.trim();
    try {
      if (localHost) {
        await api('/api/admin/overview?days=30');
        sessionStorage.setItem(TOKEN_KEY, state.token);
      } else {
        await api('/api/admin/notifications', { method: 'POST', body: JSON.stringify({ action: 'session_login', token: state.token }) });
        sessionStorage.removeItem(TOKEN_KEY);
        state.token = '';
      }
      state.authenticated = true;
      $('#loginError').textContent = '';
      $('#accessToken').value = '';
      await loadData();
    } catch (error) {
      state.token = '';
      state.authenticated = false;
      $('#loginError').textContent = error.message;
    }
  });
  $('#logoutButton').addEventListener('click', () => {
    void api('/api/admin/notifications', { method: 'DELETE' }).catch(() => {});
    state.token = '';
    state.authenticated = false;
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
  });
  $('#enableNotificationsButton').addEventListener('click', enableAdminNotifications);
  $('#disableNotificationsButton').addEventListener('click', disableAdminNotifications);
  $('#testNotificationsButton').addEventListener('click', sendNotificationTest);
  $('#previewSaleSoundButton').addEventListener('click', async () => {
    const audio = $('#saleNotificationSound');
    try {
      audio.currentTime = 0;
      await audio.play();
      notificationStatus('Som de venda liberado neste aparelho.');
    } catch {
      notificationStatus('Não consegui reproduzir o áudio neste navegador. Confira o volume e tente novamente.', true);
    }
  });
  $('#saveFunnelButton').addEventListener('click', saveFunnel);
  $('#saveSpendButton').addEventListener('click', saveAdSpend);
  $('#refreshButton').addEventListener('click', loadData);
  $('#refreshButtonSecondary').addEventListener('click', loadData);
  $('#flowNodes').addEventListener('click', handleCanvasClick);
  $('#flowEdges').addEventListener('click', handleEdgeClick);
  $('#flowEdges').addEventListener('keydown', (event) => {
    if (['Enter', ' '].includes(event.key)) handleEdgeClick(event);
  });
  document.addEventListener('keydown', handleDeleteSelectedEdge);
  $('#funnelList').addEventListener('click', async (event) => {
    const selectButton = event.target.closest('[data-select-funnel]');
    if (selectButton) {
      openFunnelModeDialog(selectButton.dataset.selectFunnel);
      return;
    }
    const actionButton = event.target.closest('[data-funnel-action]');
    if (!actionButton) return;
    try {
      const result = await funnelAction(actionButton.dataset.funnelAction, { id: actionButton.dataset.funnelId, keepCurrent: true });
      if (result) showToast(actionButton.dataset.funnelAction === 'activate' ? 'Funil ativado no bot.' : 'Funil pausado no bot.');
    } catch (error) { showToast(error.message); }
  });
  $('#newFunnelButton').addEventListener('click', async () => {
    try {
      const result = await funnelAction('create');
      if (!result) return;
      setPage('funnel');
      showToast('Rascunho criado. Edite e salve antes de ativar.');
    } catch (error) { showToast(error.message); }
  });
  $('#duplicateFunnelButton').addEventListener('click', async () => {
    const current = state.funnels.find((item) => item.id === state.currentFunnelId);
    if (!current) return;
    const typedName = $('#funnelNameInput').value.trim();
    const name = typedName && typedName !== current.name ? typedName : `Funil ${state.funnels.length + 1}`;
    try {
      await funnelAction('duplicate', { name, sourceId: current.id });
      showToast('Cópia criada como rascunho.');
    } catch (error) { showToast(error.message); }
  });
  $('#renameFunnelButton').addEventListener('click', async () => {
    try {
      await funnelAction('rename', { name: $('#funnelNameInput').value.trim() });
      showToast('Nome do funil atualizado.');
    } catch (error) { showToast(error.message); }
  });
  $$('[data-primary-flow-mode]').forEach((button) => button.addEventListener('click', () => {
    state.pendingFlowView = button.dataset.primaryFlowMode;
    renderFlowModeChoices();
  }));
  $('#confirmFlowModeDialog').addEventListener('click', confirmFunnelMode);
  $('#cancelFlowModeDialog').addEventListener('click', () => $('#flowModeDialog').close());
  $('#closeFlowModeDialog').addEventListener('click', () => $('#flowModeDialog').close());
  $('#flowModeDialog').addEventListener('click', (event) => {
    if (event.target === $('#flowModeDialog')) $('#flowModeDialog').close();
  });
  $('#flowModeDialog').addEventListener('close', () => { state.pendingFunnelId = ''; });
  $('#restartSimulationButton').addEventListener('click', restartSimulation);
  $('#simulatorChoices').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sim-choice]');
    const choice = button && state.simulator.choices[Number(button.dataset.simChoice)];
    if (!choice) return;
    simulatorMessage(choice.label, { role: 'user' });
    state.simulator.choices = [];
    choice.run();
  });
  $('#simulatorReplyForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const reply = $('#simulatorReplyInput').value.trim();
    if (!reply || !state.simulator.waitingNodeId) return;
    simulatorMessage(reply, { role: 'user' });
    const node = getNode(state.simulator.waitingNodeId);
    state.simulator.context.lastReply = reply;
    $('#simulatorReplyInput').value = '';
    advanceSimulation(node?.nextNodeId || '');
  });
  $('#editorPanel').addEventListener('change', handleEditorChange);
  $('#editorPanel').addEventListener('input', handleEditorInput);
  $('#editorPanel').addEventListener('click', handleEditorClick);
  $('#mediaFileInput').addEventListener('change', (event) => { const file = event.target.files?.[0]; if (file) uploadMedia(file); });
  $('#connectTelegramButton').addEventListener('click', connectTelegram);
  $('#disconnectTelegramButton').addEventListener('click', disconnectTelegram);
  $('#profileSelect').addEventListener('change', () => {
    state.profileId = $('#profileSelect').value;
    state.weather = null;
    state.weatherProfileId = '';
    localStorage.setItem('black-hot-profile', state.profileId);
    renderJarvis();
    void refreshWeather(true);
    if (state.voiceEnabled) speakJarvis();
  });
  $('#weatherRefresh').addEventListener('click', () => refreshWeather(true));
  $('#speakNow').addEventListener('click', speakJarvis);
  $('#voiceSelect').addEventListener('change', () => {
    state.voiceURI = $('#voiceSelect').value;
    localStorage.setItem('black-hot-voice-uri', state.voiceURI);
    speakJarvis();
  });
  $('#voiceToggle').addEventListener('change', () => {
    state.voiceEnabled = $('#voiceToggle').checked;
    localStorage.setItem('black-hot-voice', String(state.voiceEnabled));
    if (state.voiceEnabled) speakJarvis();
  });
  $$('[data-add-node]').forEach((button) => button.addEventListener('click', () => newNode(button.dataset.addNode)));
  $$('[data-flow-view]').forEach((button) => button.addEventListener('click', () => setFlowView(button.dataset.flowView)));
  $('#flowSimple').addEventListener('click', (event) => {
    const target = event.target.closest('[data-simple-target]');
    const card = event.target.closest('[data-simple-node]');
    const id = target?.dataset.simpleTarget || card?.dataset.simpleNode;
    if (!id || !getNode(id)) return;
    state.selectedNodeId = id;
    setInspectorTab('editor');
    renderFlow();
  });
  attachCanvasNavigation();
  $('#zoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1));
  $('#zoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1));
  $('#fitCanvas').addEventListener('click', fitCanvas);
  $$('[data-days]').forEach((button) => button.addEventListener('click', async () => {
    state.days = Number(button.dataset.days);
    $$('[data-days]').forEach((item) => item.classList.toggle('selected', item === button));
    await loadData();
  }));
  $$('[data-nav]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    setPage(link.dataset.nav);
  }));
  $('.inspector-tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('[data-inspector-tab]');
    if (tab) setInspectorTab(tab.dataset.inspectorTab);
  });
  window.addEventListener('resize', renderEdges);
  if ('speechSynthesis' in window) {
    renderVoiceOptions();
    speechSynthesis.addEventListener('voiceschanged', renderVoiceOptions);
  } else {
    renderVoiceOptions();
  }

  async function restoreAdminSession() {
    const legacyToken = sessionStorage.getItem(TOKEN_KEY) || '';
    if (localHost && legacyToken) {
      state.token = legacyToken;
      state.authenticated = true;
      await loadData();
      return;
    }
    if (legacyToken) {
      state.token = legacyToken;
      try {
        await api('/api/admin/notifications', { method: 'POST', body: JSON.stringify({ action: 'session_login', token: legacyToken }) });
        state.token = '';
        sessionStorage.removeItem(TOKEN_KEY);
        state.authenticated = true;
      } catch {
        state.authenticated = true;
      }
      await loadData();
      return;
    }
    try {
      await api('/api/admin/notifications?session=1');
      state.authenticated = true;
      await loadData();
    } catch {
      state.authenticated = false;
      showLogin();
    }
  }

  void restoreAdminSession();
  setInterval(() => { if (hasAdminSession() && !state.dirty && !document.hidden) loadData(); }, 60000);
  setInterval(() => { if (hasAdminSession() && !document.hidden) void refreshAdminNotifications(); }, 15000);
})();
