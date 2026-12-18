'use strict';
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
// Give the layout filter room to discard thumbnails and quoted text before
// counting the first 25 visible messages.
const detectionBudget = 3 * 25;
function classicRegions(raw, w, h, options) {
  const bounds = (l, t, r, b) => {
    l = clamp(Math.round(l), 0, w - 1);
    t = clamp(Math.round(t), 0, h - 1);
    return {
      x: l,
      y: t,
      w: clamp(Math.round(r) - l, 1, w - l),
      h: clamp(Math.round(b) - t, 1, h - t),
    };
  };
  const whole = () => ({ x: 0, y: 0, w, h });
  function classify(r) {
    let dark = 0,
      green = 0,
      red = 0,
      white = 0,
      bright = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((r.w * r.h) / 250000)));
    for (let y = r.y; y < r.y + r.h; y += step)
      for (let x = r.x, i = (y * w + x) * 4; x < r.x + r.w; x += step, i += 4 * step) {
        const R = raw[i],
          G = raw[i + 1],
          B = raw[i + 2];
        if (G - R > 14 && Math.abs(R - B) < 13 && Math.abs(R - 0.61 * G - 9.7) < 14) green++;
        if (R > 120 && R - G > 22 && R - B > 20 && Math.abs(G - B) < 28) red++;
        if (Math.abs(R - G) < 6 && Math.abs(R - B) < 9) {
          if (R < 185) dark++;
          if (R > 222) white++;
          if (R >= 64 && R <= 193) bright++;
        }
      }
    return green > Math.max(14, red * 1.8, bright * 0.3) && green > dark * 0.015
      ? 'green'
      : red >= 10 && white > 0 && red > green * 0.18
        ? 'red'
        : dark > 10
          ? 'dark'
          : 'unknown';
  }
  function detect() {
    // Search for runs of uniform tiles. Group adjoining rows into single message regions.
    let found = [];
    function refine(a, kind) {
      const mid = Math.floor((a.y + a.bottom - 1) * 0.5);
      const inArea = (x, y) => {
        let i = 4 * (y * w + x),
          r = raw[i],
          g = raw[i + 1],
          b = raw[i + 2];
        return kind === 'dark'
          ? r > 33 && r < 230 && Math.abs(r - g) < 7 && Math.abs(r - b) < 10
          : g > r + 6 && Math.abs(b - r) < 15;
      };
      let tops = [],
        bottoms = [];
      for (let x = a.l + 3; x < a.right - 3; x += Math.max(1, Math.floor((a.right - a.l) / 50))) {
        if (!inArea(x, mid)) continue;
        let u = mid,
          v = mid;
        while (u > 0 && mid - u < 62 && inArea(x, u - 1)) u--;
        while (v + 1 < h && v - mid < 62 && inArea(x, v + 1)) v++;
        tops.push(u);
        bottoms.push(v + 1);
      }
      let top = tops.sort((a, b) => a - b)[tops.length >> 1],
        last = bottoms.sort((a, b) => a - b)[bottoms.length >> 1];
      const tall = last - top,
        pad = kind === 'dark' ? 18 : 28;
      return tall >= 29 && tall <= 104
        ? bounds(a.l - pad, top - 3, a.right + pad, last + 3)
        : bounds(a.l - pad, a.y - pad, a.right + pad, a.bottom + pad);
    }

    for (const kind of ['dark', 'green']) {
      let a = null;
      const finish = () => {
        if (
          a &&
          a.bottom - a.y >= 5 &&
          a.right - a.l > 16 &&
          a.best >= 2 &&
          a.right - a.l <= a.best * 48
        ) {
          const r = refine(a, kind);
          if (r.h < 160 && r.w >= 32) found.push({ ...r, kind });
        }
        a = null;
      };
      for (let y = 0; y < h; y++) {
        let l = w,
          r = 0,
          num = 0,
          signal = 0;
        for (let x = 0; x < w; ) {
          let i = 4 * (y * w + x),
            R = raw[i],
            G = raw[i + 1],
            B = raw[i + 2],
            x0 = x++;
          if (
            kind === 'dark'
              ? R < 52 || R > 205 || Math.abs(R - G) > 3 || Math.abs(B - R) > 5
              : G < 45 || G > 239 || Math.abs(R - B) > 7 || Math.abs(R - 0.61 * G - 9.7) > 7
          )
            continue;
          while (
            x < w &&
            R === raw[4 * (y * w + x)] &&
            G === raw[4 * (y * w + x) + 1] &&
            B === raw[4 * (y * w + x) + 2]
          )
            x++;
          const len = x - x0;
          if (len >= 6 && len <= 52) {
            let s = 4 * (y * w + Math.floor((x0 + x) / 2));
            let span = 1;
            for (let v of [-1, 1])
              for (let q = 1; q <= 4; q++) {
                let z = s + v * 4 * q * w;
                if (
                  raw[z] !== R ||
                  raw[z + 1] !== G ||
                  raw[z + 2] !== B ||
                  raw[z - 8] !== R ||
                  raw[z + 8] !== R
                )
                  break;
                span++;
              }
            if (span < 5) continue;
            num++;
            l = Math.min(x0, l);
            r = Math.max(r, x);
            signal += kind === 'dark' ? R - 47 : 242 - G;
          }
        }
        if (num >= 2 && r - l > 19 && signal > 12) {
          if (a && (y > a.bottom + 4 || r < a.l || l > a.right)) finish();
          if (!a) a = { l, right: r, y, bottom: y + 1, best: num };
          a.l = Math.min(l, a.l);
          a.right = Math.max(a.right, r);
          a.bottom = y + 1;
          a.best = Math.max(a.best, num);
        } else if (a && y > a.bottom + 4) finish();
      }
      finish();
    }
    let l = w,
      t = h,
      r = 0,
      b = 0,
      n = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const R = raw[i],
          G = raw[i + 1],
          B = raw[i + 2];
        if (
          R > 130 &&
          R - G > 24 &&
          R - B > 20 &&
          Math.abs(G - B) < 24 &&
          x + 3 < w &&
          raw[i + 12] === R &&
          raw[i + 13] === G
        ) {
          l = Math.min(l, x);
          t = Math.min(t, y);
          r = Math.max(r, x + 4);
          b = Math.max(b, y + 1);
          n++;
        }
      }
    if (n > 20 && b - t >= 6 && r - l >= 7 && b - t < 155) {
      const re = bounds(l - 10, t - 9, r + 10, b + 9);
      if (classify(re) === 'red') found.push({ ...re, kind: 'red' });
    }
    found = found
      .sort((a, b) => a.y - b.y)
      .filter((q) => classify(q) === q.kind)
      .slice(0, detectionBudget);
    return found;
  }

  let rect = options.rect;
  if (rect) {
    if (rect.x + rect.w > w || rect.y + rect.h > h) throw new Error('选区超出截图范围');
  }
  const lights = ['auto', 'light'].includes(options.mode)
    ? require('./light.cjs')(raw, w, h, options)
    : [];
  if (rect) {
    if (lights.length) return lights;
    return [{ ...rect, kind: options.mode === 'auto' ? classify(rect) : options.mode }];
  }
  const hits = detect().filter((r) => options.mode === 'auto' || r.kind === options.mode);
  if (lights.length) {
    const rest = hits.filter(
      (a) =>
        !lights.some((b) => {
          const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          return x > 0 && y > 0 && x * y > 0.25 * Math.min(a.w * a.h, b.w * b.h);
        }),
    );
    return [...lights, ...rest].sort((a, b) => a.y - b.y || a.x - b.x).slice(0, detectionBudget);
  }
  return hits.length
    ? hits
    : [{ ...whole(), kind: options.mode === 'auto' ? classify(whole()) : options.mode }];
}

