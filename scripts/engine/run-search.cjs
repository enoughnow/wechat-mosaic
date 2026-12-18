'use strict';
// A variable-width beam for lines with several distinct Latin runs. Positions
// retain the accumulated DirectWrite advance. Work in measured cell columns,
// charging an observation only when no later glyph can touch that column.
const faces = ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7'];
const ascii = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ -_./';
const rank = (x, y) => x.rank - y.rank;
function search(ctx, phases, seed, limit = 80) {
  const { dict, N, K, cols, rows, B, f, gw, gh, xg, L, R, valid, obs, basis, layout, start } = ctx;
  const { dx, dy, p } = seed;
  const target = R - L - 36,
    origin = L + 17,
    offset = start - origin + dx,
    grid = xg + dx - origin;
  const m = N,
    atlas = phases === 4 ? dict.latin21 : dict.latin21e;
  const prior = Float32Array.from(
    { length: m },
    (_, i) => Math.log(1300000 / ((dict.freq[i] || 0) + 150)) * 0.038,
  );
  const wid = Array.from(ascii, (c) => atlas.readFloatLE(4 * (c.charCodeAt(0) - 32)));
  const ink = Float32Array.from(obs, (v, j) => (valid[j] ? v + p[4] : 0));
  const Q = (x) => Math.round(phases * x),
    end = (x) => Math.floor(Q(x) / phases);
  const close = (x) => Math.min(cols, Math.max(0, Math.floor((end(x) - grid - 0.001) / B))) * K;
  const bank = new Map(),
    cache = new Map();
  function slot(x, w) {
    return x ? layout(offset - x + f, w, 2, true)[1] : layout(offset, w, 1, true)[0];
  }
  function pixels(phase, latin) {
    const key = phase * 2 + (latin ? 1 : 0);
    if (!bank.has(key)) {
      const len = latin ? 24 : gw;
      let values = dict[faces[(phase * 8) / phases]];
      if (latin) {
        values = Buffer.alloc(ascii.length * 24 * gh);
        for (let i = 0; i < ascii.length; i++) {
          const k = 380 + 24 * gh * (ascii.charCodeAt(i) - 32 + phase * 95);
          values.set(atlas.subarray(k, k + 24 * gh), i * 24 * gh);
        }
      }
      const grids = Array.from({ length: 28 }, (_, i) => slot(i, len));
      bank.set(key, basis(dy, grids, values, latin ? ascii.length : m, 0, len));
    }
    return bank.get(key);
  }
  function glyphs(q, latin) {
    const key = q * 2 + (latin ? 1 : 0);
    if (cache.has(key)) return cache.get(key);
    const x = Math.floor(q / phases),
      phase = q % phases;
    const small = x ? 1 + ((x - 1) % 27) : 0;
    const { lo, len, A } = pixels(phase, latin)[small];
    const a = lo + 2 * K * ((x - small) / 27),
      n = Math.min(len, ink.length - a);
    if (n < 1) return null;
    const count = latin ? ascii.length : m,
      vals = new Float32Array(count * n);
    for (let j = 0; j < n; j++) {
      const t = a + j,
        h = p[0] + Math.floor(t / K) * p[2],
        v = p[1] + Math.floor((t % K) / 2) * p[3];
      if (!valid[t]) continue;
      for (let k = 0, i = j, b = 4 * j; k < count; k++, i += n, b += 4 * len)
        vals[i] = A[b] + h * A[b + 1] + v * A[b + 2] + h * v * A[b + 3];
    }
    const piece = { a, n, vals, count };
    if (cache.size > 350) cache.clear();
    cache.set(key, piece);
    return piece;
  }
  let beam = [{ x: 0.5, cost: 0, lo: 0, history: [], text: '', runs: 0, tail: 0, rank: 0 }],
    finals = [];
  const maxError = seed.maxError || 1.5;
  const depthMax = Math.ceil(target / Math.min(...wid));
  for (let depth = 0; depth < depthMax && beam.length; depth++) {
    const next = [];
    for (const s of beam) {
      const q = Q(s.x);
      const remaining = target + 0.5 - s.x;
      for (const latin of [false, true]) {
        if (!latin && remaining < f - 1.5) continue;
        if (latin && (s.tail >= 16 || (s.tail === 0 && s.runs >= 8))) continue;
        const g = glyphs(q, latin);
        if (!g || s.lo !== g.a) continue;
        const { a, n, vals, count } = g;
        const dt = new Float32Array(n);
        for (let j = 0; j < n; j++) dt[j] = (s.history[j] || 0) - ink[a + j];
        const norm = 0.126 * K;
        let x = s.x + f,
          done = target + 0.5 - x >= -1.01 && target + 0.5 - x <= 2.01;
        let stop = done ? ink.length : close(x);
        trial: for (let k = 0; k < count; k++) {
          if (latin) {
            x = s.x + wid[k];
            if (x > target + 1.6) continue;
            done = target + 0.5 - x >= -1.01 && target + 0.5 - x <= 2.01;
            if (ascii[k] === ' ' && (!depth || done || s.text.endsWith(' '))) continue;
            stop = done ? ink.length : close(x);
          }
          const closed = stop - a;
          if (closed < 0 || closed > n) continue;
          const b = k * n;
          let loss = 0,
            bound = 0;
          for (let j = 0; j < closed; j++) {
            const d = dt[j] + vals[b + j];
            if (d > maxError || d < -maxError) continue trial;
            loss += d * d;
          }
          for (let j = closed; j < n; j++) {
            const d = dt[j] + vals[b + j];
            if (d > maxError) continue trial;
            if (d > 0) bound += d * d;
            else if (j < closed + K) {
              const span = grid + B * (stop / K + 1) - end(x);
              const z = d + Math.min(178, (Math.max(0, span + 1.5) * 178) / B);
              if (z < -maxError) continue trial;
              if (z < 0) bound += z * z;
            }
          }
          const pen = latin ? (k >= 36 && k < 62 ? 0.33 : 0.15) + (s.tail ? 0 : 0.45) : prior[k];
          const cost = s.cost + loss + pen - (closed / K) * norm;
          const history = vals.slice(b + closed, b + n);
          for (let j = 0; j < history.length; j++) history[j] += s.history[j + closed] || 0;
          const item = {
            x,
            lo: stop,
            history,
            text: s.text + (latin ? ascii[k] : dict.chars[k]),
            runs: s.runs + (latin && !s.tail ? 1 : 0),
            tail: latin ? s.tail + 1 : 0,
            cost,
            rank: cost + bound,
          };
          if (done) {
            finals.push(item);
            if (finals.length > 1024) finals.sort(rank).length = 64;
          } else if (target + 0.5 - x >= 3.5) {
            next.push(item);
            if (next.length > 8192) next.sort(rank).length = 2048;
          }
        }
      }
    }
    next.sort(rank);
    const seen = new Set();
    beam = [];
    for (const s of next) {
      const key =
        Math.round(s.x * 64) + '/' + Array.from(s.history, (v) => Math.round(3 * v)).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      beam.push(s);
      if (beam.length >= limit) break;
    }
  }
  return finals.sort(rank).slice(0, 16);
}
module.exports = search;
