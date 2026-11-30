import { Redis } from '@upstash/redis';
import { createHash } from 'node:crypto';
import { config } from './config.js';
import { DEFAULT_FUNNEL_CONFIG } from './funnel-defaults.js';

const PRIMARY_BOT_ID = 'primary';
const FUNNEL_REGISTRY_KEY = `bot:${PRIMARY_BOT_ID}:funnels:registry`;
const FUNNEL_CONFIG_PREFIX = `bot:${PRIMARY_BOT_ID}:funnels:config:`;
const ADMIN_NOTIFICATION_LIST_KEY = 'admin:notifications:events';
const ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY = 'admin:notifications:webpush';

function pushSubscriptionId(endpoint) {
  return createHash('sha256').update(String(endpoint)).digest('hex');
}

function parseAdminNotification(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

// Fallback de memória apenas para desenvolvimento local.
if (!globalThis.__telegramSyncpayMemoryStore) {
  globalThis.__telegramSyncpayMemoryStore = new Map();
}
const memoryStore = globalThis.__telegramSyncpayMemoryStore;

let redisClient = null;
if (config.storage.redisUrl && config.storage.redisToken) {
  try {
    redisClient = new Redis({
      url: config.storage.redisUrl,
      token: config.storage.redisToken,
    });
  } catch (err) {
    console.warn('Aviso: falha ao inicializar Upstash Redis.', err.message);
  }
}

export function hasPersistentStorage() {
  return Boolean(redisClient);
}

async function setRecord(key, record, ttlSeconds = 7 * 24 * 60 * 60) {
  if (redisClient) {
    await redisClient.set(key, JSON.stringify(record), { ex: ttlSeconds });
    return;
  }
  memoryStore.set(key, record);
}

async function getRecord(key) {
  if (redisClient) {
    const raw = await redisClient.get(key);
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  }
  return memoryStore.get(key) || null;
}

async function deleteRecord(key) {
  if (redisClient) {
    await redisClient.del(key);
    return;
  }
  memoryStore.delete(key);
}

/**
 * Salva a relação entre o identifier da cobrança e o comprador.
 */
export async function saveCharge(identifier, data) {
  const record = {
    ...data,
    identifier,
    status: data.status || 'PENDING',
    createdAt: data.createdAt || new Date().toISOString(),
    processed: false,
  };
  await setRecord('charge:' + identifier, record);
  return record;
}

/**
 * Busca os dados de uma cobrança pelo identifier.
 */
export async function getCharge(identifier) {
  return getRecord('charge:' + identifier);
}

export async function recordAdminNotification(input) {
  const id = String(input?.id || '').slice(0, 160);
  if (!id) return false;
  const notification = {
    id,
    kind: ['sale', 'pix', 'test'].includes(input.kind) ? input.kind : 'update',
    title: String(input.title || 'Atualização do painel').slice(0, 80),
    body: String(input.body || 'Abra o painel para ver os detalhes.').slice(0, 180),
    amountCents: input.amountCents != null && Number.isSafeInteger(Number(input.amountCents)) ? Number(input.amountCents) : null,
    orderReference: String(input.orderReference || '').slice(-8),
    createdAt: input.createdAt || new Date().toISOString(),
  };
  const seenKey = 'admin:notifications:seen:' + createHash('sha256').update(id).digest('hex');
  if (redisClient) {
    const claimed = await redisClient.set(seenKey, '1', { nx: true, ex: 90 * 24 * 60 * 60 });
    if (claimed !== 'OK') return false;
    try {
      await redisClient.lpush(ADMIN_NOTIFICATION_LIST_KEY, JSON.stringify(notification));
      await redisClient.ltrim(ADMIN_NOTIFICATION_LIST_KEY, 0, 199);
      await redisClient.expire(ADMIN_NOTIFICATION_LIST_KEY, 90 * 24 * 60 * 60);
    } catch (error) {
      await redisClient.del(seenKey).catch(() => {});
      throw error;
    }
    return true;
  }

  if (memoryStore.has(seenKey)) return false;
  memoryStore.set(seenKey, true);
  const events = memoryStore.get(ADMIN_NOTIFICATION_LIST_KEY) || [];
  events.unshift(notification);
  memoryStore.set(ADMIN_NOTIFICATION_LIST_KEY, events.slice(0, 200));
  return true;
}

export async function getAdminNotifications(limit = 40) {
  const cappedLimit = Math.max(1, Math.min(100, Number(limit) || 40));
  if (redisClient) {
    const values = await redisClient.lrange(ADMIN_NOTIFICATION_LIST_KEY, 0, cappedLimit - 1);
    return values.map(parseAdminNotification).filter(Boolean);
  }
  return (memoryStore.get(ADMIN_NOTIFICATION_LIST_KEY) || []).slice(0, cappedLimit);
}

export async function saveAdminPushSubscription(subscription) {
  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const auth = String(subscription?.keys?.auth || '').trim();
  if (!endpoint.startsWith('https://') || endpoint.length > 4096 || !p256dh || !auth) {
    throw new Error('Inscrição push inválida.');
  }
  const id = pushSubscriptionId(endpoint);
  const record = { endpoint, keys: { p256dh, auth }, updatedAt: new Date().toISOString() };
  if (redisClient) {
    await redisClient.hset(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY, { [id]: JSON.stringify(record) });
    return id;
  }
  const subscriptions = memoryStore.get(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY) || {};
  subscriptions[id] = record;
  memoryStore.set(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY, subscriptions);
  return id;
}

export async function removeAdminPushSubscription(endpoint) {
  const id = pushSubscriptionId(String(endpoint || ''));
  if (redisClient) return redisClient.hdel(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY, id);
  const subscriptions = memoryStore.get(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY) || {};
  delete subscriptions[id];
  memoryStore.set(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY, subscriptions);
  return 1;
}

export async function getAdminPushSubscriptions() {
  if (redisClient) {
    const subscriptions = await redisClient.hgetall(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY) || {};
    return Object.values(subscriptions).map(parseAdminNotification).filter((item) => item?.endpoint && item?.keys?.p256dh && item?.keys?.auth);
  }
  return Object.values(memoryStore.get(ADMIN_NOTIFICATION_SUBSCRIPTIONS_KEY) || {});
}

/**
 * A PushinPay status lookup is limited to one request per transaction per minute.
 */
export async function claimPushinPayStatusCheck(identifier) {
  const safeIdentifier = String(identifier || '').trim();
  if (!safeIdentifier) return false;
  const key = 'pushinpay:status-check:' + safeIdentifier;
  if (redisClient) {
    const claimed = await redisClient.set(key, '1', { nx: true, ex: 60 });
    return claimed === 'OK';
  }

  const now = Date.now();
  const lockedUntil = Number(memoryStore.get(key) || 0);
  if (lockedUntil > now) return false;
  memoryStore.set(key, now + 60_000);
  return true;
}

/**
 * Marca um evento de conversão como recebido pelo destino.
 */
export async function markChargeEventReported(identifier, eventName, details = {}) {
  const charge = await getCharge(identifier);
  if (!charge) return null;

  charge[eventName + 'ReportedAt'] = new Date().toISOString();
  if (Number.isFinite(details.eventsReceived)) {
    charge[eventName + 'EventsReceived'] = details.eventsReceived;
  }
  await setRecord('charge:' + identifier, charge);
  return charge;
}

/**
 * Marca uma cobrança como processada garantindo idempotência.
 */
export async function markChargeAsProcessed(identifier, extraDetails = {}) {
  const charge = await getCharge(identifier);
  if (!charge) {
    return { isFirstTime: false, charge: null };
  }

  if (charge.processed === true) {
    for (const [key, value] of Object.entries(extraDetails)) {
      if (value !== undefined && value !== null && value !== '') charge[key] = value;
    }
    await setRecord('charge:' + identifier, charge);
    return { isFirstTime: false, charge };
  }

  charge.processed = true;
  charge.status = 'COMPLETED';
  charge.processedAt = new Date().toISOString();
  Object.assign(charge, extraDetails);
  await setRecord('charge:' + identifier, charge);
  try {
    await recordPaidOrder(charge.amount, identifier, charge.paidAt || charge.processedAt);
  } catch (err) {
    console.warn('[Dashboard] Falha ao atualizar o faturamento diário:', err.message);
  }

  return { isFirstTime: true, charge };
}

export async function saveClickAttribution(token, attribution) {
  await setRecord('click:' + token, attribution, 24 * 60 * 60);
}

export async function takeClickAttribution(token) {
  const key = 'click:' + token;
  const attribution = await getRecord(key);
  if (attribution) await deleteRecord(key);
  return attribution;
}

export async function saveTelegramAttribution(telegramUserId, attribution) {
  await setRecord('telegram-attribution:' + telegramUserId, attribution, 30 * 24 * 60 * 60);
}

export async function getTelegramAttribution(telegramUserId) {
  return getRecord('telegram-attribution:' + telegramUserId);
}

function saoPauloDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getCurrentDateKey() {
  return saoPauloDateKey();
}

export async function recordFunnelEvent(eventName, eventId = '') {
  const dateKey = saoPauloDateKey();
  const statsKey = `funnel:daily:${dateKey}`;
  if (redisClient) {
    if (eventId) {
      const claimed = await redisClient.set(`funnel:event:${eventId}:${eventName}`, '1', { nx: true, ex: 7 * 24 * 60 * 60 });
      if (claimed !== 'OK') return false;
    }
    await redisClient.hincrby(statsKey, eventName, 1);
    await redisClient.expire(statsKey, 90 * 24 * 60 * 60);
    return true;
  }

  const seenKey = eventId ? `funnel:event:${eventId}:${eventName}` : null;
  if (seenKey && memoryStore.has(seenKey)) return false;
  if (seenKey) memoryStore.set(seenKey, true);
  const current = memoryStore.get(statsKey) || {};
  current[eventName] = Number(current[eventName] || 0) + 1;
  memoryStore.set(statsKey, current);
  return true;
}

export async function recordPaidOrder(amount, identifier, paidAt = '') {
  const paymentDate = paidAt ? new Date(paidAt) : new Date();
  const dateKey = saoPauloDateKey(Number.isNaN(paymentDate.getTime()) ? new Date() : paymentDate);
  const statsKey = `funnel:daily:${dateKey}`;
  const eventKey = `funnel:paid:${identifier}`;
  if (redisClient) {
    const claimed = await redisClient.set(eventKey, '1', { nx: true, ex: 365 * 24 * 60 * 60 });
    if (claimed !== 'OK') return false;
    await redisClient.hincrby(statsKey, 'paid_orders', 1);
    await redisClient.hincrby(statsKey, 'revenue_cents', Math.round(Number(amount || 0) * 100));
    await redisClient.expire(statsKey, 365 * 24 * 60 * 60);
    const revenueCents = await redisClient.hget(statsKey, 'revenue_cents');
    const paidOrders = await redisClient.hget(statsKey, 'paid_orders');
    await redisClient.hset('funnel:revenue:history', { [dateKey]: Number(revenueCents) || 0 });
    await redisClient.hset('funnel:orders:history', { [dateKey]: Number(paidOrders) || 0 });
    await redisClient.expire('funnel:revenue:history', 365 * 24 * 60 * 60);
    await redisClient.expire('funnel:orders:history', 365 * 24 * 60 * 60);
    return true;
  }

  if (memoryStore.has(eventKey)) return false;
  memoryStore.set(eventKey, true);
  const current = memoryStore.get(statsKey) || {};
  current.paid_orders = Number(current.paid_orders || 0) + 1;
  current.revenue_cents = Number(current.revenue_cents || 0) + Math.round(Number(amount || 0) * 100);
  memoryStore.set(statsKey, current);
  const revenueHistory = memoryStore.get('funnel:revenue:history') || {};
  const ordersHistory = memoryStore.get('funnel:orders:history') || {};
  revenueHistory[dateKey] = current.revenue_cents;
  ordersHistory[dateKey] = current.paid_orders;
  memoryStore.set('funnel:revenue:history', revenueHistory);
  memoryStore.set('funnel:orders:history', ordersHistory);
  return true;
}

export async function recordAdSpend(dateKey, amountCents) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey))) throw new Error('Invalid date key');
  const cents = Math.round(Number(amountCents));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100000000) throw new Error('Invalid ad spend');
  const statsKey = `funnel:daily:${dateKey}`;
  if (redisClient) {
    await redisClient.hset(statsKey, { ad_spend_cents: cents });
    await redisClient.hset('funnel:spend:history', { [dateKey]: cents });
    await redisClient.expire(statsKey, 365 * 24 * 60 * 60);
    await redisClient.expire('funnel:spend:history', 365 * 24 * 60 * 60);
    return;
  }
  const current = memoryStore.get(statsKey) || {};
  current.ad_spend_cents = cents;
  memoryStore.set(statsKey, current);
  const history = memoryStore.get('funnel:spend:history') || {};
  history[dateKey] = cents;
  memoryStore.set('funnel:spend:history', history);
}

