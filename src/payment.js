import { config } from './config.js';
import { sendMessage, createSingleUseInviteLink } from './telegram.js';
import { getCharge, markChargeAsProcessed, markChargeEventReported } from './db.js';
import { sendMetaPurchaseEvent } from './meta.js';
import { sendUtmifyPaidOrder } from './utmify.js';
import { publishAdminNotification } from './notifications.js';

export const PLANS = {
  plan_1mes: {
    id: 'plan_1mes',
    title: '1 𝖒𝖊̂𝖘 🟢',
    amount: 2.99,
  },
  plan_vitalicio: {
    id: 'plan_vitalicio',
    title: '💕 𝐕𝐢𝐭𝐚𝐥𝐢𝐜𝐢𝐨 + 𝐏𝐚𝐜𝐤 𝐁𝐨𝐧𝐮𝐬',
    amount: 4.93,
  },
  plan_extremo: {
    id: 'plan_extremo',
    title: '👹 ᕮ᙭TᖇᕮᗰO + 28 ᐯIᑭS SᕮᑕᖇᕮTOS',
    amount: 12.93,
  },
};

/**
 * Envia as conversões aprovadas e libera o acesso uma única vez.
 * @param {string} identifier
 * @param {Object} [metadata]
 */
export async function deliverAccess(identifier, metadata = {}) {
  const pendingCharge = await getCharge(identifier);
  if (pendingCharge?.hasDownsell && !config.telegram.zonaAnonimaInviteUrl) {
    throw new Error('O convite da oferta Zona Anônima não está configurado para liberar o acesso.');
  }

  const { isFirstTime, charge } = await markChargeAsProcessed(identifier, metadata);
  if (!charge) {
    return {
      delivered: false,
      alreadyProcessed: false,
      missingCharge: true,
      metaReported: false,
      metaError: null,
      utmifyReported: false,
      utmifyError: null,
    };
  }
  const eventCharge = charge;
  if (isFirstTime) {
    try {
      await publishAdminNotification({
        id: `sale:${identifier}`,
        kind: 'sale',
        title: 'Venda confirmada',
        body: 'Abra o painel Black Hot para ver os detalhes.',
        amountCents: Math.round(Number(charge.amount || 0) * 100),
        orderReference: identifier,
      });
    } catch (error) {
      console.warn('[Admin notifications] Não foi possível registrar a venda:', error.message);
    }
  }
  let metaError = null;
  let metaReported = Boolean(charge && charge.metaReportedAt);
  if (eventCharge && !metaReported) {
    try {
      const metaResult = await sendMetaPurchaseEvent(eventCharge);
      if (metaResult.skipped) {
        throw new Error('Meta CAPI está sem Pixel ID ou token de acesso.');
      }
      if (charge) {
        await markChargeEventReported(identifier, 'meta', {
          eventsReceived: metaResult.events_received,
        });
      }
      metaReported = true;
    } catch (error) {
      metaError = error.message;
      console.warn('[Meta CAPI] Falha ao reportar Purchase', {
        eventId: identifier,
        message: error.message,
      });
    }
  }

  let utmifyError = null;
  let utmifyReported = Boolean(charge && charge.utmifyReportedAt);
  if (eventCharge && !utmifyReported) {
    try {
      const utmifyResult = await sendUtmifyPaidOrder(eventCharge);
      if (utmifyResult.skipped) {
        throw new Error('UTMify está sem o token de API configurado.');
      }
      await markChargeEventReported(identifier, 'utmify');
      utmifyReported = true;
    } catch (error) {
      utmifyError = error.message;
      console.warn('[UTMify] Falha ao reportar pedido pago', {
        orderId: identifier,
        message: error.message,
      });
    }
  }

  if (!isFirstTime) {
    return {
      delivered: false,
      alreadyProcessed: true,
      charge,
      metaReported,
      metaError,
      utmifyReported,
      utmifyError,
    };
  }

  const { telegramUserId, firstName, planTitle } = charge;
  const inviteLink = await createSingleUseInviteLink(config.telegram.vipChatId, {
    name: 'VIP User ' + telegramUserId,
  });
  const inviteButtons = [{
    text: '🚀 ENTRAR NO GRUPO VIP AGORA',
    url: inviteLink,
  }];

  if (charge.hasDownsell) {
    inviteButtons.push({
      text: '🎁 ENTRAR NA ZONA ANÔNIMA',
      url: config.telegram.zonaAnonimaInviteUrl,
    });
  }

  const successMessage =
    '🎉 <b>Pagamento Confirmado com Sucesso!</b>\n\n' +
    'Parabéns, ' + (firstName || 'Membro VIP') + '! O seu plano <b>' + (planTitle || 'Acesso VIP') + '</b> foi liberado.\n\n' +
    (charge.hasDownsell
      ? '👇 <b>Use os botões abaixo para entrar no VIP e nos 6 grupos bônus:</b>'
      : '👇 <b>Clique no botão abaixo para entrar no Grupo VIP imediatamente:</b>');

  await sendMessage(telegramUserId, successMessage, {
    reply_markup: {
      inline_keyboard: inviteButtons.map((button) => [button]),
    },
  });

  return {
    delivered: true,
    alreadyProcessed: false,
    inviteLink,
    charge,
    metaReported,
    metaError,
    utmifyReported,
    utmifyError,
  };
}
