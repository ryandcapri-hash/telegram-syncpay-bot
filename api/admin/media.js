import { config } from '../../src/config.js';
import { prepareAdminRequest } from '../../src/admin.js';
import { getAdminTelegramChatId, hasPersistentStorage } from '../../src/db.js';

const MAX_MEDIA_BYTES = 2_800_000;
const ALLOWED_MEDIA = new Map([
  ['image/jpeg', { type: 'image', method: 'sendPhoto', field: 'photo' }],
  ['image/png', { type: 'image', method: 'sendPhoto', field: 'photo' }],
  ['image/webp', { type: 'image', method: 'sendPhoto', field: 'photo' }],
  ['image/gif', { type: 'gif', method: 'sendAnimation', field: 'animation' }],
  ['video/mp4', { type: 'video', method: 'sendVideo', field: 'video' }],
]);

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['POST'])) return;
  if (!hasPersistentStorage()) return res.status(503).json({ error: 'Conecte o Redis e vincule o Telegram para enviar mídia.' });
  if (!config.telegram.botToken) return res.status(503).json({ error: 'O bot do Telegram não está configurado.' });

  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const fileName = String(body?.fileName || 'arquivo').split(/[\\/]/).at(-1).slice(0, 120);
    const mediaType = ALLOWED_MEDIA.get(String(body?.mimeType || '').toLowerCase());
    const base64 = typeof body?.base64 === 'string' ? body.base64.replace(/^data:[^,]+,/, '') : '';
    if (!mediaType || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      return res.status(400).json({ error: 'Envie uma imagem JPG/PNG/WEBP/GIF ou um vídeo MP4.' });
    }
    const fileBuffer = Buffer.from(base64, 'base64');
    if (!fileBuffer.length || fileBuffer.length > MAX_MEDIA_BYTES) {
      return res.status(413).json({ error: 'O envio pelo painel aceita arquivos de até 2,8 MB. Para vídeos maiores, envie o arquivo no chat privado do bot e cole o file_id.' });
    }
    const chatId = await getAdminTelegramChatId();
    if (!chatId) return res.status(409).json({ error: 'Vincule primeiro seu Telegram no painel.' });

    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append(mediaType.field, new Blob([fileBuffer], { type: body.mimeType }), fileName || 'arquivo');
    const response = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${mediaType.method}`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(45_000),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      console.warn('[Admin] Telegram recusou o envio de mídia:', result.description || response.status);
      return res.status(502).json({ error: 'O Telegram não aceitou esse arquivo. Confira o formato e tente de novo.' });
    }

    const responseField = mediaType.type === 'image'
      ? 'photo'
      : mediaType.type === 'gif'
        ? 'animation'
        : 'video';
    const sentMedia = result.result?.[responseField];
    const fileId = Array.isArray(sentMedia) ? sentMedia.at(-1)?.file_id : sentMedia?.file_id;
    if (!fileId) return res.status(502).json({ error: 'O Telegram recebeu o arquivo, mas não retornou um identificador.' });
    return res.status(200).json({ fileId, mediaType: mediaType.type, fileName, size: fileBuffer.length });
  } catch (error) {
    console.warn('[Admin] Falha no envio de mídia:', error.message);
    return res.status(503).json({ error: 'Não consegui enviar a mídia ao Telegram agora.' });
  }
}
