import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveBatch, ensureDir } from '../src/store.js';

const bin = fileURLToPath(new URL('../bin/ink-mcp.js', import.meta.url));

// Starts the MCP server over stdio and returns a function that calls one of its tools.
async function mcp(args, env = {}) {
  const p = spawn(process.execPath, [bin, ...args], { env: { ...process.env, INK_ROOT: '', INK_START: '', ...env } });
  after(() => p.kill()); // even when an assertion fails first
  let buf = '', id = 0;
  const waiting = new Map();
  p.stdout.on('data', (d) => {
    buf += d;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      const m = JSON.parse(line);
      waiting.get(m.id)?.(m);
    }
  });
  const rpc = (method, params) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const call = async (name, args = {}) => {
    const m = await rpc('tools/call', { name, arguments: args });
    return m.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  };
  return { call, rpc, close: () => p.kill() };
}

// A space and a quote in the path check the shell quoting of the start command.
const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "ink mcp's-")); dirs.push(d); return d; };
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

test('starting the server does not create .ink/', async () => {
  const root = tmp();
  const s = await mcp(['--dir', root]);
  const tools = (await s.rpc('tools/list', {})).result.tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ['ink_list', 'ink_resolve', 'ink_status', 'ink_wait']);
  assert.equal(await s.call('ink_list'), 'No unresolved ink.');
  s.close();
  assert.equal(fs.existsSync(path.join(root, '.ink')), false);
});

test('ink_status without a server gives the start command, quoted', async () => {
  const root = tmp();
  const s = await mcp(['--dir', root, '--start', 'start-app {root} --no-claude']);
  const text = await s.call('ink_status');
  s.close();
  assert.match(text, /No dev server with ink is running/);
  assert.ok(text.includes(`start-app '${root.replace(/'/g, `'\\''`)}' --no-claude`), text);
  assert.match(text, /wait_sec: 120/);
});

test('ink_status without a server or start command asks the user', async () => {
  const s = await mcp(['--dir', tmp()]);
  const text = await s.call('ink_status');
  s.close();
  assert.match(text, /Ask the user to start/);
});

test('ink_status with a running server gives the tunnel link with the token', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  ensureDir(dir);
  const token = 'd'.repeat(32);
  fs.writeFileSync(path.join(dir, 'token'), token);
  fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ pid: process.pid, local: ['http://localhost:5173/'], network: ['http://192.168.1.5:5173/'] }));
  const s = await mcp(['--dir', root]);
  let text = await s.call('ink_status');
  assert.match(text, new RegExp(`Tablet link: http://192\\.168\\.1\\.5:5173/\\?ink=${token}`));
  fs.writeFileSync(path.join(dir, 'tunnel.url'), 'https://abc.trycloudflare.com\n');
  text = await s.call('ink_status');
  s.close();
  assert.match(text, new RegExp(`Tablet link: https://abc\\.trycloudflare\\.com/\\?ink=${token}`));
});

test('ink_status with wait_sec returns once the server comes up', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  const s = await mcp(['--dir', root]);
  const started = Date.now();
  setTimeout(() => {
    ensureDir(dir);
    fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ pid: process.pid, local: ['http://localhost:5173/'], network: [] }));
  }, 1500);
  const text = await s.call('ink_status', { wait_sec: 20 });
  s.close();
  assert.match(text, /is running/);
  assert.ok(Date.now() - started < 10_000);
});

test('batches carry the pen colour and no intent; old batches read as red', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  saveBatch(dir, { marks: [{ n: 1, kind: 'loop', pen: 'blue', element: { src: 'a.jsx:1:1', text: 'Buy' } },
    { n: 2, kind: 'note', pen: 'green', text: 'bolder', element: { text: 'Pro' } }], notes: [{ nearMark: 1, pen: 'blue' }] });
  saveBatch(dir, { marks: [{ n: 1, kind: 'arrow', element: null }], notes: [{ nearMark: 1 }] });
  const s = await mcp(['--dir', root]);
  const text = await s.call('ink_list');
  s.close();
  // Each batch is a pretty-printed JSON block in the text.
  const blocks = [...text.matchAll(/^\{\n[\s\S]*?\n\}$/gm)].map((m) => JSON.parse(m[0]));
  assert.equal(blocks.length, 2, text);
  const a = blocks.find((x) => x.marks.length === 2), b = blocks.find((x) => x.marks.length === 1);
  assert.deepEqual(a.marks.map((m) => [m.pen, m.text, m.elementText]), [['blue', 'Buy', undefined], ['green', 'bolder', 'Pro']]);
  assert.equal(b.marks[0].pen, 'red');
  assert.equal(b.notes[0].pen, 'red');
  assert.equal(text.includes('"intent"'), false);
});

test('ink_status links carry the token the dev server uses, even from INK_TOKEN', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'token'), 'e'.repeat(32)); // stale: the server runs with INK_TOKEN
  fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ pid: process.pid, local: [], network: ['http://10.0.0.2:5173/'], token: 'f'.repeat(32) }));
  const s = await mcp(['--dir', root]);
  const text = await s.call('ink_status');
  s.close();
  assert.match(text, new RegExp(`\\?ink=${'f'.repeat(32)}`));
});

test('an empty launcher pid file does not make ink_status wait for a tunnel', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'ink.pid'), '');
  fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ pid: process.pid, local: [], network: [] }));
  const s = await mcp(['--dir', root]);
  const started = Date.now();
  await s.call('ink_status', { wait_sec: 15 });
  s.close();
  assert.ok(Date.now() - started < 5_000);
});

test('ink_status waits for the tunnel while the launcher runs', async () => {
  const root = tmp();
  const dir = path.join(root, '.ink');
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'ink.pid'), String(process.pid));
  fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ pid: process.pid, local: [], network: ['http://10.0.0.2:5173/'] }));
  setTimeout(() => fs.writeFileSync(path.join(dir, 'tunnel.url'), 'https://late.trycloudflare.com'), 1500);
  const s = await mcp(['--dir', root]);
  const text = await s.call('ink_status', { wait_sec: 20 });
  s.close();
  assert.match(text, /Tablet link: https:\/\/late\.trycloudflare\.com/);
});
