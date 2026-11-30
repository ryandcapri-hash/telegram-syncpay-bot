import { prepareAdminRequest } from '../../src/admin.js';
import { ADMIN_PROFILES } from '../../src/profiles.js';

const responseCache = new Map();

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['GET'])) return;
  const profileId = new URL(req.url, 'http://localhost').searchParams.get('profile');
  const profile = ADMIN_PROFILES.find((item) => item.id === profileId);
  if (!profile) return res.status(400).json({ error: 'Perfil de clima inválido.' });

  const apiKey = process.env.WEATHERAPI_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Clima desativado: adicione WEATHERAPI_KEY no Vercel para ativar.' });

  const cached = responseCache.get(profile.id);
  if (cached && cached.expiresAt > Date.now()) return res.status(200).json(cached.data);

  try {
    const query = new URLSearchParams({ key: apiKey, q: profile.weatherQuery, lang: 'pt' });
    const response = await fetch(`https://api.weatherapi.com/v1/current.json?${query}`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' },
    });
    const payload = await response.json();
    if (!response.ok || payload?.error) {
      console.warn('[Clima] WeatherAPI recusou a consulta:', payload?.error?.code || response.status);
      return res.status(502).json({ error: 'Não consegui atualizar a temperatura agora.' });
    }

    const temperatureC = Number(payload.current?.temp_c);
    const feelsLikeC = Number(payload.current?.feelslike_c);
    if (!Number.isFinite(temperatureC) || !Number.isFinite(feelsLikeC)) {
      return res.status(502).json({ error: 'A temperatura não veio válida do provedor.' });
    }
    const data = {
      location: payload.location?.name || profile.location,
      temperatureC,
      feelsLikeC,
      condition: String(payload.current?.condition?.text || 'Condição indisponível').slice(0, 80),
      updatedAt: String(payload.current?.last_updated || ''),
      timezone: profile.timezone,
    };
    responseCache.set(profile.id, { data, expiresAt: Date.now() + 15 * 60 * 1000 });
    return res.status(200).json(data);
  } catch (error) {
    console.warn('[Clima] Falha na consulta de temperatura:', error.name || 'request_failed');
    return res.status(503).json({ error: 'Clima temporariamente indisponível.' });
  }
}
