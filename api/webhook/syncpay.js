import { deliverAccess } from '../../src/payment.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;

    if (!payload) {
      return res.status(400).json({ error: 'Missing webhook payload' });
    }

    const actualData = payload.data || payload;
    const identifier =
      actualData.identifier ||
      actualData.idtransaction ||
      actualData.reference_id ||
      actualData.id ||
      payload.identifier ||
      payload.id;
    const status = String(actualData.status || payload.status || '').toLowerCase().trim();

    if (!identifier) {
      console.warn('[SyncPay] Webhook recebido sem identifier.');
      return res.status(400).json({ error: 'Identifier not found in payload' });
    }

    const isApproved = ['completed', 'paid', 'approved'].includes(status);
    if (!isApproved) {
      console.info('[SyncPay] Transação ainda não aprovada', { identifier, status });
      return res.status(200).json({ message: 'Ignored status ' + status });
    }

    const paidAt =
      actualData.paid_at ||
      actualData.updated_at ||
      payload.paid_at ||
      payload.updated_at ||
      null;
    const result = await deliverAccess(identifier, {
      receivedAt: new Date().toISOString(),
      paidAt,
      rawWebhookStatus: status,
      source: 'webhook',
    });

    if (result.missingCharge) {
      console.error('[SyncPay] Pagamento aprovado sem cobrança persistida; confira a conexão Redis.', {
        identifier,
      });
      return res.status(503).json({
        error: 'Charge record not found; persistent storage is required.',
        identifier,
      });
    }

    if (result.metaError) {
      return res.status(503).json({
        error: 'Meta Purchase event delivery could not be confirmed.',
        identifier,
      });
    }
    if (result.utmifyError) {
      return res.status(503).json({
        error: 'UTMify paid order delivery could not be confirmed.',
        identifier,
      });
    }

    if (result.alreadyProcessed) {
      console.info('[SyncPay] Cobrança já processada', {
        identifier,
        metaReported: result.metaReported,
      });
      return res.status(200).json({ message: 'Charge already processed', metaReported: result.metaReported, utmifyReported: result.utmifyReported });
    }

    return res.status(200).json({
      success: true,
      identifier,
      delivered: result.delivered,
      metaReported: result.metaReported,
      utmifyReported: result.utmifyReported,
    });
  } catch (error) {
    console.error('[SyncPay] Erro ao processar webhook:', error.message);
    return res.status(500).json({ error: error.message });
  }
}
