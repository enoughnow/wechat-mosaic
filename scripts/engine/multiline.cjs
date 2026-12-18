'use strict';
const measure = require('./measure.cjs');

// WeChat desktop uses a single inset for the entire paragraph. Both axes of
// the mosaic are shared; two tile rows alone are not two lines of type.
function multiline(image, region, opts = {}) {
  const { w, h, rgba } = image;
  if (
    !region ||
    opts.font ||
    (region.kind && region.kind !== 'dark') ||
    (opts.mode && !['auto', 'dark'].includes(opts.mode))
  )
    return [];
  let q = region.adaptiveBox || region;
  if (!q.gridFit) {
    if (q.h < 52) return [];
    const candidates = measure(rgba, w, h, { ...opts, rect: region, mode: 'dark' }).filter(
      (b) => b.kind === 'dark' && b.gridFit?.bubble,
    );
    if (candidates.length !== 1) return [];
    q = candidates[0];
  }
  const g = q.gridFit;
  if (!g.bubble || q.kind !== 'dark' || g.rows < 3 || !g.ink?.length) return [];
  const scale = g.bw < 11.25 ? 1 : 1.5;
  const block = 9 * scale,
    font = 14 * scale;
  if (
    Math.abs(block - g.bw) > 0.35 ||
    Math.abs(block - g.bh) > 0.35 ||
    (opts.fontSize && Math.abs(font - opts.fontSize) > 1.5) ||
    (opts.block && Math.abs(block - opts.block) > 0.75) ||
    (opts.blockY && Math.abs(block - opts.blockY) > 0.51)
  )
    return [];

  const height = 36 * scale,
    leading = 19 * scale;
  const lineCount = 1 + Math.round((q.h - height) / leading);
  if (
    lineCount < 2 ||
    lineCount > g.rows ||
    Math.abs(q.h - height - (lineCount - 1) * leading) > 2.5
  )
    return [];
  const baseline = scale === 1 ? 24 : 35;
  const ascent = scale === 1 ? 12 : 17;
  const left = q.x + ascent;
  const sourceBox = [q.x, q.y, q.w, q.h];
  const lines = [];
  let lastRow = -Infinity,
    maxEnd = -Infinity;
  for (let i = 0; i < lineCount; i++) {
    const top = q.y + Math.round(i * leading),
      base = top + baseline;
    if (top < 0 || top + height > h) return [];
    const first = Math.floor((base - ascent - g.yg) / block);
    const stop = Math.ceil((base + 2 - g.yg) / block);
    // A shared tile observes the sum of both lines. Cropping through it or
    // assigning that sum to either line would manufacture evidence.
    if (first < lastRow) return [];
    lastRow = stop;
    const yg = g.yg + first * block;
    let last = -1,
      activeRows = 0;
    for (let row = first; row < stop; row++) {
      const values = g.ink[row];
      if (!values) continue;
      let active = 0;
      for (let col = 0; col < values.length; col++) {
        if (values[col] < 6) continue;
        last = Math.max(last, col);
        active++;
      }
      if (active) activeRows++;
    }
    if (last < 0 || activeRows < 2) return [];
    // The longest line owns the true bubble width. For shorter lines the
    // last tile gives only a bound; snap to a plausible full-width advance.
    const end = g.xg + (last + 1) * block;
    maxEnd = Math.max(maxEnd, end);
    const extent = end - left,
      padding = 24 * scale;
    const width =
      extent >= q.w - padding - block
        ? q.w
        : Math.min(q.w, padding + font * Math.max(1, Math.round(extent / font)));
    const y1 = Math.max(top, Math.ceil(yg));
    const y2 = Math.min(top + height, Math.ceil(g.yg + stop * block));
    const rect = { x: q.x, y: top, w: width, h: height, kind: 'dark' };
    const xg = g.xg + Math.floor((left - g.xg) / block) * block;
    const grid = {
      origin: [xg, yg],
      block,
      cols: Math.ceil((left + width - padding - xg) / block),
      rows: stop - first,
    };
    const line = {
      sourceBox,
      box: [q.x, y1, width, y2 - y1],
      rect,
      grid,
      base,
      lineIndex: i + 1,
      lineCount,
    };
    // Keep original coordinates for the glyph engine. Build one view at a
    // time to avoid holding lineCount copies of a very tall screenshot.
    Object.defineProperty(line, 'image', {
      get() {
        const pixels = new Uint8Array(w * h * 4);
        for (let y = top; y < top + height; y++) {
          const start = (y * w + q.x) * 4,
            end = start + 4 * width;
          if (y >= y1 && y < y2) pixels.set(rgba.subarray(start, end), start);
          else
            for (let p = start; p < end; p += 4) {
              pixels[p] = pixels[p + 1] = 47;
              pixels[p + 2] = 48;
              pixels[p + 3] = 255;
            }
        }
        return { w, h, rgba: pixels };
      },
    });
    lines.push(line);
  }
  return maxEnd < q.x + q.w - 12 * scale - 2 * block ? [] : lines;
}
module.exports = multiline;
