#!/usr/bin/env node
// MCP server: lets Claude wait for, read, and resolve ink batches stored in .ink/
// Usage:  claude mcp add ink -- npx ink-mcp            (run from the project root)
//         claude mcp add ink -- npx ink-mcp --dir /path/to/project
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { inkDir, listBatches, readShot, updateMeta, ensureDir } from '../src/store.js';

const argIdx = process.argv.indexOf('--dir');
const root = path.resolve(argIdx > -1 ? process.argv[argIdx + 1] : process.env.INK_ROOT || process.cwd());
const dir = inkDir(root);
ensureDir(dir);

const open = () => listBatches(dir).filter((b) => b.status !== 'resolved');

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

const INSTRUCTIONS = `Each batch is one "Send" from the user's tablet. The screenshot shows their stylus ink in red:
loops/arrows point at UI elements, handwriting is the instruction. Blue numbered badges ① ② … match "marks".
For each mark, element.src is "file:line:col" of the JSX element (if null, find it via components/text/classes).
viewport.w is the CSS layout width the user was looking at (viewport.preset: "auto" = their device, or a forced width like 1440).
Responsive changes belong in the breakpoint that matches that width; don't break other widths.
Read the handwriting from the image, make the change, then call ink_resolve with the batch id and a short summary.`;

function batchContent(b) {
  const { id, url, viewport, marks, notes, createdAt } = b;
  const shot = readShot(dir, id);
  const text = {
    id, createdAt, url, viewport,
    marks: (marks || []).map((m) => ({
      n: m.n,
      kind: m.kind,
      src: m.element?.src ?? null,
      parentSrc: m.element?.parentSrc ?? null,
      components: m.element?.components,
      tag: m.element?.tag,
      text: m.element?.text,
      classes: m.element?.classes,
      styles: m.element?.styles,
      html: m.element?.html,
    })),
    notes: (notes || []).map((n) => ({ nearMark: n.nearMark })),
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

await server.connect(new StdioServerTransport());