export async function getDailyFunnelStats(date = new Date()) {
  const dateKey = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date
    : saoPauloDateKey(date);
  const statsKey = `funnel:daily:${dateKey}`;
  if (redisClient) return (await redisClient.hgetall(statsKey)) || {};
  return memoryStore.get(statsKey) || {};
}

export async function getRevenueHistory(days = 30) {
  const safeDays = Math.min(90, Math.max(7, Number(days) || 30));
  const revenue = redisClient
    ? (await redisClient.hgetall('funnel:revenue:history')) || {}
    : memoryStore.get('funnel:revenue:history') || {};
  const orders = redisClient
    ? (await redisClient.hgetall('funnel:orders:history')) || {}
    : memoryStore.get('funnel:orders:history') || {};
  const spend = redisClient
    ? (await redisClient.hgetall('funnel:spend:history')) || {}
    : memoryStore.get('funnel:spend:history') || {};
  const end = new Date(`${saoPauloDateKey()}T12:00:00Z`);
  return Array.from({ length: safeDays }, (_, index) => {
    const day = new Date(end);
    day.setUTCDate(end.getUTCDate() - (safeDays - index - 1));
    const key = day.toISOString().slice(0, 10);
    return {
      date: key,
      revenueCents: Number(revenue[key]) || 0,
      paidOrders: Number(orders[key]) || 0,
      adSpendCents: Number(spend[key]) || 0,
    };
  });
}

