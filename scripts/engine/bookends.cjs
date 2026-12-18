'use strict';
// Independent numeral prefix and ASCII suffix around a full-width Chinese run.
// Rank by measured cell contributions, without a term list.
module.exports = function bookends(ctx, phases = 4) {
  const {
    dict,
    f,
    B,
    L,
    R,
    start,
    xg,
    gw,
    gh,
    K,
    C,
    N,
    valid,
    obs,
    basis,
    layout,
    refine,
    solve,
    report,
    cols,
    rows,
    good,
  } = ctx;
  const target = R - L - 36,
    origin = L + 17,
    off = start - origin;
  if (f !== 21 || B !== 13.5 || target < 56 || target > 650 || rows < 2 || good < cols * K * 0.6)
    return [];
  const a = phases === 8 ? dict.latin21e : dict.latin21;
  const quantize = (x) => Math.round(x * phases);
  const pixel = (q) => Math.floor(q / phases);
  const digit = a.readFloatLE(16 * 4);
  const letters = Array.from({ length: 52 }, (_, i) => (i < 26 ? i + 65 : i + 71));
  const digits = Array.from({ length: 10 }, (_, i) => i + 48);
  const width = Array.from({ length: 127 }, (_, i) => (i < 32 ? 0 : a.readFloatLE((i - 32) * 4)));
  const rank = (a, b) => a.cost - b.cost;
  const rating = (v) => v.score + 1.5 * v.excess;
  // Position the glyph in a middle slot so x=0 is retained, except at
  // the clipped left edge of the bubble.
  function slot(x, dx, w) {
    return x ? layout(off + dx - x + f, w, 2, true)[1] : layout(off + dx, w, 1, true)[0];
  }
  // Precompute the four interpolation terms of a glyph or a fixed run.
  function glyphBasis(x, dx, dy, set) {
    const pos = quantize(x),
      w = 24;
    const grid = slot(pixel(pos), dx, w);
    const pixels = new Uint8Array(gh * w * set.length);
    for (let j = 0; j < set.length; j++) {
      const i = 380 + w * gh * (set[j] - 32 + 95 * (pos % phases));
      pixels.set(a.subarray(i, i + w * gh), j * w * gh);
    }
    return basis(dy, [grid], pixels, set.length, false, w)[0];
  }
  function projectAt(g, p, n) {
    const { A, lo, len } = g;
    const vals = new Float32Array(n * len);
    for (let j = 0; j < len; j++) {
      const x = p[0] + p[2] * Math.floor((lo + j) / K),
        y = p[1] + p[3] * Math.floor(((lo + j) % K) / C);
      for (let k = j; k < vals.length; k += len) {
        const t = k * 4;
        vals[k] = A[t] + x * A[t + 1] + y * A[t + 2] + x * y * A[t + 3];
      }
    }
    return { vals, len, lo };
  }
  function fixed(word, x, dx, dy) {
    const begin = pixel(quantize(x));
    const pieces = [];
    for (const ch of word) {
      const u = ch.charCodeAt(0),
        pos = quantize(x);
      pieces.push([pixel(pos) - begin, 380 + 24 * gh * (u - 32 + 95 * (pos % phases))]);
      x += width[u];
    }
    const w = Math.ceil(x) - begin + 1,
      pix = new Uint8Array(w * gh);
    for (const [left, at] of pieces) {
      for (let y = 0; y < gh; y++)
        for (let i = 0; i < 24 && i + left < w; i++) {
          const k = y * w + i + left;
          pix[k] = Math.min(8, pix[k] + a[at + 24 * y + i]);
        }
    }
    const piece = basis(dy, [slot(begin, dx, w)], pix, 1, false, w)[0];
    piece.word = word;
    return piece;
  }
  const seed = (y) => [0.395, y, -0.0035, -0.021, 0.46];
  const heads = [];
  report(0.07, '测量行首数字与行尾字母');
  // A new glyph can add ink only to unclosed cells. For those cells
  // charge excess ink but allow a shortfall until the next glyph arrives.
  function penalty(t, begin, end, until, skip = 0) {
    let cost = 0;
    for (let k = begin; k < until; k++)
      if (valid[k]) {
        const e = t[k];
        if (e > 0 || (k >= skip && k < end)) cost += e * e;
      }
    return cost;
  }
  const expected = Float64Array.from(obs, (v) => -v - 0.46);
  const digitLimit = Math.min(5, Math.floor((target - f - 9) / digit));
  const groupEnd = (pos, dx) =>
    Math.max(0, Math.min(cols, Math.floor((origin + pos - dx - xg) / B))) * K;
  for (const dx of [0, -0.5, 0.5, -1])
    for (const dy of [0, -1.5, 0.5, -1, -0.5, 1]) {
      let trial = [0.01, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.99].map((y) => ({
        s: '',
        p: seed(y),
        t: expected,
      }));
      for (let i = 0; i < digitLimit && trial.length; i++) {
        const g = glyphBasis(0.5 + i * digit, dx, dy, digits);
        if (!g.len) break;
        const projected = new Map(),
          pool = [];
        const pos = 0.5 + (i + 1) * digit;
        const end = groupEnd(pixel(quantize(pos)), dx);
        let support = 0;
        for (let k = 0; k < end; k++) support += valid[k];
        for (const h of trial) {
          if (!projected.has(h.p)) projected.set(h.p, projectAt(g, h.p, 10));
          const { lo, len, vals } = projected.get(h.p);
          for (let j = 0; j < 10; j++) {
            const t = h.t.slice();
            for (let k = 0; k < len; k++) t[lo + k] += vals[j * len + k];
            const sse = penalty(t, 0, end, lo + len);
            if (sse > Math.max(35, support * 4.5)) continue;
            const obj = { s: h.s + j, p: h.p, t, dx, dy, pos, cost: (sse + 2) / (support + 1) };
            pool.push(obj);
            if (i >= 1 && support >= K && obj.cost < 2.3) heads.push(obj);
          }
        }
        trial = pool.sort(rank).slice(0, 35);
      }
    }
  const candidates = [],
    seen = new Set();
  // Stop even when a low-contrast area permits many overlapping spellings.
  let budget = 110000;
  const byPhase = new Map();
  for (const h of heads.sort(rank)) {
    const id = [h.s, h.dx, h.dy].join(',');
    if (seen.has(id)) continue;
    seen.add(id);
    if (seen.size > 10 || budget <= 0) break;
    const { dx, dy, pos, p } = h;
    const glyphs = new Map();
    const at = (x) => {
      const key = quantize(x);
      if (!glyphs.has(key))
        glyphs.set(key, projectAt(glyphBasis(x, dx, dy, letters), p, letters.length));
      return glyphs.get(key);
    };
    for (let count = 1; count * f + pos + 9 < target + 2; count++) {
      const x0 = pos + count * f;
      if (target - x0 > 88) continue;
      const begin = groupEnd(pixel(quantize(x0)), dx),
        first = begin + K;
      let support = 0;
      for (let k = first; k < obs.length; k++) if (valid[k]) support++;
      if (support < K || budget <= 0) continue;
      let branchLimit = 20000;
      const work = expected.slice();
      function scan(x, s) {
        if (--budget < 0 || --branchLimit < 0) return;
        const { lo, len, vals } = at(x);
        if (!len) return;
        for (let j = 0; j < letters.length; j++) {
          const y = x + width[letters[j]],
            diff = target + 0.5 - y;
          // The UI rounds up to a 1.5 px step and then to a device pixel.
          if (diff < -0.9 || diff > 22 * (3 - s.length) + 2.01) continue;
          const ok = s.length >= 1 && diff <= 2.01;
          if (!ok && (s.length === 3 || diff < 4)) continue;
          for (let k = 0; k < len; k++) work[lo + k] += vals[j * len + k];
          const end = ok ? work.length : groupEnd(pixel(quantize(y)), dx);
          const loss = penalty(work, begin, end, ok ? work.length : lo + len, first);
          if (loss < Math.max(22, support * 3.2)) {
            const word = s + String.fromCharCode(letters[j]);
            if (ok) {
              const cost = h.cost + (loss + 1) / (support + 1) + 0.04 * diff * diff;
              candidates.push({ h, count, word, x0, cost });
              if (candidates.length > 256) candidates.sort(rank).length = 96;
            } else scan(y, word);
          }
          for (let k = 0; k < len; k++) work[lo + k] -= vals[j * len + k];
        }
      }
      scan(x0, '');
    }
  }
  const finalists = [];
  const names =
    phases === 8
      ? ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7']
      : ['tail21a', 'tail21b', 'raw', 'rawQ'];
  const used = new Set();
  for (const t of candidates.sort(rank)) {
    const { h, count, word, x0 } = t,
      { dx, dy, pos, s } = h;
    const id = [s, count, word, dx, dy].join('/');
    if (used.has(id)) continue;
    if (used.size >= 12) break;
    used.add(id);
    const move = quantize(pos);
    const key = [s.length, count, dx, dy].join('/');
    let middle = byPhase.get(key);
    if (!middle) {
      const grid = layout(off + dx - pixel(move) + f, gw, count + 1, true).slice(1);
      if (grid.some((g) => !g.len)) continue;
      middle = basis(dy, grid, dict[names[move % phases]], N);
      if (byPhase.size >= 2) byPhase.clear();
      byPhase.set(key, middle);
    }
    const V = [fixed(s, 0.5, dx, dy), ...middle, fixed(word, x0, dx, dy)];
    if (V.some((v) => !v.len)) continue;
    let u = refine(V, solve(V, h.p, N, 75, 0.08), h.p);
    for (let i = 0; i < 2; i++) {
      const v = refine(V, solve(V, u.p, N, 120, 0.07), u.p);
      if (rating(v) >= rating(u)) break;
      u = v;
    }
    // Free spelling is highly flexible. Reject even a single poorly
    // explained color-cell component in the complete line.
    if (u.error > 0.31 || u.maxError > 0.89) continue;
    const tokens = u.path.map((a, i) => V[i].word || dict.chars[a]);
    const item = {
      ...u,
      dx,
      dy,
      tokens,
      cost: rating(u),
      mixed: true,
      multiRun: true,
      phases,
      latinWidth: target - f * count,
    };
    if (!finalists.length || item.cost < finalists[0].cost) {
      if (finalists.length) delete finalists[0].V;
      item.V = V;
    }
    finalists.push(item);
    finalists.sort(rank);
    if (item.error < 0.28 && item.maxError < 0.75) break;
  }
  return finalists;
};
