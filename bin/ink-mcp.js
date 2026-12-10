#!/usr/bin/env node
// MCP server: lets Claude wait for, read, and resolve ink batches stored in .ink/
// Usage:  claude mcp add ink -- npx ink-mcp            (run from the project root)
//         claude mcp add ink -- npx ink-mcp --dir /path/to/project
// Without --dir it uses INK_ROOT, else the folder Claude was started in.
// --start <cmd> (or INK_START) is a shell command that starts the dev server with ink for a folder;
// ink_status hands it to Claude when nothing is running. {root} in it is replaced with the folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { inkDir, listBatches, readShot, updateMeta, runningServer, readToken } from '../src/store.js';

const argIdx = process.argv.indexOf('--dir');
const root = path.resolve(argIdx > -1 ? process.argv[argIdx + 1] : process.env.INK_ROOT || process.cwd());
const dir = inkDir(root);
const startIdx = process.argv.indexOf('--start');
const startCommand = startIdx > -1 ? process.argv[startIdx + 1] : process.env.INK_START;
// Nothing is created here: this server may be registered for every Claude session, and a folder
// that never used ink must not grow a .ink/. The Vite plugin creates the folder.

const open = () => listBatches(dir).filter((b) => b.status !== 'resolved');

// A slash command typed during a running turn waits until the turn ends, and a watch loop never
// ends its turn, so /ink-stop can't reach it. Anything outside Claude can drop this file instead
// (`touch .ink/stop`, or the launcher's `ink stop`), and the next poll of ink_wait picks it up.
const stopFile = path.join(dir, 'stop');
function takeStop() {
  try {
    fs.unlinkSync(stopFile);
    return true;
  } catch {
    return false;
  }
}

const STOPPED = `STOP: the user asked to stop watching. Do not call ink_wait again.
1. Start no new subagent. If a build or PR prep subagent is editing code, let it finish, check its diff, and call ink_resolve for its batch if it did what the user picked. Don't wait for research or Figma subagents, and leave queued builds unstarted.
2. Call ink_list and list what is still open, one line per batch (label, id, where it stood). Don't resolve them: the next /ink or /ink-research asks about them.
3. Say watching has stopped, that the dev server and tunnel are still running, and that quitting Claude shuts them down.
4. End your turn and answer the user normally from here on.`;

