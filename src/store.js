// Shared on-disk store for ink batches. Used by both the Vite plugin and the MCP server.
// Layout:  .ink/<id>/meta.json   .ink/<id>/shot.png   .ink/token   .ink/server.json
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function inkDir(root) {
  return path.join(root, '.ink');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const gi = path.join(dir, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n');
}

/** The pairing token a tablet must present: read from .ink/token, created on first use. */
export function loadToken(dir) {
  ensureDir(dir);
  const file = path.join(dir, 'token');
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{32}$/.test(t)) return t;
  } catch {}
  const t = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
  return t;
}

/** Written by the Vite plugin while its dev server runs: { pid, local, network, startedAt }. */
export function serverFile(dir) {
  return path.join(dir, 'server.json');
}

/** The running dev server for this ink folder, or null if none is up. */
export function runningServer(dir) {
  try {
    const info = JSON.parse(fs.readFileSync(serverFile(dir), 'utf8'));
    process.kill(info.pid, 0); // throws if that process is gone (a crash can leave the file behind)
    return info;
  } catch (e) {
    return e?.code === 'EPERM' ? JSON.parse(fs.readFileSync(serverFile(dir), 'utf8')) : null;
  }
}

/** The pairing token, if the plugin has made one. Unlike loadToken this never creates it. */
export function readToken(dir) {
  try {
    const t = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim();
    return /^[0-9a-f]{32}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

export function newId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
}

export function saveBatch(dir, payload) {
  ensureDir(dir);
  const id = newId();
  const bdir = path.join(dir, id);
  fs.mkdirSync(bdir);
  const { screenshot, ...rest } = payload;
  if (screenshot && screenshot.startsWith('data:image/png;base64,')) {
    fs.writeFileSync(path.join(bdir, 'shot.png'), Buffer.from(screenshot.split(',')[1], 'base64'));
  }
  const meta = { id, status: 'pending', createdAt: new Date().toISOString(), ...rest };
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

export function listBatches(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => readMeta(dir, e.name))
    .filter(Boolean)
    // In the order they were sent: ids made in the same second differ only by a random suffix.
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
}

export function readMeta(dir, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, id, 'meta.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function updateMeta(dir, id, patch) {
  const meta = readMeta(dir, id);
  if (!meta) return null;
  Object.assign(meta, patch);
  fs.writeFileSync(path.join(dir, id, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

export function readShot(dir, id) {
  const p = path.join(dir, id, 'shot.png');
  return fs.existsSync(p) ? fs.readFileSync(p).toString('base64') : null;
}
