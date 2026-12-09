# gp-ink-to-claude

**Draw on your running UI with a stylus. Claude edits the right component.**

## What it is

When you're tweaking a frontend, the usual loop is: take a screenshot, paste it into Claude, and explain which button you mean. This project skips that.

Open your `localhost` on a tablet (any tablet, no Apple Pencil required). Circle an element with the pen and handwrite what you want next to it, like *"make it outline"* or *"more space"*. Tap **Send**. Claude Code gets:

- a screenshot with your ink and numbered badges on each element you marked
- the **exact source location** (`src/components/Card.tsx:42:7`) of each circled or pointed-at element
- the React component chain, text, classes, and key computed styles
- the layout width you were looking at, so responsive fixes go in the right breakpoint

Claude reads your handwriting from the image, edits the code, and Vite HMR updates the tablet. Your ink fades out once Claude marks the batch done.

It has two parts in one package:

| Part | What it does |
|---|---|
| **Vite plugin** (`vite-plugin-ink`) | Dev only. Tags JSX with `data-ink-src="file:line:col"`, injects the ink overlay (through `index.html`, or through your client entry when the framework renders its own HTML), and stores what you send in `.ink/` |
| **MCP server** (`ink-mcp`) | Gives Claude Code three tools: `ink_wait` (wait for the next Send), `ink_list`, and `ink_resolve` |

```
Tablet browser ──(Vite WebSocket)──▶ vite-plugin-ink ──▶ .ink/ ◀── ink-mcp ◀── Claude Code
```

## Demo

[![Demo: circle elements on a tablet, Claude edits the code](docs/demo.gif)](docs/demo.mp4)

▶ **[Full demo video (MP4, 1 min)](docs/demo.mp4)**. The left side is the tablet and the right side is Claude Code. Click the GIF for the full-quality version. The flow:

1. The tablet shows its own layout. The **width switcher** sets it to *Desktop 1440*, so the same tablet shows the laptop layout.
2. The pen circles the nav links and writes *"more space"*, then circles the Pro card and writes *"highlight this one"*.
3. The width is locked while there's unsent ink. **Send** has a 5-second **Undo** window.
4. Claude receives the batch over MCP, sees `viewport 1440`, puts the nav fix in the desktop breakpoint, and highlights the card.
5. HMR updates the page, and the ink fades out. Switching back to *Auto* shows the tablet layout kept its own spacing.

[Shorter first demo](docs/demo-basic.mp4) · [What Claude receives (screenshot)](docs/what-claude-sees.png)

> The demo was recorded in headless Chrome with simulated pen input, and the handwriting is a single-stroke font. Claude's side is a log of the real MCP calls and edits made during the recording.

## Installation