export async function getFunnelConfig() {
  const registry = await getFunnelRegistry();
  const id = registry.activeFunnelId || registry.funnels[0]?.id || 'main';
  return getFunnelConfigById(id);
}

export async function getFunnelConfigById(id) {
  const registry = await getFunnelRegistry();
  const funnelId = registry.funnels.some((item) => item.id === id)
    ? id
    : registry.activeFunnelId || registry.funnels[0]?.id || 'main';
  const saved = await getRecord(`${FUNNEL_CONFIG_PREFIX}${funnelId}`)
    || (funnelId === 'main' ? await getRecord('funnel:config') : null);
  return normalizeFunnelConfig(saved);
}

function normalizeFunnelConfig(saved) {
  if (!saved || typeof saved !== 'object') return structuredClone(DEFAULT_FUNNEL_CONFIG);
  const defaultFlow = structuredClone(DEFAULT_FUNNEL_CONFIG.flow);
  const savedFlow = saved.flow && Array.isArray(saved.flow.nodes)
    ? { ...defaultFlow, ...saved.flow }
    : defaultFlow;
  if (!saved.flow || !Array.isArray(saved.flow.nodes)) {
    for (const node of savedFlow.nodes) {
      if (node.type !== 'offer' || !node.offerKey || !saved.offers?.[node.offerKey]) continue;
      const oldOffer = saved.offers[node.offerKey];
      node.title = oldOffer.title || node.title;
      node.message = oldOffer.message || node.message;
      node.amount = Number(oldOffer.amount) || node.amount;
      node.active = typeof oldOffer.active === 'boolean' ? oldOffer.active : node.active;
      node.acceptLabel = oldOffer.acceptLabel || node.acceptLabel;
      node.declineLabel = oldOffer.declineLabel || node.declineLabel;
    }
  }
  return {
    ...structuredClone(DEFAULT_FUNNEL_CONFIG),
    ...saved,
    plans: Array.isArray(saved.plans) ? saved.plans : structuredClone(DEFAULT_FUNNEL_CONFIG.plans),
    offers: {
      ...structuredClone(DEFAULT_FUNNEL_CONFIG.offers),
      ...(saved.offers || {}),
    },
    flow: savedFlow,
  };
}

