import { config } from '../../src/config.js';
import { sendMessage, sendVideo, sendPhoto, sendAnimation, answerCallbackQuery, callTelegramApi } from '../../src/telegram.js';
import { createCashIn as createSyncPayCashIn, checkTransactionStatus as checkSyncPayTransactionStatus } from '../../src/syncpay.js';
import { createPushinPayPix, checkPushinPayTransactionStatus, createPushinPayWebhookToken, hashPushinPayWebhookToken } from '../../src/pushinpay.js';
import {
  saveCharge,
  getCharge,
  claimPushinPayStatusCheck,
  takeClickAttribution,
  saveTelegramAttribution,
  getTelegramAttribution,
  getFunnelConfig,
  getFunnelConfigById,
  getActiveFunnelId,
  recordFunnelEvent,
  saveFlowSession,
  getFlowSession,
  clearFlowSession,
  addFlowTag,
  getAdminTelegramChatId,
  setAdminTelegramChatId,
  consumeAdminTelegramPairingCode,
} from '../../src/db.js';
import { PLANS, deliverAccess } from '../../src/payment.js';
import { publishAdminNotification } from '../../src/notifications.js';

// IDs oficiais para entrega instantânea pelo próprio bot
const OFFICIAL_VIDEO_FILE_ID = 'BAACAgEAAyEGAAMBXIUobAADA2sIlg71eqZ_P494WToJbuI6ZJqFAALJCQAC3QpJRLAE2_k0rE6HPQQ';
const BLINDAGEM_PHOTO_FILE_ID = 'AgACAgEAAyEGAAMBXIUobAADBGsIpS-5sxHPrhbm_SSyNF9T_aU_AAJlDWsb3QpJRE5ypjGRGj_zAQADAgADeQADPQQ';

function selectedPlanId(data) {
  if (data.includes('plan_vitalicio')) return 'plan_vitalicio';
  if (data.includes('plan_extremo')) return 'plan_extremo';
  return 'plan_1mes';
}

function resolvePlan(funnel, planId) {
  const saved = funnel.plans?.find((plan) => plan.id === planId);
  const fallback = PLANS[planId] || PLANS.plan_1mes;
  return saved || { ...fallback, active: true };
}

function formatAmount(amount) {
  return Number(amount).toFixed(2).replace('.', ',');
}

function createPaymentPix(params) {
  return config.paymentProvider === 'pushinpay'
    ? createPushinPayPix(params)
    : createSyncPayCashIn(params);
}

function checkPaymentTransactionStatus(identifier, provider = config.paymentProvider) {
  return provider === 'pushinpay'
    ? checkPushinPayTransactionStatus(identifier)
    : checkSyncPayTransactionStatus(identifier);
}

async function showZonaAnonimaOffer(chatId, planId, offer) {
  if (!offer) offer = (await getFunnelConfig()).offers.zonaAnonima;
  if (!offer.active || !config.telegram.zonaAnonimaInviteUrl) return false;
  const caption = offer.message;
  const replyMarkup = {
    inline_keyboard: [[
      { text: offer.acceptLabel || 'EU QUERO', callback_data: `downsell_${planId}_yes` },
      { text: offer.declineLabel || 'NÃO QUERO', callback_data: `downsell_${planId}_no` },
    ]],
  };

  try {
    await sendVideo(chatId, `${config.app.baseUrl}/zonaanonima.mp4`, caption, { reply_markup: replyMarkup });
  } catch (error) {
    console.error('[Zona Anônima] Falha ao enviar o vídeo:', error.message);
    await sendMessage(chatId, caption, { reply_markup: replyMarkup });
  }
  return true;
}

async function showActivationOffer(chatId, plan, offer) {
  await sendMessage(chatId, offer.message, {
    reply_markup: {
      inline_keyboard: [[
        { text: offer.acceptLabel || `Adicionar · R$ ${formatAmount(offer.amount)}`, callback_data: `activation_${plan.id}_yes` },
      ], [
        { text: offer.declineLabel || 'Continuar sem adicional', callback_data: `activation_${plan.id}_no` },
      ]],
    },
  });
}

