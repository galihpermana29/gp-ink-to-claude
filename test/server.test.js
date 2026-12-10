import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ink, { isLocalRequest, reachesInkDir, sameToken } from '../src/index.js';

const req = (remoteAddress, headers) => ({ socket: { remoteAddress }, headers: { host: 'localhost:5173', ...headers } });

test('isLocalRequest: only a direct request from this machine', () => {
  assert.equal(isLocalRequest(req('127.0.0.1')), true);
  assert.equal(isLocalRequest(req('::1', { host: '[::1]:5173' })), true);
  assert.equal(isLocalRequest(req('::ffff:127.0.0.1', { host: '127.0.0.1:5173' })), true);
  assert.equal(isLocalRequest(req('192.168.1.20')), false, 'another device');
  assert.equal(isLocalRequest(req('127.0.0.1', { 'cf-ray': 'x' })), false, 'through a Cloudflare tunnel');
  assert.equal(isLocalRequest(req('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' })), false, 'through a proxy');
  assert.equal(isLocalRequest(req('127.0.0.1', { host: 'abc.trycloudflare.com' })), false, 'a tunnel host');
  assert.equal(isLocalRequest(req('127.0.0.1', { host: '192.168.1.5:5173' })), false, 'the LAN address');
});

test('sameToken compares exactly', () => {
  const t = 'a'.repeat(32);
  assert.equal(sameToken(t, t), true);
  assert.equal(sameToken('b'.repeat(32), t), false);
  assert.equal(sameToken(t.slice(1), t), false);
  assert.equal(sameToken(undefined, t), false);
  assert.equal(sameToken({}, t), false);
});

test('reachesInkDir catches every way to name the ink folder', () => {
  const root = '/proj', dir = '/proj/.ink';
  for (const url of ['/.ink/token', '/.ink/x/shot.png', '/.ink', '/.ink/token?raw', '/%2eink/token', '/src/../.ink/token',
    '/@fs/proj/.ink/token', '/a/.ink/b', '/%E0%A4%A']) {
    assert.equal(reachesInkDir(url, root, dir), true, url);
  }
  for (const url of ['/', '/src/main.jsx', '/inkwell', '/.inkrc', '/@fs/other/.inkfile', '/__ink/pair']) {
    assert.equal(reachesInkDir(url, root, dir), false, url);
  }
  if (process.platform === 'darwin' || process.platform === 'win32') {
    assert.equal(reachesInkDir('/.INK/token', root, dir), true, 'case-insensitive disks');
  }
});

// A real dev server with the plugin, reached over HTTP.
let server, base, root, savedToken;
before(async () => {
  savedToken = process.env.INK_TOKEN;
  delete process.env.INK_TOKEN; // a developer's own INK_TOKEN would bypass .ink/token
  const { createServer } = await import('vite');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-dev-'));
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html><body><div id="app"></div></body></html>');
  server = await createServer({ root, configFile: false, logLevel: 'silent', plugins: [ink()], server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  base = `http://127.0.0.1:${server.httpServer.address().port}`;
  // server.json is written just after listening.
  const file = path.join(root, '.ink', 'server.json');
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
});
after(async () => {
  await server?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  if (savedToken !== undefined) process.env.INK_TOKEN = savedToken;
});

test('the dev server never serves the ink folder', async () => {
  const token = fs.readFileSync(path.join(root, '.ink', 'token'), 'utf8').trim();
  for (const p of ['/.ink/token', '/.ink/token?raw', '/%2eink/token', `/@fs${root}/.ink/token`]) {
    const res = await fetch(base + p);
    assert.equal(res.status, 404, p);
    assert.equal((await res.text()).includes(token), false, p);
  }
  assert.equal((await fetch(base + '/')).status, 200);
});

test('/__ink/pair gives the token locally and refuses a tunnel', async () => {
  const token = fs.readFileSync(path.join(root, '.ink', 'token'), 'utf8').trim();
  const local = await fetch(`${base}/__ink/pair`, { headers: { host: 'localhost' } });
  assert.deepEqual(await local.json(), { token });
  const tunnel = await fetch(`${base}/__ink/pair`, { headers: { host: 'localhost', 'cf-ray': 'abc' } });
  assert.equal(tunnel.status, 403);
});

test('?ink= is moved from the address into a cookie before the page loads', async () => {
  const token = 'c'.repeat(32);
  const res = await fetch(`${base}/pricing?foo=1&ink=${token}`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/pricing?foo=1');
  assert.match(res.headers.get('set-cookie'), new RegExp(`^ink_pair=${token}; Path=/; Max-Age=300; SameSite=Strict`));
  const raw = await fetch(`${base}/?q=a%20b&flag&ink=${token}#x`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(raw.headers.get('location'), '/?q=a%20b&flag', 'the app\'s own parameters keep their spelling');
  const offsite = await fetch(`${base}//evil.example/?ink=${token}`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(offsite.headers.get('location').startsWith('//'), false, 'never a protocol-relative redirect');
  const api = await fetch(`${base}/api?ink=${token}`, { headers: { accept: 'application/json' }, redirect: 'manual' });
  assert.notEqual(api.status, 302, 'only page loads are redirected');
  const junk = await fetch(`${base}/?ink=<script>`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(junk.status, 302);
  assert.equal(junk.headers.get('set-cookie'), null, 'a malformed token sets no cookie');
});

test('server.json announces the running dev server and its token', () => {
  const file = path.join(root, '.ink', 'server.json');
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(info.pid, process.pid);
  assert.ok(info.local.length > 0);
  assert.equal(info.token, fs.readFileSync(path.join(root, '.ink', 'token'), 'utf8').trim());
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
