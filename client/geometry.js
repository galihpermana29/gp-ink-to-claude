// Stroke classification: is this stroke pointing at something (loop / arrow) or handwriting?
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function bboxOf(points) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of points) {
    if (p.x < x1) x1 = p.x;
    if (p.y < y1) y1 = p.y;
    if (p.x > x2) x2 = p.x;
    if (p.y > y2) y2 = p.y;
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function pathLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += dist(points[i - 1], points[i]);
  return len;
}

/** @returns {'loop'|'arrow'|'text'} */
export function classify(points) {
  if (points.length < 3) return 'text';
  const b = bboxOf(points);
  const diag = Math.hypot(b.w, b.h);
  const len = pathLength(points);
  const gap = dist(points[0], points[points.length - 1]);

  // Big closed-ish shape around something → selection loop.
  // A circle's path is ~2.2× its bbox diagonal; allow sloppy, unclosed circles.
  if (diag > 60 && len > 1.6 * diag && gap < 0.4 * diag && b.w > 30 && b.h > 20) return 'loop';

  // Long, mostly straight stroke → arrow / pointer line.
  if (len > 90 && gap / len > 0.85) return 'arrow';

  return 'text';
}
