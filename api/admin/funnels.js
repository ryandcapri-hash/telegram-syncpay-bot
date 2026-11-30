import { createFunnel, hasPersistentStorage, listFunnels, renameFunnel, setFunnelActive } from '../../src/db.js';
import { prepareAdminRequest } from '../../src/admin.js';

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['GET', 'POST', 'PATCH'])) return;
  try {
    if (req.method === 'GET') {
      const registry = await listFunnels();
      return res.status(200).json({ ...registry, persistentStorage: hasPersistentStorage() });
    }
    if (!hasPersistentStorage()) {
      return res.status(503).json({ error: 'O Redis precisa estar conectado para salvar os funis.' });
    }

    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const action = String(body?.action || '');

    if (req.method === 'POST') {
      if (!['create', 'duplicate'].includes(action)) return res.status(400).json({ error: 'Ação de funil inválida.' });
      const created = await createFunnel({ name: body?.name, sourceId: body?.sourceId, duplicate: action === 'duplicate' });
      return res.status(201).json({ ...created, persistentStorage: true });
    }

    if (action === 'rename') {
      const registry = await renameFunnel(String(body?.id || ''), body?.name);
      return res.status(200).json({ ...registry, persistentStorage: true });
    }
    if (action === 'activate' || action === 'deactivate') {
      const registry = await setFunnelActive(String(body?.id || ''), action === 'activate');
      return res.status(200).json({ ...registry, persistentStorage: true });
    }
    return res.status(400).json({ error: 'Ação de funil inválida.' });
  } catch (error) {
    console.warn('[Admin] Ação em funil recusada:', error.message);
    return res.status(400).json({ error: error.message || 'Não foi possível atualizar o funil.' });
  }
}
