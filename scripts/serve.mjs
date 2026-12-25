#!/usr/bin/env node
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(rootDir, 'public');
const envPath = resolve(rootDir, '.env');
const localEnv = {};
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) localEnv[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const portIdx = process.argv.indexOf('--port');
const port = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : 8788;

// The generic AMAP_KEY is also used for server-side data collection.
// Only an explicit browser key may enable the browser runtime configuration.
const key = process.env.AMAP_JSAPI_KEY ?? localEnv.AMAP_JSAPI_KEY ?? '';
const securityKey = key
  ? (process.env.AMAP_SECURITY_JS_CODE ?? process.env.AMAP_SECURITY_KEY ?? localEnv.AMAP_SECURITY_JS_CODE ?? localEnv.AMAP_SECURITY_KEY ?? '')
  : '';
const runtimeJs = `window.__AMAP_RUNTIME_CONFIG__=${JSON.stringify({ key, securityKey }).replaceAll('<', '\\u003c')};`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.md': 'text/markdown; charset=utf-8',
  '.ttf': 'font/ttf',
};
const compressible = new Set(['.html', '.css', '.js', '.json', '.svg']);
const compressBr = promisify(brotliCompress);
const compressGzip = promisify(gzip);
const encodedFiles = new Map();

function chooseEncoding(header = '') {
  const weights = new Map(header.toLowerCase().split(',').map((part) => {
    const [name, quality] = part.trim().split(/\s*;\s*q=/);
    return [name, quality === undefined ? 1 : Number(quality)];
  }));
  const weight = (name) => weights.get(name) ?? weights.get('*') ?? 0;
  if (weight('br') > 0 && weight('br') >= weight('gzip')) return 'br';
  if (weight('gzip') > 0) return 'gzip';
  return null;
}

function encodedBody(path, stamp, encoding) {
  // Share in-flight work between visitors and invalidate both variants after an edit.
  let entry = encodedFiles.get(path);
  if (entry?.stamp !== stamp) {
    entry = { stamp, bodies: new Map() };
    encodedFiles.set(path, entry);
  }
  if (!entry.bodies.has(encoding)) {
    const result = readFile(path).then((raw) => encoding === 'br'
      ? compressBr(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } })
      : compressGzip(raw)
    ).catch((error) => {
      entry.bodies.delete(encoding);
      throw error;
    });
    entry.bodies.set(encoding, result);
  }
  return entry.bodies.get(encoding);
}

async function serve(req, res) {
  const { pathname } = new URL(req.url || '/', 'http://127.0.0.1');
  if (pathname === '/amap-runtime-config.js') {
    res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'], 'Cache-Control': 'no-store' });
    res.end(runtimeJs);
    return;
  }
  if (pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  const requestPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const path = resolve(publicDir, '.' + requestPath);
  const info = path.startsWith(publicDir + sep) ? await stat(path, { bigint: true }) : null;
  if (!info?.isFile()) {
    res.writeHead(404).end('Not Found');
    return;
  }
  const ext = extname(path).toLowerCase();
  const stamp = `${info.size.toString(16)}-${info.mtimeNs.toString(16)}-${info.ctimeNs.toString(16)}`;
  const etag = `W/"${stamp}"`;
  const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
  if (compressible.has(ext)) headers.Vary = 'Accept-Encoding';
  const validators = (req.headers['if-none-match'] || '').split(/\s*,\s*/);
  if (validators.includes(etag) || validators.includes('*')) {
    res.writeHead(304, headers).end();
    return;
  }

  const encoding = compressible.has(ext) ? chooseEncoding(req.headers['accept-encoding']) : null;
  if (encoding) {
    const body = await encodedBody(path, stamp, encoding);
    res.writeHead(200, { ...headers, 'Content-Encoding': encoding, 'Content-Length': body.length });
    res.end(body);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': Number(info.size) });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).on('error', () => res.destroy()).pipe(res);
}

const server = createServer((req, res) => {
  serve(req, res).catch((err) => {
    const missing = err.code === 'ENOENT' || err.code === 'ENOTDIR';
    const status = missing ? 404 : err instanceof URIError ? 400 : 500;
    res.writeHead(status).end(status === 404 ? 'Not Found' : 'Request failed');
  });
});
server.listen(port, '127.0.0.1', () => {
  const buildKey = process.env.AMAP_MAPS_API_KEY || process.env.AMAP_KEY || process.env.AMAP_WEBSERVICE_KEY;
  const reused = [buildKey, localEnv.AMAP_MAPS_API_KEY, localEnv.AMAP_KEY, localEnv.AMAP_WEBSERVICE_KEY].includes(key);
  if (!key) console.warn('未配置 AMAP_JSAPI_KEY，在线地图不可用。请设置高德 Web 端（JS API）Key 后重启。');
  else if (reused) console.warn('浏览器与构建配置使用了相同的高德 Key。请分别配置 Web 端（JS API）和 Web 服务 Key。');
  console.log(`知史识地已启动: http://127.0.0.1:${server.address().port}/`);
});
