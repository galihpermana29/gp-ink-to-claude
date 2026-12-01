// vite-plugin-ink
// 1. Tags every host JSX element with data-ink-src="file:line:col" (dev only)
// 2. Injects the stylus overlay into the page (dev only):
//    - via index.html when Vite serves one (plain Vite + React)
//    - via the client entry module (the one importing react-dom/client) for
//      frameworks that render their own HTML and never call transformIndexHtml,
//      e.g. React Router framework mode
// 3. Receives ink batches over Vite's WebSocket and stores them in .ink/
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// vite is a peer dep; if it can't be resolved from here (linked installs), fall back to cwd.
let searchForWorkspaceRoot = (cwd) => cwd;
try {
  ({ searchForWorkspaceRoot } = await import('vite'));
} catch {}
import { tagJsx } from './tag-jsx.js';
import { inkDir, saveBatch, listBatches, ensureDir } from './store.js';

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

export default function ink(options = {}) {
  const {
    include = /\.[jt]sx$/,
    exclude = /node_modules/,
    tagSource = true,
    sendDelay = 5000,
  } = options;
  let root = process.cwd();
  let dir;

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

      server.ws.on('ink:batch', (data, client) => {
        try {
          const meta = saveBatch(dir, data);
          log(`received ${meta.marks?.length ?? 0} mark(s) → .ink/${meta.id}`);
          client.send('ink:saved', { clientId: data.clientId, id: meta.id });
        } catch (e) {
          client.send('ink:error', { clientId: data.clientId, message: String(e) });
        }
      });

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

// Appends the overlay import to the browser entry. Appended rather than prepended so line
// numbers (and the data-ink-src tags added afterwards) stay correct; imports are hoisted anyway.
// If index.html also injected it, both resolve to the same module, so it only runs once.
function injectClient(code, file) {
  if (file.startsWith(clientDirPosix)) return undefined;
  if (!/\.[mc]?[jt]sx?$/.test(file) || !CLIENT_ENTRY_RE.test(code)) return undefined;
  return `${code}\nimport ${JSON.stringify(VIRTUAL)};\n`;
}
