// vite-plugin-ink
// 1. Tags every host JSX element with data-ink-src="file:line:col" (dev only)
// 2. Injects the stylus overlay into the page (dev only)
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
const clientEntry = path.join(clientDir, 'overlay.js');
const VIRTUAL = 'virtual:ink-client';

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
      if (id === VIRTUAL) return clientEntry;
    },

    transformIndexHtml() {
      return [
        { tag: 'script', children: `window.__INK_SEND_DELAY__=${Number(sendDelay)};`, injectTo: 'body' },
        { tag: 'script', attrs: { type: 'module', src: `/@id/${VIRTUAL}` }, injectTo: 'body' },
      ];
    },

    transform(code, id) {
      if (!tagSource) return;
      const file = id.split('?')[0];
      if (!include.test(file) || exclude.test(file)) return;
      return tagJsx(code, file, path.relative(root, file));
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