async function setPermanentRecord(key, record) {
  if (redisClient) {
    await redisClient.set(key, JSON.stringify(record));
  } else {
    memoryStore.set(key, record);
  }
}

async function saveFunnelRegistry(registry) {
  await setPermanentRecord(FUNNEL_REGISTRY_KEY, registry);
  return registry;
}

export async function getFunnelRegistry() {
  const stored = await getRecord(FUNNEL_REGISTRY_KEY);
  if (stored && Array.isArray(stored.funnels)) {
    const funnels = stored.funnels.filter((item) => item && /^[a-z0-9_-]{1,32}$/i.test(String(item.id || '')))
      .map((item) => ({
        id: String(item.id),
        name: String(item.name === 'Funil principal' && item.id === 'main' ? 'Funil 1' : item.name || 'Funil sem nome').slice(0, 60),
        status: ['active', 'draft', 'paused'].includes(item.status) ? item.status : 'draft',
        createdAt: String(item.createdAt || ''),
        updatedAt: String(item.updatedAt || ''),
        botId: PRIMARY_BOT_ID,
      }));
    if (funnels.length) {
      const activeFunnelId = funnels.some((item) => item.id === stored.activeFunnelId)
        ? stored.activeFunnelId
        : null;
      for (const item of funnels) item.status = item.id === activeFunnelId ? 'active' : item.status === 'active' ? 'paused' : item.status;
      return { version: 1, botId: PRIMARY_BOT_ID, activeFunnelId, funnels };
    }
  }

  const now = new Date().toISOString();
  const legacy = await getRecord('funnel:config');
  await setPermanentRecord(`${FUNNEL_CONFIG_PREFIX}main`, normalizeFunnelConfig(legacy));
  const registry = {
    version: 1,
    botId: PRIMARY_BOT_ID,
    activeFunnelId: 'main',
    funnels: [{ id: 'main', name: 'Funil 1', status: 'active', createdAt: now, updatedAt: now, botId: PRIMARY_BOT_ID }],
  };
  await saveFunnelRegistry(registry);
  return registry;
}

