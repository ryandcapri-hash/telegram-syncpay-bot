import { config } from './config.js';

const TRACKING_KEYS = ['src', 'sck', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term'];

function formatUtc(value) {
  const date = value ? new Date(value) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return safeDate.toISOString().slice(0, 19).replace('T', ' ');
}

export async function sendUtmifyPaidOrder(charge) {
  const apiToken = config.utmify.apiToken;
  if (!apiToken) return { skipped: true, reason: 'missing_api_token' };

  const orderId = String(charge.identifier || '').trim();
  const amount = Number(charge.amount);
  if (!orderId || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Dados da cobrança incompletos para a UTMify.');
  }

  const totalPriceInCents = Math.round(amount * 100);
  const reportedNetAmount = Number(charge.netAmount);
  const userCommissionInCents = Number.isFinite(reportedNetAmount) &&
    reportedNetAmount > 0 &&
    reportedNetAmount <= amount
      ? Math.round(reportedNetAmount * 100)
      : totalPriceInCents;
  const trackingParameters = {};
  for (const key of TRACKING_KEYS) {
    trackingParameters[key] = charge.trackingParameters && charge.trackingParameters[key]
      ? String(charge.trackingParameters[key])
      : null;
  }

  const body = {
    orderId,
    platform: 'TelegramSyncPay',
    paymentMethod: 'pix',
    status: 'paid',
    createdAt: formatUtc(charge.createdAt),
    approvedDate: formatUtc(charge.paidAt || charge.processedAt),
    refundedAt: null,
    customer: {
      name: charge.firstName || 'Comprador Telegram',
      email: null,
      phone: null,
      document: null,
    },
    products: [
      {
        id: charge.planId || 'telegram_access',
        name: charge.planTitle || 'Acesso Telegram',
        planId: charge.planId || null,
        planName: charge.planTitle || null,
        quantity: 1,
        priceInCents: totalPriceInCents,
      },
    ],
    trackingParameters,
    commission: {
      totalPriceInCents,
      gatewayFeeInCents: totalPriceInCents - userCommissionInCents,
      userCommissionInCents,
      currency: 'BRL',
    },
    isTest: false,
  };

  const response = await fetch('https://api.utmify.com.br/api-credentials/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-token': apiToken,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error('UTMify API respondeu HTTP ' + response.status + '.');
  }

  console.info('[UTMify] Venda paga aceita', { orderId });
  return { sent: true };
}