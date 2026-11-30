import { config } from './config.js';

let cachedToken = null;
let tokenExpiresAt = 0; // timestamp em milissegundos

/**
 * Obtém ou renova o Bearer token na API SyncPay com retentativa.
 * @returns {Promise<string>} Bearer Access Token
 */
export async function getSyncPayAuthToken() {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt > now + 5 * 60 * 1000) {
    return cachedToken;
  }

  const { clientId, clientSecret, baseUrl } = config.syncpay;

  if (!clientId || !clientSecret) {
    throw new Error('SYNCPAY_CLIENT_ID e SYNCPAY_CLIENT_SECRET precisam estar configurados.');
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(`${baseUrl}/auth-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Falha na autenticação SyncPay [${response.status}]: ${errorBody}`);
      }

      const data = await response.json();
      const token = data.access_token || data.token;
      const expiresIn = data.expires_in || 3600;

      if (!token) {
        throw new Error(`Resposta de autenticação SyncPay inválida: ${JSON.stringify(data)}`);
      }

      cachedToken = token;
      tokenExpiresAt = Date.now() + (expiresIn * 1000);
      return cachedToken;
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  throw lastError;
}

/**
 * Cria uma cobrança Pix (Cash-In) na SyncPay com retentativa automática.
 * @param {Object} params
 * @param {number} params.amount
 * @param {string} params.description
 * @param {string} params.webhookUrl
 * @param {Object} [params.client]
 * @returns {Promise<{ identifier: string, pix_code: string }>}
 */
export async function createCashIn({ amount, description, webhookUrl, client }) {
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const token = await getSyncPayAuthToken();
      const { baseUrl } = config.syncpay;

      const payload = {
        amount: Number(amount),
        description: description || 'Acesso VIP',
        webhook_url: webhookUrl,
        client: {
          name: client?.name || 'Cliente Telegram',
          email: client?.email || 'cliente@telegram.bot',
          cpf: client?.cpf || '00000000000',
          phone: client?.phone || '11999999999',
        },
      };

      const response = await fetch(`${baseUrl}/cash-in`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        // Se for erro de token, limpa o cache para renovar
        if (response.status === 401) {
          cachedToken = null;
        }
        throw new Error(`Erro ao gerar Pix no SyncPay [${response.status}]: ${errorBody}`);
      }

      const data = await response.json();
      const identifier = data.identifier || data.id;
      const pix_code = data.pix_code;

      if (!identifier || !pix_code) {
        throw new Error(`Resposta inesperada ao criar Cash-In: ${JSON.stringify(data)}`);
      }

      return {
        identifier,
        pix_code,
        raw: data,
      };
    } catch (err) {
      lastError = err;
      cachedToken = null;
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  throw lastError;
}

/**
 * Consulta o status de uma transação pelo identifier na SyncPay.
 * @param {string} identifier
 * @returns {Promise<Object>}
 */
export async function checkTransactionStatus(identifier) {
  const token = await getSyncPayAuthToken();
  const { baseUrl } = config.syncpay;

  const response = await fetch(`${baseUrl}/transaction/${identifier}`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/json',
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Erro ao consultar status da transação [${response.status}]: ${errorText}`);
  }

  return response.json();
}
