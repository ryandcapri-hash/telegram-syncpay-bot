import { createHash } from 'node:crypto';
import { config } from './config.js';

function hashExternalId(value) {
  return createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex');
}

function resolveEventTime(charge) {
  const now = Date.now();
  const paidAt = Date.parse(charge.paidAt || '');
  const maxAge = 6 * 24 * 60 * 60 * 1000;
  if (Number.isFinite(paidAt) && paidAt <= now && now - paidAt <= maxAge) {
    return Math.floor(paidAt / 1000);
  }
  return Math.floor(now / 1000);
}

export async function sendMetaPurchaseEvent(charge) {
  const { pixelId, accessToken, apiVersion } = config.meta;
  if (!pixelId || !accessToken) {
    return { skipped: true, reason: 'missing_pixel_or_access_token' };
  }

  const identifier = String(charge.identifier || '').trim();
  const amount = Number(charge.amount);
  if (!identifier || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Dados da compra incompletos para a Meta.');
  }

  const userData = {};
  if (charge.telegramUserId) {
    userData.external_id = [hashExternalId(charge.telegramUserId)];
  }
  if (charge.fbc) userData.fbc = String(charge.fbc);
  if (charge.fbp) userData.fbp = String(charge.fbp);
  if (Object.keys(userData).length === 0) {
    throw new Error('Meta CAPI não recebeu identificador do comprador para correspondência.');
  }

  const event = {
    event_name: 'Purchase',
    event_time: resolveEventTime(charge),
    event_id: identifier,
    action_source: 'chat',
    user_data: userData,
    custom_data: {
      currency: 'BRL',
      value: amount,
      order_id: identifier,
      content_name: charge.planId || charge.planTitle || 'telegram_purchase',
    },
  };

  const body = new URLSearchParams({
    access_token: accessToken,
    data: JSON.stringify([event]),
  });

  const response = await fetch(
    'https://graph.facebook.com/' + apiVersion + '/' + encodeURIComponent(pixelId) + '/events',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
  );

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = result && result.error && result.error.code ? ', código ' + result.error.code : '';
    throw new Error('Meta CAPI respondeu HTTP ' + response.status + code + '.');
  }
  if (result.events_received === 0) {
    throw new Error('Meta CAPI recebeu a chamada, mas aceitou zero eventos.');
  }

  console.info('[Meta CAPI] Purchase aceito', {
    eventId: identifier,
    eventsReceived: result.events_received ?? null,
    fbtraceId: result.fbtrace_id ?? null,
  });
  return result;
}