async function createPixCheckout(chatId, from, plan, extras = {}) {
  const funnel = extras.funnelId ? await getFunnelConfigById(extras.funnelId) : await getFunnelConfig();
  const selectedItems = [];
  if (extras.hasBlindagem && funnel.offers.blindagem.active) selectedItems.push({ id: 'blindagem', title: funnel.offers.blindagem.title, amount: Number(funnel.offers.blindagem.amount), offerKey: 'blindagem' });
  if (extras.hasDownsell && funnel.offers.zonaAnonima.active && config.telegram.zonaAnonimaInviteUrl) selectedItems.push({ id: 'zonaAnonima', title: funnel.offers.zonaAnonima.title, amount: Number(funnel.offers.zonaAnonima.amount), offerKey: 'zonaAnonima' });
  if (extras.hasActivation && funnel.offers.ativacao.active) selectedItems.push({ id: 'ativacao', title: funnel.offers.ativacao.title, amount: Number(funnel.offers.ativacao.amount), offerKey: 'ativacao' });
  for (const item of Array.isArray(extras.flowOffers) ? extras.flowOffers : []) {
    const offerKey = ['blindagem', 'zonaAnonima', 'ativacao'].includes(item.offerKey) ? item.offerKey : '';
    if (offerKey === 'zonaAnonima' && !config.telegram.zonaAnonimaInviteUrl) continue;
    const normalized = {
      id: String(item.id || offerKey || 'extra').slice(0, 24),
      title: String(item.title || 'Adicional').slice(0, 80),
      amount: Math.max(0, Math.round(Number(item.amount || 0) * 100) / 100),
      offerKey,
    };
    const oldIndex = selectedItems.findIndex((selected) => selected.id === normalized.id || (offerKey && selected.offerKey === offerKey));
    if (oldIndex >= 0) selectedItems[oldIndex] = normalized;
    else selectedItems.push(normalized);
  }
  const hasBlindagem = selectedItems.some((item) => item.offerKey === 'blindagem');
  const hasDownsell = selectedItems.some((item) => item.offerKey === 'zonaAnonima');
  const hasActivation = selectedItems.some((item) => item.offerKey === 'ativacao');
  const labels = selectedItems.map((item) => item.title);
  const offerDescription = [plan.title, ...labels].join(' + ');
  const extraAmount = selectedItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const finalAmount = Number((Number(plan.amount) + extraAmount).toFixed(2));
  if (!Number.isFinite(finalAmount) || finalAmount > 10000) {
    await sendMessage(chatId, 'O total deste pedido excede o limite configurado. Avise o suporte para revisar o fluxo.');
    return;
  }

  let loadingMsg = null;
  try {
    loadingMsg = await sendMessage(chatId,
      `⏳ <b>Gerando sua cobrança Pix...</b>\n<i>Aguarde alguns segundos.</i>`);
  } catch {}

  try {
    const webhookPath = config.paymentProvider === 'pushinpay' ? 'pushinpay' : 'syncpay';
    const pushinPayWebhookToken = config.paymentProvider === 'pushinpay' ? createPushinPayWebhookToken() : '';
    const webhookUrl = `${config.app.baseUrl}/api/webhook/${webhookPath}${pushinPayWebhookToken ? `?hook_token=${encodeURIComponent(pushinPayWebhookToken)}` : ''}`;
    const clientData = {
      name: `${from.first_name || ''} ${from.last_name || ''}`.trim() || 'Comprador Telegram',
      email: from.username ? `${from.username}@telegram.user` : `tg_${from.id}@cliente.pix`,
      phone: '11999999999',
      cpf: '00000000000',
    };
    const { identifier, pix_code } = await createPaymentPix({
      amount: finalAmount,
      description: `${offerDescription} - TG: ${from.id}`,
      webhookUrl,
      client: clientData,
    });

    let attribution = null;
    try {
      attribution = await getTelegramAttribution(from.id);
    } catch (error) {
      console.warn('[Tracking] Não foi possível ler a origem da venda:', error.message);
    }

    await saveCharge(identifier, {
      telegramUserId: from.id,
      chatId,
      username: from.username || null,
      firstName: from.first_name || null,
      amount: finalAmount,
      planId: plan.id,
      planTitle: offerDescription,
      paymentProvider: config.paymentProvider,
      pushinPayWebhookTokenHash: pushinPayWebhookToken ? hashPushinPayWebhookToken(pushinPayWebhookToken) : null,
      hasBlindagem,
      hasDownsell,
      hasActivation,
      flowOffers: selectedItems,
      trackingParameters: attribution ? attribution.trackingParameters : null,
      fbc: attribution ? attribution.fbc : null,
      fbp: attribution ? attribution.fbp : null,
      status: 'PENDING',
    });
    await recordFunnelEvent('pix_created', extras.eventId || '');
    try {
      await publishAdminNotification({
        id: `pix:${identifier}`,
        kind: 'pix',
        title: 'Pix gerado',
        body: 'Abra o painel Black Hot para ver os detalhes.',
        amountCents: Math.round(Number(finalAmount) * 100),
        orderReference: identifier,
      });
    } catch (error) {
      console.warn('[Admin notifications] Não foi possível registrar o Pix gerado:', error.message);
    }

    if (loadingMsg?.message_id) {
      try { await callTelegramApi('deleteMessage', { chat_id: chatId, message_id: loadingMsg.message_id }); } catch {}
    }

    const pixMessage =
      `✅ <b>Cobrança Pix gerada</b>\n\n` +
      `📦 <b>Pedido:</b> ${offerDescription}\n` +
      `💵 <b>Total:</b> R$ ${formatAmount(finalAmount)}\n` +
      `🆔 <b>ID:</b> <code>${identifier}</code>\n\n` +
      `📋 <b>Pix Copia e Cola:</b>\n<code>${pix_code}</code>\n\n` +
      `⚡ Após a confirmação do pagamento, o acesso será liberado automaticamente.`;
    await sendMessage(chatId, pixMessage, {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📋 Copiar Pix', copy_text: { text: pix_code } }],
          [{ text: '✅ Já paguei', callback_data: `check_payment_${identifier}` }],
        ],
      },
    });
  } catch (err) {
    console.error('Erro ao gerar cobrança Pix:', err.message);
    if (loadingMsg?.message_id) {
      try { await callTelegramApi('deleteMessage', { chat_id: chatId, message_id: loadingMsg.message_id }); } catch {}
    }
    await sendMessage(chatId,
      `⚠️ Não consegui gerar o Pix agora. Tente novamente em alguns instantes.`);
  }
}

