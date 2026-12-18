'use strict';
// A pair can sit entirely across two CJK boundaries, leaving no complete
// column to identify it. Group identical terminal positions and give each
// group its own variable-width slot in the full-line dynamic program.
const mixed = require('./mixed-dark.cjs');
const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const digits = '0123456789';
const profiles = ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7'];
const rank = (a, b) => a.cost - b.cost;
module.exports = function shortRun(ctx, phases) {
  const { dict, L, R, start, layout, basis, solve, refine, gw, gh, f, B, N } = ctx;
  const width = R - L - 36;
  const atlas = phases === 4 ? dict.latin21 : dict.latin21e;
  const fit = ctx.longFit,
    dx = fit?.dx || 0;
  const offset = start - L - 17 + dx;
  const count = Math.round((width - 25) / f);
  if (count < 1 || (ctx.longLine && !fit)) return [];
  const groups = new Map();
  function add(word) {
    const t = mixed.shape(atlas, word, width, f, B, gh);
    if (!t || t.count !== count || t.mismatch > 1) return;
    const key = t.move * 8 + (t.phase * 8) / phases;
    if (!groups.has(key))
      groups.set(key, { move: t.move, name: profiles[key % 8], width: t.width, items: [] });
    groups.get(key).items.push(t);
  }
  for (const a of digits) for (const b of digits) add(a + b);
  for (const a of alphabet)
    for (const b of digits) {
      add(a + b);
      add(b + a);
    }
  for (const a of alphabet) for (const b of alphabet) add(a + b);
  if (!groups.size) return [];
  for (const group of groups.values()) {
    group.pixels = Buffer.concat(group.items.map((t) => t.pixels));
  }
  const results = [];
  const rate = (q) => q.score + q.excess * 1.5;
  // Keep adjacent CJK bases shared between every candidate at a given phase.
  const startGrid = layout(offset, gw, count + 1);
  function evaluate(dy, m, group, pos = -1, p = null, before = null) {
    const many = pos < 0;
    const afterGrid = layout(offset - group.move + f, gw, count + 1, true).slice(1);
    const span = layout(offset, group.width, count + 1, true);
    const raw = basis(
      dy,
      many ? span : [span[pos]],
      group.pixels,
      group.items.length,
      group.items.length,
      group.width,
    );
    const left = before || basis(dy, startGrid.slice(0, pos), dict.raw, m);
    const right = basis(dy, afterGrid.slice(many ? 0 : pos), dict[group.name], m);
    const trials = [];
    for (let i = many ? 0 : pos; i <= (many ? count : pos); i++) {
      const V = left.slice(0, i).concat(raw[many ? i : 0], right.slice(many ? i : 0));
      if (V.some((x) => !x.len)) continue;
      let top;
      for (const y of fit
        ? [fit.p[1]]
        : many
          ? [0.09, 0.4, 0.69, 0.93]
          : [p[1], p[1] - 0.12, p[1] + 0.12]) {
        const seed = fit?.p || [0.395, y, -0.0034, -0.021, 0.46];
        const path = solve(V, seed, m, many ? 18 : 72, 0.1);
        const r = refine(V, path, seed);
        if (!top || rate(r) < rate(top)) top = r;
      }
      if (!top) continue;
      if (many) {
        trials.push({ pos: i, dy, p: top.p, cost: rate(top), group });
        continue;
      }
      for (let j = 0; j < 2; j++) {
        const r = refine(V, solve(V, top.p, N, 108, 0.065), top.p);
        if (rate(r) >= rate(top)) break;
        top = r;
      }
      if (top.error > 0.34 || top.maxError > 1.06) continue;
      const a = top.path[i],
        t = group.items[a],
        piece = V[i];
      const z = piece.len * 4;
      V[i] = {
        ...piece,
        digit: false,
        word: t.word,
        A: piece.A.slice(z * a, z * (a + 1)),
        Q: new Float32Array(piece.len),
      };
      top.path[i] = 0;
      const tokens = top.path.map((u, k) => V[k].word || dict.chars[u]);
      const result = {
        ...top,
        V,
        dx,
        dy,
        tokens,
        mixed: true,
        freeRun: true,
        cost: rate(top),
        latinWidth: t.move + t.phase / phases - 0.5,
      };
      if (results.length && result.cost >= results[0].cost) delete result.V;
      else if (results.length) delete results[0].V;
      results.push(result);
      results.sort(rank);
    }
    return trials;
  }
  if (fit) {
    // Short runs may have no wholly owned column. Compare all matching
    // advance classes against nearby glyphs on both sides of the transition.
    const { dy, breakAt, p } = fit;
    const pool = [];
    const lo = Math.max(0, breakAt - 3),
      hi = Math.min(count, breakAt + 3);
    if (hi < lo) return [];
    for (const group of groups.values()) {
      const slots = layout(offset, group.width, count + 1, true).slice(lo, hi + 1);
      const pieces = basis(
        dy,
        slots,
        group.pixels,
        group.items.length,
        group.items.length,
        group.width,
      );
      for (let pos = lo; pos <= hi; pos++) {
        const piece = pieces[pos - lo];
        if (piece.len)
          pool.push({ pos, dy, dx, group, offset, init: p, shape: group.items[0], piece, cost: 0 });
      }
    }
    const best = require('./score-window.cjs')(ctx, pool);
    for (const t of best.slice(0, 3)) {
      evaluate(dy, N, t.group, t.pos, p);
      if (results.length) break;
    }
    return results;
  }
  // The joint pair pass targets the unshifted native lattice. The
  // vocabulary and beam passes separately test shifted placements.
  const dy = 0;
  {
    const m = Math.min(N, 1250);
    const before = basis(dy, startGrid.slice(0, count), dict.raw, m);
    const heads = [];
    for (const group of groups.values()) heads.push(...evaluate(dy, m, group, -1, null, before));
    heads.sort(rank);
    for (const a of heads.slice(0, 3)) {
      if (a.cost > 35 + count * 21) break;
      evaluate(dy, N, a.group, a.pos, a.p);
      if (results[0]?.error < 0.285 && results[0].maxError < 0.8) break;
    }
  }
  return results;
};
