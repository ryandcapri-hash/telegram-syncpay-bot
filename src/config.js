import dotenv from 'dotenv';

dotenv.config();

export const config = {
  paymentProvider: (process.env.PAYMENT_PROVIDER || (process.env.PUSHINPAY_TOKEN ? 'pushinpay' : 'syncpay')).toLowerCase(),
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    vipChatId: process.env.VIP_CHAT_ID || '',
    vipChatId2: process.env.VIP_CHAT_ID_2 || process.env.VIP_CHAT_ID || '',
    videoFileId: process.env.VIDEO_FILE_ID || '',
    zonaAnonimaInviteUrl: process.env.ZONA_ANONIMA_INVITE_URL || '',
  },
  syncpay: {
    clientId: process.env.SYNCPAY_CLIENT_ID || '',
    clientSecret: process.env.SYNCPAY_CLIENT_SECRET || '',
    baseUrl: process.env.SYNCPAY_API_BASE_URL || 'https://api.syncpayments.com.br/api/partner/v1',
    pixAmount: parseFloat(process.env.PIX_AMOUNT || '2.99'),
    upsellAmount: parseFloat(process.env.UPSELL_AMOUNT || '3.00'),
  },
  pushinpay: {
    token: process.env.PUSHINPAY_TOKEN || '',
    baseUrl: (process.env.PUSHINPAY_BASE_URL || 'https://api.pushinpay.com.br/api').replace(/\/+$/, ''),
  },
  app: {
    baseUrl: (process.env.BASE_URL || '').replace(/\/+$/, ''),
  },
  meta: {
    pixelId: process.env.META_CAPI_PIXEL_ID || '',
    accessToken: process.env.META_CAPI_ACCESS_TOKEN || '',
    apiVersion: process.env.META_CAPI_API_VERSION || 'v25.0',
  },
  utmify: {
    apiToken: process.env.UTMIFY_API_TOKEN || '',
  },
  webPush: {
    vapidPublicKey: process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: process.env.WEB_PUSH_VAPID_PRIVATE_KEY || '',
    subject: process.env.WEB_PUSH_SUBJECT || 'https://telegram-syncpay-bot.vercel.app',
  },
  storage: {
    redisUrl: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '',
    redisToken: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '',
  }
};
