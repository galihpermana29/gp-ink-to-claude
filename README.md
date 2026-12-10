# gp-ink-to-claude

**Draw on your running UI with a stylus. Claude edits the right component.**

When you're tweaking a frontend, the usual loop is: take a screenshot, paste it into Claude, and explain which button you mean.
This project skips that.

Open your app on a tablet, circle an element with the pen and write what you want next to it, like *"make it outline"* or *"more space"*.
Tap **Send**.
Claude Code gets a screenshot of your ink, the **exact source location** (`src/components/Card.tsx:42:7`) of every element you marked, and the layout width you were looking at.
It edits the code, Vite hot-reloads the tablet, and your ink fades out once Claude marks the batch done.

[![Demo: circle elements on a tablet, Claude edits the code](docs/demo.gif)](docs/demo.mp4)

▶ **[Full demo video (MP4, 1 min)](docs/demo.mp4)** · [Shorter first demo](docs/demo-basic.mp4) · [What Claude receives](docs/what-claude-sees.png)

> The demo was recorded in headless Chrome with simulated pen input, with an earlier version of the toolbar.
> Claude's side is a log of the real MCP calls and edits made during the recording.

## Quick start

Needs a **Vite + React** or **React Router (framework mode)** project, Node 18+, and [Claude Code](https://claude.com/claude-code).

```bash
npm i -D github:galihpermana29/gp-ink-to-claude
```

```js
// vite.config.js
import ink from 'vite-plugin-ink';

export default defineConfig({ plugins: [react(), ink()] });
```

```bash
claude mcp add ink -- npx ink-mcp
mkdir -p .claude/commands && cp node_modules/vite-plugin-ink/commands/*.md .claude/commands/
npm run dev -- --host
```

Open the `?ink=…` link the dev server prints in its log on your tablet, run **`/ink`** in Claude Code, and draw.

The sections below explain each part in detail.
Click a heading to expand it.

<details>
<summary><b>How it works</b></summary>

### The pieces

One package holds two parts, plus the slash commands that drive Claude.

| Part | What it does |
|---|---|
| **Vite plugin** (`vite-plugin-ink`) | Dev only (`vite dev`); production builds are untouched. Tags every JSX element with `data-ink-src="file:line:col"`, injects the ink overlay into the page, stores what you send in `.ink/`, and checks that it comes from a paired tablet. |
| **MCP server** (`ink-mcp`) | Gives Claude Code four tools: `ink_status`, `ink_wait`, `ink_list` and `ink_resolve`. |
| **Commands** (`/ink`, `/ink-research`, `/ink-stop`) | Prompts that put Claude in a watch loop: wait for a batch, act on it, resolve it, wait again. |

```
Tablet browser ──(Vite WebSocket)──▶ vite-plugin-ink ──▶ .ink/ ◀── ink-mcp ◀── Claude Code
   overlay + pairing token             checks the token        files       tools
```

### What happens when you press Send

1. The overlay waits out the 5-second undo window, then works out what each stroke means: a **circle** selects the element inside it, a **long line** points at the element at its tip, and anything else is **handwriting**.
2. It renders a screenshot of the page with your ink, a dashed outline and a numbered badge on each marked element, and the text of any typed notes.
3. For each mark it collects the element's source location (`src`), its parent's, the React component chain, its text, classes and key computed styles.
4. The batch goes over Vite's own WebSocket with the pairing token. The dev server checks the token and saves the batch as `.ink/<id>/meta.json` and `.ink/<id>/shot.png`.
5. `ink_wait` returns the batch to Claude: the screenshot as an image, and the marks as JSON.
6. Claude reads the handwriting from the image, edits the source, and calls `ink_resolve` with a short summary.
7. The dev server notices the resolve and tells the tablet, which fades the ink out and shows the summary.

### What Claude receives

```json
{
  "id": "20261210-172016-kjfd",
  "url": "http://localhost:5173/pricing",
  "viewport": { "w": 1440, "h": 900, "dpr": 2, "preset": 1440 },
  "marks": [
    { "n": 1, "kind": "loop", "pen": "red", "src": "src/Pricing.tsx:42:7",
      "components": ["Pricing", "PlanCard"], "tag": "button", "text": "Choose Pro", "classes": "btn btn-primary" },
    { "n": 2, "kind": "note", "pen": "blue", "text": "make this bolder", "src": "src/Pricing.tsx:18:5",
      "elementText": "Pro" }
  ],
  "notes": [{ "nearMark": 1, "pen": "red" }]
}
```

- `kind` is `loop` (circled), `arrow` (pointed at), or `note` (a typed note, whose `text` is your words exactly).
- `notes` are groups of handwriting, each tied to the mark it is closest to. Claude reads them from the screenshot.
- `pen` is the colour you drew with. Colours have no built-in meaning, so Claude only uses them to tell marks apart, unless your handwriting says what a colour means.
- `viewport.w` is the CSS width you were looking at, so responsive fixes go in the matching breakpoint.

### The MCP tools

| Tool | What it does |
|---|---|
| `ink_status` | Says whether a dev server with ink is running for this folder, and gives the tablet link (and a QR code if `qrencode` is installed). If none is running, it says how to start one. It can wait for a server that is starting. |
| `ink_wait` | Waits for the next batch and returns it. A stop request also ends the wait. |
| `ink_list` | Lists every batch that is not resolved yet. |
| `ink_resolve` | Marks a batch done, with a summary that shows on the tablet, and says what is still waiting. |

### The `.ink/` folder

| File | Written by | What it is |
|---|---|---|
| `<id>/meta.json`, `<id>/shot.png` | the dev server | one batch: its marks, status and screenshot |
| `<id>/research.md` | `/ink-research` | the full research report for that batch |
| `token` | the dev server | the pairing token |
| `server.json` | the dev server | present while it runs: its process id and addresses |
| `stop` | you, or a script | asks a running watch loop to stop |

The folder creates its own `.gitignore`, and the dev server never serves it over the web.

</details>

<details>
<summary><b>Installation</b></summary>

### 1. Install the plugin

```bash
npm i -D github:galihpermana29/gp-ink-to-claude
```

#### Vite + React

```js
// vite.config.js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import ink from 'vite-plugin-ink';

export default defineConfig({
  plugins: [react(), ink()],
});
```

#### React Router (framework mode)

Add `ink()` next to `reactRouter()`:

```ts
// vite.config.ts
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';
import ink from 'vite-plugin-ink';

export default defineConfig({
  plugins: [reactRouter(), ink()],
});
```

React Router renders the HTML from your root layout and never runs Vite's `transformIndexHtml`, so the plugin adds the overlay to the client entry instead: your `app/entry.client.tsx`, or React Router's built-in entry if you don't have one.
Tested with `ssr: false` (SPA mode); SSR apps get the same client-side injection.
Start the dev server with `react-router dev --host`.

#### TypeScript

Projects without `allowJs` can declare the module, because the package ships plain JS:

```ts
// vite-plugin-ink.d.ts
declare module 'vite-plugin-ink' {
  import type { Plugin } from 'vite';
  export default function ink(options?: Record<string, unknown>): Plugin;
}
```

### 2. Connect Claude Code

For one project, run these in its root:

```bash
claude mcp add ink -- npx ink-mcp
mkdir -p .claude/commands && cp node_modules/vite-plugin-ink/commands/*.md .claude/commands/
```

To have ink in every Claude session instead, see **Start ink from any session** below.

If `node` comes from a version manager such as nvm, register the server with its full path (`which node`), because Claude Code may start it without your shell setup.

</details>

<details>
<summary><b>Using it on the tablet</b></summary>

### Open the app

```bash
npm run dev -- --host          # expose the dev server on your network
```

On the tablet, open the `http://<your-computer-ip>:5173/?ink=<token>` link that the dev server prints as `[ink]` in its log.
The token pairs the tablet with this dev server (see **Pairing and security**).
If the page doesn't load or the app's API calls fail, use a tunnel (see **Reaching the tablet**).

Then run **`/ink`** in Claude Code.
You only type it once: after that, every Send is a new instruction.

### The toolbar

The toolbar is a dock in the bottom-right corner.
Its buttons appear when they are useful.

| Button | What it does |
|---|---|
| Grip (six dots) | Drag it to move the dock if it covers part of your app. It remembers the spot. |
| Width (`↔ Auto`) | Pick the layout width to review: Auto, Desktop 1440, Laptop 1280 or Mobile 390. Locked while you have unsent ink. |
| Undo, Redo | Step back and forward through your drawing. Also ⌘Z, ⌘⇧Z and Ctrl+Y. |
| Clear (bin) | Removes all unsent ink. Undo brings it back. |
| `1 sent` | Counts batches Claude is still working on. Tap it to show their ink again. |
| **Send** | Sends your ink. For 5 seconds it turns into **Undo** in case you change your mind. |
| Colour dot | Opens the tool menu: pen colour, and the Pen, Note and Erase tools. |
| Pencil | Turns ink mode on and off. Hovering the pen over the screen turns it on too. |

On a phone-width screen, the width and Send buttons show only their icons, so the dock fits on one row.

### Drawing

- **Circle** an element to select it.
- **Draw a long line** to point at the element at its tip (draw from tail to tip).
- **Anything else** counts as handwriting, which Claude reads from the screenshot.
- **Your finger scrolls** the page while ink mode is on, and **palm rejection** ignores your hand resting on the screen while you write.

### Tools

- **Pen colours:** red, blue and green.
  They mean whatever you want them to: Claude sees which colour each mark is but gives them no meaning of its own, so write it down if a colour should mean something ("green = keep").
- **Note:** tap to place a text box.
  On an iPad, write in it with Apple Pencil and Scribble turns it into text; a keyboard works too.
  Claude takes a note's text word for word, so use it when your handwriting is hard to read.
- **Erase:** rubs out unsent strokes and notes.
  A pen with an eraser end erases without switching tools; Apple Pencil has no eraser end, so use this tool.

### Layout widths

A width preset loads your app into a frame of exactly that width, so media queries and the screenshot Claude gets match it.
`390` shows a phone-sized screen in the middle of the tablet, and `1440` and `1280` shrink to fit the screen.
`Auto` reloads the page at its normal width, on the route you were viewing.
The choice stays set across reloads.

### After Send

The canvas clears right away, so you can draw the next instruction while Claude works on this one.
When Claude resolves a batch, its ink fades out and the summary shows on the tablet.

</details>

<details>
<summary><b>/ink and /ink-research</b></summary>

### `/ink`: build what you draw

Claude acts on each batch as it arrives, makes the edit, and resolves the batch.
It asks in the terminal only when your handwriting is unclear, and answers a written question in the terminal without editing.
Checks stay light while you watch on the tablet: the typecheck and the existing tests for the files it changed.
Claude never commits or pushes.

### `/ink-research`: options first

Run **`/ink-research`** when you want options before any code changes.
Claude becomes a dispatcher: it keeps watching for ink and hands each batch to a background subagent, so a new batch never waits behind an old one.

1. A research subagent reads the marked source, looks for references in Mobbin if that MCP server is connected, weighs them against your codebase, and proposes 2-3 options.
2. Claude prints the report in full, one report per message, even when several arrive at once.
   Each report is also saved to `.ink/<id>/research.md`.
3. You reply per batch:

| Reply | What happens |
|---|---|
| `B2 build A` | A build subagent makes option A. Builds run one at a time. |
| `B2 show` | Prints the report again, for when you missed it. |
| `B2 figma` | Mocks the options up in Figma. |
| `B2 ab` | Prototypes the options side by side behind a temporary switch. |
| `B2 ready` | Marks the Figma design approved. |
| `B2 drop` | Closes the batch. |
| `ready for PR` | A subagent writes tests, runs the full checks, screenshots the changed screens at three widths, reviews the code, and stages the result. |

A status line such as `Open: B1 waiting for your pick · B2 researching` shows where every batch stands.
A batch stays open until its chosen change is built or you drop it.
Committing always stays yours.

</details>

<details>
<summary><b>Start ink from any session</b></summary>

Both commands begin by calling `ink_status`.
If your dev server with ink is already running, Claude shows you the tablet link and QR code and starts watching.
If it isn't, and the MCP server knows how to start it, Claude starts it in the background, waits until it is up, and then shows the link.

That means you can type `/ink` in a session you are already halfway through, without starting a new one.
To set it up, register the server once for your user and give it a start command:

```bash
claude mcp add ink --scope user -- node /path/to/gp-ink-to-claude/bin/ink-mcp.js --start 'cd {root} && npm run dev -- --host'
mkdir -p ~/.claude/commands && cp /path/to/gp-ink-to-claude/commands/*.md ~/.claude/commands/
```

- `{root}` is replaced with the folder the session runs in, quoted for the shell.
- `--start` can also be set with the `INK_START` environment variable.
- The server works on the `.ink/` folder of whatever folder Claude runs in, so one registration serves every project and git worktree.
  It never creates `.ink/` itself, so folders that don't use ink stay clean.
- Claude Code loads MCP servers when a session starts, so a session that was already open when you registered the server needs one restart.

If your start command also runs a tunnel, have it write the tunnel's address to `.ink/tunnel.url` and its process id to `.ink/ink.pid`.
`ink_status` then waits for the tunnel too, and gives the tunnel address as the tablet link.

Two setups `ink_status` can't see:
- A dev server in middleware mode (inside your own Express server) never reports itself, so `ink_status` always says nothing is running. Start it yourself and use `ink_wait` as usual.
- If you change the plugin's `dir` option, point the MCP server at the same place, or keep the default `.ink`.

</details>

<details>
<summary><b>Stopping</b></summary>

While the loop is running, stop it in one of these ways:

- Type **`stop`** as a normal message. Plain messages reach Claude between tool calls.
- From another terminal, run **`touch .ink/stop`** in the project folder. The next `ink_wait`, within about 30 seconds, tells Claude to stop.

Claude stops picking up batches, lets a build that is already editing finish, lists the batches still open, and hands the session back to you.
Open batches stay open, so the next `/ink` or `/ink-research` asks whether to pick them up.
The dev server keeps running.

**`/ink-stop`** does the same, but a slash command typed during a running turn waits until the turn ends, and the loop never ends its turn.
Use it after an interruption, or press ctrl+enter on the queued command to interrupt the loop and run it at once.

</details>

<details>
<summary><b>Reaching the tablet: network address or tunnel</b></summary>

Opening `http://<your-computer-ip>:5173` fails in two common ways:

- **The tablet can't reach the computer at all.** Guest or office Wi-Fi often isolates devices from each other, and a firewall or VPN can block the port.
- **The page loads, but the app's API calls fail.** Many backends only allow requests from `localhost` (CORS), so the app breaks as soon as it calls the API, often right after signing in. A plain-`http` address is also not a secure context, so browser APIs such as `crypto.randomUUID` and the clipboard are missing.

A Cloudflare quick tunnel avoids both: the tablet opens a public `https://….trycloudflare.com` address that forwards to your dev server.
No Cloudflare account is needed.

```bash
brew install cloudflared                               # once; other platforms: https://github.com/cloudflare/cloudflared/releases
cloudflared tunnel --url http://localhost:5173         # prints the https address
```

Then open that address with `?ink=<token>` added, using the token from the dev server log.

Two settings usually need a change first:

- **Vite blocks unknown hostnames.** Allow the tunnel in `vite.config`: `server: { allowedHosts: ['.trycloudflare.com'] }`.
- **Your API must accept the tunnel's origin.** If it checks CORS origins, allow `https://*.trycloudflare.com` in development.

Each run gets a new random address, and logins don't carry over from another address, so sign in again on the tablet.
The address is public while the tunnel runs, so stop it (Ctrl-C) when you're done.

</details>

<details>
<summary><b>Pairing and security</b></summary>

Every batch you send becomes an instruction that Claude acts on in your code.
A tunnel address is public, so without a check anyone who found it could send batches too.
The dev server therefore only accepts batches that carry a pairing token.

### How a browser gets paired

- **The tablet** opens the link with `?ink=<token>` that the dev server prints in its log.
  The dev server takes the token out of the address before the page loads and hands it over in a short-lived cookie, which the overlay stores and deletes.
  So the token never sits in the address bar, where analytics, error reporting or server logs could record it.
- **A browser on the computer itself** pairs automatically when it opens the app at `localhost` or `127.0.0.1`.
  The computer's own network address counts as remote, so use the token link there too.
- **A dev server in middleware mode** (inside your own Express server, for example) prints no link: add `?ink=` and the contents of `.ink/token` to the address yourself.

### What is protected

- Batches without the right token are refused, and the overlay says "Not paired". The ink comes back as drafts, with its undo history.
- The `.ink/` folder is never served over the web, so the token, screenshots and batches can't be read through the tunnel. Every spelling of the path is refused, including `/@fs/` and encoded ones.
- Only a local, direct request can ask the dev server for the token; requests that come through a tunnel or proxy are refused.

### Managing the token

The token lives in `.ink/token` and is created on the first run.
Delete it and restart the dev server to make a new one, which unpairs every tablet.
Set `INK_TOKEN` to choose it yourself (then `.ink/token` is not used).
The `token: false` option turns pairing off; don't do that while a tunnel is running.

</details>

<details>
<summary><b>Use it without changing the app's repo</b></summary>

The quick start adds the plugin to the app's `package.json` and `vite.config`, which then show up in every diff.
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

The plugin loads from your clone, so the app doesn't need it in `node_modules`, and it adds its own folder to Vite's `server.fs.allow`.

**3. Register the MCP server and the commands for your user,** as in **Start ink from any session**, with a start command such as `cd {root} && npx vite --config vite.config.ink.mjs --host`.

**4. Hide the new files from git** without touching the shared `.gitignore`:

```bash
printf '%s\n' vite.config.ink.mjs .ink/ >> .git/info/exclude
```

**5. Start the app with the ink config,** or let `/ink` start it for you:

```bash
npx vite --config vite.config.ink.mjs --host                 # Vite + React
npx react-router dev --config vite.config.ink.mjs --host     # React Router (framework mode)
```

Pass the same mode and environment variables your usual dev script sets.
`git status` should now show no ink files.

</details>

<details>
<summary><b>Options and environment variables</b></summary>

### Plugin options

```js
ink({
  sendDelay: 5000,          // undo window after Send, in ms (0 = send immediately)
  dir: '.ink',              // where batches are stored (the MCP server expects .ink)
  include: /\.[jt]sx$/,     // files to tag with source locations
  exclude: /node_modules/,
  tagSource: true,          // add data-ink-src to JSX elements
  token: true,              // require the pairing token (false turns it off; not with a tunnel)
})
```

### MCP server

| Setting | What it does |
|---|---|
| `--dir <folder>` | Use this folder's `.ink/`. |
| `INK_ROOT` | The same, as an environment variable. |
| (neither) | Use the folder Claude runs in. |
| `--start '<command>'` or `INK_START` | How `ink_status` starts a dev server when none is running. `{root}` becomes the folder. |

### Dev server

| Setting | What it does |
|---|---|
| `INK_TOKEN` | Use this pairing token instead of `.ink/token`. |

</details>

<details>
<summary><b>Troubleshooting</b></summary>

| What you see | What to do |
|---|---|
| "Not paired" on the tablet | Open the `?ink=<token>` link from the dev server log (or your tunnel address with the token added). |
| The page doesn't load on the tablet | The network may isolate devices. Use a tunnel. |
| The app loads but its API calls fail | The backend only allows `localhost`. Use a tunnel and allow its origin in development. |
| `/ink` says no dev server is running | Start the dev server with the plugin, or register a start command (see **Start ink from any session**). |
| Claude has no `ink_status` or `ink_wait` tool | The session started before the MCP server was registered. Restart it once. |
| The tunnel shows "Blocked request" | Add `.trycloudflare.com` to `server.allowedHosts`. |
| You missed a research report | Reply `B2 show` (with the batch's label). |

</details>

<details>
<summary><b>Try the example</b></summary>

```bash
git clone https://github.com/galihpermana29/gp-ink-to-claude
cd gp-ink-to-claude && npm i
cd example && npm i && npm run dev
claude mcp add ink -- node ../bin/ink-mcp.js   # from inside example/
```

</details>

<details>
<summary><b>Limitations</b></summary>

- **Vite + React and React Router only for now.** A Next.js adapter, plus a proxy mode that works with any framework but loses exact file:line, are on the roadmap.
- **Inner scroll containers.** Ink is pinned to the page, so scrolling an inner scroll container (a sidebar or modal) moves the content under the ink.
- **Screenshot limits.** Screenshots are rendered from the DOM with `modern-screenshot`. Cross-origin images without CORS may come out blank, and very long pages take longer to capture.
- **Tuned on simulated input.** Circle and arrow detection and palm rejection were tuned with simulated pen and touch input, so a real pen may need some adjustment.

</details>

<details>
<summary><b>Development</b></summary>

```bash
npm test          # unit tests, with Node's built-in test runner
```

The tests cover the on-disk store, the pairing checks, the `.ink/` path guard, and the MCP server's tools.

</details>

## License

MIT
