import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import telegramHandler from '../api/webhook/telegram.js';
import syncpayHandler from '../api/webhook/syncpay.js';
import pushinpayHandler from '../api/webhook/pushinpay.js';
import adminOverviewHandler from '../api/admin/overview.js';
import adminFunnelHandler from '../api/admin/funnel.js';
import adminFunnelsHandler from '../api/admin/funnels.js';
import adminTelegramLinkHandler from '../api/admin/telegram-link.js';
import adminMediaHandler from '../api/admin/media.js';
import adminSpendHandler from '../api/admin/spend.js';
import adminWeatherHandler from '../api/admin/weather.js';
import { config } from './config.js';

const PORT = process.env.PORT || 3000;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const adminPublicDirectory = path.resolve(currentDirectory, '../public/admin');

function adaptHandler(handler) {
  return async (req, res) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });

    req.on('end', async () => {
      if (body) {
        try {
          req.body = JSON.parse(body);
        } catch {
          req.body = body;
        }
      }

      // Adiciona helpers compatíveis com Vercel (res.status().json())
      res.status = (code) => {
        res.statusCode = code;
        return res;
      };

      res.json = (data) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
      };

      try {
        await handler(req, res);
      } catch (err) {
        console.error('Unhandled server error:', err);
        res.status(500).json({ error: err.message });
      }
    });
  };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/webhook/telegram') {
    return adaptHandler(telegramHandler)(req, res);
  }

  if (url.pathname === '/api/webhook/syncpay') {
    return adaptHandler(syncpayHandler)(req, res);
  }
  if (url.pathname === '/api/webhook/pushinpay') {
    return adaptHandler(pushinpayHandler)(req, res);
  }
  if (url.pathname === '/api/admin/overview') {
    return adaptHandler(adminOverviewHandler)(req, res);
  }
  if (url.pathname === '/api/admin/funnel') {
    return adaptHandler(adminFunnelHandler)(req, res);
  }
  if (url.pathname === '/api/admin/funnels') {
    return adaptHandler(adminFunnelsHandler)(req, res);
  }
  if (url.pathname === '/api/admin/telegram-link') {
    return adaptHandler(adminTelegramLinkHandler)(req, res);
  }
  if (url.pathname === '/api/admin/media') {
    return adaptHandler(adminMediaHandler)(req, res);
  }
  if (url.pathname === '/api/admin/spend') {
    return adaptHandler(adminSpendHandler)(req, res);
  }
  if (url.pathname === '/api/admin/weather') {
    return adaptHandler(adminWeatherHandler)(req, res);
  }

  const staticFiles = {
    '/admin': ['index.html', 'text/html; charset=utf-8'],
    '/admin/': ['index.html', 'text/html; charset=utf-8'],
    '/admin/index.html': ['index.html', 'text/html; charset=utf-8'],
    '/admin/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/admin/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  };
  const staticFile = staticFiles[url.pathname];
  if (staticFile && req.method === 'GET') {
    try {
      res.statusCode = 200;
      res.setHeader('Content-Type', staticFile[1]);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(fs.readFileSync(path.join(adminPublicDirectory, staticFile[0])));
    } catch {
      res.statusCode = 404;
      return res.end('Not found');
    }
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'Not found', routes: ['/admin', '/api/webhook/telegram', '/api/webhook/syncpay', '/api/webhook/pushinpay'] }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 Servidor de desenvolvimento rodando em http://localhost:${PORT}`);
  console.log(`- Webhook Telegram: http://localhost:${PORT}/api/webhook/telegram`);
  console.log(`- Webhook SyncPay:  http://localhost:${PORT}/api/webhook/syncpay`);
  console.log(`- Webhook PushinPay: http://localhost:${PORT}/api/webhook/pushinpay`);
  console.log(`- Painel local:    http://localhost:${PORT}/admin`);
  console.log(`- Base URL configurada: ${config.app.baseUrl || '(não configurada)'}\n`);
});
