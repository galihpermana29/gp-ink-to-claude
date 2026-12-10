// vite-plugin-ink
// 1. Tags every host JSX element with data-ink-src="file:line:col" (dev only)
// 2. Injects the stylus overlay into the page (dev only):
//    - via index.html when Vite serves one (plain Vite + React)
//    - via the client entry module (the one importing react-dom/client) for
//      frameworks that render their own HTML and never call transformIndexHtml,
//      e.g. React Router framework mode
// 3. Receives ink batches over Vite's WebSocket and stores them in .ink/
// 4. Only accepts batches carrying the pairing token (.ink/token), which the tablet link holds
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// vite is a peer dep; if it can't be resolved from here (linked installs), fall back to cwd.
let searchForWorkspaceRoot = (cwd) => cwd;
try {
  ({ searchForWorkspaceRoot } = await import('vite'));
} catch {}
import { tagJsx } from './tag-jsx.js';
import { inkDir, saveBatch, listBatches, ensureDir, loadToken, serverFile } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../client');
const clientDirPosix = clientDir.split(path.sep).join('/'); // Vite module ids use forward slashes
const clientEntry = `${clientDirPosix}/overlay.js`;
const VIRTUAL = 'virtual:ink-client';
const RESOLVED_VIRTUAL = '\0' + VIRTUAL;
const CONFIG = 'virtual:ink-config';
const RESOLVED_CONFIG = '\0' + CONFIG;

// The module that mounts React in the browser. Plain Vite: src/main.tsx.
// React Router: app/entry.client.tsx, or its built-in default entry.
const CLIENT_ENTRY_RE = /from\s*['"]react-dom\/client['"]|import\(\s*['"]react-dom\/client['"]\s*\)/;

const NOT_PAIRED = 'Not paired: open the tablet link that has ?ink=… (the dev server prints it in its log)';
const PAIR_COOKIE = 'ink_pair'; // must match client/overlay.js
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const PROXY_HEADERS = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'forwarded'];

// A browser on this machine, reached directly. A tunnel also connects from loopback, so the
// Host header and the proxy headers are what tell its requests apart.
export function isLocalRequest(req) {
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  try {
    return LOCAL_HOSTS.has(new URL(`http://${req.headers.host}`).hostname);
  } catch {
    return false;
  }
}

// Whether a request URL would reach a file inside the ink folder: the pairing token, every
// batch's screenshot and notes. Vite serves files under the root (and /@fs/ absolute paths)
// to anyone who can reach the dev server, the tunnel included, and its default fs.deny list
// doesn't cover .ink, so these requests are refused before Vite's own middleware sees them.
const FOLD_CASE = process.platform === 'darwin' || process.platform === 'win32'; // case-insensitive disks
export function reachesInkDir(url, root, dir) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, 'http://x').pathname);
  } catch {
    return true; // malformed: refuse rather than guess
  }
  const file = pathname.startsWith('/@fs/')
    ? path.resolve(pathname.slice('/@fs'.length))
    : path.resolve(root, '.' + pathname);
  const fold = (p) => (FOLD_CASE ? p.toLowerCase() : p);
  const f = fold(file), d = fold(dir);
  return f === d || f.startsWith(d + path.sep) || fold(pathname).split('/').includes(fold(path.basename(dir)));
}

