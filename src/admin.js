import { createHmac, timingSafeEqual } from 'node:crypto';
import { DEFAULT_FUNNEL_CONFIG } from './funnel-defaults.js';

const ADMIN_SESSION_COOKIE = '__Host-blackhot_admin';
const ADMIN_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://telegram-syncpay-bot.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3737',
  'http://127.0.0.1:3737',
]);

function allowedOrigins() {
  const configured = String(process.env.ADMIN_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

export function prepareAdminBaseRequest(req, res, methods = ['GET', 'POST']) {
  const origin = req.headers?.origin;
  if (origin && !allowedOrigins().has(origin)) {
    res.status(403).json({ error: 'Origin not allowed' });
    return false;
  }

  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', [...methods, 'OPTIONS'].join(', '));
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  if (req.headers?.['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return false;
  }

  if (!methods.includes(req.method)) {
    res.status(405).json({ error: 'Method not allowed' });
    return false;
  }

  return true;
}

function tokenMatches(supplied, expected) {
  const expectedBytes = Buffer.from(String(expected || ''));
  const suppliedBytes = Buffer.from(String(supplied || ''));
  return expectedBytes.length > 0 && expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

function adminSessionSignature(expiresAt, secret) {
  return createHmac('sha256', secret).update(`black-hot-admin-session:v1:${expiresAt}`).digest('base64url');
}

function readCookie(req, name) {
  const cookieHeader = String(req.headers?.cookie || '');
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return '';
}

export function hasAdminDeviceSession(req) {
  const secret = process.env.ADMIN_DASHBOARD_TOKEN;
  if (!secret) return false;
  const value = readCookie(req, ADMIN_SESSION_COOKIE);
  const separator = value.indexOf('.');
  if (separator <= 0) return false;
  const expiresAt = value.slice(0, separator);
  const expiry = Number(expiresAt);
  if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000)) return false;
  const expectedSignature = Buffer.from(adminSessionSignature(expiresAt, secret));
  const suppliedSignature = Buffer.from(value.slice(separator + 1));
  return expectedSignature.length === suppliedSignature.length && timingSafeEqual(expectedSignature, suppliedSignature);
}

export function establishAdminDeviceSession(req, res, suppliedToken) {
  const secret = process.env.ADMIN_DASHBOARD_TOKEN;
  if (!secret || !tokenMatches(suppliedToken, secret)) return false;
  const expiresAt = String(Math.floor(Date.now() / 1000) + ADMIN_SESSION_MAX_AGE_SECONDS);
  const signature = adminSessionSignature(expiresAt, secret);
  res.setHeader('Set-Cookie', `${ADMIN_SESSION_COOKIE}=${expiresAt}.${signature}; Path=/; Max-Age=${ADMIN_SESSION_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Strict`);
  return true;
}

export function clearAdminDeviceSession(res) {
  res.setHeader('Set-Cookie', `${ADMIN_SESSION_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict`);
}

export function authorizeAdminRequest(req, res) {
  const expected = process.env.ADMIN_DASHBOARD_TOKEN;
  if (!expected) {
    res.status(503).json({ error: 'Admin dashboard is not configured' });
    return false;
  }
  const supplied = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  const authorizedByBearer = supplied ? tokenMatches(supplied, expected) : false;
  if (!authorizedByBearer && !(supplied === '' && hasAdminDeviceSession(req))) {
    res.status(401).json({ error: 'Invalid dashboard token' });
    return false;
  }
  return true;
}

export function prepareAdminRequest(req, res, methods = ['GET', 'POST']) {
  if (!prepareAdminBaseRequest(req, res, methods)) return false;
  return authorizeAdminRequest(req, res);
}

export function sanitizeFunnelConfig(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid funnel configuration');
  const defaultConfig = structuredClone(DEFAULT_FUNNEL_CONFIG);
  const defaultPlans = defaultConfig.plans;
  const incomingPlans = Array.isArray(input.plans) ? input.plans.slice(0, 10) : defaultPlans;
  const seenPlans = new Set();
  const plans = incomingPlans.map((plan, index) => {
    const fallback = defaultPlans[index] || { id: `plan_${index + 1}`, title: `Plano ${index + 1}`, amount: 1 };
    const id = cleanId(plan?.id, fallback.id, /^plan_[a-z0-9_-]{1,20}$/i);
    if (seenPlans.has(id)) throw new Error('Duplicate plan id');
    seenPlans.add(id);
    return {
      id,
      title: cleanText(plan?.title, fallback.title, 80),
      amount: cleanAmount(plan?.amount, fallback.amount),
      active: typeof plan?.active === 'boolean' ? plan.active : true,
    };
  });
  if (!plans.length) throw new Error('At least one plan is required');

  const offerDefaults = defaultConfig.offers;
  const offers = {};
  for (const [key, base] of Object.entries(offerDefaults)) {
    const provided = input.offers?.[key] || {};
    offers[key] = {
      id: key,
      title: cleanText(provided.title, base.title, 80),
      amount: cleanAmount(provided.amount, base.amount),
      active: typeof provided.active === 'boolean' ? provided.active : base.active,
      message: cleanText(provided.message, base.message, 3500),
      acceptLabel: cleanText(provided.acceptLabel, base.acceptLabel, 55),
      declineLabel: cleanText(provided.declineLabel, base.declineLabel, 55),
    };
  }

  const sourceFlow = input.flow && Array.isArray(input.flow.nodes) ? input.flow : defaultConfig.flow;
  if (sourceFlow.nodes.length > 32) throw new Error('Too many flow nodes');
  const ids = new Set();
  const nodes = sourceFlow.nodes.map((node) => {
    const id = cleanId(node?.id, '', /^[a-z0-9_-]{1,24}$/i);
    if (!id || ids.has(id)) throw new Error('Invalid or duplicate node id');
    ids.add(id);
    const type = ['start', 'plans', 'message', 'offer', 'condition', 'wait', 'tag', 'payment', 'end'].includes(node?.type)
      ? node.type
      : 'message';
    const media = node?.media && typeof node.media === 'object' ? node.media : {};
    const mediaType = ['image', 'video', 'gif'].includes(media.type) ? media.type : 'none';
    const cleanNode = {
      id,
      type,
      title: cleanText(node?.title, typeTitle(type), 80),
      x: cleanPosition(node?.x),
      y: cleanPosition(node?.y),
    };
    if (['start', 'plans', 'message', 'wait', 'end'].includes(type)) {
      cleanNode.message = cleanMultiline(node?.message, 3500);
      cleanNode.media = { type: mediaType, fileId: cleanText(media.fileId, '', 255) };
    }
    if (type === 'plans') {
      cleanNode.nextNodeId = cleanOptionalId(node?.nextNodeId);
    }
    if (type === 'message') {
      cleanNode.nextNodeId = cleanOptionalId(node?.nextNodeId);
      cleanNode.buttons = (Array.isArray(node?.buttons) ? node.buttons.slice(0, 8) : []).map((button, index) => {
        const action = ['continue', 'select_plan', 'add_offer', 'accept', 'decline'].includes(button?.action) ? button.action : 'continue';
        const planId = plans.some((plan) => plan.id === button?.planId) ? button.planId : '';
        return {
          id: cleanId(button?.id, `button_${index + 1}`, /^[a-z0-9_-]{1,20}$/i),
          label: cleanText(button?.label, `Botão ${index + 1}`, 55),
          action,
          planId,
          itemTitle: cleanText(button?.itemTitle, cleanText(button?.label, 'Adicional', 80), 80),
          amount: cleanOptionalAmount(button?.amount),
          nextNodeId: cleanOptionalId(button?.nextNodeId),
        };
      });
      const buttonIds = cleanNode.buttons.map((button) => button.id);
      if (new Set(buttonIds).size !== buttonIds.length) throw new Error('Duplicate button id');
    }
    if (type === 'offer') {
      cleanNode.message = cleanMultiline(node?.message, 3500);
      cleanNode.media = { type: mediaType, fileId: cleanText(media.fileId, '', 255) };
      cleanNode.amount = cleanAmount(node?.amount, 0.01);
      cleanNode.active = typeof node?.active === 'boolean' ? node.active : true;
      cleanNode.offerKey = ['blindagem', 'zonaAnonima', 'ativacao'].includes(node?.offerKey) ? node.offerKey : '';
      cleanNode.acceptLabel = cleanText(node?.acceptLabel, 'Adicionar', 55);
      cleanNode.declineLabel = cleanText(node?.declineLabel, 'Continuar', 55);
      cleanNode.acceptNextNodeId = cleanOptionalId(node?.acceptNextNodeId);
      cleanNode.declineNextNodeId = cleanOptionalId(node?.declineNextNodeId);
    }
    if (type === 'condition') {
      cleanNode.field = ['lastChoice', 'hasPlan', 'hasOffer', 'lastReply'].includes(node?.field) ? node.field : 'lastChoice';
      cleanNode.operator = ['equals', 'contains', 'not_empty'].includes(node?.operator) ? node.operator : 'equals';
      cleanNode.value = cleanMultiline(node?.value, 80);
      cleanNode.trueNextNodeId = cleanOptionalId(node?.trueNextNodeId);
      cleanNode.falseNextNodeId = cleanOptionalId(node?.falseNextNodeId);
    }
    if (type === 'wait' || type === 'tag' || type === 'start' || type === 'end') {
      cleanNode.nextNodeId = cleanOptionalId(node?.nextNodeId);
    }
    if (type === 'tag') {
      cleanNode.tag = cleanText(node?.tag, 'novo', 32).replace(/[^\p{L}\p{N}_ -]/gu, '').trim().slice(0, 32) || 'novo';
      cleanNode.nextNodeId = cleanOptionalId(node?.nextNodeId);
    }
    return cleanNode;
  });
  if (!nodes.length || !nodes.some((node) => node.type === 'start')) throw new Error('Flow needs a start node');
  const nodeIds = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    const edgeKeys = node.type === 'offer' ? ['acceptNextNodeId', 'declineNextNodeId']
      : node.type === 'condition' ? ['trueNextNodeId', 'falseNextNodeId']
        : ['nextNodeId'];
    for (const key of edgeKeys) if (node[key] && !nodeIds.has(node[key])) node[key] = '';
    if (node.type === 'message') for (const button of node.buttons) if (button.nextNodeId && !nodeIds.has(button.nextNodeId)) button.nextNodeId = '';
  }
  const requestedStart = cleanOptionalId(sourceFlow.startNodeId);
  const startNodeId = nodes.some((node) => node.id === requestedStart && node.type === 'start')
    ? requestedStart
    : nodes.find((node) => node.type === 'start').id;

  return {
    version: 2,
    plans,
    offers,
    flow: { startNodeId, nodes },
  };
}

function cleanText(value, fallback, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  return (text || fallback).slice(0, maxLength);
}

function cleanMultiline(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

function cleanOptionalAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000) return 0;
  return Math.round(amount * 100) / 100;
}

function cleanOptionalId(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,24}$/i.test(value) ? value : '';
}

function cleanId(value, fallback, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : fallback;
}

function cleanPosition(value) {
  const position = Number(value);
  if (!Number.isFinite(position)) return 80;
  return Math.max(0, Math.min(6000, Math.round(position)));
}

function typeTitle(type) {
  return ({ start: 'Início', plans: 'Escolha do plano', message: 'Mensagem', offer: 'Oferta', condition: 'Condição', wait: 'Aguardar resposta', tag: 'Etiqueta', payment: 'Pix SyncPay', end: 'Fim' })[type] || 'Etapa';
}

function cleanAmount(value, fallback) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 10000) return fallback;
  return Math.round(amount * 100) / 100;
}