// Resampling can leave several narrow detections on one outline. Use the
// outline in original coordinates to reconcile them before starting OCR.
function projectBubbles(raw, w, h, initial, measured, options) {
  if (options.fontSize || options.block || options.blockY) return [];
  const projected = [];
  const resize = require('./resize.cjs');
  for (const r of [...measured.slice(0, detectionBudget), ...initial]) {
    if (r.kind === 'red' || projected.some((p) => overlap(p, r))) continue;
    const z = resize(raw, w, h, r, options)[0];
    if (!z) continue;
    const { sx, sy, origin } = z;
    const x = clamp(Math.round(origin[0] + z.margin * sx), 0, w - 1);
    const y = clamp(Math.round(origin[1] + z.margin * sy), 0, h - 1);
    const p = {
      x,
      y,
      w: Math.min(w - x, Math.round((z.w - 2 * z.margin) * sx)),
      h: Math.min(h - y, Math.round((z.h - 2 * z.margin) * sy)),
      kind: z.rect.kind,
      normalized: z,
    };
    if (projected.some((prev) => overlap(prev, p))) continue;
    const alt = measured.find((m) => m.kind === p.kind && overlap(p, m));
    if (alt) p.adaptiveBox = alt;
    projected.push(p);
  }
  return projected;
}
function overlap(a, b) {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return iw > 0 && ih > 0 && iw * ih > 0.3 * Math.min(a.w * a.h, b.w * b.h);
}