Requirements: a **Vite + React** or **React Router (framework mode)** project (`.jsx` / `.tsx`), Node 18+, and [Claude Code](https://claude.com/claude-code).

### 1. Install the plugin

```bash
npm i -D github:galihpermana29/gp-ink-to-claude
```

```js
// vite.config.js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import ink from 'vite-plugin-ink';

export default defineConfig({
  plugins: [react(), ink()],
});
```

The plugin only runs on `vite dev`. Production builds are untouched. `.ink/` creates its own `.gitignore`.

#### React Router (framework mode)

Add `ink()` next to `reactRouter()`. Nothing else is needed:

```ts
// vite.config.ts
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';
import ink from 'vite-plugin-ink';

export default defineConfig({
  plugins: [reactRouter(), ink()],
});
```

React Router renders the HTML from your root layout and never runs Vite's `transformIndexHtml`, so the plugin adds the overlay to the client entry instead: your `app/entry.client.tsx`, or React Router's built-in entry if you don't have one. Tested with `ssr: false` (SPA mode); the server render is skipped, so SSR apps get the same client-side injection. Start the dev server with `react-router dev --host` instead of `npm run dev -- --host`.

TypeScript projects without `allowJs` can declare the module (the package ships plain JS):

```ts
// vite-plugin-ink.d.ts
declare module 'vite-plugin-ink' {
  import type { Plugin } from 'vite';
  export default function ink(options?: Record<string, unknown>): Plugin;
}
```

### 2. Connect Claude Code

Run these in your project root:

```bash
claude mcp add ink -- npx ink-mcp
mkdir -p .claude/commands && cp node_modules/vite-plugin-ink/commands/*.md .claude/commands/
```

### 3. Use it

```bash
npm run dev -- --host          # expose the dev server on your network
```

1. On the tablet, open `http://<your-mac-ip>:5173`. If that doesn't load or the app's API calls fail, use a tunnel instead (see below).
2. In Claude Code, run **`/ink`**. Claude starts waiting for ink.
3. Draw on the tablet:
   - **Hover the pen** (or tap ✎) to turn ink mode on. Your finger still scrolls.
   - **Circle** an element to select it.
   - **Draw a long line** to point at the element at its tip (draw from tail to tip).
   - **Anything else** counts as handwriting, which Claude reads from the screenshot.
   - Use the pen eraser, ↶ undo, or ✕ clear to fix mistakes.
   - The **width button** (`Auto` / `1440` / `1280` / `390`) lets you review other layouts. It stays set across reloads and is locked while you have unsent ink.
     A preset loads your app into a frame of exactly that width, so media queries and the screenshot Claude gets match it.
     `390` shows a phone-sized screen in the middle of the tablet; `1440` and `1280` shrink to fit the screen.
     `Auto` reloads the page at its normal width, on the route you were viewing.
   - Drag the **⠿ grip** to move the toolbar if it covers part of your app. It remembers the spot.
4. Tap **Send**. You have 5 seconds to **Undo**, then the batch goes to Claude.
5. The canvas clears right away, so you can draw the next instruction while Claude works on this one. A blue **`1 sent`** chip counts batches still in progress; tap it to show their ink again.

You only type `/ink` once. After that, every Send is a new instruction, and Claude asks in the terminal only if your handwriting is unclear.

### Research before building: `/ink-research`

Run **`/ink-research`** instead of `/ink` when you want options before code changes.
Claude does not edit anything when a batch arrives.
A background subagent reads the marked source, looks for references in Mobbin if that MCP server is connected, weighs them against your codebase, and proposes 2-3 options in the terminal.
You answer per batch, for example `B2 build A`, `B2 figma` (mock the options up in Figma), `B2 ab` (prototype them side by side behind a temporary switch) or `B2 drop`.
Building also runs in a background subagent, one build at a time because they share the code the tablet shows.

Meanwhile Claude itself only dispatches: it keeps watching for ink, so a new batch is picked up while older ones are still being researched or built.
It asks its questions as text instead of ending its turn, and a status line such as `Open: B1 waiting for your pick · B2 researching` shows where every batch stands.
A batch stays open until its chosen change is built or you drop it.

Builds check lightly (typecheck and the affected tests, one screenshot at the width you were reviewing), because you are watching each change on the tablet.
When the work is ready, reply `ready for PR`: a subagent writes the tests, runs the full checks, screenshots the changed screens at phone, tablet and desktop widths, runs a code review and stages the result.
Claude never commits or pushes; that stays yours.

### Stop watching

While the loop is running, stop it in one of these ways:
- Type **`stop`** as a normal message. Plain messages reach Claude between tool calls.
- From another terminal, run **`touch .ink/stop`** in the project folder. The next `ink_wait` (within about 30 seconds) tells Claude to stop.

Claude stops picking up batches, lets a build that is already editing finish, lists the batches still open, and hands the session back to you.
Open batches stay open, so the next `/ink` or `/ink-research` asks whether to pick them up.
The dev server and tunnel keep running until you quit.

**`/ink-stop`** does the same, but a slash command typed during a running turn waits until the turn ends, and the loop never ends its turn.
Use it after an interruption, or press ctrl+enter on the queued command to interrupt the loop and run it at once.
The same goes for any other slash command, `/ink-qr` included: it runs only after the loop stops.

### When the tablet can't use your Mac's IP: tunnel with `cloudflared`

Opening `http://<your-mac-ip>:5173` fails in two common ways:

- **The tablet can't reach the Mac at all.** Guest or office Wi-Fi often isolates devices from each other, and a firewall or VPN can block the port.
- **The page loads, but the app's API calls fail.** Many backends only allow requests from `localhost` (CORS), so your app breaks as soon as it calls the API, often right after signing in. A plain-`http` IP is also not a secure context, so browser APIs such as `crypto.randomUUID` and the clipboard are missing.

A Cloudflare quick tunnel avoids both: the tablet opens a public `https://….trycloudflare.com` address that forwards to your dev server.
No Cloudflare account is needed.

```bash
brew install cloudflared                               # once; other platforms: https://github.com/cloudflare/cloudflared/releases
cloudflared tunnel --url http://localhost:5173         # prints the https URL to open on the tablet
```

Two settings usually need a change first:

- **Vite blocks unknown hostnames.** Allow the tunnel in `vite.config`: `server: { allowedHosts: ['.trycloudflare.com'] }`.
- **Your API must accept the tunnel's origin.** If it checks CORS origins, allow `https://*.trycloudflare.com` in development.

Each run gets a new random address, and logins don't carry over from another address, so sign in again on the tablet.
The address is public while the tunnel runs, so stop it (Ctrl-C) when you're done.

### Use it without changing the app's repo

The steps above add the plugin to the app's `package.json` and `vite.config`, which then show up in every diff.
If you are the only person on the team using ink, keep it on your machine instead.
The app's tracked files stay untouched, and nothing can be committed by accident.

**1. Clone the plugin once,** anywhere outside the app:

```bash
git clone https://github.com/galihpermana29/gp-ink-to-claude ~/gp-ink-to-claude
cd ~/gp-ink-to-claude && npm i
```

**2. Add a second Vite config to the app** that loads the normal one and adds `ink()`:

```js
// vite.config.ink.mjs (in the app's root, never committed)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeConfig } from 'vite';
import baseConfig from './vite.config.ts'; // or ./vite.config.js

const pluginDir = process.env.INK_PLUGIN_DIR ?? path.join(process.env.HOME, 'gp-ink-to-claude');
const { default: ink } = await import(pathToFileURL(path.join(pluginDir, 'src/index.js')).href);

export default async (env) => {
  const base = typeof baseConfig === 'function' ? await baseConfig(env) : baseConfig;
  return mergeConfig(base, { plugins: [ink()] });
};
```

The plugin loads from your clone, so the app doesn't need it in `node_modules`.
The plugin also adds its own folder to Vite's `server.fs.allow`, so the overlay files are served from the clone without extra config.

**3. Link the commands and register the MCP server for this folder only:**

```bash
mkdir -p .claude/commands
ln -s ~/gp-ink-to-claude/commands/ink.md ~/gp-ink-to-claude/commands/ink-research.md ~/gp-ink-to-claude/commands/ink-stop.md .claude/commands/
claude mcp add ink --scope local -- node ~/gp-ink-to-claude/bin/ink-mcp.js --dir "$PWD"
```

`--scope local` stores the server in your own Claude Code settings instead of the project's `.mcp.json`.
If `node` comes from a version manager such as nvm, use its full path (`which node`), because Claude Code may start the server without your shell setup.

**4. Hide the new files from git** without touching the shared `.gitignore`:

```bash
printf '%s\n' vite.config.ink.mjs .claude/commands/ink.md .claude/commands/ink-research.md .claude/commands/ink-stop.md .ink/ >> .git/info/exclude
```

**5. Start the app with the ink config:**

```bash
npx vite --config vite.config.ink.mjs --host                 # Vite + React
npx react-router dev --config vite.config.ink.mjs --host     # React Router (framework mode)
```

Pass the same mode and environment variables your usual dev script sets.
`git status` should now show no ink files, and the rest works as in [Use it](#3-use-it).

### Try the example

```bash
git clone https://github.com/galihpermana29/gp-ink-to-claude
cd gp-ink-to-claude && npm i
cd example && npm i && npm run dev
claude mcp add ink -- node ../bin/ink-mcp.js   # from inside example/
```

### Options

```js
ink({
  sendDelay: 5000,          // undo window after Send, in ms (0 = send immediately)
  dir: '.ink',              // where batches are stored
  include: /\.[jt]sx$/,     // files to tag with source locations
  exclude: /node_modules/,
  tagSource: true,
})
```

## Limitations

- **Vite + React and React Router only for now.** A Next.js adapter, plus a proxy mode that works with any framework but loses exact file:line, are on the roadmap.
- **Inner scroll containers.** Ink is pinned to the page, so scrolling an inner scroll container (a sidebar or modal) moves the content under the ink.
- **Screenshot limits.** Screenshots are rendered from the DOM with `modern-screenshot`. Cross-origin images without CORS may come out blank, and very long pages take longer to capture.
- **Detection tuning.** The circle and arrow thresholds were tuned on simulated input, so real pens may need some adjustment.

## License

MIT
