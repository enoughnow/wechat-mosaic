'use strict';
// A card can be much wider than its text. Estimate the inset using several
// unmasked lines in the same panel. No OCR of adjacent fields is needed.
const B = 13.5,
  F = 21;
function measure({ w, h, rgba }, rect, opts) {
  const q = rect.adaptiveBox || rect,
    g = q.gridFit;
  if (
    rect.kind !== 'dark' ||
    !g ||
    Math.abs(g.bg - 47) > 2 ||
    (opts.fontSize && opts.fontSize !== F) ||
    opts.font ||
    [opts.block, opts.blockY].some((b) => b && Math.abs(b - B) > 0.5) ||
    rect.normalized ||
    rect.w < 65 ||
    (g.bubble && q.h <= 62)
  )
    return;
  const at = (x, y) => 4 * (x + y * w);
  const neutral = (i) =>
    rgba[i] >= 45 &&
    rgba[i] < 240 &&
    Math.abs(rgba[i] - rgba[i + 1]) <= 5 &&
    Math.abs(rgba[i] - rgba[i + 2]) <= 8;
  const cx = Math.floor(rect.x + rect.w * 0.5),
    cy = Math.floor(rect.y + rect.h * 0.5);
  if (!neutral(at(cx, cy))) return;
  let L = cx,
    R = cx + 1;
  while (L > 0 && neutral(at(L - 1, cy))) L--;
  while (R < w && neutral(at(R, cy))) R++;
  if (R - L < 100 || R - L < rect.w * 0.8) return;
  const inside = (y) => neutral(at(L + 5, y)) && neutral(at(R - 6, y));
  let top = cy,
    bottom = cy + 1;
  while (top > 0 && cy - top < 320 && inside(top - 1)) top--;
  while (bottom < h && bottom - cy < 320 && inside(bottom)) bottom++;
  if (bottom - top < 108) return;
  const lines = [],
    flat = [];
  for (let y = top; y < bottom; y++) {
    let first = R,
      bright = 0,
      count = 0,
      segments = [];
    for (let x = L + 3; x < R - 3; ) {
      const begin = x++,
        i = at(begin, y),
        v = rgba[i];
      while (x < R - 3 && rgba[at(x, y)] === v) x++;
      const span = x - begin;
      if (v >= 90 && neutral(i)) {
        bright += span;
        first = Math.min(first, begin);
      }
      if (span >= 7 && v > 47 && v < 205 && neutral(i)) {
        segments.push([begin, x]);
        count += span;
      }
    }
    if (bright >= 3) {
      let a = lines.at(-1);
      if (!a || a.y2 + 2 < y) lines.push((a = { y1: y, x: first }));
      a.x = Math.min(first, a.x);
      a.y2 = y;
    }
    if (count >= 26 && segments.length >= 2) {
      let a = flat.at(-1);
      if (!a || a.y2 + 1 !== y) flat.push((a = { y1: y, spans: [] }));
      a.y2 = y;
      a.spans.push(...segments);
    }
  }
  const strip = flat.find(
    (a) => a.y1 <= cy + 9 && a.y2 >= cy - 9 && a.y2 - a.y1 >= 19 && a.y2 - a.y1 <= 42,
  );
  const ref = lines.filter(
    (a) =>
      a.y2 - a.y1 >= 10 &&
      a.y2 - a.y1 <= 29 &&
      a.x - L >= 9 &&
      a.x - L <= 65 &&
      (strip ? a.y2 < strip.y1 || a.y1 > strip.y2 : Math.abs(a.y1 - cy) > 28),
  );
  const hits = ref.map((a) => a.x).sort((a, b) => a - b);
  const starts = hits
    .map((x) => ({ x, support: hits.filter((t) => t >= x && t <= x + 2).length }))
    .sort((a, b) => b.support - a.support);
  if (!starts.length || starts[0].support < 2) return;
  if (!strip) {
    if (
      !opts.rect &&
      !g.bubble &&
      g.bw < 7 &&
      !flat.some((a) => a.y2 - a.y1 >= 5 && a.y1 <= cy + 9 && a.y2 >= cy - 9)
    )
      return { plain: true };
    return;
  }
  const { x: start } = starts[0];
  // Only accept the native grid if the majority of the actual run edges
  // agree with its alternating 13/14px widths, including missing edge cells.
  const votes = new Int32Array(27);
  let lo = R,
    hi = L;
  for (const [l, r] of strip.spans) {
    lo = Math.min(lo, l);
    hi = Math.max(hi, r);
    for (const edge of [l, r]) {
      votes[(2 * edge) % 27]++;
      votes[(2 * edge - 1) % 27]++;
    }
  }
  const peak = Math.max(...votes);
  if (peak < 1.15 * strip.spans.length || Math.abs(lo - start) > 19) return;
  const phase = votes.indexOf(peak) * 0.5;
  const xg = phase + B * Math.floor((start - phase) / B);
  if (xg < L - 1 || xg > lo + 2) return;
  const cols = Math.round((hi - xg) / B);
  const n = opts.count || Math.round((xg + B * (cols - 0.5) - start) / F);
  if (cols < 5 || n < 3 || Math.abs(start + F * n - xg - B * (cols - 0.5)) > 13) return;
  const height = strip.y2 + 1 - strip.y1,
    k = Math.round(height / B);
  if (k < 2 || k > 3 || Math.abs(height - k * B) > 2) return;
  // With two rows, the internal boundary resolves the half-pixel phase.
  let yg = strip.y1;
  const cost = (origin) => {
    let score = 0;
    for (let j = 0; j <= k; j++) {
      const y = Math.ceil(origin + B * j);
      if (y <= 0 || y >= h) continue;
      for (let x = lo; x < hi; x++) if (rgba[at(x, y)] !== rgba[at(x, y - 1)]) score++;
    }
    return score;
  };
  for (const d of [-0.5, -1, -1.5, 0.5, 1]) if (cost(strip.y1 + d) > cost(yg)) yg = strip.y1 + d;
  return {
    xg,
    yg,
    cols,
    rows: k,
    n,
    start,
    refs: starts[0].support,
    box: [
      Math.floor(xg),
      Math.floor(yg),
      Math.ceil(xg + B * cols) - Math.floor(xg),
      Math.ceil(yg + B * k) - Math.floor(yg),
    ],
  };
}
module.exports = measure;