export function sameToken(given, expected) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default function ink(options = {}) {
  const {
    include = /\.[jt]sx$/,
    exclude = /node_modules/,
    tagSource = true,
    sendDelay = 5000,
  } = options;
  let root = process.cwd();
  let dir;
  let token = null; // null: pairing turned off with `token: false`

  return {
    name: 'vite-plugin-ink',
    apply: 'serve',
    enforce: 'pre',

    config(userConfig) {
      // Allow Vite to serve the overlay files from this package (works with npm link / file: installs too).
      const allow = userConfig.server?.fs?.allow;
      return {
        server: {
          fs: { allow: allow ? [...allow, clientDir] : [searchForWorkspaceRoot(process.cwd()), clientDir] },
        },
      };
    },

    configResolved(config) {
      root = config.root;
      dir = options.dir ? path.resolve(root, options.dir) : inkDir(root);
      ensureDir(dir);
      if (options.token !== false) token = process.env.INK_TOKEN || loadToken(dir);
    },

    resolveId(id) {
      if (id === VIRTUAL) return RESOLVED_VIRTUAL;
      if (id === CONFIG) return RESOLVED_CONFIG;
    },

    load(id) {
      // Options travel with the module, so they reach the overlay however it was injected.
      // Separate modules because imports are hoisted: the config one must evaluate first.
      if (id === RESOLVED_CONFIG) return `window.__INK_SEND_DELAY__ = ${Number(sendDelay)};\n`;
      if (id === RESOLVED_VIRTUAL) return `import ${JSON.stringify(CONFIG)};\nimport ${JSON.stringify(clientEntry)};\n`;
    },

    transformIndexHtml() {
      return [{ tag: 'script', attrs: { type: 'module', src: `/@id/${VIRTUAL}` }, injectTo: 'body' }];
    },

    transform(code, id, opts) {
      const file = id.split('?')[0];
      const isServer = opts?.ssr || this.environment?.config?.consumer === 'server';
      const injected = isServer ? undefined : injectClient(code, file);
      if (!tagSource || !include.test(file) || exclude.test(file)) return injected;
      return tagJsx(injected ?? code, file, path.relative(root, file)) ?? injected;
    },

    configureServer(server) {
      const log = (msg) => server.config.logger.info(`\x1b[35m[ink]\x1b[0m ${msg}`, { timestamp: true });

      server.middlewares.use((req, res, next) => {
        if (!reachesInkDir(req.url ?? '/', root, dir)) return next();
        res.statusCode = 404;
        res.end();
      });

      // The tablet link carries the token as ?ink=. Move it into a short-lived cookie before any
      // page code runs, so analytics, error reporting and SSR logs never see it in the address.
      server.middlewares.use((req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.url?.includes('ink=')) return next();
        if (!String(req.headers.accept ?? '').includes('text/html')) return next();
        const url = new URL(req.url, 'http://x');
        if (!url.searchParams.has('ink')) return next();
        const given = url.searchParams.get('ink');
        // Cut ink=… out of the raw query, so the app's other parameters keep their exact spelling.
        const rest = url.search.slice(1).split('&').filter((p) => p && !/^ink(=|$)/.test(p)).join('&');
        // One leading slash only: "//host" in Location would send the browser to another site.
        const target = '/' + url.pathname.replace(/^\/+/, '') + (rest ? `?${rest}` : '');
        if (/^[0-9a-f]{32}$/.test(given)) {
          res.setHeader('Set-Cookie', `${PAIR_COOKIE}=${given}; Path=/; Max-Age=300; SameSite=Strict`);
        }
        res.statusCode = 302;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Location', target);
        res.end();
      });

      server.middlewares.use('/__ink/pair', (req, res, next) => {
        if (req.method !== 'GET') return next();
        res.setHeader('Cache-Control', 'no-store');
        if (!isLocalRequest(req)) {
          res.statusCode = 403;
          return res.end('Pair with the tablet link instead.');
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ token }));
      });

      server.ws.on('ink:batch', (data, client) => {
        const { token: given, ...batch } = data ?? {};
        if (token && !sameToken(given, token)) {
          log('rejected a batch without the pairing token');
          client.send('ink:error', { clientId: batch.clientId, code: 'not-paired', message: NOT_PAIRED });
          return;
        }
        try {
          const meta = saveBatch(dir, batch);
          log(`received ${meta.marks?.length ?? 0} mark(s) → .ink/${meta.id}`);
          client.send('ink:saved', { clientId: batch.clientId, id: meta.id });
        } catch (e) {
          client.send('ink:error', { clientId: batch.clientId, message: String(e) });
        }
      });

      logTabletLinks(server, token, log);
      announceServer(server, dir, token);

      // Tell browsers when Claude resolves a batch so the ink can fade out.
      const known = new Map(listBatches(dir).map((b) => [b.id, b.status]));
      const timer = setInterval(() => {
        for (const b of listBatches(dir)) {
          if (known.get(b.id) !== b.status) {
            known.set(b.id, b.status);
            if (b.status === 'resolved') {
              log(`resolved ${b.id}${b.summary ? ` — ${b.summary}` : ''}`);
              server.ws.send('ink:resolved', { id: b.id, summary: b.summary });
            }
          }
        }
      }, 1000);
      server.httpServer?.on('close', () => clearInterval(timer));
    },
  };
}

// While the dev server runs, .ink/server.json says so, so the MCP server's ink_status can tell
// Claude whether a dev server with ink is up for this folder and where. Removed when it stops.
function announceServer(server, dir, token) {
  if (!server.httpServer) return;
  const file = serverFile(dir);
  const write = () => {
    const urls = server.resolvedUrls ?? { local: [], network: [] };
    try {
      // The token in use (INK_TOKEN may differ from .ink/token), so ink_status links pair. The
      // ink folder is never served, so it stays as private as .ink/token itself.
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, local: urls.local, network: urls.network, token, startedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    } catch {}
  };
  const remove = () => {
    try {
      if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.unlinkSync(file);
    } catch {}
  };
  server.httpServer.once('listening', () => setTimeout(write, 500)); // resolvedUrls are set just after
  server.httpServer.once('close', remove);
  process.once('exit', remove);
}

// Print the paired links once the URLs are known. The Vite CLI prints its own URL list through
// printUrls; frameworks that skip it still get the links shortly after the server listens.
function logTabletLinks(server, token, log) {
  if (!token || !server.httpServer) return;
  let done = false;
  const print = () => {
    const urls = server.resolvedUrls;
    if (done || !urls) return;
    done = true;
    const links = [...new Set([...urls.network, ...urls.local])];
    log(`tablet link${links.length > 1 ? 's' : ''} (paired with .ink/token):`);
    for (const u of links) log(`  ${u}${u.includes('?') ? '&' : '?'}ink=${token}`);
  };
  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => { printUrls(); print(); };
  server.httpServer.once('listening', () => setTimeout(print, 1500));
}

// Appends the overlay import to the browser entry. Appended rather than prepended so line
// numbers (and the data-ink-src tags added afterwards) stay correct; imports are hoisted anyway.
// If index.html also injected it, both resolve to the same module, so it only runs once.
function injectClient(code, file) {
  if (file.startsWith(clientDirPosix)) return undefined;
  if (!/\.[mc]?[jt]sx?$/.test(file) || !CLIENT_ENTRY_RE.test(code)) return undefined;
  return `${code}\nimport ${JSON.stringify(VIRTUAL)};\n`;
}