function getFlowNode(flow, nodeId) {
  return flow.nodes?.find((node) => node.id === nodeId) || null;
}

function flowKeyboard(buttons) {
  return buttons?.length ? { inline_keyboard: buttons.map((button) => [button]) } : undefined;
}

async function sendFlowContent(chatId, node, replyMarkup) {
  const message = String(node.message || '');
  let media = node.media?.fileId || '';
  let mediaType = node.media?.type || 'none';
  if (!media && node.type === 'plans') {
    media = config.telegram.videoFileId || OFFICIAL_VIDEO_FILE_ID;
    mediaType = 'video';
  } else if (!media && node.type === 'offer' && node.offerKey === 'zonaAnonima' && config.app.baseUrl) {
    media = `${config.app.baseUrl}/zonaanonima.mp4`;
    mediaType = 'video';
  }

  if (media && mediaType !== 'none') {
    const caption = message.length <= 1024 ? message : '';
    const options = { reply_markup: caption ? replyMarkup : undefined };
    try {
      if (mediaType === 'image') await sendPhoto(chatId, media, caption, options);
      else if (mediaType === 'gif') await sendAnimation(chatId, media, caption, options);
      else await sendVideo(chatId, media, caption, options);
      if (message.length > 1024) await sendMessage(chatId, message, { reply_markup: replyMarkup });
      return;
    } catch (error) {
      console.warn('[Funil] Não consegui enviar a mídia da etapa:', node.id, error.message);
    }
  }
  if (message || replyMarkup) await sendMessage(chatId, message || ' ', { reply_markup: replyMarkup });
}