// Keep the framing needed by the calibrated samplers. A measured bubble may
// cover several fragments from the old detector. Resolve each overlap once.
module.exports = function locate(raw, w, h, options) {
  const initial = classicRegions(raw, w, h, options);
  if (options.mode === 'red' || options.classicOnly) return initial;
  const measure = require('./measure.cjs');
  // A long message, nickname and avatar may vote for the page colour
  // instead of the bubble. Re-measure each enclosed band independently
  // before the overlap filter can merge neighbouring messages.
  const measured = measure(raw, w, h, options).flatMap((box) => {
    if (options.rect || !box.gridFit.bubble) return [box];
    const bands = initial.filter(
      (r) =>
        r.kind === box.kind &&
        overlap(r, box) &&
        box.h > 1.6 * r.h &&
        r.w >= 0.38 * box.w &&
        r.h >= 24,
    );
    if (!bands.length) return [box];
    const local = [];
    for (const r of bands) {
      const tight = measure(raw, w, h, { ...options, mode: r.kind, rect: r });
      for (const b of tight) {
        if (
          b.gridFit.bubble &&
          b.h < box.h * 0.82 &&
          overlap(b, r) &&
          !local.some((p) => overlap(p, b))
        )
          local.push(b);
      }
    }
    return local.length ? local : [box];
  });
  const scaled = projectBubbles(raw, w, h, initial, measured, options);
  const keep = (r) => !scaled.some((p) => overlap(p, r));
  if (!measured.length && !scaled.length) return initial;
  const remaining = new Set(
    initial.filter(
      (r) =>
        keep(r) &&
        r.kind !== 'unknown' &&
        (options.rect || r.w !== w || r.h !== h || r.kind === 'red'),
    ),
  );
  const result = scaled;
  for (const box of measured.filter(keep).slice(0, detectionBudget)) {
    let existing;
    for (const r of remaining) {
      if (!overlap(r, box)) continue;
      if (r.kind === 'red') {
        existing = r;
        break;
      }
      remaining.delete(r);
      if (r.kind === box.kind && (!existing || r.w * r.h > existing.w * existing.h)) existing = r;
    }
    if (existing?.kind !== 'red') result.push(existing ? { ...existing, adaptiveBox: box } : box);
  }
  return [...result, ...remaining].sort((a, b) => a.y - b.y || a.x - b.x).slice(0, detectionBudget);
};
