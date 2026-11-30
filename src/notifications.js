import * as webpush from 'web-push';
import { config } from './config.js';
import { getAdminPushSubscriptions, recordAdminNotification, removeAdminPushSubscription } from './db.js';

let vapidConfigured = false;

function configureVapid() {
  if (!config.webPush.vapidPublicKey || !config.webPush.vapidPrivateKey) return false;
  if (!vapidConfigured) {
    webpush.setVapidDetails(
      config.webPush.subject,
      config.webPush.vapidPublicKey,
      config.webPush.vapidPrivateKey,
    );
    vapidConfigured = true;
  }
  return true;
}

function toPushPayload(notification) {
  const kind = notification.kind === 'sale' ? 'sale' : notification.kind === 'pix' ? 'pix' : 'test';
  return {
    id: String(notification.id || `test:${Date.now()}`).slice(0, 160),
    kind,
    title: kind === 'sale' ? 'Venda confirmada' : kind === 'pix' ? 'Pix gerado' : 'Alertas ativados',
    body: 'Abra o painel Black Hot para ver os detalhes.',
    url: '/admin#overview',
  };
}

export async function sendAdminPush(notification, onlySubscription = null) {
  try {
    if (!configureVapid()) return { sent: 0, skipped: true, reason: 'missing_vapid_keys' };
  } catch (error) {
    console.error('[Admin notifications] VAPID config error:', error.message);
    return { sent: 0, skipped: true, reason: 'invalid_vapid_keys' };
  }

  const subscriptions = onlySubscription ? [onlySubscription] : await getAdminPushSubscriptions();
  const payload = JSON.stringify(toPushPayload(notification));
  let sent = 0;
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 3600, urgency: 'high' });
      sent += 1;
    } catch (error) {
      const statusCode = Number(error.statusCode || 0);
      if (statusCode === 404 || statusCode === 410) {
        await removeAdminPushSubscription(subscription.endpoint).catch(() => {});
      } else {
        console.warn('[Admin notifications] Push delivery failed:', statusCode || 'network error');
      }
    }
  }));
  return { sent, skipped: false };
}

export async function publishAdminNotification(notification) {
  const added = await recordAdminNotification(notification);
  if (!added) return { recorded: false, sent: 0 };
  const delivery = await sendAdminPush(notification).catch((error) => {
    console.warn('[Admin notifications] Could not dispatch push:', error.message);
    return { sent: 0, skipped: true, reason: 'dispatch_failed' };
  });
  return { recorded: true, ...delivery };
}
