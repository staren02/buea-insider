'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'submissions.jsonl');
const MAX_BODY = 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function clientIp(req) {
  // Render terminates the public connection and forwards the visitor IP.
  // Outside Render, use the direct socket address.
  const forwarded = req.headers['x-forwarded-for'];
  if (process.env.RENDER && typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function serveStatic(req, res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const requested = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);

  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return send(res, 403, JSON.stringify({ error: 'Forbidden' }));
  }

  fs.readFile(filePath, (err, data) => {
    if (err) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    const type = MIME[path.extname(filePath)] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/share') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > MAX_BODY) {
        send(res, 413, JSON.stringify({ error: 'Request too large' }));
        req.destroy();
      }
    });

    req.on('end', () => {
      let payload;
      try {
        payload = JSON.parse(body || '{}');
      } catch {
        return send(res, 400, JSON.stringify({ error: 'Invalid JSON' }));
      }

      if (payload.consent !== true || payload.noticeVersion !== '1.0') {
        return send(res, 400, JSON.stringify({ error: 'Explicit consent is required' }));
      }

      const record = {
        ip: clientIp(req),
        consentedAt: new Date().toISOString(),
        noticeVersion: '1.0'
      };

      fs.appendFile(DATA_FILE, JSON.stringify(record) + '\n', err => {
        if (err) return send(res, 500, JSON.stringify({ error: 'Could not save submission' }));
        send(res, 201, JSON.stringify({ ok: true }));
      });
    });
    return;
  }

  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/'))) {
    return serveStatic(req, res);
  }

  send(res, 404, JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Buea Insider demo running on port ${PORT}`);
});
