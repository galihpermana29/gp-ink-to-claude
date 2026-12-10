import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToken, readToken, runningServer, serverFile, listBatches, saveBatch, ensureDir } from '../src/store.js';

const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-store-')); dirs.push(d); return d; };
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

test('loadToken creates a private 32-hex token once and reuses it', () => {
  const dir = path.join(tmp(), '.ink');
  const t = loadToken(dir);
  assert.match(t, /^[0-9a-f]{32}$/);
  assert.equal(loadToken(dir), t);
  assert.equal(fs.statSync(path.join(dir, 'token')).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), '*\n');
});

test('loadToken replaces a malformed token', () => {
  const dir = path.join(tmp(), '.ink');
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'token'), 'not-a-token\n');
  assert.match(loadToken(dir), /^[0-9a-f]{32}$/);
});

test('readToken never creates anything', () => {
  const dir = path.join(tmp(), '.ink');
  assert.equal(readToken(dir), null);
  assert.equal(fs.existsSync(dir), false);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'token'), 'a'.repeat(32));
  assert.equal(readToken(dir), 'a'.repeat(32));
});

test('runningServer reports only a live process', () => {
  const dir = path.join(tmp(), '.ink');
  assert.equal(runningServer(dir), null);
  ensureDir(dir);
  fs.writeFileSync(serverFile(dir), JSON.stringify({ pid: process.pid, local: ['http://localhost:5173/'] }));
  assert.equal(runningServer(dir).pid, process.pid);
  fs.writeFileSync(serverFile(dir), JSON.stringify({ pid: 2 ** 22 + 12345 })); // no such process
  assert.equal(runningServer(dir), null);
  fs.writeFileSync(serverFile(dir), '{ broken');
  assert.equal(runningServer(dir), null);
});

test('saveBatch stores the screenshot apart from the metadata', () => {
  const dir = path.join(tmp(), '.ink');
  assert.deepEqual(listBatches(dir), []);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const meta = saveBatch(dir, { marks: [{ n: 1, pen: 'blue' }], screenshot: `data:image/png;base64,${png.toString('base64')}` });
  assert.equal(meta.status, 'pending');
  assert.equal('screenshot' in meta, false);
  assert.deepEqual(fs.readFileSync(path.join(dir, meta.id, 'shot.png')), png);
  assert.deepEqual(listBatches(dir).map((b) => b.id), [meta.id]);
});

test('listBatches returns batches in the order they were sent', () => {
  const dir = path.join(tmp(), '.ink');
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const m = saveBatch(dir, { marks: [] });
    // Same second, so ids differ only by their random suffix; createdAt keeps the order.
    const meta = JSON.parse(fs.readFileSync(path.join(dir, m.id, 'meta.json'), 'utf8'));
    meta.createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, i)).toISOString();
    fs.writeFileSync(path.join(dir, m.id, 'meta.json'), JSON.stringify(meta));
    ids.push(m.id);
  }
  assert.deepEqual(listBatches(dir).map((b) => b.id), ids);
});
