import {
  authorizeAdminRequest,
  clearAdminDeviceSession,
  establishAdminDeviceSession,
  hasAdminDeviceSession,
  prepareAdminBaseRequest,
} from '../../src/admin.js';
import {
  getAdminNotifications,
  hasPersistentStorage,
  removeAdminPushSubscription,
  saveAdminPushSubscription,
} from '../../src/db.js';
import { config } from '../../src/config.js';
import { sendAdminPush } from '../../src/notifications.js';

function readBody(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return req.body && typeof req.body === 'object' ? req.body : {};
}

export default async function handler(req, res) {
  if (!prepareAdminBaseRequest(req, res, ['GET', 'POST', 'DELETE'])) return;

  const url = new URL(req.url || '/api/admin/notifications', 'https://admin.invalid');
  if (req.method === 'GET' && url.searchParams.get('session') === '1') {
    if (!hasAdminDeviceSession(req)) return res.status(401).json({ authenticated: false });
    return res.status(200).json({ authenticated: true, expiresInDays: 30 });
  }
  if (req.method === 'DELETE') {
    clearAdminDeviceSession(res);
    return res.status(200).json({ authenticated: false });
  }

  let body = {};
  if (req.method === 'POST') {
    try { body = readBody(req); }
    catch { return res.status(400).json({ error: 'Corpo de solicitação inválido.' }); }
    if (body.action === 'session_login') {
      if (!establishAdminDeviceSession(req, res, body.token)) {
        return res.status(401).json({ error: 'Código de acesso inválido.' });
      }
      return res.status(200).json({ authenticated: true, expiresInDays: 30 });
    }
  }

  if (!authorizeAdminRequest(req, res)) return;
  if (!hasPersistentStorage()) {
    return res.status(503).json({ error: 'Notificações exigem armazenamento Redis persistente.' });
  }

  try {
    if (req.method === 'GET') {
      const limit = Number(url.searchParams.get('limit')) || 40;
      return res.status(200).json({
        notifications: await getAdminNotifications(limit),
        publicKey: config.webPush.vapidPublicKey || '',
        serverTime: new Date().toISOString(),
      });
    }

    if (body.action === 'subscribe') {
      await saveAdminPushSubscription(body.subscription);
      return res.status(200).json({ subscribed: true });
    }
    if (body.action === 'unsubscribe') {
      const endpoint = String(body.endpoint || body.subscription?.endpoint || '');
      if (!endpoint) return res.status(400).json({ error: 'Inscrição não informada.' });
      await removeAdminPushSubscription(endpoint);
      return res.status(200).json({ subscribed: false });
    }
    if (body.action === 'test') {
      const subscription = body.subscription;
      if (!subscription?.endpoint) return res.status(400).json({ error: 'Ative as notificações neste dispositivo primeiro.' });
      const result = await sendAdminPush({ kind: 'test', id: `test:${Date.now()}` }, subscription);
      if (!result.sent) return res.status(503).json({ error: 'Não consegui enviar o alerta de teste. Confira a inscrição deste dispositivo.' });
      return res.status(200).json({ sent: true });
    }
    return res.status(400).json({ error: 'Ação de notificação inválida.' });
  } catch (error) {
    console.error('[Admin notifications] Request failed:', error.message);
    return res.status(500).json({ error: 'Não foi possível atualizar as notificações.' });
  }
}