// What is still open after a resolve, so a batch sent while Claude was busy is never forgotten.
function queueNote() {
  const at = (b) => new Date(b.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const list = (bs) => bs.map((b) => `${b.id} (sent ${at(b)})`).join(', ');
  const rest = open();
  const unread = rest.filter((b) => b.status === 'pending');
  const read = rest.filter((b) => b.status !== 'pending');
  if (!rest.length) return 'Nothing else is waiting.';
  const lines = [];
  if (unread.length) lines.push(`${unread.length} batch(es) waiting that you have not read yet: ${list(unread)}. Call ink_wait to read them, and tell the user before moving on to anything else.`);
  if (read.length) lines.push(`${read.length} batch(es) you already read are still unresolved: ${list(read)}.`);
  return lines.join('\n');
}

const INSTRUCTIONS = `Each batch is one "Send" from the user's tablet. The screenshot shows their ink on the page:
loops/arrows point at UI elements, handwriting is the instruction. Dark numbered badges ① ② … match "marks".
"pen" on each mark and handwriting note is the colour it was drawn in (red, blue or green). Colours have no fixed meaning:
use them only to tell marks apart, or as the handwriting itself explains them.
A mark with kind "note" is a typed note: its "text" is the user's instruction verbatim and wins over reading handwriting.
Its element is what the note was placed on (elementText is that element's own text).
For each mark, src is "file:line:col" of the JSX element (if null, find it via components/text/classes).
viewport.w is the CSS layout width the user was looking at (viewport.preset: "auto" = their device, or a forced width like 1440).
Responsive changes belong in the breakpoint that matches that width; don't break other widths.
Read the handwriting from the image, make the change, then call ink_resolve with the batch id and a short summary.`;

const PENS = new Set(['red', 'blue', 'green']);
const penOf = (x) => (PENS.has(x?.pen) ? x.pen : 'red'); // batches from before pens were all red

function batchContent(b) {
  const { id, url, viewport, marks, notes, createdAt } = b;
  const shot = readShot(dir, id);
  const text = {
    id, createdAt, url, viewport,
    marks: (marks || []).map((m) => {
      const isNote = m.kind === 'note';
      return {
        n: m.n,
        kind: m.kind,
        pen: penOf(m),
        ...(isNote ? { text: m.text ?? '' } : {}),
        src: m.element?.src ?? null,
        parentSrc: m.element?.parentSrc ?? null,
        components: m.element?.components,
        tag: m.element?.tag,
        [isNote ? 'elementText' : 'text']: m.element?.text,
        classes: m.element?.classes,
        styles: m.element?.styles,
        html: m.element?.html,
      };
    }),
    notes: (notes || []).map((n) => ({ nearMark: n.nearMark, pen: penOf(n) })),
  };
  const out = [{ type: 'text', text: JSON.stringify(text, null, 2) }];
  if (shot) out.push({ type: 'image', data: shot, mimeType: 'image/png' });
  return out;
}

function respond(batches, emptyMsg) {
  if (!batches.length) return { content: [{ type: 'text', text: emptyMsg }] };
  return {
    content: [
      { type: 'text', text: `${batches.length} ink batch(es).\n${INSTRUCTIONS}` },
      ...batches.flatMap(batchContent),
    ],
  };
}

const server = new McpServer({ name: 'ink', version: '0.1.0' });

server.registerTool(
  'ink_wait',
  {
    description:
      'Wait for the user to draw on their UI and press Send on the tablet. Returns new ink batches (screenshot with ink + the source locations of circled elements). Call again after resolving to keep watching.',
    inputSchema: { timeout_sec: z.number().int().min(5).max(600).optional().describe('How long to wait, default 120') },
  },
  async ({ timeout_sec = 120 }) => {
    const deadline = Date.now() + timeout_sec * 1000;
    while (Date.now() < deadline) {
      if (takeStop()) return { content: [{ type: 'text', text: STOPPED }] };
      const fresh = open().filter((b) => b.status === 'pending');
      if (fresh.length) {
        fresh.forEach((b) => updateMeta(dir, b.id, { status: 'delivered', deliveredAt: new Date().toISOString() }));
        return respond(fresh, '');
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return { content: [{ type: 'text', text: `No ink in the last ${timeout_sec}s. Call ink_wait again to keep watching.` }] };
  },
);

server.registerTool(
  'ink_list',
  {
    description: 'List all unresolved ink batches (pending or already delivered), with screenshots.',
    inputSchema: {},
  },
  async () => respond(open(), 'No unresolved ink.'),
);

server.registerTool(
  'ink_resolve',
  {
    description: 'Mark an ink batch as done after making the change. The ink fades out on the tablet and the summary is shown there. The result also says which batches are still waiting.',
    inputSchema: {
      id: z.string().describe('Batch id'),
      summary: z.string().max(140).optional().describe('Short note shown on the tablet, e.g. "Button → outline style"'),
    },
  },
  async ({ id, summary }) => {
    const meta = updateMeta(dir, id, { status: 'resolved', summary, resolvedAt: new Date().toISOString() });
    if (!meta) return { content: [{ type: 'text', text: `No batch ${id}.` }], isError: true };
    return { content: [{ type: 'text', text: `Resolved ${id}.\n${queueNote()}` }] };
  },
);

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// A QR code of the link, if qrencode is installed, so the tablet can scan it off the screen.
function qr(link) {
  try {
    return execFileSync('qrencode', ['-t', 'UTF8', '-m', '2', link], { encoding: 'utf8', timeout: 5000 });
  } catch {
    return null;
  }
}

// A launcher that runs a tunnel keeps its pid in .ink/ink.pid while it runs, and writes the
// tunnel's address to .ink/tunnel.url once Cloudflare (or similar) hands one out.
function tunnelUrl() {
  try {
    return fs.readFileSync(path.join(dir, 'tunnel.url'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}
// Its pid file in .ink/ink.pid says it is still running (a crash can leave the file behind).
function launcherRunning() {
  try {
    const pid = Number(fs.readFileSync(path.join(dir, 'ink.pid'), 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) return false; // kill(0) would signal our own group
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}
const tunnelStarting = () => !tunnelUrl() && launcherRunning();

// Ready: the dev server is up, and the tunnel too if one is being started.
const ready = () => !!runningServer(dir) && !tunnelStarting();

function statusText() {
  const info = runningServer(dir);
  if (!info) {
    const start = startCommand;
    if (start) {
      return [
        `No dev server with ink is running for ${root}.`,
        'Start one: run this command in the background with your shell tool. It keeps running until the session ends, so do not wait for it to finish:',
        '',
        start.replaceAll('{root}', shellQuote(root)),
        '',
        'Then call ink_status with wait_sec: 120. It returns as soon as the server is up (starting can take a minute).',
        'If the command exits instead, show the user the last lines of its output and stop.',
      ].join('\n');
    }
    return `No dev server with ink is running for ${root}. Ask the user to start the app's dev server with the ink plugin, then call ink_status again.`;
  }
  const token = info.token ?? readToken(dir);
  const withToken = (u) => (token ? `${u.replace(/\/$/, '')}/?ink=${token}` : u);
  const tunnel = tunnelUrl();
  const tablet = tunnel ? [withToken(tunnel)] : (info.network ?? []).map(withToken);
  const lines = [`A dev server with ink is running for ${root} (pid ${info.pid}).`, `On this computer: ${(info.local ?? [])[0] ?? 'unknown'}`];
  if (tablet.length) {
    lines.push(`Tablet link: ${tablet[0]}`);
    const code = qr(tablet[0]);
    if (code) lines.push('QR code of the tablet link:', '', code);
    lines.push('', 'Show the user the tablet link on its own line' + (code ? ', and the QR code inside a ```text code block copied character for character, blank margin lines included,' : '') + ' before you start watching.');
  } else {
    lines.push('No tablet address yet: the dev server only listens on this computer. Tell the user to open the app with --host or through a tunnel to reach it from the tablet.');
  }
  return lines.join('\n');
}

server.registerTool(
  'ink_status',
  {
    description: 'Check whether a dev server with ink is running for this folder. Returns the tablet link (and a QR code) if it is, or how to start one if not. Call it before you start watching.',
    inputSchema: {
      wait_sec: z.number().int().min(0).max(300).optional().describe('Wait up to this long for a dev server that is starting. Default 0: answer right away.'),
    },
  },
  async ({ wait_sec = 0 }) => {
    const deadline = Date.now() + wait_sec * 1000;
    while (!ready() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 1000));
    return { content: [{ type: 'text', text: statusText() }] };
  },
);

takeStop(); // a stop left over from an earlier session must not end this one at its first wait

await server.connect(new StdioServerTransport());
