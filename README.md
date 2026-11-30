# Black Hot — Telegram SyncPay Bot

Projeto do bot Telegram e do painel administrativo Black Hot.

## Estrutura

- `api/`: rotas do painel, rastreamento e webhooks.
- `src/`: configuração e lógica do bot, pagamentos, notificações e atribuição.
- `public/admin/`: interface do painel e recursos visuais.
- `public/`: arquivos estáticos usados pelo projeto.

As credenciais ficam fora do repositório, nas variáveis de ambiente da Vercel. Os arquivos `.env*` e `node_modules/` são ignorados pelo Git.