export async function listFunnels() {
  return getFunnelRegistry();
}

export async function getActiveFunnelId() {
  const registry = await getFunnelRegistry();
  return registry.activeFunnelId || null;
}

export async function createFunnel({ name, sourceId, duplicate = false } = {}) {
  const registry = await getFunnelRegistry();
  if (registry.funnels.length >= 25) throw new Error('O limite atual é de 25 funis neste bot.');
  const source = registry.funnels.find((item) => item.id === sourceId)
    || registry.funnels.find((item) => item.id === registry.activeFunnelId)
    || registry.funnels[0];
  const sourceConfig = source ? await getFunnelConfigById(source.id) : structuredClone(DEFAULT_FUNNEL_CONFIG);
  const now = new Date().toISOString();
  const id = `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 11)}`;
  const fallbackName = `Funil ${registry.funnels.length + 1}`;
  const funnel = {
    id,
    name: String(name || fallbackName).trim().slice(0, 60) || fallbackName,
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    botId: PRIMARY_BOT_ID,
  };
  await setPermanentRecord(`${FUNNEL_CONFIG_PREFIX}${id}`, structuredClone(sourceConfig));
  registry.funnels.push(funnel);
  await saveFunnelRegistry(registry);
  return { funnel, funnelConfig: sourceConfig, registry };
}

