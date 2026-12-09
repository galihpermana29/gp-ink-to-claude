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
  const COLORS = { draft: '#ff2d55', queued: '#ff9f0a', sent: '#0a84ff', resolved: '#30d158' };

  /** @type {{id:number, points:{x:number,y:number,p:number}[], status:'draft'|'sent'|'resolved', batchId?:string, fade?:number}[]} */
  let strokes = [];
  let current = null;
  let inkMode = false;
  let seq = 0;
  let touchScroll = null;
  let peek = false; // show ink Claude is still working on (hidden by default so the canvas is blank)

  // ---------- DOM ----------
  const host = document.createElement('div');
  host.id = 'ink-overlay-root';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      canvas { position:fixed; left:0; top:0; pointer-events:none; touch-action:none; }
      canvas.on { pointer-events:auto; cursor:crosshair; }
      .bar { position:fixed; right:16px; bottom:16px; display:flex; gap:8px; pointer-events:auto;
             font:600 15px/1 -apple-system,system-ui,sans-serif; }
      button { border:0; border-radius:999px; padding:12px 16px; min-width:48px; background:#1c1c1e; color:#fff;
               box-shadow:0 4px 16px rgba(0,0,0,.25); cursor:pointer; touch-action:manipulation; }
      button.primary { background:#ff2d55; }
      button.active { background:#ff2d55; }
      button[hidden] { display:none; }
      .bar { transform-origin: 100% 100%; }
      button.width { background:#3a3a3c; font-variant-numeric: tabular-nums; }
      button.width.locked { opacity:.45; }
      .menu { position:absolute; right:0; bottom:58px; display:flex; flex-direction:column; gap:6px; }
      .menu[hidden] { display:none; }
      .menu button { background:#2c2c2e; text-align:left; }
      .menu button.sel { background:#0a84ff; }
      .menu.down { bottom:auto; top:58px; }
      button.grip { background:#3a3a3c; min-width:0; padding:12px 10px; cursor:grab; touch-action:none; }
      button.grip:active { cursor:grabbing; }
      button.pending { background:#0a84ff; font-variant-numeric: tabular-nums; }
      button.pending.peek { box-shadow:0 0 0 3px #fff, 0 4px 16px rgba(0,0,0,.25); }
      .toast { position:fixed; left:50%; bottom:80px; transform:translateX(-50%); background:#1c1c1e; color:#fff;
               padding:10px 14px; border-radius:12px; font:500 14px/1.3 -apple-system,system-ui,sans-serif;
               max-width:80vw; opacity:0; transition:opacity .2s; pointer-events:none; }
      .toast.show { opacity:.95; }
    </style>
    <canvas></canvas>
    <div class="bar">
      <div class="menu" hidden></div>
      <button data-a="grip" class="grip" title="Drag to move" aria-label="Move toolbar">⠿</button>
      <button data-a="width" class="width" title="Layout width">Auto</button>
      <button data-a="undo" hidden title="Undo">↶</button>
      <button data-a="clear" hidden title="Clear">✕</button>
      <button data-a="send" class="primary" hidden>Send</button>
      <button data-a="pending" class="pending" hidden title="Show ink Claude is working on"></button>
      <button data-a="toggle" title="Ink mode">✎</button>
    </div>
    <div class="toast"></div>`;
  document.body.appendChild(host);

  const canvas = shadow.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const btn = (a) => shadow.querySelector(`[data-a="${a}"]`);
  const toastEl = shadow.querySelector('.toast');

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

  function drawStroke(c, s, ox, oy, alpha = 1) {
    const pts = s.points;
    if (!pts.length) return;
    c.save();
    c.globalAlpha = alpha;
    c.strokeStyle = COLORS[s.status];
    c.fillStyle = COLORS[s.status];
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (pts.length === 1) {
      c.beginPath();
      c.arc(pts[0].x - ox, pts[0].y - oy, 2, 0, Math.PI * 2);
      c.fill();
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

  let raf = 0;
  function draw() {
    raf = 0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const now = performance.now();
    for (const s of strokes) {
      let alpha = 1;
      if (s.status === 'sent') { if (!peek) continue; alpha = 0.6; }
      if (s.status === 'resolved') alpha = Math.max(0, 1 - (now - s.fade) / 1500);
      drawStroke(ctx, s, scrollX, scrollY, alpha);
    }
    const before = strokes.length;
    strokes = strokes.filter((s) => !(s.status === 'resolved' && now - s.fade > 1500));
    if (strokes.some((s) => s.status === 'resolved')) schedule();
    if (before !== strokes.length) updateBar();
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };

  // ---------- UI state ----------
  function setInk(on) {
    inkMode = on;
    canvas.classList.toggle('on', on);
    btn('toggle').classList.toggle('active', on);
  }
  function updateBar() {
    btn('width').classList.toggle('locked', strokes.some((s) => s.status === 'draft' || s.status === 'queued'));
    const drafts = strokes.some((s) => s.status === 'draft');
    btn('undo').hidden = !drafts || !!queued;
    btn('clear').hidden = !drafts || !!queued;
    btn('send').hidden = !drafts && !queued;
    const inFlight = new Set(strokes.filter((s) => s.status === 'sent').map((s) => s.batchId ?? s.clientId)).size;
    if (!inFlight && peek) peek = false;
    const p = btn('pending');
    p.hidden = !inFlight;
    p.textContent = `${inFlight} sent`;
    p.classList.toggle('peek', peek);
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
    btn('width').textContent = width === 'auto' ? 'Auto' : String(width);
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
    // Open the width menu toward the side with room.
    menu.classList.toggle('down', pos.bottom > innerHeight / 2);
  }

  let drag = null;
  const grip = btn('grip');
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    menu.hidden = true;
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

  const hasDrafts = () => strokes.some((s) => s.status === 'draft' || s.status === 'queued');
  function openMenu() {
    if (hasDrafts()) { toast('Send or clear your ink before changing width'); return; }
    menu.innerHTML = PRESETS.map(([v, label]) =>
      `<button data-w="${v}" class="${String(v) === String(width) ? 'sel' : ''}">${label}</button>`).join('');
    menu.hidden = !menu.hidden;
  }
  menu.addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.w;
    if (!v) return;
    e.stopPropagation();
    menu.hidden = true;
    setWidth(v === 'auto' ? 'auto' : Number(v));
    toast(width === 'auto' ? 'Layout: device width' : `Layout: ${width}px`);
  });

  // ---------- input ----------
  // A hovering pen switches ink mode on automatically (S Pen, Wacom, etc. report hover).
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen' && !inkMode) setInk(true);
  }, true);

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      // Finger scrolls the page while ink mode is on.
      touchScroll = { id: e.pointerId, x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    if (e.buttons & 32) { // pen eraser end / eraser button
      current = { erasing: true };
      erase(toDoc(e));
      return;
    }
    current = { id: ++seq, points: [toDoc(e)], status: 'draft' };
    strokes.push(current);
    schedule();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (touchScroll && e.pointerId === touchScroll.id) {
      scrollBy(touchScroll.x - e.clientX, touchScroll.y - e.clientY);
      touchScroll.x = e.clientX;
      touchScroll.y = e.clientY;
      return;
    }
    if (!current) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (current.erasing) { evs.forEach((ev) => erase(toDoc(ev))); return; }
    for (const ev of evs.length ? evs : [e]) current.points.push(toDoc(ev));
    schedule();
  });

  const end = (e) => {
    if (touchScroll && e.pointerId === touchScroll.id) { touchScroll = null; return; }
    // Resolve what the stroke points at *now*, while it's on screen — after scrolling away,
    // elementsFromPoint can no longer see it.
    if (current && !current.erasing) resolveTarget(current);
    current = null;
    updateBar();
  };

  function resolveTarget(s) {
    s.kind = classify(s.points);
    s.el = null;
    if (s.kind === 'text') return;
    host.style.display = 'none'; // keep the overlay out of hit-testing
    try {
      if (s.kind === 'loop') {
        const box = bboxOf(s.points);
        s.el = pickElementForBox({ x: box.x - scrollX, y: box.y - scrollY, w: box.w, h: box.h });
      } else {
        const tip = s.points[s.points.length - 1], tail = s.points[0];
        s.el = pickElementAt(tip.x - scrollX, tip.y - scrollY) || pickElementAt(tail.x - scrollX, tail.y - scrollY);
      }
    } finally {
      host.style.display = '';
    }
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function erase(pt) {
    const before = strokes.length;
    strokes = strokes.filter((s) => s.status !== 'draft' || !s.points.some((q) => dist(q, pt) < 14));
    if (strokes.length !== before) { schedule(); updateBar(); }
  }

  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', resize);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inkMode) setInk(false);
    if ((e.metaKey || e.ctrlKey) && e.key === 'z' && inkMode) { e.preventDefault(); undo(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && inkMode) { e.preventDefault(); send(); }
  });

  function undo() {
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (strokes[i].status === 'draft') { strokes.splice(i, 1); break; }
    }
    schedule(); updateBar();
  }

  shadow.querySelector('.bar').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'width') return openMenu();
    if (a === 'toggle') setInk(!inkMode);
    if (a === 'undo') undo();
    if (a === 'clear') { strokes = strokes.filter((s) => s.status !== 'draft'); schedule(); updateBar(); }
    if (a === 'send') send();
    if (a === 'pending') { peek = !peek; schedule(); updateBar(); toast(peek ? 'Showing ink Claude is working on' : 'Ink hidden, canvas is clear'); }
  });

  // ---------- send ----------
  const pending = new Map(); // clientId -> strokes

  // Send is delayed by an undo window (default 5s): nothing reaches Claude until it elapses.
  const SEND_DELAY = Math.max(0, Number(window.__INK_SEND_DELAY__ ?? 5000));
  let queued = null; // { strokes, timer, tick, left }

  function setSendLabel() {
    const b = btn('send');
    if (queued) { b.textContent = `Undo ${queued.left}`; b.hidden = false; }
    else b.textContent = 'Send';
  }

  function cancelQueued() {
    if (!queued) return;
    clearTimeout(queued.timer);
    clearInterval(queued.tick);
    queued.strokes.forEach((s) => (s.status = 'draft'));
    queued = null;
    setSendLabel(); schedule(); updateBar();
    toast('Send cancelled, keep drawing');
  }

  function send() {
    if (queued) return cancelQueued();
    const drafts = strokes.filter((s) => s.status === 'draft');
    if (!drafts.length) return;
    if (!hot) { toast('Ink: HMR is off, cannot reach dev server'); return; }
    if (!SEND_DELAY) return flush(drafts);

    drafts.forEach((s) => (s.status = 'queued'));
    queued = { strokes: drafts, left: Math.ceil(SEND_DELAY / 1000) };
    queued.tick = setInterval(() => { queued.left = Math.max(0, queued.left - 1); setSendLabel(); }, 1000);
    queued.timer = setTimeout(() => {
      const q = queued; clearInterval(q.tick); queued = null; setSendLabel();
      flush(q.strokes);
    }, SEND_DELAY);
    setSendLabel(); schedule(); updateBar();
  }

  async function flush(drafts) {
    btn('send').textContent = '…';
    try {
      const payload = await buildPayload(drafts);
      const clientId = Math.random().toString(36).slice(2);
      pending.set(clientId, drafts);
      drafts.forEach((s) => { s.status = 'sent'; s.clientId = clientId; });
      hot.send('ink:batch', { clientId, ...payload });
    } catch (err) {
      console.error('[ink]', err);
      drafts.forEach((s) => (s.status = 'draft'));
      toast('Ink: failed to send (see console)');
    } finally {
      setSendLabel(); schedule(); updateBar();
    }
  }

  async function buildPayload(drafts) {
    const kinds = drafts.map((s) => {
      if (!s.kind) resolveTarget(s);
      return { s, kind: s.kind };
    });
    const marks = [];
    for (const { s, kind } of kinds) {
      if (kind === 'text') continue;
      const el = s.el && s.el.isConnected ? s.el : null;
      marks.push({ n: marks.length + 1, kind, box: bboxOf(s.points), element: el ? describeElement(el) : null });
    }

    // Group handwriting strokes into notes and attach each to its nearest mark.
    const textStrokes = kinds.filter((k) => k.kind === 'text').map((k) => k.s);
    const notes = groupNotes(textStrokes).map((g) => {
      const box = bboxOf(g.flatMap((s) => s.points));
      let near = null, best = Infinity;
      for (const m of marks) {
        const d = boxDistance(box, m.box);
        if (d < best) { best = d; near = m.n; }
      }
      return { box, nearMark: near, strokes: g.length };
    });

    const screenshot = await renderShot(drafts, marks);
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

  async function renderShot(drafts, marks) {
    // Crop = current viewport ∪ all ink ∪ marked elements, padded.
    let crop = { x: scrollX, y: scrollY, w: innerWidth, h: innerHeight };
    for (const s of drafts) crop = union(crop, pad(bboxOf(s.points), 40));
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

    // element outlines + numbered badges
    for (const m of marks) {
      if (!m.element) continue;
      const r = m.element.docRect;
      c.save();
      c.strokeStyle = '#0a84ff';
      c.setLineDash([6, 4]);
      c.lineWidth = 2;
      c.strokeRect(r.x - crop.x, r.y - crop.y, r.w, r.h);
      c.restore();
    }
    for (const s of drafts) drawStroke(c, { ...s, status: 'draft' }, crop.x, crop.y);
    for (const m of marks) {
      const anchor = m.element ? m.element.docRect : m.box;
      const bx = Math.max(14, anchor.x - crop.x), by = Math.max(14, anchor.y - crop.y);
      c.beginPath();
      c.fillStyle = '#0a84ff';
      c.arc(bx, by, 13, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#fff';
      c.font = 'bold 15px system-ui, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(m.n), bx, by + 1);
    }
    return { dataUrl: out.toDataURL('image/png'), crop };
  }

  // ---------- server events ----------
  hot?.on('ink:saved', ({ clientId, id }) => {
    const ss = pending.get(clientId);
    if (!ss) return;
    pending.delete(clientId);
    ss.forEach((s) => (s.batchId = id));
    toast('Sent to Claude ✓');
  });
  hot?.on('ink:error', ({ clientId, message }) => {
    const ss = pending.get(clientId) || [];
    ss.forEach((s) => (s.status = 'draft'));
    pending.delete(clientId);
    schedule(); updateBar();
    toast('Ink error: ' + message, 4000);
  });
  hot?.on('ink:resolved', ({ id, summary }) => {
    let hit = false;
    for (const s of strokes) if (s.batchId === id) { s.status = 'resolved'; s.fade = performance.now(); hit = true; }
    if (!peek) strokes = strokes.filter((s) => !(s.batchId === id && s.status === 'resolved'));
    if (hit) { schedule(); updateBar(); toast(summary ? `Done: ${summary}` : 'Done ✓', 4000); }
  });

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
