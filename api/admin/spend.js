import { prepareAdminRequest } from '../../src/admin.js';
import { hasPersistentStorage, recordAdSpend, getCurrentDateKey } from '../../src/db.js';

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['PUT'])) return;
  if (!hasPersistentStorage()) return res.status(503).json({ error: 'Conecte o Redis para salvar o investimento em anúncios.' });

  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
      return res.status(400).json({ error: 'Informe um gasto entre R$ 0,00 e R$ 1.000.000,00.' });
    }
    const amountCents = Math.round(amount * 100);
    await recordAdSpend(getCurrentDateKey(), amountCents);
    return res.status(200).json({ ok: true, dateKey: getCurrentDateKey(), amountCents });
  } catch (error) {
    console.warn('[Admin] Não foi possível salvar o investimento em anúncios:', error.message);
    return res.status(503).json({ error: 'Não consegui salvar o investimento agora.' });
  }
}
