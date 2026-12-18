'use strict';
// Infer an unlisted, short ASCII run at either end of a Chinese message.
// The Latin alphabet is the printable part of the supplied glyph atlas.
// Test widths and pixel contributions before attempting any full-line fit.
const byCost = (a, b) => a.cost - b.cost;
const vertical = [0, -1.5, 0.5, -1, -0.5, 1];
const seeds = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
const init = (y) => [0.395, y, -0.0034, -0.021, 0.46];
const rating = (q) => q.score + q.excess * 1.5;
const fullWidth = ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7'];

module.exports = function edgeRuns(ctx, phases = 4) {
  const {
    dict,
    L,
    R,
    f,
    B,
    start,
    xg,
    gw,
    gh,
    N,
    raw,
    good,
    valid,
    obs,
    rows,
    cols,
    K,
    C,
    basis,
    layout,
    refine,
    solve,
    report,
  } = ctx;
  const target = R - L - 36,
    left = L + 17,
    off = start - left;
  if (f !== 21 || B !== 13.5 || target < 7 * f || rows < 2 || good < obs.length * 0.72) return [];
  const atlas = phases === 8 ? dict.latin21e : dict.latin21;
  const advance = Array.from({ length: 95 }, (_, i) => atlas.readFloatLE(4 * i));
  const widest = Math.max(...advance);
  const q = (x) => Math.round(x * phases);
  const px = (t) => Math.floor(t / phases);
  const countLo = Math.max(4, Math.ceil((target - 4 * widest - 2.01) / f));
  const countHi = Math.floor((target - 4) / f);
  const base = Float64Array.from(obs, (v) => -v - 0.46);
  const results = [];
  // Resolve the sampling offsets with a short, intact Chinese fragment.
  // Exclude both outer columns, where another glyph can overlap the strip.
  function inspect(V, p, m) {
    const first = V[0].lo,
      last = V.at(-1).hi - K,
      a = valid.slice(first, first + K),
      b = valid.slice(last, last + K);
    let ids;
    try {
      valid.fill(0, first, first + K);
      valid.fill(0, last, last + K);
      ids = solve(V, p, m, 30, 0.12);
    } finally {
      valid.set(a, first);
      valid.set(b, last);
    }
    const d = base.slice();
    for (let i = 0; i < V.length; i++) {
      const { Q, len, lo } = V[i];
      for (let k = 0; k < len; k++) d[lo + k] += Q[ids[i] * len + k];
    }
    let loss = 0,
      n = 0;
    for (let k = V[0].lo + K; k < V.at(-1).hi - K; k++)
      if (valid[k]) {
        loss += Math.min(d[k] * d[k], 5);
        n++;
      }
    return n >= 3 * K ? loss / n : Infinity;
  }
  function locate() {
    const levels = [],
      m = Math.min(N, 2300),
      size = Math.min(6, countLo + 1);
    for (const dx of [0, -0.5, 0.5, -1]) {
      const grid = layout(off + dx, gw, size, true);
      for (const dy of vertical) {
        const V = basis(dy, grid, raw, m);
        let best;
        for (const y of seeds) {
          const p = init(y),
            cost = inspect(V, p, m);
          if (!best || best.cost > cost) best = { p, cost, dx, dy };
        }
        levels.push(best);
      }
      levels.sort(byCost);
      if (levels[0].cost < 0.72) break;
    }
    return levels;
  }
  function slot(x, dx, w) {
    return x ? layout(off + dx - x + f, w, 2, true)[1] : layout(off + dx, w, 1, true)[0];
  }
  // Project a whole alphabet once per occupied sub-pixel position.
  function alphabet(dx, dy, p, tables) {
    const cache = new Map();
    return function (t) {
      if (cache.has(t)) return cache.get(t);
      const g = tables ? null : slot(px(t), dx, 24);
      const a = 380 + 24 * gh * 95 * (t % phases);
      const b = tables
        ? tables[px(t)]
        : basis(dy, [g], atlas.subarray(a, a + 24 * gh * 95), 95, 0, 24)[0];
      const { A, len, lo } = b,
        Q = tables ? new Float32Array(95 * len) : b.Q;
      const begin = tables ? (t % phases) * 95 * len : 0;
      for (let k = 0; k < len; k++) {
        const x = p[0] + p[2] * Math.floor((k + lo) / K),
          y = p[1] + p[3] * Math.floor(((k + lo) % K) / C);
        for (let j = k; j < Q.length; j += len) {
          const a = 4 * (j + begin);
          Q[j] = A[a] + x * A[a + 1] + y * A[a + 2] + x * y * A[a + 3];
        }
      }
      const v = { Q, len, lo };
      cache.set(t, v);
      return v;
    };
  }
  // A shared column has an unknown, nonnegative Chinese contribution. Only
  // charge excess ink there. Interior columns are exact once closed.
  const order = Array.from({ length: 94 }, (_, i) => i + 1).sort(
    (a, b) => priority(a) - priority(b),
  );
  function priority(i) {
    return i >= 65 && i <= 90 ? 0 : i >= 16 && i <= 25 ? 1 : i >= 33 && i <= 58 ? 2 : 3;
  }
  function scan(seed) {
    const { dx, dy, p } = seed;
    const at = alphabet(dx, dy, p),
      d = base.slice(),
      matches = [];
    const boundary = (x) => Math.max(0, Math.min(cols, Math.floor((left + x - dx - xg) / B))) * K;

    for (let count = countHi; count >= countLo; count--) {
      const space = target - count * f,
        first = count * f;
      if (space > 4 * widest + 2.01) continue;
      const lo = boundary(first),
        trusted = lo + K;
      const last = obs.length;
      if (last <= lo) continue;
      let budget = 33000;
      function expand(x, s) {
        if (--budget < 0) return;
        const { Q, len, lo: start } = at(q(x));
        if (!len) return;
        for (const code of order) {
          const next = x + advance[code],
            diff = space + 0.5 + first - next;
          if (diff < -0.92 || diff > (3 - s.length) * widest + 2.01) continue;
          const done = diff <= 2.01;
          if (!done && (s.length === 3 || diff < 3.4)) continue;
          const end = done ? obs.length : boundary(px(q(next)));
          const limit = done ? obs.length : Math.min(last, start + len);
          const cut = code * len;
          for (let k = 0; k < len; k++) d[start + k] += Q[cut + k];
          let loss = 0;
          for (let k = lo; k < limit; k++)
            if (valid[k]) {
              const e = d[k];
              if (e > 0 || (k >= trusted && k < end)) loss += e * e;
            }
          const n = Math.max(0, end - trusted);
          if (loss < Math.max(11, 1.75 * n)) {
            const word = s + String.fromCharCode(code + 32);
            if (done) {
              const cost = (loss + 1.8) / (n + 1) + 0.025 * diff * diff;
              matches.push({ word, count, move: q(next - first), cost, front: false, seed });
              if (matches.length > 768) matches.sort(byCost).length = 350;
            } else if (budget > 0) expand(next, word);
          }
          for (let k = 0; k < len; k++) d[start + k] -= Q[cut + k];
        }
      }
      expand(first + 0.5, '');
    }
    return matches.sort(byCost);
  }

  // A leading run can put the entire following Chinese line onto a new
  // raster phase. Search each leading spelling once for all possible widths.
  function leading(dx) {
    const groups = new Map(),
      m = Math.min(2100, N);
    const head = Array.from({ length: Math.ceil(3 * widest) + 3 }, (_, x) => slot(x, dx, 24));
    for (const dy of vertical) {
      const tables = basis(dy, head, atlas.subarray(380), 95 * phases, 0, 24);
      for (const py of [0.045, 0.2, 0.38, 0.55, 0.74, 0.95]) {
        const seed = { dx, dy, p: init(py) },
          at = alphabet(dx, dy, seed.p, tables);
        const d = base.slice();
        let budget = 6000;
        function visit(x, s) {
          if (--budget < 0) return;
          const { Q, len, lo } = at(q(x));
          if (!len) return;
          for (const code of order) {
            const next = x + advance[code];
            const count = Math.round((target + 0.5 - next) / f),
              diff = target + 0.5 - next - count * f;
            const done = count >= countLo && count <= countHi && diff >= -0.92 && diff <= 2.01;
            if (!done && s.length === 3) continue;
            const end = Math.max(0, Math.floor((left + px(q(next)) - dx - xg) / B)) * K;
            let loss = 0;
            const offset = code * len;
            for (let k = 0; k < len; k++) d[lo + k] += Q[offset + k];
            for (let k = 0; k < lo + len; k++)
              if (valid[k]) {
                const e = d[k];
                if (e > 0 || k < end) loss += e * e;
              }
            if (loss < Math.max(7, end * 1.35)) {
              const word = s + String.fromCharCode(code + 32);
              if (done && end >= K) {
                const cost =
                  (loss + 1.05) / (end + 1) +
                  0.03 * diff * diff +
                  0.21 * (word.match(/[^A-Za-z0-9]/g) || []).length;
                const move = q(next);
                const key = [move, dy, py, count].join('/');
                let g = groups.get(key);
                if (!g) groups.set(key, (g = []));
                g.push({ front: true, count, move, seed, word, cost });
                if (g.length >= 90) g.sort(byCost).length = 55;
              }
              if (s.length < 3 && budget > 0) visit(next, word);
            }
            for (let k = 0; k < len; k++) d[lo + k] -= Q[offset + k];
          }
        }
        visit(0.5, '');
      }
    }
    const best = Array.from(groups.values(), (g) => g.sort(byCost)).sort(
      (a, b) => a[0].cost - b[0].cost,
    );
    const ranked = [];
    for (const group of best.slice(0, 42)) {
      const { seed, count, move, cost } = group[0];
      const grid = layout(off + dx - px(move) + f, gw, Math.min(8, count) + 1, true).slice(1);
      const cjk = dict[fullWidth[((move % phases) * 8) / phases]];
      const V = basis(seed.dy, grid, cjk, m);
      const error = inspect(V, seed.p, m);
      if (error < 1.3) ranked.push({ group, cost: error + 0.46 * cost });
      if (error < 0.3 && cost < 0.42) break;
    }
    for (const t of ranked.sort(byCost).slice(0, 3)) {
      fit(t.group);
      if (results.length) break;
    }
  }

  // Pack the surviving spellings as one variable slot. The Chinese lattice
  // is solved once for each geometry, independently of the vocabulary size.
  function fit(group) {
    const { front, seed, count, move } = group[0];
    const { dx, dy, p } = seed;
    const width = target - f * count + 3;
    const pixels = new Uint8Array(width * gh * group.length);
    for (let i = 0; i < group.length; i++) {
      let x = 0.5;
      for (const ch of group[i].word) {
        const code = ch.charCodeAt(0) - 32,
          u = q(x),
          pos = px(u);
        const at = 380 + (code + 95 * (u % phases)) * 24 * gh;
        for (let j = 0; j < gh; j++)
          for (let k = 0; k < 24 && pos + k < width; k++) {
            const a = (i * gh + j) * width + pos + k;
            pixels[a] = Math.min(8, pixels[a] + atlas[at + 24 * j + k]);
          }
        x += advance[code];
      }
    }
    const grid = front
      ? layout(off + dx - px(move) + f, gw, count + 1, true).slice(1)
      : layout(off + dx, gw, count, true);
    const edge = slot(front ? 0 : count * f, dx, width);
    if (!edge.len || grid.some((g) => !g.len)) return;
    const cjk = front ? dict[fullWidth[((move % phases) * 8) / phases]] : raw;
    const V = basis(dy, grid, cjk, N);
    const run = basis(dy, [edge], pixels, group.length, group.length, width)[0];
    if (front) V.unshift(run);
    else V.push(run);
    let u = refine(V, solve(V, p, N, 70, 0.08), p);
    if (u.error > 0.78 || u.maxError > 11) return;
    for (let i = 0; i < 2; i++) {
      const v = refine(V, solve(V, u.p, N, 120, 0.07), u.p);
      if (rating(v) >= rating(u)) break;
      u = v;
    }
    if (u.error > 0.315 || u.maxError > 0.91) return;
    const pos = front ? 0 : count,
      id = u.path[pos];
    const word = group[id].word;
    run.A = run.A.slice(id * run.len * 4, (id + 1) * run.len * 4);
    run.Q = new Float32Array(run.len);
    run.digit = 0;
    run.word = word;
    u.path[pos] = 0;
    const tokens = u.path.map((j, i) => V[i].word || dict.chars[j]);
    const item = {
      ...u,
      dx,
      dy,
      tokens,
      phases,
      mixed: true,
      freeRun: true,
      latinWidth: target - f * count,
      cost: rating(u),
    };
    if (!results.length || item.cost < results[0].cost) {
      if (results.length) delete results[0].V;
      item.V = V;
    }
    results.push(item);
    results.sort(byCost);
  }
  report(0.08, '核对英文与中文相接的边缘色块');
  // If a preliminary monospaced fit breaks within its calibration strip,
  // the first glyphs themselves may be the variable-width run.
  const earlyBreak = ctx.longFit && ctx.longFit.breakAt <= 6 && countLo > 6;
  if (earlyBreak || ctx.longFit === null) {
    leading(0);
    if (!results.length) leading(-0.5);
    if (results.length || earlyBreak) return results;
  }
  const local = ctx.longFit ? [ctx.longFit] : locate();
  for (const seed of local.slice(0, 2)) {
    if (!ctx.longFit && seed.cost > (ctx.longFit === null ? 0.52 : 1.32)) continue;
    const choices = scan(seed);
    const counts = new Set(choices.map((t) => t.count));
    for (const count of counts) {
      fit(choices.filter((t) => t.count === count).slice(0, 280));
      if (results.length) return results;
    }
  }
  if (ctx.longFit === undefined && (!local.length || local[0].cost > 0.45)) {
    leading(0);
    if (!results.length) leading(-0.5);
  }
  return results;
};
