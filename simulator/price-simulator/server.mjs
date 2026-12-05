import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const base = '/price-simulator/';
const files = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['app.js', 'text/javascript; charset=utf-8'],
  ['model.mjs', 'text/javascript; charset=utf-8'],
  ['styles.css', 'text/css; charset=utf-8'],
  ['ev-illustration.webp', 'image/webp'],
]);
const apiPaths = new Map([
  ['/api/public/v1/pricing/templates', 'GET'],
  ['/api/public/v1/pricing/simulate', 'POST'],
]);

export function createPriceSimulatorServer({ csmsUrl } = {}) {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{"ok":true}');
      }
      // Local development forwards only the two public endpoints, with no auth cookies or headers.
      if (csmsUrl && apiPaths.get(req.url) === req.method) {
        let size = 0;
        const chunks = [];
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > 16384) {
            req.resume();
            res.writeHead(413, { Connection: 'close' });
            return res.end();
          }
          chunks.push(chunk);
        }
        const response = await fetch(new URL(req.url, csmsUrl), {
          method: req.method,
          headers: { 'Content-Type': req.headers['content-type'] ?? 'application/json' },
          ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
          signal: AbortSignal.timeout(10000),
        });
        res.writeHead(response.status, {
          'Content-Type': 'application/json',
          ...(response.headers.has('retry-after')
            ? { 'Retry-After': response.headers.get('retry-after') }
            : {}),
        });
        return res.end(await response.text());
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }
      if (req.url === '/price-simulator') {
        res.writeHead(308, { Location: base });
        return res.end();
      }
      const name =
        req.url === base
          ? 'index.html'
          : req.url?.startsWith(base)
            ? req.url.slice(base.length)
            : '';
      if (!files.has(name)) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const body = await readFile(new URL(name, import.meta.url));
      res.writeHead(200, { 'Content-Type': files.get(name) });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end('{"error":"service_unavailable"}');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createPriceSimulatorServer({ csmsUrl: process.env.CSMS_URL }).listen(
    Number(process.env.PRICE_SIMULATOR_PORT || 8110),
    process.env.PRICE_SIMULATOR_HOST || '127.0.0.1',
  );
}