export async function renameFunnel(id, name) {
  const registry = await getFunnelRegistry();
  const item = registry.funnels.find((funnel) => funnel.id === id);
  if (!item) throw new Error('Não encontrei esse funil.');
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('Informe um nome para o funil.');
  item.name = cleanName;
  item.updatedAt = new Date().toISOString();
  await saveFunnelRegistry(registry);
  return registry;
}

export async function setFunnelActive(id, active) {
  const registry = await getFunnelRegistry();
  const target = registry.funnels.find((item) => item.id === id);
  if (!target) throw new Error('Não encontrei esse funil.');
  const now = new Date().toISOString();
  if (active) {
    for (const item of registry.funnels) {
      if (item.id === registry.activeFunnelId && item.id !== id) {
        item.status = 'paused';
        item.updatedAt = now;
      }
    }
    target.status = 'active';
    target.updatedAt = now;
    registry.activeFunnelId = id;
    const activeConfig = await getFunnelConfigById(id);
    await setPermanentRecord('funnel:config', activeConfig);
  } else {
    target.status = 'paused';
    target.updatedAt = now;
    if (registry.activeFunnelId === id) registry.activeFunnelId = null;
  }
  await saveFunnelRegistry(registry);
  return registry;
}

export async function saveFunnelConfig(funnelConfig, funnelId) {
  const registry = await getFunnelRegistry();
  if (funnelId && !registry.funnels.some((item) => item.id === funnelId)) {
    throw new Error('O funil selecionado não existe mais. Atualize a lista e tente de novo.');
  }
  const id = registry.funnels.some((item) => item.id === funnelId)
    ? funnelId
    : registry.activeFunnelId || registry.funnels[0]?.id;
  if (!id) throw new Error('Crie um funil antes de salvar.');
  await setPermanentRecord(`${FUNNEL_CONFIG_PREFIX}${id}`, funnelConfig);
  if (registry.activeFunnelId === id) await setPermanentRecord('funnel:config', funnelConfig);
  const item = registry.funnels.find((funnel) => funnel.id === id);
  if (item) item.updatedAt = new Date().toISOString();
  await saveFunnelRegistry(registry);
  return funnelConfig;
}

export async function saveFlowSession(telegramUserId, session) {
  await setRecord(`flow:session:${telegramUserId}`, session, 7 * 24 * 60 * 60);
}

export async function getFlowSession(telegramUserId) {
  return getRecord(`flow:session:${telegramUserId}`);
}

export async function clearFlowSession(telegramUserId) {
  await deleteRecord(`flow:session:${telegramUserId}`);
}

export async function addFlowTag(telegramUserId, tag) {
  const key = `flow:tags:${telegramUserId}`;
  const current = await getRecord(key);
  const tags = Array.isArray(current) ? current : [];
  if (!tags.includes(tag)) tags.push(tag);
  await setRecord(key, tags, 365 * 24 * 60 * 60);
}

export async function saveAdminTelegramPairingCode(code) {
  await setRecord(`admin:telegram-pair:${code}`, { createdAt: Date.now() }, 10 * 60);
}

export async function consumeAdminTelegramPairingCode(code) {
  const key = `admin:telegram-pair:${code}`;
  const record = await getRecord(key);
  if (!record) return false;
  await deleteRecord(key);
  return true;
}

export async function getAdminTelegramChatId() {
  return getRecord('admin:telegram-chat-id');
}

export async function setAdminTelegramChatId(chatId) {
  await setRecord('admin:telegram-chat-id', String(chatId), 365 * 24 * 60 * 60);
}

export async function clearAdminTelegramChatId() {
  await deleteRecord('admin:telegram-chat-id');
}