async function runFunnelFlow({ chatId, from, nodeId, context = {}, eventId = '' }) {
  const funnelId = context.funnelId || await getActiveFunnelId();
  if (!funnelId) {
    await clearFlowSession(from.id);
    await sendMessage(chatId, 'O funil está pausado no momento. Tente novamente mais tarde.');
    return;
  }
  const funnel = await getFunnelConfigById(funnelId);
  const flow = funnel.flow;
  const sessionContext = {
    ...context,
    funnelId,
    offerItems: Array.isArray(context.offerItems) ? context.offerItems : [],
  };
  let currentId = nodeId;

  for (let step = 0; step < 20 && currentId; step += 1) {
    const node = getFlowNode(flow, currentId);
    if (!node) {
      await clearFlowSession(from.id);
      await sendMessage(chatId, 'Este caminho do funil foi alterado. Use /start para recomeçar.');
      return;
    }

    if (node.type === 'start') {
      currentId = node.nextNodeId;
      continue;
    }

    if (node.type === 'plans') {
      const activePlans = funnel.plans.filter((plan) => plan.active);
      if (!activePlans.length) {
        await sendMessage(chatId, 'No momento não há planos disponíveis.');
        await clearFlowSession(from.id);
        return;
      }
      const buttons = activePlans.map((plan) => ({
        text: `${plan.title} · R$ ${formatAmount(plan.amount)}`,
        callback_data: `flow|${node.id}|p|${plan.id}`,
      }));
      await sendFlowContent(chatId, node, flowKeyboard(buttons));
      await saveFlowSession(from.id, { currentNodeId: node.id, context: sessionContext });
      return;
    }

    if (node.type === 'message') {
      const buttons = (node.buttons || []).map((button) => ({
        text: button.label,
        callback_data: `flow|${node.id}|b|${button.id}`,
      }));
      if (buttons.length) {
        await sendFlowContent(chatId, node, flowKeyboard(buttons));
        await saveFlowSession(from.id, { currentNodeId: node.id, context: sessionContext });
        return;
      }
      await sendFlowContent(chatId, node);
      currentId = node.nextNodeId;
      continue;
    }

    if (node.type === 'offer') {
      if (!node.active || (node.offerKey === 'zonaAnonima' && !config.telegram.zonaAnonimaInviteUrl)) {
        sessionContext.lastChoice = 'declined';
        currentId = node.declineNextNodeId;
        continue;
      }
      await recordFunnelEvent(`${node.offerKey || node.id}_viewed`, eventId);
      const buttons = [
        { text: node.acceptLabel || 'Adicionar', callback_data: `flow|${node.id}|a` },
        { text: node.declineLabel || 'Continuar', callback_data: `flow|${node.id}|d` },
      ];
      await sendFlowContent(chatId, node, flowKeyboard(buttons));
      await saveFlowSession(from.id, { currentNodeId: node.id, context: sessionContext });
      return;
    }

    if (node.type === 'condition') {
      let actual = '';
      if (node.field === 'lastChoice') actual = sessionContext.lastChoice || '';
      if (node.field === 'hasPlan') actual = sessionContext.planId || '';
      if (node.field === 'hasOffer') actual = sessionContext.offerItems.some((item) => !node.value || item.id === node.value || item.offerKey === node.value || item.title === node.value) ? node.value || 'true' : '';
      if (node.field === 'lastReply') actual = sessionContext.lastReply || '';
      const expected = String(node.value || '').toLowerCase();
      const normalized = String(actual).toLowerCase();
      const passed = node.operator === 'not_empty' ? Boolean(actual)
        : node.operator === 'contains' ? normalized.includes(expected)
          : normalized === expected;
      currentId = passed ? node.trueNextNodeId : node.falseNextNodeId;
      continue;
    }

    if (node.type === 'wait') {
      await sendFlowContent(chatId, node);
      await saveFlowSession(from.id, { currentNodeId: node.id, context: sessionContext });
      return;
    }

    if (node.type === 'tag') {
      await addFlowTag(from.id, node.tag || 'novo');
      sessionContext.lastTag = node.tag || 'novo';
      currentId = node.nextNodeId;
      continue;
    }

    if (node.type === 'payment') {
      const plan = funnel.plans.find((item) => item.id === sessionContext.planId && item.active);
      if (!plan) {
        await clearFlowSession(from.id);
        await sendMessage(chatId, 'Não encontrei um plano ativo neste caminho. Use /start para escolher de novo.');
        return;
      }
      await clearFlowSession(from.id);
      await createPixCheckout(chatId, from, plan, { flowOffers: sessionContext.offerItems, eventId, funnelId });
      return;
    }

    if (node.type === 'end') {
      await sendFlowContent(chatId, node);
      await clearFlowSession(from.id);
      return;
    }
  }

  if (currentId) {
    await clearFlowSession(from.id);
    await sendMessage(chatId, 'O fluxo excedeu o limite de etapas automáticas. Use /start para recomeçar.');
  } else {
    await clearFlowSession(from.id);
  }
}

