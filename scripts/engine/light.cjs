'use strict';
// Measure a grid in source pixels. A clipped brush stroke often leaves a complete
// colour sample on just one scanline of an otherwise invisible outer row.
const med = (a) => a.sort((a, b) => a - b)[a.length >> 1];
const vote = (a) => {
  const freq = new Map();
  for (const v of a) freq.set(v, (freq.get(v) || 0) + 1);
  return [...freq.keys()].sort((x, y) => freq.get(y) - freq.get(x))[0];
};
module.exports = function light(raw, w, h, opts) {
  const R = (x, y) => raw[4 * (w * y + x)],
    blue = (x, y) => raw[4 * (w * y + x) + 2];
  const neutral = (x, y) => {
    const i = 4 * (w * y + x);
    return Math.abs(raw[i] - raw[i + 1]) <= 3 && Math.abs(raw[i] - raw[i + 2]) <= 6;
  };
  const sel = { ...(opts.rect || { x: 0, y: 0, w, h }) };
  // A tight selection may cut through two adjacent faint rows.
  if (opts.rect && sel.h < 22) {
    const bottom = Math.min(h, sel.y + sel.h + 12);
    sel.y = Math.max(0, sel.y - 12);
    sel.h = bottom - sel.y;
  }
  const groups = [];
  // Find horizontal runs supported by other scanlines. Don't count letters,
  // avatars, or the background as mosaic blocks.
  for (let y = sel.y; y < sel.y + sel.h; y++) {
    let row = [];
    const finish = () => {
      if (row.length >= 2 && row.some((s) => s.v < 236)) {
        const l = row[0].l,
          r = row.at(-1).r;
        let a;
        for (let i = groups.length - 1; i >= 0 && groups[i].top >= y - 60; i--) {
          const g = groups[i];
          if (y - g.end <= 4 && g.end < y && l < g.r && r > g.l) {
            a = g;
            break;
          }
        }
        if (!a) groups.push((a = { l, r, top: y, lines: [] }));
        a.l = Math.min(a.l, l);
        a.r = Math.max(a.r, r);
        a.end = y;
        a.lines.push({ l, r, y, row });
      }
      row = [];
    };
    for (let x = sel.x; x < sel.x + sel.w; ) {
      const l = x++,
        v = R(l, y);
      if (v < 54 || v > 236 || !neutral(l, y)) continue;
      while (x < sel.x + sel.w && R(x, y) === v && blue(x, y) === blue(l, y) && neutral(x, y)) x++;
      if (x - l < 5 || x - l > 42) continue;
      if (row.length && l - row.at(-1).r > 15) finish();
      row.push({ l, r: x, v });
    }
    finish();
    if (groups.length > 4000) break;
  }
  const hits = [];
  for (const a of groups) {
    if (hits.length >= 25) break;
    if (a.lines.length < 4 || a.r - a.l < 15 || a.r - a.l > 1050 || a.end - a.top > 48) continue;
    const runs = a.lines.flatMap((t) => t.row);
    const bw = opts.block || vote(runs.map((z) => z.r - z.l).filter((x) => x >= 6 && x <= 14));
    if (!Number.isInteger(bw) || bw < 6 || bw > 14) continue;
    const phase = vote(runs.flatMap((z) => [z.l % bw, z.r % bw]));
    const whole = runs.filter((z) => z.l % bw === phase && z.r % bw === phase);
    if (whole.length < 4 || whole.length < runs.length * 0.4) continue;
    const edgeL = Math.min(...whole.map((z) => z.l)),
      edgeR = Math.max(...whole.map((z) => z.r));
    // Take local background samples beside the tiles. This works even if the
    // outer chat panel covers much more area than the incoming bubble itself.
    const side = [];
    for (let y = a.top; y <= a.end; y++)
      for (let d = 1; d <= 6; d++)
        for (const x of [edgeL - d, edgeR + d - 1])
          if (x >= 0 && x < w && neutral(x, y) && R(x, y) >= 216)
            side.push(256 * R(x, y) + blue(x, y));
    const paper = vote(side);
    const bg = opts.background || Math.floor(paper / 256) || 238;
    const bb = opts.background ? bg + (bg === 238 ? 2 : 0) : paper ? paper % 256 : 240;
    if (!side.length && opts.mode === 'auto') continue;
    if (bg < 210 || !whole.some((z) => z.v <= bg - 14)) continue;
    const mid = med(a.lines.map((t) => t.y));
    const inside = (x, y) => neutral(x, y) && R(x, y) >= 20 && R(x, y) <= bg + 3;
    const lefts = [],
      rights = [],
      tops = [],
      bottoms = [];
    if (bg < 247) {
      for (let x = edgeL + 2; x < edgeR - 1; x += 3) {
        if (!inside(x, mid)) continue;
        let t = mid,
          b = mid + 1;
        while (t > 0 && mid - t < 48 && inside(x, t - 1)) t--;
        while (b < h && b - mid < 48 && inside(x, b)) b++;
        tops.push(t);
        bottoms.push(b);
      }
    }
    let top = med(tops),
      bottom = med(bottoms);
    let bubble = bottom - top >= 31 && bottom - top <= 41;
    if (bubble) {
      for (let y = top + 3; y < bottom - 3; y++) {
        let l = (edgeL + edgeR) >> 1,
          r = l + 1;
        if (!inside(l, y)) continue;
        while (l > 0 && inside(l - 1, y)) l--;
        while (r < w && inside(r, y)) r++;
        lefts.push(l);
        rights.push(r);
      }
    }
    let L = med(lefts),
      right = med(rights);
    bubble = !!(
      bubble &&
      right - L >= 31 &&
      L <= edgeL &&
      right >= edgeR &&
      right - L <= edgeR - edgeL + 55
    );
    // Measure the straight sides away from the arrow and brush overshoot.
    if (bubble) {
      const straight = [];
      for (const y of [top + 5, top + 6, top + 7, bottom - 6, bottom - 7, bottom - 8]) {
        let r = edgeR - 1;
        if (R(r, y) !== bg) continue;
        while (r < w && R(r, y) === bg) r++;
        if (Math.abs(r - right) <= 3) straight.push(r);
      }
      if (straight.length >= 2) right = med(straight);
    }
    const xg = edgeL,
      cols = (edgeR - xg) / bw;
    if (cols < 2 || cols > 150) continue;
    // Require several genuine horizontal colour changes, at the same y,
    // across adjacent columns. A single uncovered line must not split a row.
    const edges = [];
    for (let y = Math.max(1, a.top - 2); y <= Math.min(h - 1, a.end + 3); y++) {
      let n = 0;
      for (let c = 0; c < cols; c++) {
        const x = xg + c * bw + Math.floor(bw / 2);
        const v = R(x, y),
          u = R(x, y - 1);
        if (v > bg + 2 || u > bg + 2 || Math.abs(v - u) < 2) continue;
        if ([-2, -1, 1, 2].every((d) => R(x + d, y) === v && R(x + d, y - 1) === u)) n++;
      }
      if (n >= Math.max(2, 0.4 * cols)) edges.push({ y, n });
    }
    const inner = edges
      .filter((v) => v.y > a.top + 1 && v.y <= a.end - 1)
      .sort((p, q) => q.n - p.n);
    const gap = [];
    for (let i = 1; i < edges.length; i++) {
      const d = edges[i].y - edges[i - 1].y;
      if (d >= 6 && d <= 14 && Math.abs(d - bw) <= 2) gap.push(d);
    }
    const bh = opts.blockY || vote(gap) || bw;
    if (!Number.isInteger(bh) || bh < 6 || bh > 14) continue;
    const anchor = inner[0]?.y ?? edges.sort((p, q) => q.n - p.n)[0]?.y ?? a.top;
    let yg = anchor + Math.floor((a.top + 1 - anchor) / bh) * bh;
    if (yg > a.top + 1) yg -= bh;
    // Count the thin outer rows even when just one full scanline survived.
    if (yg + bh <= a.top) yg += bh;
    // Count the thin outer rows even when just one full scanline survived.
    if (yg + bh <= a.top) yg += bh;
    const rows = Math.ceil((a.end + 1 - yg) / bh);
    if (rows < 1 || rows > 5) continue;
    const ink = [],
      blueInk = [];
    let useful = 0;
    for (let r = 0; r < rows; r++) {
      const reds = [],
        blues = [];
      for (let c = 0; c < cols; c++) {
        const x = xg + bw * c;
        const hist = new Map();
        for (let y = Math.max(0, yg + r * bh); y < Math.min(h, yg + (r + 1) * bh); y++) {
          for (let u = x; u < x + bw; ) {
            const lo = u++,
              v = R(lo, y),
              b = blue(lo, y);
            while (u < x + bw && R(u, y) === v && blue(u, y) === b) u++;
            if (!neutral(lo, y) || bg - v < 0 || bg - v > 163 || u - lo < Math.max(4, bw * 0.48))
              continue;
            const k = 256 * v + b;
            hist.set(k, (hist.get(k) || 0) + (u - lo) ** 2);
          }
        }
        const code = [...hist.keys()].sort(
          (u, v) =>
            hist.get(v) +
            (Math.floor(v / 256) < bg ? bh * bw * bw : 0) -
            hist.get(u) -
            (Math.floor(u / 256) < bg ? bh * bw * bw : 0),
        )[0];
        const val = code === undefined ? null : bg - Math.floor(code / 256);
        if (val > 0) useful++;
        reds.push(val);
        blues.push(code === undefined ? null : Math.max(0, bb - (code % 256)));
      }
      ink.push(reds);
      blueInk.push(blues);
    }
    if (useful < 2 || useful < rows * cols * 0.32) continue;
    if (!bubble) {
      L = Math.max(0, xg - bw);
      right = Math.min(w, edgeR + bw);
      top = Math.max(0, yg - 5);
      bottom = Math.min(h, yg + rows * bh + 5);
    }
    if (opts.rect && (yg >= opts.rect.y + opts.rect.h || yg + rows * bh <= opts.rect.y)) continue;
    const f = opts.fontSize || 14;
    const count = opts.count || Math.max(1, Math.round((bubble ? right - L - 24 : edgeR - xg) / f));
    const start = bubble ? L + 12 : xg + Math.round((edgeR - xg - count * f) / 2);
    const base = bubble ? top + 24 : Math.round(yg + (bh * rows) / 2 + 5);
    hits.push({
      kind: 'light',
      x: L,
      y: top,
      w: right - L,
      h: bottom - top,
      measured: {
        bg,
        bb,
        bubble,
        ink,
        blueInk,
        xg,
        yg,
        cols,
        rows,
        bw,
        bh,
        useful,
        count,
        start,
        base,
        f,
      },
    });
  }
  return hits;
};
