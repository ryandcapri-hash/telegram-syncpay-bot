import { randomBytes } from 'node:crypto';
import { hasPersistentStorage, saveClickAttribution } from '../src/db.js';
import { getBotUsername } from '../src/telegram.js';

const TRACKING_KEYS = ['src', 'sck', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term'];

function readParameter(searchParams, name, maxLength = 300) {
  const value = searchParams.get(name);
  if (!value) return null;
  return value.trim().slice(0, maxLength) || null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!hasPersistentStorage()) {
    return res.status(503).json({
      error: 'Tracking storage is not configured. Connect Upstash Redis before using this link.',
    });
  }

  try {
    const requestUrl = new URL(req.url || '/api/track', 'https://tracking.invalid');
    const searchParams = requestUrl.searchParams;
    const trackingParameters = {};
    for (const key of TRACKING_KEYS) {
      trackingParameters[key] = readParameter(searchParams, key);
    }

    const fbclid = readParameter(searchParams, 'fbclid', 1024);
    const fbc = readParameter(searchParams, 'fbc', 1024) ||
      (fbclid ? 'fb.1.' + Date.now() + '.' + fbclid : null);
    const fbp = readParameter(searchParams, 'fbp', 256);
    const token = randomBytes(12).toString('base64url');

    await saveClickAttribution(token, {
      trackingParameters,
      fbc,
      fbp,
      capturedAt: new Date().toISOString(),
    });

    const botUsername = await getBotUsername();
    const telegramUrl = 'https://t.me/' + encodeURIComponent(botUsername) + '?start=trk_' + token;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', telegramUrl);
    return res.status(302).end();
  } catch (error) {
    console.error('[Tracking] Falha ao redirecionar para o Telegram:', error.message);
    return res.status(502).json({ error: 'Could not create the Telegram tracking link.' });
  }
}