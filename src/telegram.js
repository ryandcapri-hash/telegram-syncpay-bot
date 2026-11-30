import { config } from './config.js';

/**
 * Executa uma chamada à API do Telegram Bot.
 * @param {string} method - Método da API (ex: 'sendMessage', 'createChatInviteLink', 'sendVideo', 'sendPhoto')
 * @param {Object} body - Parâmetros da requisição
 * @returns {Promise<any>}
 */
let cachedBotUsername = null;

export async function getBotUsername() {
  if (cachedBotUsername) return cachedBotUsername;
  const bot = await callTelegramApi('getMe');
  if (!bot || !bot.username) throw new Error('O Telegram não retornou o username do bot.');
  cachedBotUsername = bot.username;
  return cachedBotUsername;
}

export async function callTelegramApi(method, body = {}) {
  const { botToken } = config.telegram;

  if (!botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN não está configurado.');
  }

  const url = `https://api.telegram.org/bot${botToken}/${method}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await response.json();

  if (!data.ok) {
    throw new Error(`Telegram API Error [${method}]: ${data.description || JSON.stringify(data)}`);
  }

  return data.result;
}

/**
 * Envia uma mensagem de texto para um chat no Telegram.
 * @param {string|number} chatId
 * @param {string} text
 * @param {Object} [options]
 */
export async function sendMessage(chatId, text, options = {}) {
  return callTelegramApi('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: options.parse_mode || 'HTML',
    reply_markup: options.reply_markup,
    disable_web_page_preview: options.disable_web_page_preview ?? true,
  });
}

/**
 * Envia um vídeo com legenda e botões interativos.
 * @param {string|number} chatId
 * @param {string} video - file_id do Telegram ou URL do vídeo
 * @param {string} caption
 * @param {Object} [options]
 */
export async function sendVideo(chatId, video, caption, options = {}) {
  return callTelegramApi('sendVideo', {
    chat_id: chatId,
    video,
    caption,
    parse_mode: options.parse_mode || 'HTML',
    reply_markup: options.reply_markup,
  });
}

/**
 * Envia uma foto com legenda e botões interativos.
 * @param {string|number} chatId
 * @param {string} photo - file_id do Telegram ou URL
 * @param {string} caption
 * @param {Object} [options]
 */
export async function sendPhoto(chatId, photo, caption, options = {}) {
  return callTelegramApi('sendPhoto', {
    chat_id: chatId,
    photo,
    caption,
    parse_mode: options.parse_mode || 'HTML',
    reply_markup: options.reply_markup,
  });
}

export async function sendAnimation(chatId, animation, caption, options = {}) {
  return callTelegramApi('sendAnimation', {
    chat_id: chatId,
    animation,
    caption,
    parse_mode: options.parse_mode || 'HTML',
    reply_markup: options.reply_markup,
  });
}

/**
 * Responde a uma callback query sem travar a execução caso expire.
 * @param {string} callbackQueryId
 * @param {string} [text]
 * @param {boolean} [showAlert]
 */
export async function answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
  try {
    return await callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text,
      show_alert: showAlert,
    });
  } catch (err) {
    console.warn('answerCallbackQuery não bloqueante ignorado:', err.message);
    return null;
  }
}

/**
 * Cria um link de convite único com member_limit: 1 no chat VIP.
 * @param {string|number} chatId - ID do grupo ou canal VIP
 * @param {Object} [options]
 * @returns {Promise<string>} O link de convite gerado (invite_link)
 */
export async function createSingleUseInviteLink(chatId = config.telegram.vipChatId, options = {}) {
  if (!chatId) {
    throw new Error('VIP_CHAT_ID não está configurado.');
  }

  const result = await callTelegramApi('createChatInviteLink', {
    chat_id: chatId,
    member_limit: 1, // Exclusivo: apenas 1 membro pode usar
    name: options.name || `VIP-${Date.now()}`,
    expire_date: options.expireDate, // Opcional (timestamp unix)
  });

  return result.invite_link;
}
