// Ink overlay: draw on the live page with a stylus, send the marks to the dev server.
import { domToCanvas } from 'modern-screenshot';
import { classify, bboxOf, dist } from './geometry.js';
import { describeElement, pickElementForBox, pickElementAt } from './elements.js';

if (!window.__inkOverlay) {
  window.__inkOverlay = true;
  init();
}

function init() {
  const hot = import.meta.hot;
  // Pen colours are the user's to use as they like; they carry no meaning of their own.
  // On screen the colour is the pen; status only changes opacity and dash.
  const PENS = {
    red: { color: '#ff2d55', label: 'Red' },
    blue: { color: '#0a84ff', label: 'Blue' },
    green: { color: '#30b158', label: 'Green' },
  };
  const BADGE = '#1c1c1e';
  const FADE_MS = 1500;
  const PALM_MS = 600; // touches this soon after the pen lifts are the hand, not a scroll

  /**
   * Strokes and typed notes, in creation order (ids are increasing).
   * stroke: {id, type:'stroke', pen, points:{x,y,p}[], status, kind?, el?, batchId?, clientId?, fade?}
   * note:   {id, type:'note', pen, x, y, text, status, el, box, dom, editing, ...}
   * status: 'draft' | 'queued' | 'sent' | 'resolved'
   */
  let items = [];
  let current = null;
  let inkMode = false;
  let seq = 0;
  let touchScroll = null;
  let peek = false; // show ink Claude is still working on (hidden by default so the canvas is blank)

  // ---------- icons (24px grid, stroked with the button's text colour) ----------
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICON = {
    grip: svg('<circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/>'),
    width: svg('<path d="M3 12h18"/><path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/>'),
    undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    redo: svg('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
    trash: svg('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13h10l1-13"/>'),
    send: svg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>'),
    pen: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    note: svg('<path d="M5 7V5h14v2"/><path d="M12 5v14"/><path d="M9 19h6"/>'),
    eraser: svg('<path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l10-10a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L11 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
  };

  // ---------- DOM ----------
  const host = document.createElement('div');
  host.id = 'ink-overlay-root';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      canvas { position:fixed; left:0; top:0; pointer-events:none; touch-action:none; }
      canvas.on { pointer-events:auto; cursor:crosshair; }
      canvas.on.tool-eraser { cursor:cell; }
      canvas.on.tool-note { cursor:text; }
      /* The toolbar is one dock: a dark capsule of round 44px buttons in groups split by hairlines. */
      .bar { position:fixed; right:16px; bottom:16px; display:flex; flex-wrap:wrap-reverse; justify-content:flex-end; align-items:center;
             gap:2px; padding:4px; max-width:calc(100vw - 16px); box-sizing:border-box; pointer-events:auto; transform-origin:100% 100%;
             background:rgba(28,28,30,.92); -webkit-backdrop-filter:blur(20px) saturate(1.6); backdrop-filter:blur(20px) saturate(1.6);
             border-radius:26px; box-shadow:inset 0 0 0 .5px rgba(255,255,255,.14), 0 10px 30px rgba(0,0,0,.28), 0 1px 3px rgba(0,0,0,.2);
             font:600 15px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif; color:rgba(255,255,255,.92);
             -webkit-tap-highlight-color:transparent; user-select:none; -webkit-user-select:none; }
      .grp { display:flex; align-items:center; gap:2px; }
      .grp + .grp { padding-left:3px; margin-left:1px; border-left:1px solid rgba(255,255,255,.12); }
      .grp:not(:has(> button:not([hidden]))) { display:none; }
      .bar button { display:inline-flex; align-items:center; justify-content:center; gap:6px; box-sizing:border-box;
             min-width:44px; height:44px; padding:0; border:0; border-radius:22px; background:transparent; color:inherit;
             font:inherit; cursor:pointer; touch-action:manipulation; transition:background-color .15s, transform .1s, opacity .15s; }
      .bar button:hover { background:rgba(255,255,255,.08); }
      .bar button:active { background:rgba(255,255,255,.16); transform:scale(.94); }
      .bar button[hidden] { display:none !important; }
      .bar svg { width:22px; height:22px; flex:none; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
      .bar button.grip { min-width:24px; width:24px; color:rgba(255,255,255,.4); cursor:grab; touch-action:none; }
      .bar button.grip:hover { background:transparent; color:rgba(255,255,255,.7); }
      .bar button.grip:active { cursor:grabbing; transform:none; }
      .bar button.grip svg { fill:currentColor; stroke:none; }
      .bar button.width { padding:0 12px 0 10px; font-size:13px; color:rgba(255,255,255,.75); font-variant-numeric:tabular-nums; }
      .bar button.width svg { width:18px; height:18px; }
      .bar button.width.locked { opacity:.4; }
      .bar button.send { padding:0 16px 0 12px; background:#fff; color:#1c1c1e; }
      .bar button.send:hover { background:#e9e9ec; }
      .bar button.send:active { background:#d8d8dc; }
      .bar button.send svg { width:18px; height:18px; stroke-width:2.4; }
      .bar button.send.counting { background:rgba(255,255,255,.16); color:#fff; font-variant-numeric:tabular-nums; }
      .bar button.pending { padding:0 14px 0 12px; font-size:13px; color:#64d2ff; background:rgba(10,132,255,.2); font-variant-numeric:tabular-nums; }
      .bar button.pending .pulse { width:8px; height:8px; border-radius:50%; background:currentColor; animation:ink-pulse 1.4s ease-in-out infinite; }
      .bar button.pending.peek { background:#0a84ff; color:#fff; }
      @keyframes ink-pulse { 50% { opacity:.3; } }
      @media (prefers-reduced-motion: reduce) { .bar button.pending .pulse { animation:none; } }
      .bar button.toggle.active { background:#ff2d55; color:#fff; }
      .bar button.toggle.active:hover { background:#ff4467; }
      .dot { display:inline-block; flex:none; width:20px; height:20px; border-radius:50%; box-shadow:0 0 0 2px rgba(28,28,30,.92), 0 0 0 3.5px rgba(255,255,255,.85); }
      /* Menus: a panel in the same material, opening away from the screen edge. */
      .menu { position:absolute; right:0; bottom:calc(100% + 8px); display:flex; flex-direction:column; gap:2px; padding:6px;
              min-width:190px; box-sizing:border-box; background:#1f1f21; border-radius:18px;
              box-shadow:inset 0 0 0 .5px rgba(255,255,255,.14), 0 12px 32px rgba(0,0,0,.3); }
      .menu[hidden] { display:none !important; }
      .menu.down { bottom:auto; top:calc(100% + 8px); }
      .bar .menu button { justify-content:flex-start; gap:10px; width:100%; height:44px; padding:0 12px; border-radius:12px;
              font-weight:500; white-space:nowrap; }
      .bar .menu button.sel { background:rgba(255,255,255,.14); }
      .bar .menu button .check { margin-left:auto; width:18px; height:18px; color:#64d2ff; }
      /* Phones: the width and Send buttons drop their words so the dock stays on one row. */
      @media (max-width: 480px) {
        .bar button.width, .bar button.send:not(.counting) { width:44px; padding:0; }
        .bar button.width .label, .bar button.send:not(.counting) .label { display:none; }
        .bar button.width svg { width:22px; height:22px; }
        .bar button.send svg { width:20px; height:20px; }
      }
      .menu .sep { height:1px; margin:4px 6px; background:rgba(255,255,255,.12); }
      .menu .row { display:flex; gap:2px; }
      .bar .menu .row button { flex:1; justify-content:center; flex-direction:column; gap:6px; height:auto; min-width:72px; padding:10px 8px;
              font-size:12px; color:rgba(255,255,255,.8); }
      .bar .menu .row button.sel { color:#fff; }
      .notes { position:fixed; inset:0; pointer-events:none; overflow:hidden; }
      .note { position:absolute; left:0; top:0; display:flex; align-items:flex-start; gap:4px; padding:4px;
              background:rgba(255,255,255,.96); border:2px solid var(--pen); border-radius:10px;
              box-shadow:0 4px 16px rgba(0,0,0,.18); }
      .notes.on .note.draft { pointer-events:auto; }
      .note.sent { border-style:dashed; }
      .note textarea { width:200px; max-width:calc(100vw - 80px); min-height:28px; border:0; outline:0; resize:none;
              background:transparent; color:var(--pen); font:500 16px/1.35 -apple-system,system-ui,sans-serif;
              padding:2px 4px; overflow:hidden; touch-action:manipulation; }
      .note textarea::placeholder { color:var(--pen); opacity:.5; }
      .note button.ok { min-width:44px; min-height:36px; padding:6px 10px; border:0; border-radius:999px; background:var(--pen); color:#fff;
              font:600 15px/1 -apple-system,system-ui,sans-serif; cursor:pointer; touch-action:manipulation; }
      .note:not(.editing) button.ok { display:none; }
      .toast { position:fixed; left:50%; bottom:84px; transform:translateX(-50%); background:rgba(28,28,30,.94); color:#fff;
               padding:11px 16px; border-radius:14px; box-shadow:0 8px 24px rgba(0,0,0,.25); font:500 14px/1.3 -apple-system,system-ui,sans-serif;
               max-width:80vw; opacity:0; transition:opacity .2s; pointer-events:none; }
      .toast.show { opacity:.95; }
    </style>
    <canvas></canvas>
    <div class="notes"></div>
    <div class="bar">
      <div class="menu" hidden></div>
      <div class="grp">
        <button data-a="grip" class="grip" title="Drag to move" aria-label="Move toolbar">${ICON.grip}</button>
        <button data-a="width" class="width" title="Layout width"></button>
      </div>
      <div class="grp">
        <button data-a="undo" hidden title="Undo" aria-label="Undo">${ICON.undo}</button>
        <button data-a="redo" hidden title="Redo" aria-label="Redo">${ICON.redo}</button>
        <button data-a="clear" hidden title="Clear all ink" aria-label="Clear all ink">${ICON.trash}</button>
      </div>
      <div class="grp">
        <button data-a="pending" class="pending" hidden title="Show ink Claude is working on"></button>
        <button data-a="send" class="send" hidden></button>
      </div>
      <div class="grp">
        <button data-a="tool" class="tool" hidden title="Pen" aria-label="Choose pen"></button>
        <button data-a="toggle" class="toggle" title="Ink mode" aria-label="Ink mode">${ICON.pen}</button>
      </div>
    </div>
    <div class="toast"></div>`;
  document.body.appendChild(host);

  const canvas = shadow.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const noteLayer = shadow.querySelector('.notes');
  const btn = (a) => shadow.querySelector(`[data-a="${a}"]`);
  const toastEl = shadow.querySelector('.toast');

  // ---------- pairing token ----------
  // The tablet link carries ?ink=<token>. Keep it, and take it out of the address bar so it
  // doesn't end up in screenshots, bookmarks or the frame's URL.
  const TOKEN_KEY = 'ink:token';
  const tokenStore = {
    get() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
    set(v) { try { localStorage.setItem(TOKEN_KEY, v); } catch {} },
    drop() { try { localStorage.removeItem(TOKEN_KEY); } catch {} },
  };
  takeTokenFromCookie();
  takeTokenFromUrl();

  // The dev server moves ?ink= from the tablet link into this cookie (see src/index.js) so the
  // token never sits in the page address. Read it once and delete it.
  function takeTokenFromCookie() {
    const m = document.cookie.match(/(?:^|;\s*)ink_pair=([0-9a-f]{32})/);
    if (!m) return;
    tokenStore.set(m[1]);
    document.cookie = 'ink_pair=; Path=/; Max-Age=0; SameSite=Strict';
  }

  // Fallback for a server setup that doesn't run the plugin's middleware first.
  function takeTokenFromUrl() {
    const params = new URLSearchParams(location.search);
    const t = params.get('ink');
    if (t === null) return;
    if (t) tokenStore.set(t);
    params.delete('ink');
    const qs = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }

  // A browser on the dev machine itself gets the token from the server; a tablet needs the link.
  async function ensurePaired() {
    if (tokenStore.get()) return;
    try {
      const res = await fetch('/__ink/pair', { cache: 'no-store' });
      if (!res.ok) return;
      const { token } = await res.json();
      if (token) tokenStore.set(token);
    } catch {}
  }
  ensurePaired();

  // ---------- coordinates (strokes are stored in document coords) ----------
  const toDoc = (e) => ({ x: e.clientX + scrollX, y: e.clientY + scrollY, p: e.pressure || 0.5 });

  // ---------- rendering ----------
  function resize() {
    const dpr = devicePixelRatio || 1;
    // Size the element from the same numbers as its bitmap. CSS 100vh is the *large* viewport on
    // mobile (URL bar hidden), so it stretched the canvas past innerHeight and ink landed below the pen.
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  const penOf = (it) => PENS[it.pen] || PENS.red;

  function drawStroke(c, s, ox, oy, alpha = 1, dashed = false) {
    const pts = s.points;
    if (!pts.length) return;
    c.save();
    c.globalAlpha = alpha;
    c.strokeStyle = c.fillStyle = penOf(s).color;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (pts.length === 1) {
      c.beginPath();
      c.arc(pts[0].x - ox, pts[0].y - oy, 2, 0, Math.PI * 2);
      c.fill();
    } else if (dashed) {
      // One path, or the dash pattern restarts on every tiny segment and never shows.
      c.lineWidth = 2.5;
      c.setLineDash([6, 6]);
      c.beginPath();
      c.moveTo(pts[0].x - ox, pts[0].y - oy);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x - ox, pts[i].y - oy);
      c.stroke();
    } else {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        c.lineWidth = 1.5 + 3 * ((a.p + b.p) / 2);
        c.beginPath();
        c.moveTo(a.x - ox, a.y - oy);
        c.lineTo(b.x - ox, b.y - oy);
        c.stroke();
      }
    }
    c.restore();
  }

  /** Opacity and dash for an item's status, or null when it is hidden. */
  function look(it, now) {
    if (it.status === 'queued') return { alpha: 0.7, dashed: false };
    if (it.status === 'sent') return peek ? { alpha: 0.35, dashed: true } : null;
    if (it.status === 'resolved') return { alpha: 0.35 * Math.max(0, 1 - (now - it.fade) / FADE_MS), dashed: true };
    return { alpha: 1, dashed: false };
  }

  let raf = 0;
  function draw() {
    raf = 0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const now = performance.now();
    for (const it of items) {
      const l = look(it, now);
      if (it.type === 'note') placeNoteDom(it, l);
      else if (l) drawStroke(ctx, it, scrollX, scrollY, l.alpha, l.dashed);
    }
    const before = items.length;
    items = items.filter((it) => !(it.status === 'resolved' && now - it.fade > FADE_MS));
    for (const d of [...noteLayer.children]) if (!items.includes(d._note)) d.remove();
    if (items.some((it) => it.status === 'resolved')) schedule();
    if (before !== items.length) updateBar();
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };

  // ---------- UI state ----------
  function setInk(on) {
    inkMode = on;
    canvas.classList.toggle('on', on);
    noteLayer.classList.toggle('on', on);
    btn('toggle').classList.toggle('active', on);
    btn('toggle').setAttribute('aria-pressed', String(on));
    if (!on) closeMenu();
    updateBar();
  }
  // A note being typed is not a mark yet: it counts once it has text.
  const live = (it) => it.type !== 'note' || !!it.text;
  const drafts = () => items.filter((it) => it.status === 'draft' && live(it));
  function updateBar() {
    btn('width').classList.toggle('locked', items.some((it) => (it.status === 'draft' && live(it)) || it.status === 'queued'));
    const any = drafts().length > 0;
    btn('undo').hidden = (!any && !undoStack.length) || !!queued;
    btn('redo').hidden = !redoStack.length || !!queued;
    btn('clear').hidden = !any || !!queued;
    btn('send').hidden = !any && !queued;
    btn('tool').hidden = !inkMode;
    const inFlight = new Set(items.filter((it) => it.status === 'sent').map((it) => it.batchId ?? it.clientId)).size;
    if (!inFlight && peek) peek = false;
    const p = btn('pending');
    p.hidden = !inFlight;
    p.innerHTML = `<span class="pulse"></span>${inFlight} sent`;
    p.classList.toggle('peek', peek);
    p.setAttribute('aria-pressed', String(peek));
    requestAnimationFrame(placeBar); // buttons appearing widen the bar; keep it on screen
  }
  let toastTimer;
  function toast(msg, ms = 2500) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  // ---------- layout width (sticky; independent of ink mode) ----------
  // A preset loads the app into a frame of exactly that width. Rewriting the viewport tag did
  // nothing on a tablet: browsers never lay a page out narrower than the screen, and iPad Safari
  // ignores the tag entirely in its default desktop mode. Inside a real frame, media queries,
  // vw units and the screenshot all see the preset width. The overlay inside the frame does the
  // inking; this window only holds the frame.
  const PRESETS = [['auto', 'Auto · device'], [1440, 'Desktop 1440'], [1280, 'Laptop 1280'], [390, 'Mobile 390']];
  const PHONE_MAX = 600; // presets narrower than this get a phone-shaped frame
  const PHONE_HEIGHT = 844; // the 390-wide iPhone screen
  const FRAME_NAME = 'ink-frame';
  const framed = window.name === FRAME_NAME && window.parent !== window;
  const bar = shadow.querySelector('.bar');
  const menu = shadow.querySelector('.menu');
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('ink:width')) ?? 'auto'; } catch { return 'auto'; } },
    set(v) { try { localStorage.setItem('ink:width', JSON.stringify(v)); } catch {} },
  };
  let width = store.get();
  let stage = null;

  function setWidth(v) {
    width = v;
    store.set(v);
    applyWidth();
    if (framed) window.parent.postMessage({ type: 'ink:width', width: v }, location.origin);
  }
  function applyWidth() {
    btn('width').innerHTML = `${ICON.width}<span class="label">${width === 'auto' ? 'Auto' : width}</span>`;
    btn('width').setAttribute('aria-label', `Layout width: ${width === 'auto' ? 'auto' : width}`);
    setTimeout(fitBar, 50);
    if (framed) return; // the parent window owns the frame
    if (width === 'auto') {
      // Leaving the frame: reload at the route the frame was on, so the page is the one you saw.
      if (stage) { syncUrl(); location.reload(); }
      return;
    }
    if (!stage) enterFrame();
    layoutFrame();
  }

  function enterFrame() {
    stage = document.createElement('div');
    stage.id = 'ink-frame-stage';
    stage.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#18181b;overflow:hidden;';
    const frame = document.createElement('iframe');
    frame.name = FRAME_NAME;
    frame.title = 'App at the chosen layout width';
    frame.src = location.href;
    frame.style.cssText = 'position:absolute;left:0;top:0;border:0;background:#fff;transform-origin:0 0;';
    stage.appendChild(frame);
    document.documentElement.appendChild(stage);
    document.documentElement.style.overflow = 'hidden';
    document.body.inert = true; // the app behind the frame keeps no focus or clicks
    host.style.display = 'none';
    setInterval(syncUrl, 500);
    addEventListener('resize', layoutFrame);
  }

  // Keep this window's URL on the frame's route, so a reload (or HMR full reload) stays there.
  function syncUrl() {
    try {
      const href = stage.firstChild.contentWindow.location.href;
      if (href.startsWith(location.origin) && href !== location.href) history.replaceState(history.state, '', href);
    } catch {}
  }

  function layoutFrame() {
    const frame = stage.firstChild;
    const phone = width < PHONE_MAX;
    const pad = phone ? 16 : 0;
    const scale = Math.min(1, (innerWidth - pad * 2) / width, phone ? (innerHeight - pad * 2) / PHONE_HEIGHT : 1);
    const height = phone ? PHONE_HEIGHT : innerHeight / scale;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.style.transform =
      `translate(${(innerWidth - width * scale) / 2}px, ${(innerHeight - height * scale) / 2}px) scale(${scale})`;
    frame.style.borderRadius = phone ? '32px' : '0';
    frame.style.boxShadow = phone ? '0 24px 64px rgba(0,0,0,.5)' : 'none';
  }

  if (!framed) {
    addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.data?.type !== 'ink:width') return;
      width = e.data.width;
      applyWidth();
    });
  }

  // Keep the toolbar at finger size whatever the page zoom is.
  // Inside a frame shrunk to fit the screen (Desktop 1440 on a tablet), undo that shrink too.
  function fitBar() {
    let sc = window.visualViewport ? visualViewport.scale : 1;
    if (framed && window.frameElement) sc *= window.frameElement.getBoundingClientRect().width / innerWidth || 1;
    bar.style.transform = `scale(${1 / sc})`;
    toastEl.style.transform = `translateX(-50%) scale(${1 / sc})`;
  }
  window.visualViewport?.addEventListener('resize', fitBar);
  if (framed) addEventListener('resize', fitBar); // the parent rescales the frame on preset or rotation

  // ---------- toolbar position (drag the grip; sticky per origin) ----------
  // Anchored by its bottom-right corner, so the default spot and pinch-zoom scaling stay as before.
  const EDGE = 8;
  const barPos = {
    get() { try { return JSON.parse(localStorage.getItem('ink:bar')) ?? { right: 16, bottom: 16 }; } catch { return { right: 16, bottom: 16 }; } },
    set(v) { try { localStorage.setItem('ink:bar', JSON.stringify(v)); } catch {} },
  };
  let pos = barPos.get();

  function placeBar() {
    const r = bar.getBoundingClientRect();
    pos = {
      right: Math.min(Math.max(EDGE, pos.right), Math.max(EDGE, innerWidth - r.width - EDGE)),
      bottom: Math.min(Math.max(EDGE, pos.bottom), Math.max(EDGE, innerHeight - r.height - EDGE)),
    };
    bar.style.right = `${pos.right}px`;
    bar.style.bottom = `${pos.bottom}px`;
    // Open menus toward the side with room.
    menu.classList.toggle('down', pos.bottom > innerHeight / 2);
  }

  let drag = null;
  const grip = btn('grip');
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    closeMenu();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, right: pos.right, bottom: pos.bottom };
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    pos = { right: drag.right - (e.clientX - drag.x), bottom: drag.bottom - (e.clientY - drag.y) };
    placeBar();
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    barPos.set(pos);
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  addEventListener('resize', placeBar);

  // One menu element, filled with either the width presets or the tool picker.
  function closeMenu() { menu.hidden = true; menu.dataset.kind = ''; }
  function showMenu(kind, html) {
    if (!menu.hidden && menu.dataset.kind === kind) return closeMenu();
    menu.innerHTML = html;
    menu.dataset.kind = kind;
    menu.hidden = false;
  }

  const hasDrafts = () => items.some((it) => (it.status === 'draft' && live(it)) || it.status === 'queued');
  function openWidthMenu() {
    if (hasDrafts()) { toast('Send or clear your ink before changing width'); return; }
    showMenu('width', PRESETS.map(([v, label]) => {
      const sel = String(v) === String(width);
      return `<button data-w="${v}" class="${sel ? 'sel' : ''}">${label}${sel ? ICON.check.replace('<svg', '<svg class="check"') : ''}</button>`;
    }).join(''));
  }

  // ---------- tools: pen colour (sticky per origin), eraser, note ----------
  const penStore = {
    get() { try { const v = localStorage.getItem('ink:pen'); return PENS[v] ? v : 'red'; } catch { return 'red'; } },
    set(v) { try { localStorage.setItem('ink:pen', v); } catch {} },
  };
  let pen = penStore.get();
  let tool = 'pen'; // 'pen' | 'eraser' | 'note'
  const TOOLS = [['pen', ICON.pen, 'Pen'], ['note', ICON.note, 'Note'], ['eraser', ICON.eraser, 'Erase']];

  function renderToolButton() {
    const b = btn('tool');
    const color = PENS[pen].color;
    if (tool === 'eraser') b.innerHTML = ICON.eraser;
    else if (tool === 'note') b.innerHTML = ICON.note.replace('<svg', `<svg style="color:${color}"`);
    else b.innerHTML = `<span class="dot" style="background:${color}"></span>`;
    b.title = tool === 'pen' ? `${PENS[pen].label} pen` : tool === 'note' ? `${PENS[pen].label} note` : 'Eraser';
    canvas.classList.toggle('tool-eraser', tool === 'eraser');
    canvas.classList.toggle('tool-note', tool === 'note');
  }
  function openToolMenu() {
    const pens = Object.entries(PENS).map(([k, p]) =>
      `<button data-pen="${k}" class="${k === pen && tool !== 'eraser' ? 'sel' : ''}"><span class="dot" style="background:${p.color}"></span>${p.label}</button>`);
    const tools = TOOLS.map(([k, icon, label]) =>
      `<button data-tool="${k}" class="${k === tool ? 'sel' : ''}">${icon}${label}</button>`);
    showMenu('tool', `<div class="row">${pens.join('')}</div><div class="sep"></div><div class="row">${tools.join('')}</div>`);
  }
  function setTool(t) { tool = t; renderToolButton(); }
  function setPen(p) {
    pen = p;
    penStore.set(p);
    if (tool === 'eraser') tool = 'pen'; // picking a colour means you want to draw again
    renderToolButton();
  }

  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.w) {
      closeMenu();
      setWidth(b.dataset.w === 'auto' ? 'auto' : Number(b.dataset.w));
      toast(width === 'auto' ? 'Layout: device width' : `Layout: ${width}px`);
    } else if (b.dataset.pen) {
      closeMenu();
      setPen(b.dataset.pen);
    } else if (b.dataset.tool) {
      closeMenu();
      setTool(b.dataset.tool);
    }
  });

  // ---------- history (undo / redo) ----------
  // Actions: {add: items} put items on the page, {remove: items} took them off (erase, clear).
  // Only drafts are ever in it: sending starts a fresh history (see setAsideHistory).
  let undoStack = [];
  let redoStack = [];

  function record(action) {
    undoStack.push(action);
    redoStack = [];
  }
  function apply(action, forward) {
    const adding = action.add ? forward : !forward;
    const list = action.add || action.remove;
    if (adding) {
      for (const it of list) if (!items.includes(it)) items.push(it);
      items.sort((a, b) => a.id - b.id);
    } else {
      const gone = new Set(list);
      items = items.filter((it) => !gone.has(it));
    }
  }
  function undo() {
    while (undoStack.length) {
      const a = undoStack.pop();
      // An item that was sent since is not the user's to take back any more.
      if (a.add && !a.add.some((it) => it.status === 'draft' && items.includes(it))) continue;
      apply(a, false);
      redoStack.push(a);
      return changed();
    }
    // No history (e.g. drafts handed back after a failed send): take back the newest draft.
    const last = drafts().pop();
    if (last) { apply({ add: [last] }, false); redoStack.push({ add: [last] }); }
    changed();
  }
  function redo() {
    const a = redoStack.pop();
    if (!a) return;
    apply(a, true);
    undoStack.push(a);
    changed();
  }
  function changed() { schedule(); updateBar(); }

  // Sending starts a fresh history, but the old one is kept with the batch: if the send is
  // cancelled or rejected and the drafts come back, so does their undo history.
  const sentHistory = new WeakMap();
  function setAsideHistory(ds) {
    sentHistory.set(ds, undoStack);
    undoStack = [];
    redoStack = [];
  }
  function restoreHistory(ds) {
    const old = sentHistory.get(ds);
    if (!old) return;
    sentHistory.delete(ds);
    undoStack = old.concat(undoStack);
  }

  // ---------- input ----------
  // A hovering pen switches ink mode on automatically (S Pen, Wacom, etc. report hover).
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen' && !inkMode) setInk(true);
  }, true);

  // Palm rejection: while the pen is down, and briefly after, a touch is the hand resting on the glass.
  const pensDown = new Set();
  let penUpAt = -Infinity;
  addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen') return;
    pensDown.add(e.pointerId);
    touchScroll = null; // the palm landed first and started a scroll; the pen wins
  }, true);
  const penUp = (e) => {
    // A hovering pen (no buttons) is up too, in case its pointerup went missing.
    if (e.pointerType !== 'pen' || (e.type === 'pointermove' && e.buttons) || !pensDown.size) return;
    pensDown.delete(e.pointerId);
    if (e.type === 'pointermove') pensDown.clear();
    penUpAt = performance.now();
  };
  addEventListener('pointerup', penUp, true);
  addEventListener('pointercancel', penUp, true);
  addEventListener('pointermove', penUp, true);
  const palm = () => pensDown.size > 0 || performance.now() - penUpAt < PALM_MS;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      e.preventDefault();
      // A resting palm: ignored outright. It must not commit a note being written either.
      if (palm()) return;
      if (activeNote) commitNote(activeNote);
      // Finger scrolls the page while ink mode is on; a tap with the note tool places a note.
      touchScroll = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (current) return; // one drawing pointer at a time
    if (activeNote) commitNote(activeNote);
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    if ((e.buttons & 32) || tool === 'eraser') { // pen eraser end / eraser button, or the eraser tool
      current = { ptr: e.pointerId, erasing: true, erased: [] };
      erase(toDoc(e));
      return;
    }
    if (tool === 'note') {
      current = { ptr: e.pointerId, note: true, x0: e.clientX, y0: e.clientY };
      return;
    }
    current = { id: ++seq, type: 'stroke', pen, points: [toDoc(e)], status: 'draft' };
    ptr = e.pointerId;
    items.push(current);
    schedule();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (touchScroll && e.pointerId === touchScroll.id) {
      scrollBy(touchScroll.x - e.clientX, touchScroll.y - e.clientY);
      touchScroll.x = e.clientX;
      touchScroll.y = e.clientY;
      return;
    }
    if (!current || current.note || !ownsCurrent(e)) return; // e.g. a palm's moves
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (current.erasing) { (evs.length ? evs : [e]).forEach((ev) => erase(toDoc(ev))); return; }
    for (const ev of evs.length ? evs : [e]) current.points.push(toDoc(ev));
    schedule();
  });

  // The pointer that started the current stroke, note or erase. Other pointers (a palm the
  // palm rejection ignored, a second finger) are implicitly captured to the canvas too, so
  // their moves and lifts reach these handlers and must not touch the stroke.
  let ptr = null;
  const ownsCurrent = (e) => e.pointerId === (current.ptr ?? ptr);
  const TAP = 10;
  const end = (e) => {
    if (touchScroll && e.pointerId === touchScroll.id) {
      const t = touchScroll;
      touchScroll = null;
      if (e.type === 'pointerup' && tool === 'note' && Math.hypot(e.clientX - t.x0, e.clientY - t.y0) < TAP) {
        placeNote(e.clientX, e.clientY);
      }
      return;
    }
    if (!current || !ownsCurrent(e)) return;
    const c = current;
    current = null;
    if (c.erasing) {
      if (c.erased.length) record({ remove: c.erased });
    } else if (c.note) {
      if (e.type === 'pointerup') placeNote(e.clientX, e.clientY);
    } else {
      // Resolve what the stroke points at *now*, while it's on screen: after scrolling away,
      // elementsFromPoint can no longer see it.
      resolveTarget(c);
      record({ add: [c] });
    }
    updateBar();
  };

  // Elements under the overlay, with the overlay itself kept out of hit-testing.
  function underOverlay(fn) {
    host.style.display = 'none';
    try { return fn(); } finally { host.style.display = ''; }
  }

  function resolveTarget(s) {
    s.kind = classify(s.points);
    s.el = null;
    if (s.kind === 'text') return;
    underOverlay(() => {
      if (s.kind === 'loop') {
        const box = bboxOf(s.points);
        s.el = pickElementForBox({ x: box.x - scrollX, y: box.y - scrollY, w: box.w, h: box.h });
      } else {
        const tip = s.points[s.points.length - 1], tail = s.points[0];
        s.el = pickElementAt(tip.x - scrollX, tip.y - scrollY) || pickElementAt(tail.x - scrollX, tail.y - scrollY);
      }
    });
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function erase(pt) {
    const hit = items.filter((it) => it.status === 'draft' && live(it) && (it.type === 'note'
      ? pt.x >= it.box.x - 8 && pt.x <= it.box.x + it.box.w + 8 && pt.y >= it.box.y - 8 && pt.y <= it.box.y + it.box.h + 8
      : it.points.some((q) => dist(q, pt) < 14)));
    if (!hit.length) return;
    const gone = new Set(hit);
    items = items.filter((it) => !gone.has(it));
    current?.erased?.push(...hit);
    changed();
  }

  // ---------- typed notes (iPad Scribble turns Pencil writing in the box into text) ----------
  let activeNote = null;

  function placeNote(cx, cy) {
    const el = underOverlay(() => pickElementAt(cx, cy));
    // Keep the box on screen; the tap point is where its first line starts.
    const x = Math.max(4, Math.min(cx - 12, innerWidth - 260)) + scrollX;
    const y = Math.max(4, cy - 22) + scrollY;
    const note = { id: ++seq, type: 'note', pen, x, y, text: '', status: 'draft', el, box: { x, y, w: 0, h: 0 }, fresh: true };
    note.dom = noteDom(note);
    items.push(note);
    placeNoteDom(note, { alpha: 1 });
    editNote(note);
    updateBar();
  }

  function noteDom(note) {
    const d = document.createElement('div');
    d._note = note;
    d.className = 'note draft';
    d.style.setProperty('--pen', penOf(note).color);
    d.innerHTML = '<textarea rows="1" placeholder="Type or write a note" aria-label="Note"></textarea><button class="ok" title="Done" aria-label="Done">✓</button>';
    const ta = d.querySelector('textarea');
    const ok = d.querySelector('button.ok');
    ta.addEventListener('input', () => { fitTextarea(ta); measureNote(note); });
    ta.addEventListener('focus', () => editNote(note, true));
    ta.addEventListener('focusout', (e) => { if (!d.contains(e.relatedTarget)) commitNote(note); });
    ok.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the textarea until the click
    ok.addEventListener('click', (e) => { e.stopPropagation(); commitNote(note); });
    d.addEventListener('pointerdown', (e) => {
      if (tool === 'eraser' || (e.buttons & 32)) {
        e.preventDefault();
        if (note.status === 'draft' && live(note)) { apply({ remove: [note] }, true); record({ remove: [note] }); changed(); }
      }
    });
    // Typing belongs to the note: keep the page's and the overlay's shortcuts out of it.
    for (const type of ['keydown', 'keyup', 'keypress']) {
      d.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'keydown' && e.key === 'Escape') ta.blur();
      });
    }
    return d;
  }

  function fitTextarea(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }

  function measureNote(note) {
    const r = note.dom.getBoundingClientRect();
    if (r.width) note.box = { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
  }

  function editNote(note, focused = false) {
    if (note.status !== 'draft') return;
    activeNote = note;
    note.before = note.text;
    note.dom.classList.add('editing');
    const ta = note.dom.querySelector('textarea');
    if (!focused) ta.focus({ preventScroll: true });
  }

  function commitNote(note) {
    if (activeNote === note) activeNote = null;
    if (!note.dom.classList.contains('editing')) return;
    note.dom.classList.remove('editing');
    const ta = note.dom.querySelector('textarea');
    if (document.activeElement === host && shadow.activeElement === ta) ta.blur();
    if (!items.includes(note)) return; // cleared or undone while typing
    const text = ta.value.trim();
    if (!text) {
      items = items.filter((it) => it !== note);
      if (!note.fresh) {
        // Emptying a note deletes it; undo brings back what it said.
        note.text = ta.value = note.before;
        record({ remove: [note] });
      }
    } else {
      note.text = text;
      ta.value = text;
      fitTextarea(ta);
      measureNote(note);
      if (note.fresh) { note.fresh = false; record({ add: [note] }); }
    }
    changed();
  }

  /** Position a note's box at its document spot and show its status. `l` is from look(). */
  function placeNoteDom(note, l) {
    const d = note.dom;
    if (!d.isConnected) noteLayer.appendChild(d);
    d.style.display = l ? '' : 'none';
    if (!l) return;
    d.style.transform = `translate(${note.x - scrollX}px, ${note.y - scrollY}px)`;
    d.style.opacity = String(l.alpha);
    d.className = `note ${note.status === 'resolved' ? 'sent' : note.status}${d.classList.contains('editing') ? ' editing' : ''}`;
    d.querySelector('textarea').readOnly = note.status !== 'draft';
  }

  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', resize);
  addEventListener('keydown', (e) => {
    // Typing in a field (the app's, or a note) keeps its own Escape and undo.
    const t = e.composedPath()[0];
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape' && inkMode) { if (!menu.hidden) closeMenu(); else setInk(false); }
    if (!inkMode || !mod) return;
    const k = e.key.toLowerCase();
    if ((k === 'z' && e.shiftKey) || (k === 'y' && e.ctrlKey)) { e.preventDefault(); redo(); }
    else if (k === 'z') { e.preventDefault(); undo(); }
    else if (e.key === 'Enter') { e.preventDefault(); send(); }
  });

  bar.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'width') return openWidthMenu();
    if (a === 'tool') return openToolMenu();
    if (a && a !== 'grip') closeMenu();
    if (a === 'toggle') setInk(!inkMode);
    if (a === 'undo') undo();
    if (a === 'redo') redo();
    if (a === 'clear') {
      const ds = drafts();
      if (ds.length) { apply({ remove: ds }, true); record({ remove: ds }); }
      changed();
    }
    if (a === 'send') send();
    if (a === 'pending') { peek = !peek; changed(); toast(peek ? 'Showing ink Claude is working on' : 'Ink hidden, canvas is clear'); }
  });

  // ---------- send ----------
  const pending = new Map(); // clientId -> items

  // Send is delayed by an undo window (default 5s): nothing reaches Claude until it elapses.
  const SEND_DELAY = Math.max(0, Number(window.__INK_SEND_DELAY__ ?? 5000));
  let queued = null; // { items, timer, tick, left }
  let flushing = false; // building and sending a batch

  function setSendLabel(text) {
    const b = btn('send');
    b.classList.toggle('counting', !!queued);
    if (text) b.innerHTML = `${ICON.send}<span class="label">${text}</span>`;
    else if (queued) { b.innerHTML = `${ICON.undo}Undo ${queued.left}`; b.hidden = false; }
    else b.innerHTML = `${ICON.send}<span class="label">Send</span>`;
    b.setAttribute('aria-label', text ? text : queued ? `Undo send, ${queued.left} seconds left` : 'Send to Claude');
  }

  function cancelQueued() {
    if (!queued) return;
    clearTimeout(queued.timer);
    clearInterval(queued.tick);
    queued.items.forEach((it) => (it.status = 'draft'));
    restoreHistory(queued.items);
    queued = null;
    setSendLabel(); changed();
    toast('Send cancelled, keep drawing');
  }

  function send() {
    if (flushing) return;
    if (queued) return cancelQueued();
    if (activeNote) commitNote(activeNote);
    const ds = drafts();
    if (!ds.length) return;
    if (!hot) { toast('Ink: HMR is off, cannot reach dev server'); return; }
    setAsideHistory(ds);
    if (!SEND_DELAY) return flush(ds);

    ds.forEach((it) => (it.status = 'queued'));
    queued = { items: ds, left: Math.ceil(SEND_DELAY / 1000) };
    queued.tick = setInterval(() => { queued.left = Math.max(0, queued.left - 1); setSendLabel(); }, 1000);
    queued.timer = setTimeout(() => {
      const q = queued; clearInterval(q.tick); queued = null; setSendLabel();
      flush(q.items);
    }, SEND_DELAY);
    setSendLabel(); changed();
  }

  async function flush(ds) {
    if (flushing) return; // a second tap while the screenshot renders must not send the ink twice
    flushing = true;
    setSendLabel('Sending…');
    try {
      await ensurePaired();
      const payload = await buildPayload(ds);
      const clientId = Math.random().toString(36).slice(2);
      pending.set(clientId, ds);
      ds.forEach((it) => { it.status = 'sent'; it.clientId = clientId; });
      hot.send('ink:batch', { clientId, token: tokenStore.get(), ...payload });
    } catch (err) {
      console.error('[ink]', err);
      ds.forEach((it) => (it.status = 'draft'));
      restoreHistory(ds);
      toast('Ink: failed to send (see console)');
    } finally {
      flushing = false;
      setSendLabel(); changed();
    }
  }

  function majorityPen(group) {
    const n = {};
    for (const s of group) n[s.pen] = (n[s.pen] || 0) + 1;
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || 'red';
  }

  async function buildPayload(ds) {
    const marks = [];
    const textStrokes = [];
    for (const it of ds) {
      if (it.type === 'note') {
        const el = it.el && it.el.isConnected ? it.el : null;
        marks.push({ n: marks.length + 1, kind: 'note', text: it.text, pen: it.pen, box: it.box, element: el ? describeElement(el) : null });
        continue;
      }
      if (!it.kind) resolveTarget(it);
      if (it.kind === 'text') { textStrokes.push(it); continue; }
      const target = it.el && it.el.isConnected ? it.el : null;
      marks.push({ n: marks.length + 1, kind: it.kind, pen: it.pen, box: bboxOf(it.points), element: target ? describeElement(target) : null });
    }

    // Group handwriting strokes into notes and attach each to its nearest mark.
    const notes = groupNotes(textStrokes).map((g) => {
      const box = bboxOf(g.flatMap((s) => s.points));
      let near = null, best = Infinity;
      for (const m of marks) {
        const d = boxDistance(box, m.box);
        if (d < best) { best = d; near = m.n; }
      }
      const p = majorityPen(g);
      return { box, nearMark: near, strokes: g.length, pen: p };
    });

    const screenshot = await renderShot(ds, marks);
    return {
      url: location.href,
      title: document.title,
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1, preset: width },
      scroll: { x: scrollX, y: scrollY },
      marks,
      notes,
      screenshot: screenshot.dataUrl,
      crop: screenshot.crop,
    };
  }

  function groupNotes(textStrokes) {
    // Strokes whose boxes are within 40px of each other belong to the same note.
    const groups = [];
    for (const s of textStrokes) {
      const b = bboxOf(s.points);
      const g = groups.find((g) => boxDistance(g.box, b) < 40);
      if (g) { g.items.push(s); g.box = union(g.box, b); }
      else groups.push({ items: [s], box: b });
    }
    // merge groups that grew into each other
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if (boxDistance(groups[i].box, groups[j].box) < 40) {
          groups[i].items.push(...groups[j].items);
          groups[i].box = union(groups[i].box, groups[j].box);
          groups.splice(j, 1); j = i;
        }
      }
    }
    return groups.map((g) => g.items);
  }

  async function renderShot(ds, marks) {
    // Crop = current viewport ∪ all ink ∪ marked elements, padded.
    let crop = { x: scrollX, y: scrollY, w: innerWidth, h: innerHeight };
    for (const it of ds) crop = union(crop, pad(it.type === 'note' ? it.box : bboxOf(it.points), 40));
    for (const m of marks) if (m.element) crop = union(crop, pad(m.element.docRect, 16));
    const docW = document.documentElement.scrollWidth, docH = document.documentElement.scrollHeight;
    crop = clampBox(crop, docW, docH);

    const scale = Math.min(1, 1600 / crop.w, 2400 / crop.h); // keep images reasonable for the model
    const out = document.createElement('canvas');
    out.width = Math.round(crop.w * scale);
    out.height = Math.round(crop.h * scale);
    const c = out.getContext('2d');
    c.scale(scale, scale);

    try {
      const page = await domToCanvas(document.documentElement, {
        width: docW,
        height: docH,
        filter: (node) => node !== host,
        // Copy only real CSS properties into the clone, not custom properties (--*). Their values
        // are already resolved in the computed styles that get copied, and design systems can
        // define thousands of them on :root that every element inherits: with Amplify UI (1,938
        // of them) a capture took 14 s instead of 0.5 s, with a pixel-identical result.
        includeStyleProperties: [...getComputedStyle(document.documentElement)].filter((p) => !p.startsWith('--')),
        backgroundColor: getComputedStyle(document.body).backgroundColor || '#fff',
      });
      const ratio = page.width / docW;
      c.drawImage(page, crop.x * ratio, crop.y * ratio, crop.w * ratio, crop.h * ratio, 0, 0, crop.w, crop.h);
    } catch (err) {
      console.warn('[ink] page screenshot failed, sending ink only', err);
      c.fillStyle = '#fff';
      c.fillRect(0, 0, crop.w, crop.h);
    }

    // element outlines in the mark's pen colour, then the ink, then numbered badges on top
    for (const m of marks) {
      if (!m.element) continue;
      const r = m.element.docRect;
      c.save();
      c.strokeStyle = (PENS[m.pen] || PENS.red).color;
      c.setLineDash([6, 4]);
      c.lineWidth = 2;
      c.strokeRect(r.x - crop.x, r.y - crop.y, r.w, r.h);
      c.restore();
    }
    for (const it of ds) {
      if (it.type === 'note') drawNoteLabel(c, it, crop);
      else drawStroke(c, it, crop.x, crop.y);
    }
    const placed = [];
    for (const m of marks) {
      const anchor = m.kind === 'note' ? m.box : m.element ? m.element.docRect : m.box;
      let bx = Math.max(14, anchor.x - crop.x);
      const by = Math.max(14, anchor.y - crop.y);
      // Marks on the same element share a corner: line their badges up instead of stacking them.
      while (placed.some((p) => Math.hypot(p.x - bx, p.y - by) < 28)) bx += 30;
      placed.push({ x: bx, y: by });
      c.beginPath();
      c.arc(bx, by, 13, 0, Math.PI * 2);
      c.fillStyle = BADGE;
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = '#fff';
      c.stroke();
      c.fillStyle = '#fff';
      c.font = 'bold 15px system-ui, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(m.n), bx, by + 1);
    }
    return { dataUrl: out.toDataURL('image/png'), crop };
  }

  /** A typed note in the screenshot: a rounded label with its text in the pen colour. */
  function drawNoteLabel(c, note, crop) {
    const color = penOf(note).color;
    const font = '500 16px system-ui, sans-serif';
    const lh = 21, padX = 10, padY = 8, maxW = 260;
    c.save();
    c.font = font;
    const lines = wrapText(c, note.text, maxW);
    const w = Math.max(...lines.map((l) => c.measureText(l).width)) + padX * 2;
    const h = lines.length * lh + padY * 2;
    const x = note.box.x - crop.x, y = note.box.y - crop.y;
    c.beginPath();
    c.roundRect(x, y, w, h, 10);
    c.fillStyle = 'rgba(255,255,255,.96)';
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = color;
    c.stroke();
    c.fillStyle = color;
    c.textBaseline = 'top';
    lines.forEach((l, i) => c.fillText(l, x + padX, y + padY + i * lh + 2));
    c.restore();
  }

  // ---------- server events ----------
  hot?.on('ink:saved', ({ clientId, id }) => {
    const ss = pending.get(clientId);
    if (!ss) return;
    pending.delete(clientId);
    ss.forEach((it) => (it.batchId = id));
    toast('Sent to Claude ✓');
  });
  hot?.on('ink:error', ({ clientId, message, code }) => {
    const ss = pending.get(clientId);
    if (!ss) return; // another tab's batch
    ss.forEach((it) => (it.status = 'draft'));
    restoreHistory(ss);
    pending.delete(clientId);
    changed();
    if (code === 'not-paired') {
      // The token is stale or missing: forget it, so the tablet link or local pairing can set a new one.
      tokenStore.drop();
      ensurePaired();
      toast(`${message}. Your ink is still here.`, 8000);
      return;
    }
    toast('Ink error: ' + message, 4000);
  });
  hot?.on('ink:resolved', ({ id, summary }) => {
    let hit = false;
    for (const it of items) if (it.batchId === id) { it.status = 'resolved'; it.fade = performance.now(); hit = true; }
    if (!peek) items = items.filter((it) => !(it.batchId === id && it.status === 'resolved'));
    if (hit) { changed(); toast(summary ? `Done: ${summary}` : 'Done ✓', 4000); }
  });

  renderToolButton();
  setSendLabel();
  applyWidth();
  resize();
  updateBar();
  placeBar();
}

// ---------- box helpers ----------
function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function pad(b, p) { return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p }; }
function clampBox(b, W, H) {
  const x = Math.max(0, b.x), y = Math.max(0, b.y);
  return { x, y, w: Math.min(W, b.x + b.w) - x, h: Math.min(H, b.y + b.h) - y };
}
function boxDistance(a, b) {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}
function wrapText(c, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && c.measureText(next).width > maxW) { lines.push(line); line = word; }
      else line = next;
    }
    lines.push(line);
  }
  return lines;
}
