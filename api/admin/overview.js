import { getCurrentDateKey, getDailyFunnelStats, getFunnelConfig, getFunnelConfigById, getRevenueHistory, hasPersistentStorage, listFunnels } from '../../src/db.js';
import { prepareAdminRequest } from '../../src/admin.js';
import { publicAdminProfiles } from '../../src/profiles.js';

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['GET'])) return;
  try {
    const days = Number(new URL(req.url, 'http://localhost').searchParams.get('days')) || 30;
    const dateKey = getCurrentDateKey();
    const [stats, registry, history] = await Promise.all([
      getDailyFunnelStats(dateKey),
      listFunnels(),
      getRevenueHistory(days),
    ]);
    const funnelId = registry.activeFunnelId || registry.funnels[0]?.id || '';
    const funnel = funnelId ? await getFunnelConfigById(funnelId) : await getFunnelConfig();
    const numericStats = Object.fromEntries(
      Object.entries(stats || {}).map(([key, value]) => [key, Number(value) || 0])
    );
    return res.status(200).json({
      date: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'full' }).format(new Date()),
      dateKey,
      timezone: 'America/Sao_Paulo',
      persistentStorage: hasPersistentStorage(),
      stats: numericStats,
      funnel,
      funnelId,
      funnels: registry.funnels,
      activeFunnelId: registry.activeFunnelId,
      botId: registry.botId,
      history,
      profiles: publicAdminProfiles(),
    });
  } catch (error) {
    console.error('[Admin] Falha ao carregar o painel:', error.message);
    return res.status(503).json({ error: 'Não foi possível carregar os dados do painel.' });
  }
}
