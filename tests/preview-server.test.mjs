import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('preview revalidates compressed content, reflects edits and keeps the build key private', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-preview-'));
  const script = join(root, 'scripts', 'serve.mjs');
  const html = join(root, 'public', 'index.html');
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'public'));
  await copyFile(new URL('../scripts/serve.mjs', import.meta.url), script);
  await writeFile(html, 'first');
  await writeFile(join(root, 'public', 'title.ttf'), 'fixture');

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AMAP_/i.test(key)));
  const server = spawn(process.execPath, [script, '--port', '0'], {
    env: {
      ...env,
      AMAP_MAPS_API_KEY: 'fixture-build-only',
      AMAP_KEY: 'fixture-shared-key',
      AMAP_SECURITY_KEY: 'fixture-security',
    },
    windowsHide: true,
  });
  const warnings = [];
  server.stderr.on('data', chunk => warnings.push(chunk.toString()));
  try {
    const [startup] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    const url = startup.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    const runtime = await fetch(new URL('amap-runtime-config.js', url));
    assert.equal(runtime.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await runtime.text(), /fixture-/);
    assert.match(warnings.join(''), /未配置 AMAP_JSAPI_KEY/);
    assert.doesNotMatch(warnings.join(''), /fixture-/);
    const font = await fetch(new URL('title.ttf', url), { method: 'HEAD' });
    assert.equal(font.headers.get('content-type'), 'font/ttf');

    const first = await fetch(url, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(first.headers.get('content-encoding'), 'br');
    assert.equal(first.headers.get('vary'), 'Accept-Encoding');
    assert.equal(await first.text(), 'first');
    const etag = first.headers.get('etag');
    assert.ok(etag);
    const conditional = { 'Accept-Encoding': 'gzip, br;q=0', 'If-None-Match': etag };
    const reload = await fetch(url, { headers: conditional });
    assert.equal(reload.status, 304);
    assert.equal(await reload.text(), '');

    await writeFile(html, 'changed on disk');
    const changed = await fetch(url, { headers: conditional });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), etag);
    assert.equal(changed.headers.get('content-encoding'), 'gzip');
    assert.equal(await changed.text(), 'changed on disk');
    const again = await fetch(url, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(await again.text(), 'changed on disk');
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      await closed;
    }
  }
});

test('preview reports an accidental shared key without logging it', async () => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url)), '--port', '0'], {
    env: { ...process.env, AMAP_JSAPI_KEY: 'fixture-overlap', AMAP_MAPS_API_KEY: 'fixture-overlap', AMAP_SECURITY_JS_CODE: '' },
    windowsHide: true,
  });
  try {
    const [warnings] = await once(server.stderr, 'data', { signal: AbortSignal.timeout(10000) });
    assert.match(warnings.toString(), /相同的高德 Key/);
    assert.doesNotMatch(warnings.toString(), /fixture-/);
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      await closed;
    }
  }
});
