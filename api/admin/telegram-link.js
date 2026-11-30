import { randomBytes } from 'node:crypto';
import { prepareAdminRequest } from '../../src/admin.js';
import { hasPersistentStorage, saveAdminTelegramPairingCode, getAdminTelegramChatId, clearAdminTelegramChatId } from '../../src/db.js';
import { getBotUsername } from '../../src/telegram.js';

export default async function handler(req, res) {
  if (!prepareAdminRequest(req, res, ['GET', 'POST', 'DELETE'])) return;
  if (!hasPersistentStorage()) return res.status(503).json({ error: 'Conecte o Redis para vincular o Telegram.' });

  try {
    if (req.method === 'GET') {
      return res.status(200).json({ connected: Boolean(await getAdminTelegramChatId()) });
    }
    if (req.method === 'DELETE') {
      await clearAdminTelegramChatId();
      return res.status(200).json({ connected: false });
    }

    const code = randomBytes(16).toString('hex');
    await saveAdminTelegramPairingCode(code);
    const username = await getBotUsername();
    return res.status(200).json({
      connected: Boolean(await getAdminTelegramChatId()),
      link: `https://t.me/${username}?start=panel_${code}`,
    });
  } catch (error) {
    console.warn('[Admin] Não foi possível criar o vínculo do Telegram:', error.message);
    return res.status(503).json({ error: 'Não consegui gerar o link de conexão do Telegram.' });
  }
}
