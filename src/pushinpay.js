import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

function authHeaders() {
  if (!config.pushinpay.token) {
    throw new Error('PUSHINPAY_TOKEN não está configurado.');
  }
  return {
    Authorization: `Bearer ${config.pushinpay.token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

async function readResponse(response) {
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch {}
  if (!response.ok) {
    throw new Error(`Pushin Pay respondeu HTTP ${response.status}.`);
  }
  return data;
}

export async function createPushinPayPix({ amount, webhookUrl }) {
  const reais = Number(amount);
  const cents = Math.round(reais * 100);
  if (!Number.isFinite(reais) || cents < 50) {
    throw new Error('O valor do Pix precisa ser de pelo menos R$ 0,50.');
  }

  const response = await fetch(`${config.pushinpay.baseUrl}/pix/cashIn`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ value: cents, webhook_url: webhookUrl }),
  });
  const data = await readResponse(response);
  const identifier = data.id || data.identifier;
  const pix_code = data.qr_code || data.pix_code;
  if (!identifier || !pix_code) {
    throw new Error('A resposta da Pushin Pay não trouxe o ID e o código Pix.');
  }

  return { identifier: String(identifier), pix_code: String(pix_code), raw: data };
}

export async function checkPushinPayTransactionStatus(identifier) {
  const id = encodeURIComponent(String(identifier || '').trim());
  if (!id) throw new Error('ID da transação Pushin Pay ausente.');
  const response = await fetch(`${config.pushinpay.baseUrl}/transaction/${id}`, {
    method: 'GET',
    headers: authHeaders(),
  });
  return readResponse(response);
}

export function createPushinPayWebhookToken() {
  return randomBytes(32).toString('base64url');
}

export function hashPushinPayWebhookToken(token) {
  return createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

export function isPushinPayWebhookTokenValid(receivedToken, expectedHash) {
  if (typeof receivedToken !== 'string' || typeof expectedHash !== 'string') return false;
  const receivedHash = Buffer.from(hashPushinPayWebhookToken(receivedToken), 'hex');
  const expectedHashBytes = Buffer.from(expectedHash, 'hex');
  return receivedHash.length === expectedHashBytes.length && timingSafeEqual(receivedHash, expectedHashBytes);
}