async function handleFlowCallback({ data, chatId, from, eventId }) {
  const [, nodeId, action, itemId] = String(data).split('|');
  const session = await getFlowSession(from.id);
  if (!session || session.currentNodeId !== nodeId) {
    await sendMessage(chatId, 'Este botão expirou. Use /start para abrir o fluxo novamente.');
    return true;
  }

  const funnel = session.context?.funnelId
    ? await getFunnelConfigById(session.context.funnelId)
    : await getFunnelConfig();
  const node = getFlowNode(funnel.flow, nodeId);
  if (!node) {
    await clearFlowSession(from.id);
    await sendMessage(chatId, 'Esta etapa não está mais disponível. Use /start para recomeçar.');
    return true;
  }
  const context = { ...(session.context || {}), offerItems: Array.isArray(session.context?.offerItems) ? session.context.offerItems : [] };
  let nextNodeId = '';

  if (node.type === 'plans' && action === 'p') {
    const plan = funnel.plans.find((item) => item.id === itemId && item.active);
    if (!plan) {
      await sendMessage(chatId, 'Esse plano não está mais disponível. Use /start para ver os planos atuais.');
      await clearFlowSession(from.id);
      return true;
    }
    context.planId = plan.id;
    context.lastChoice = plan.id;
    await recordFunnelEvent('plan_selected', eventId);
    nextNodeId = node.nextNodeId;
  } else if (node.type === 'offer' && (action === 'a' || action === 'd')) {
    const accepted = action === 'a';
    context.lastChoice = accepted ? 'accepted' : 'declined';
    if (node.offerKey) await recordFunnelEvent(`${node.offerKey}_${accepted ? 'accepted' : 'declined'}`, eventId);
    if (accepted) {
      context.offerItems = context.offerItems.filter((item) => item.id !== node.id && (!node.offerKey || item.offerKey !== node.offerKey));
      context.offerItems.push({ id: node.id, offerKey: node.offerKey || '', title: node.title, amount: Number(node.amount || 0) });
    }
    nextNodeId = accepted ? node.acceptNextNodeId : node.declineNextNodeId;
  } else if (node.type === 'message' && action === 'b') {
    const button = node.buttons?.find((item) => item.id === itemId);
    if (!button) {
      await sendMessage(chatId, 'Este botão não está mais disponível. Use /start para recomeçar.');
      await clearFlowSession(from.id);
      return true;
    }
    if (button.action === 'select_plan') {
      const plan = funnel.plans.find((item) => item.id === button.planId && item.active);
      if (!plan) {
        await sendMessage(chatId, 'O plano deste botão está indisponível. Use /start para ver as opções atuais.');
        await clearFlowSession(from.id);
        return true;
      }
      context.planId = plan.id;
      await recordFunnelEvent('plan_selected', eventId);
    } else if (button.action === 'add_offer' && Number(button.amount) > 0) {
      context.offerItems = context.offerItems.filter((item) => item.id !== `${node.id}_${button.id}`);
      context.offerItems.push({ id: `${node.id}_${button.id}`, title: button.itemTitle || button.label, amount: Number(button.amount) });
      context.lastChoice = 'accepted';
    } else if (button.action === 'accept') context.lastChoice = 'accepted';
    else if (button.action === 'decline') context.lastChoice = 'declined';
    else context.lastChoice = button.id;
    nextNodeId = button.nextNodeId;
  } else {
    await sendMessage(chatId, 'Este botão não corresponde mais a esta etapa. Use /start para recomeçar.');
    await clearFlowSession(from.id);
    return true;
  }

  await runFunnelFlow({ chatId, from, nodeId: nextNodeId, context, eventId });
  return true;
}

