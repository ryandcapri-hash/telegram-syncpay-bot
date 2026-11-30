const plans = [
  { id: 'plan_1mes', title: '1 mês', amount: 2.99, active: true },
  { id: 'plan_vitalicio', title: 'Vitalício + bônus', amount: 4.93, active: true },
  { id: 'plan_extremo', title: 'Extremo + 28 VIPs', amount: 12.93, active: true },
];

const offers = {
  blindagem: {
    id: 'blindagem',
    title: 'Blindagem Anti-Queda',
    amount: 1.99,
    active: true,
    message: '🎁 🛡️ <b>BLINDAGEM ANTI-QUEDA</b>\n\nO Telegram derruba canais. Se o grupo cair, nós te enviamos o link novo automaticamente. 🚫 <i>(Garanta seu acesso permanente)</i>\n\n✅ Reposição imediata\n✅ Suporte 24h\n✅ Taxa única (sem mensalidade)\n\n⚡ <b>Proteção vitalícia por apenas R$ 1,99</b>\n\n⚠️ <i>Sem isso, você pode perder seu acesso hoje.</i>\n\n👉 <b>Garantir Proteção:</b>\n💰 R$ 1,99',
    acceptLabel: '🛡️ Sim, adicionar · 1,99',
    declineLabel: 'Continuar sem blindagem',
  },
  zonaAnonima: {
    id: 'zonaAnonima',
    title: 'Zona Anônima',
    amount: 3,
    active: true,
    message: '🎁 <b>Você recebeu uma oferta especial</b>\n\n<b>ZONA ANÔNIMA</b>\n\nApenas <b>R$ 3,00 a mais</b> — você leva o VIP e ainda 6 grupos de brinde 👀\n\n🟣 VAZADOS DE VERDADE\n🔞 CONTEÚDO 100% AMADOR +18\n✅ 50 MIL MÍDIAS\n➡️ AMADORES REAIS +18\n\n<i>E aí, vai amarelar ou aceitar ser macho e entrar?</i>',
    acceptLabel: 'EU QUERO',
    declineLabel: 'NÃO QUERO',
  },
  ativacao: {
    id: 'ativacao',
    title: 'Oferta adicional',
    amount: 1.99,
    active: false,
    message: 'Oferta adicional por R$ 1,99. O valor será somado ao Pix antes do pagamento.',
    acceptLabel: 'Adicionar · R$ 1,99',
    declineLabel: 'Continuar sem adicional',
  },
};

