import { getCharge } from '../../src/db.js';
import { deliverAccess } from '../../src/payment.js';
import { isPushinPayWebhookTokenValid } from '../../src/pushinpay.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const data = payload?.data || payload;
    if (!data || typeof data !== 'object') {
      return res.status(400).json({ error: 'Missing webhook payload.' });
    }

    const identifier = String(data.id || data.identifier || '').trim();
    const status = String(data.status || '').toLowerCase().trim();
    if (!identifier) {
      return res.status(400).json({ error: 'Transaction ID not found in payload.' });
    }

    const charge = await getCharge(identifier);
    if (!charge || charge.paymentProvider !== 'pushinpay') {
      return res.status(503).json({ error: 'Pushin Pay charge record not found.' });
    }

    const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'localhost'}`);
    const webhookToken = requestUrl.searchParams.get('hook_token') || '';
    if (!isPushinPayWebhookTokenValid(webhookToken, charge.pushinPayWebhookTokenHash)) {
      return res.status(401).json({ error: 'Invalid webhook authorization.' });
    }

    if (!['paid', 'completed', 'approved'].includes(status)) {
      return res.status(200).json({ message: 'Ignored status ' + status });
    }

    const paidCents = Number(data.value);
    const expectedCents = Math.round(Number(charge.amount) * 100);
    if (!Number.isFinite(paidCents) || paidCents !== expectedCents) {
      console.error('[Pushin Pay] Valor do webhook não corresponde à cobrança armazenada.');
      return res.status(400).json({ error: 'Transaction value does not match the stored charge.' });
    }

    const result = await deliverAccess(identifier, {
      receivedAt: new Date().toISOString(),
      paidAt: data.paid_at || data.updated_at || null,
      rawWebhookStatus: status,
      source: 'pushinpay_webhook',
    });

    if (result.missingCharge) {
      return res.status(503).json({ error: 'Charge record not found.' });
    }
    if (result.metaError) {
      return res.status(503).json({ error: 'Meta Purchase event delivery could not be confirmed.' });
    }
    if (result.utmifyError) {
      return res.status(503).json({ error: 'UTMify paid order delivery could not be confirmed.' });
    }
    if (result.alreadyProcessed) {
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
    console.error('[Pushin Pay] Erro ao processar webhook:', error.message);
    return res.status(500).json({ error: 'Could not process Pushin Pay webhook.' });
  }
}
