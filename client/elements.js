// Map ink to DOM elements and describe them for Claude.
const IGNORE = new Set(['HTML', 'BODY']);

const area = (r) => r.width * r.height;

/** Best element for a loop drawn over viewport box {x,y,w,h}. */
export function pickElementForBox(box) {
  const grow = 0.25;
  const outer = {
    l: box.x - box.w * grow, t: box.y - box.h * grow,
    r: box.x + box.w * (1 + grow), b: box.y + box.h * (1 + grow),
  };
  const loopArea = box.w * box.h;
  const fits = (r) => r.left >= outer.l && r.top >= outer.t && r.right <= outer.r && r.bottom <= outer.b;

  // Sample a 3x3 grid inside the loop and collect every element under those points.
  const seen = new Set();
  for (const fx of [0.3, 0.5, 0.7]) {
    for (const fy of [0.3, 0.5, 0.7]) {
      const px = box.x + box.w * fx, py = box.y + box.h * fy;
      if (px < 0 || py < 0 || px > innerWidth || py > innerHeight) continue;
      for (const el of document.elementsFromPoint(px, py)) seen.add(el);
    }
  }

  // Prefer the largest element that fits inside the (slightly grown) loop
  // and fills a reasonable part of it — that's "the thing you circled".
  let best = null, bestArea = 0;
  for (const el of seen) {
    if (IGNORE.has(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    const a = area(r);
    if (a < 16) continue;
    if (fits(r) && a >= loopArea * 0.08 && a > bestArea) { best = el; bestArea = a; }
  }
  if (best) return best;

  // Otherwise: the smallest element containing the loop's center.
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  return pickElementAt(cx, cy);
}

export function pickElementAt(x, y) {
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
  const el = document.elementFromPoint(x, y);
  return el && !IGNORE.has(el.tagName) ? el : null;
}

const STYLE_KEYS = [
  'display', 'position', 'width', 'height', 'padding', 'margin', 'gap',
  'color', 'background-color', 'background-image', 'border', 'border-radius', 'box-shadow',
  'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align',
  'flex-direction', 'justify-content', 'align-items', 'opacity',
];

export function describeElement(el) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const styles = {};
  for (const k of STYLE_KEYS) {
    const v = cs.getPropertyValue(k);
    if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px' && v !== 'rgba(0, 0, 0, 0)' && v !== 'static' && v !== 'row' && v !== 'block') styles[k] = v;
  }
  const srcEl = el.closest('[data-ink-src]');
  const html = el.outerHTML.replace(/ data-ink-src="[^"]*"/g, '');
  return {
    src: srcEl?.getAttribute('data-ink-src') ?? null,
    srcIsAncestor: !!srcEl && srcEl !== el,
    parentSrc: srcEl?.parentElement?.closest('[data-ink-src]')?.getAttribute('data-ink-src') ?? null,
    components: reactOwners(el),
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    classes: typeof el.className === 'string' ? el.className : undefined,
    text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 160) || undefined,
    html: html.length > 600 ? html.slice(0, 600) + '…' : html,
    rect: { x: r.x, y: r.y, w: r.width, h: r.height },
    docRect: { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height },
    styles,
  };
}

/** Component names from React's fiber tree, innermost first (works without the source tagger). */
function reactOwners(el) {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  if (!key) return undefined;
  const names = [];
  let f = el[key];
  while (f && names.length < 4) {
    const t = f.type;
    const name = typeof t === 'function' ? t.displayName || t.name : t && typeof t === 'object' ? t.displayName || t.render?.name : null;
    if (name && !names.includes(name)) names.push(name);
    f = f.return;
  }
  return names.length ? names : undefined;
}
