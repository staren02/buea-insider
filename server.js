
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'submissions.jsonl');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_DURATION = 8 * 60 * 60 * 1000;
const MAX_BODY = 2048;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

const loginAttempts = new Map();

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    ...extra
  });
  res.end(body);
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];

  if (process.env.RENDER && typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }

  return req.socket.remoteAddress || 'unknown';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';

    req.on('data', chunk => {
      body += chunk;

      if (body.length > MAX_BODY) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });

    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function createSession() {
  const expires = Date.now() + SESSION_DURATION;
  const token = `${expires}.${crypto.randomBytes(16).toString('hex')}`;
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(token)
    .digest('hex');

  return `${token}.${signature}`;
}

function validSession(req) {
  if (!SESSION_SECRET) return false;

  const cookies = (req.headers.cookie || '').split(';');
  const sessionCookie = cookies
    .map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith('bi_admin='));

  if (!sessionCookie) return false;

  const value = decodeURIComponent(sessionCookie.slice('bi_admin='.length));
  const parts = value.split('.');

  if (parts.length !== 3) return false;

  const [expires, nonce, signature] = parts;
  const token = `${expires}.${nonce}`;

  if (!/^\d+$/.test(expires) || Number(expires) < Date.now()) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(token)
    .digest('hex');

  return safeEqual(signature, expected);
}

function cookieOptions(maxAge) {
  const secure = process.env.RENDER ? '; Secure' : '';

  return `bi_admin=${maxAge ? createSession() : ''}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${maxAge}${secure}`;
}

function isRateLimited(ip) {
  const attempt = loginAttempts.get(ip);

  if (!attempt) return false;

  if (Date.now() - attempt.startedAt > 15 * 60 * 1000) {
    loginAttempts.delete(ip);
    return false;
  }

  return attempt.count >= 5;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const attempt = loginAttempts.get(ip);

  if (!attempt || now - attempt.startedAt > 15 * 60 * 1000) {
    loginAttempts.set(ip, { count: 1, startedAt: now });
  } else {
    attempt.count++;
  }
}

function serveStatic(req, res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const requested = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);

  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return send(res, 403, JSON.stringify({ error: 'Forbidden' }));
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }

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

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;

  if (req.method === 'POST' && pathname === '/api/share') {
    try {
      const payload = JSON.parse(await readBody(req) || '{}');

      if (payload.consent !== true || payload.noticeVersion !== '1.0') {
        return send(res, 400, JSON.stringify({
          error: 'Please confirm the information notice.'
        }));
      }

      const record = {
        ip: clientIp(req),
        consentedAt: new Date().toISOString(),
        noticeVersion: '1.0'
      };

      fs.appendFile(DATA_FILE, JSON.stringify(record) + '\n', err => {
        if (err) {
          return send(res, 500, JSON.stringify({
            error: 'Could not save submission.'
          }));
        }

        send(res, 201, JSON.stringify({ ok: true }));
      });
    } catch (error) {
      send(
        res,
        error.message === 'Request too large' ? 413 : 400,
        JSON.stringify({ error: 'Invalid request.' })
      );
    }

    return;
  }

  if (req.method === 'POST' && pathname === '/api/admin/login') {
    if (!ADMIN_PASSWORD || !SESSION_SECRET) {
      return send(res, 503, JSON.stringify({
        error: 'Admin login is not configured on the server.'
      }));
    }

    const ip = clientIp(req);

    if (isRateLimited(ip)) {
      return send(res, 429, JSON.stringify({
        error: 'Too many attempts. Try again in 15 minutes.'
      }));
    }

    try {
      const payload = JSON.parse(await readBody(req) || '{}');

      if (!safeEqual(payload.password || '', ADMIN_PASSWORD)) {
        recordFailedLogin(ip);

        return send(res, 401, JSON.stringify({
          error: 'Incorrect password.'
        }));
      }

      loginAttempts.delete(ip);

      return send(res, 200, JSON.stringify({ ok: true }), undefined, {
        'Set-Cookie': cookieOptions(SESSION_DURATION / 1000)
      });
    } catch {
      return send(res, 400, JSON.stringify({
        error: 'Invalid login request.'
      }));
    }
  }

  if (req.method === 'POST' && pathname === '/api/admin/logout') {
    return send(res, 200, JSON.stringify({ ok: true }), undefined, {
      'Set-Cookie': cookieOptions(0)
    });
  }

  if (req.method === 'GET' && pathname === '/api/admin/submissions') {
    if (!validSession(req)) {
      return send(res, 401, JSON.stringify({ error: 'Unauthorized.' }));
    }

    fs.readFile(DATA_FILE, 'utf8', (err, content) => {
      if (err && err.code !== 'ENOENT') {
        return send(res, 500, JSON.stringify({
          error: 'Could not read submissions.'
        }));
      }

      const submissions = (content || '')
        .split('\n')
        .filter(Boolean)
        .map(line => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .reverse();

      send(res, 200, JSON.stringify({
        total: submissions.length,
        submissions
      }));
    });

    return;
  }

  if (req.method === 'GET') {
    return serveStatic(req, res);
  }

  send(res, 404, JSON.stringify({ error: 'Not found.' }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Buea Insider demo running on port ${PORT}`);
});