const welcomeMessage = `𝗔𝗖𝗘𝗥𝗩𝗢 𝗖𝗢𝗠𝗣𝗟𝗘𝗧𝗢 𝗟𝗜𝗕𝗘𝗥𝗔𝗗𝗢: 𝗥𝗲𝘂𝗻𝗶𝗺𝗼𝘀 𝗼 𝗺𝗲𝗹𝗵𝗼𝗿 𝗱𝗼 𝗰𝗼𝗻𝘁𝗲𝘂́𝗱𝗼 +𝟭𝟴 𝘀𝗲𝗺 𝗲𝗻𝗿𝗼𝗹𝗮𝗰̧𝗮̃𝗼.
𝙎𝙀𝙈 TAXA 𝘼𝘿𝙄𝘾𝙄𝙊𝙉𝘼𝙇

😈𝗜𝗡𝗖3𝗦𝗧𝗢 +𝟭𝟴
🥵𝗡0𝗩1𝗡𝗛𝗔𝗦 +𝟭𝟴 · 🗑️𝘿3𝙇𝙀𝙏4𝘿𝙄𝙉𝙃𝙊𝗦 +𝟭𝟴
🤟🏻𝗖𝗢𝗥𝗡0𝗦 · 🎥𝗖𝗔𝗠3𝗥𝗔𝗦
🌈𝗟3𝗦𝗕𝗜𝗖𝗔𝗦 · 📲𝗩𝗔𝗭4𝗗𝗔𝗦
🔞 𝗔𝗠𝗔𝗗𝗢𝗥3𝗦 +𝟭𝟴 · 👸🏼𝗖𝗢𝗥0𝗔𝗦
👹 𝗦𝗨𝗥𝗨𝗕4𝗦 · 💍𝗖4𝗦𝗔𝗗𝗔𝗦
Ⓜ️ 1𝗜𝗟𝗙𝗦 · 🅰️𝗡𝗔𝗟
🤤𝗣𝗨𝗧1𝗡𝗛4𝗦 · 🔥𝗟1𝗩𝗘𝗦 +𝟭𝟴
💎 0𝗡𝗟𝗬𝗙𝗔𝗡𝗦 · 🧑‍🧑‍🧒 𝗙4𝗠𝗜́𝗟𝗜𝗔 𝗦4𝗖𝗔𝗡𝗔

✅ Conteúdo organizado · Suporte 24 horas
✅ Acesso discreto · Download liberado

🎁 + 𝗕𝗢𝗡𝗨𝗦 𝗦𝗘𝗖𝗥𝗘𝗧𝗢 𝗣𝗥𝗔 𝗤𝗨𝗘𝗠 𝗘𝗡𝗧𝗥𝗔𝗥 𝗛𝗢𝗝𝗘!

⏳ 𝗢𝗙𝗘𝗥𝗧𝗔 𝗣𝗢𝗥 𝗧𝗘𝗠𝗣𝗢 𝗟𝗜𝗠𝗜𝗧𝗔𝗗𝗢
✅ 𝟳 𝗗𝗜𝗔𝗦 𝗗𝗘 𝗚𝗔𝗥𝗔𝗡𝗧𝗜𝗔 — 𝙂𝙤𝙯𝙖𝙙𝙖 𝙜𝙖𝙧𝙖𝙣𝙩𝙞𝙙𝙖 ou seu 𝗗𝗜𝗡𝗛𝗘𝗜𝗥𝗢 𝗗𝗘 𝗩𝗢𝗟𝗧𝗔!

👇 𝗔𝗖𝗘𝗦𝗦𝗘 𝗔𝗚𝗢𝗥𝗔 𝗠𝗘𝗦𝗠𝗢!`;

const flow = {
  startNodeId: 'start',
  nodes: [
    { id: 'start', type: 'start', title: 'Início', x: 60, y: 170, nextNodeId: 'planos' },
    { id: 'planos', type: 'plans', title: 'Mensagem + planos', message: welcomeMessage, media: { type: 'video', fileId: '' }, x: 350, y: 170, nextNodeId: 'blindagem' },
    { id: 'blindagem', type: 'offer', title: offers.blindagem.title, message: offers.blindagem.message, amount: offers.blindagem.amount, active: offers.blindagem.active, media: { type: 'image', fileId: 'AgACAgEAAyEGAAMBXIUobAADBGsIpS-5sxHPrhbm_SSyNF9T_aU_AAJlDWsb3QpJRE5ypjGRGj_zAQADAgADeQADPQQ' }, acceptLabel: offers.blindagem.acceptLabel, declineLabel: offers.blindagem.declineLabel, x: 690, y: 170, acceptNextNodeId: 'ativacao', declineNextNodeId: 'zona' },
    { id: 'ativacao', type: 'offer', title: offers.ativacao.title, message: offers.ativacao.message, amount: offers.ativacao.amount, active: offers.ativacao.active, media: { type: 'none', fileId: '' }, acceptLabel: offers.ativacao.acceptLabel, declineLabel: offers.ativacao.declineLabel, x: 1040, y: 40, acceptNextNodeId: 'pagamento', declineNextNodeId: 'pagamento' },
    { id: 'zona', type: 'offer', title: offers.zonaAnonima.title, message: offers.zonaAnonima.message, amount: offers.zonaAnonima.amount, active: offers.zonaAnonima.active, media: { type: 'video', fileId: '' }, acceptLabel: offers.zonaAnonima.acceptLabel, declineLabel: offers.zonaAnonima.declineLabel, x: 1040, y: 330, acceptNextNodeId: 'pagamento', declineNextNodeId: 'pagamento' },
    { id: 'pagamento', type: 'payment', title: 'Pix SyncPay', x: 1390, y: 170 },
  ],
};

export const DEFAULT_FUNNEL_CONFIG = { version: 2, plans, offers, flow };
