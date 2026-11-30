import { getFunnelConfig, getFunnelConfigById, hasPersistentStorage, listFunnels, saveFunnelConfig } from '../../src/db.js';
import { prepareAdminRequest, sanitizeFunnelConfig } from '../../src/admin.js';

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['GET', 'PUT'])) return;
  try {
    if (req.method === 'GET') {
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      const registry = await listFunnels();
      if (id && !registry.funnels.some((item) => item.id === id)) return res.status(404).json({ error: 'Funil não encontrado.' });
      const funnelId = id || registry.activeFunnelId || registry.funnels[0]?.id || '';
      const funnel = funnelId ? await getFunnelConfigById(funnelId) : await getFunnelConfig();
      return res.status(200).json({ funnel, funnelId, persistentStorage: hasPersistentStorage() });
    }
    if (!hasPersistentStorage()) {
      return res.status(503).json({ error: 'Conecte o Redis do projeto para salvar alterações do funil.' });
    }
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const funnel = sanitizeFunnelConfig(body?.funnel || body);
    const funnelId = body?.funnelId || null;
    await saveFunnelConfig(funnel, funnelId);
    return res.status(200).json({ ok: true, funnel, funnelId: funnelId || null, registry: await listFunnels() });
  } catch (error) {
    console.warn('[Admin] Configuração de funil rejeitada:', error.message);
    return res.status(400).json({ error: 'A configuração enviada não é válida.' });
  }
}
