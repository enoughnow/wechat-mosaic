'use strict';
// Rank a proposed variable-width span using only the contiguous cells that
// cover it and its nearest neighbours. The best proposals are always solved
// over the complete image again, with the full alphabet and original mask.
const faces = ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7'];
const ascending = (a, b) => a.cost - b.cost;
module.exports = function screen(ctx, candidates) {
  const { dict, gw, raw, basis, layout, valid, N, K, refine, solve, obs } = ctx;
  const mask = valid.slice(),
    m = Math.min(N, candidates[0]?.group ? 3100 : 1950);
  const cache = new Map(),
    out = [];
  const ordered = candidates.slice().sort(ascending);
  // Include the best placement of each distinct length before filling the
  // remaining slots with other spellings at the same boundary.
  const groups = new Map();
  for (const t of ordered) {
    const { dy, dx, pos, shape } = t;
    const key = [dy, dx, pos, shape.count, shape.move, shape.phase].join('/');
    if (!groups.has(key)) groups.set(key, []);
    const group = groups.get(key);
    if (group.length < 12) group.push(t);
  }
  function section(t, tail, start, end) {
    if (end <= start) return [];
    const { shape, dy, offset } = t;
    const move = tail ? shape.move : 0,
      phase = tail ? (shape.phase * 8) / shape.phases : 4;
    const key = [offset - move, dy, start, end, phase, tail].join('/');
    if (!cache.has(key)) {
      // A preceding half-width slot owns the clip at the start of the line.
      const extra = tail ? 1 : 0;
      const grid = layout(offset - move + extra * ctx.f, gw, end + extra + 1, true).slice(
        start + extra,
        end + extra,
      );
      if (grid.some((g) => !g.len)) return null;
      const v = basis(dy, grid, tail ? dict[faces[phase]] : raw, m);
      cache.set(key, v);
    }
    return cache.get(key).slice();
  }
  try {
    for (const group of [...groups.values()].slice(0, candidates[0]?.group ? 256 : 48)) {
      const t = group[0],
        { shape, pos, piece, init } = t;
      const left = Math.max(0, pos - 2),
        right = Math.min(shape.count, pos + 2);
      const before = section(t, false, left, pos),
        after = section(t, true, pos, right);
      if (!before || !after || !piece.len) continue;
      const a = before[0] || piece,
        b = after.at(-1) || piece;
      const lo = a.lo + (left ? K : 0),
        hi = b.hi - (right < shape.count ? K : 0);
      if (hi <= lo) continue;
      valid.set(mask);
      valid.fill(0, 0, lo);
      valid.fill(0, hi);
      // Adjacent windows share the projections but never the mutable
      // scratch buffers where masked cells must start at zero.
      const fresh = (v) => ({ ...v, Q: new Float32Array(v.Q.length) });
      const V = before.map(fresh).concat(fresh(piece), after.map(fresh));
      for (const u of group) {
        V[before.length] = fresh(u.piece);
        const path = solve(V, u.init, m, 29, 0.1);
        const q = refine(V, path, u.init);
        const cost = (q.score + q.excess * 0.5) / (hi - lo) + 0.08 * u.cost;
        out.push({ ...u, cost, screened: true });
      }
    }
  } finally {
    valid.set(mask);
  }
  return out.sort(ascending).slice(0, 5);
};