async function handleConfiguredFunnelCallback({ data, chatId, from, eventId }) {
  if (data.startsWith('select_plan_') || data.startsWith('buy_plan_')) {
    await recordFunnelEvent('plan_selected', eventId);
    const funnel = await getFunnelConfig();
    const plan = resolvePlan(funnel, selectedPlanId(data));
    if (!plan.active) {
      await sendMessage(chatId, 'Esse plano está temporariamente indisponível. Escolha outro plano.');
      return true;
    }
    if (!funnel.offers.blindagem.active) {
      await createPixCheckout(chatId, from, plan, { eventId });
      return true;
    }

    await recordFunnelEvent('blindagem_viewed', eventId);
    const offer = funnel.offers.blindagem;
    const markup = {
      inline_keyboard: [
        [{ text: offer.acceptLabel || `Adicionar · R$ ${formatAmount(offer.amount)}`, callback_data: `checkout_${plan.id}_with_blindagem` }],
        [{ text: offer.declineLabel || 'Continuar sem blindagem', callback_data: `checkout_${plan.id}_no_blindagem` }],
      ],
    };
    try {
      await sendPhoto(chatId, BLINDAGEM_PHOTO_FILE_ID, offer.message, { reply_markup: markup });
    } catch (error) {
      console.warn('Falha ao enviar imagem da Blindagem:', error.message);
      await sendMessage(chatId, offer.message, { reply_markup: markup });
    }
    return true;
  }

  if (data.startsWith('checkout_') && data.endsWith('_with_blindagem')) {
    const funnel = await getFunnelConfig();
    const plan = resolvePlan(funnel, selectedPlanId(data));
    await recordFunnelEvent('blindagem_accepted', eventId);
    if (funnel.offers.ativacao.active) {
      await recordFunnelEvent('ativacao_viewed', eventId);
      await showActivationOffer(chatId, plan, funnel.offers.ativacao);
      return true;
    }
    await createPixCheckout(chatId, from, plan, { hasBlindagem: true, eventId });
    return true;
  }

  if (data.startsWith('checkout_') && data.endsWith('_no_blindagem')) {
    await recordFunnelEvent('blindagem_declined', eventId);
    const funnel = await getFunnelConfig();
    const plan = resolvePlan(funnel, selectedPlanId(data));
    const shown = await showZonaAnonimaOffer(chatId, plan.id, funnel.offers.zonaAnonima);
    if (shown) await recordFunnelEvent('zona_anonima_viewed', eventId);
    else await createPixCheckout(chatId, from, plan, { eventId });
    return true;
  }

  if (data.startsWith('downsell_')) {
    const accepted = data.endsWith('_yes');
    await recordFunnelEvent(accepted ? 'zona_anonima_accepted' : 'zona_anonima_declined', eventId);
    const funnel = await getFunnelConfig();
    const plan = resolvePlan(funnel, selectedPlanId(data));
    await createPixCheckout(chatId, from, plan, { hasDownsell: accepted, eventId });
    return true;
  }

  if (data.startsWith('activation_')) {
    const accepted = data.endsWith('_yes');
    await recordFunnelEvent(accepted ? 'ativacao_accepted' : 'ativacao_declined', eventId);
    const funnel = await getFunnelConfig();
    const plan = resolvePlan(funnel, selectedPlanId(data));
    await createPixCheckout(chatId, from, plan, { hasBlindagem: true, hasActivation: accepted, eventId });
    return true;
  }

  return false;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;

    if (!update) {
      return res.status(400).json({ error: 'Missing update body' });
    }
    const eventId = update.update_id !== undefined ? String(update.update_id) : '';

    // 1. Mensagens comuns e controle do construtor
    if (update.message) {
      const { chat, text, video, photo, animation, from } = update.message;
      const startMatch = text && text.trim().match(/^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{1,64}))?/i);
      const startPayload = startMatch?.[1] || '';

      if (startMatch && startPayload.startsWith('panel_')) {
        const code = startPayload.slice('panel_'.length);
        const valid = await consumeAdminTelegramPairingCode(code);
        if (valid) {
          await setAdminTelegramChatId(chat.id);
          await sendMessage(chat.id, '✅ Telegram conectado ao painel. Você já pode enviar imagens, GIFs e vídeos por aqui para receber o file_id.');
        } else {
          await sendMessage(chat.id, 'Esse link de conexão expirou. Gere um novo no painel.');
        }
        return res.status(200).json({ ok: true });
      }

      if (startMatch && startPayload.startsWith('trk_') && from?.id) {
        try {
          const attribution = await takeClickAttribution(startPayload.slice(4));
          if (attribution) await saveTelegramAttribution(from.id, attribution);
        } catch (error) {
          console.warn('[Tracking] Não foi possível guardar a origem do clique:', error.message);
        }
      }

      if (startMatch) {
        await recordFunnelEvent('starts', eventId);
        await clearFlowSession(from.id);
        const funnelId = await getActiveFunnelId();
        if (!funnelId) {
          await clearFlowSession(from.id);
          await sendMessage(chat.id, 'O bot está temporariamente pausado para novas entradas. Tente novamente mais tarde.');
          return res.status(200).json({ ok: true });
        }
        const funnel = await getFunnelConfigById(funnelId);
        await runFunnelFlow({ chatId: chat.id, from, nodeId: funnel.flow.startNodeId, context: { offerItems: [], funnelId }, eventId });
        return res.status(200).json({ ok: true });
      }

      const adminChatId = await getAdminTelegramChatId();
      if (String(chat.id) === String(adminChatId)) {
        const mediaFileId = video?.file_id || animation?.file_id || photo?.at(-1)?.file_id;
        if (mediaFileId) {
          const mediaLabel = video ? 'Vídeo' : animation ? 'GIF' : 'Imagem';
          await sendMessage(chat.id, '✅ ' + mediaLabel + ' recebido. Copie este file_id para uma etapa do fluxo:\n\n<code>' + mediaFileId + '</code>');
          return res.status(200).json({ ok: true });
        }
      }

      if (text && from?.id) {
        const session = await getFlowSession(from.id);
        const funnel = session?.context?.funnelId
          ? await getFunnelConfigById(session.context.funnelId)
          : await getFunnelConfig();
        const waitingNode = session ? getFlowNode(funnel.flow, session.currentNodeId) : null;
        if (waitingNode?.type === 'wait') {
          const context = { ...(session.context || {}), lastReply: text.slice(0, 1000), offerItems: session.context?.offerItems || [] };
          await runFunnelFlow({ chatId: chat.id, from, nodeId: waitingNode.nextNodeId, context, eventId });
          return res.status(200).json({ ok: true });
        }
      }
    }
    // 2. Cliques em botões inline (Callback Query)
    if (update.callback_query) {
      const { id: callbackId, data, from, message } = update.callback_query;
      const chatId = message?.chat?.id || from?.id;

      await answerCallbackQuery(callbackId);

      if (data?.startsWith('flow|')) {
        await handleFlowCallback({ data, chatId, from, eventId });
        return res.status(200).json({ ok: true });
      }

      // Verificação manual pelo botão "✅ Já paguei"
      if (data && data.startsWith('check_payment_')) {
        const identifier = data.replace('check_payment_', '');
        const charge = await getCharge(identifier);

        if (charge && charge.processed) {
          await answerCallbackQuery(callbackId, '✅ Seu pagamento já foi confirmado! Confira o link de acesso abaixo.', true);
          return res.status(200).json({ ok: true });
        }

        try {
          if (!charge) {
            await answerCallbackQuery(callbackId, 'Não encontrei os dados dessa cobrança. Fale com o suporte.', true);
            return res.status(200).json({ ok: true });
          }

          const chargeProvider = charge.paymentProvider || 'syncpay';
          if (chargeProvider === 'pushinpay' && !(await claimPushinPayStatusCheck(identifier))) {
            await answerCallbackQuery(callbackId, 'A consulta foi feita há pouco. Aguarde até 1 minuto; a confirmação automática continua ativa.', true);
            return res.status(200).json({ ok: true });
          }

          const statusResult = await checkPaymentTransactionStatus(identifier, chargeProvider);
          const status = String(statusResult.status || '').toLowerCase().trim();

          if (['completed', 'paid', 'approved'].includes(status)) {
            await deliverAccess(identifier, { source: 'manual_button' });
            await answerCallbackQuery(callbackId, '🎉 Pagamento confirmado! Liberando acesso...', false);
            return res.status(200).json({ ok: true });
          }
        } catch (statusErr) {
          console.warn('Consulta do pagamento:', statusErr.message);
        }

        await answerCallbackQuery(
          callbackId,
          '⏳ Pagamento ainda não identificado no banco.\n\nSe você acabou de pagar pelo app do seu banco, aguarde alguns segundos que a liberação acontece automaticamente!',
          true
        );
        return res.status(200).json({ ok: true });
      }

      if (data && await handleConfiguredFunnelCallback({ data, chatId, from, eventId })) {
        return res.status(200).json({ ok: true });
      }
      if (data && /^(select_plan_|buy_plan_|checkout_|downsell_|activation_)/.test(data)) {
        await sendMessage(chatId, 'Este botão expirou. Use /start para abrir o funil novamente.');
        return res.status(200).json({ ok: true });
      }


    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro no handler do webhook Telegram:', error);
    return res.status(500).json({ error: error.message });
  }
}
