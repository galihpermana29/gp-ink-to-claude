// Shared on-disk store for ink batches. Used by both the Vite plugin and the MCP server.
// Layout:  .ink/<id>/meta.json   .ink/<id>/shot.png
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
    .sort((a, b) => a.id.localeCompare(b.id));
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
