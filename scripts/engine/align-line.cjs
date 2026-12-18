'use strict';
// Estimate the sampling phase from an undisturbed part of the line, instead
// of forcing a single grid of full-width characters over unknown Latin text.
module.exports = function align(ctx, prefixSize = 6) {
  const {
    L,
    R,
    f,
    B,
    start,
    xg,
    obs,
    valid,
    K,
    C,
    cols,
    raw,
    N,
    gw,
    basis,
    layout,
    solve,
    refine,
    project,
  } = ctx;
  const width = R - L - 36,
    origin = L + 17,
    off = start - origin,
    count = Math.round(width / f);
  const fitCost = (t) => t.score + 1.5 * t.excess;
  const grid = layout(off, gw, count);
  if (grid.some((v) => !v.len)) return null;
  const k = Math.min(prefixSize, count - 2);
  if (k < 3) return null;
  const bound = Math.min(grid[k].lo, grid[k - 1].hi);
  if (bound < K * 3) return null;
  const backup = valid.slice(bound);
  let best = null;
  try {
    valid.fill(0, bound);
    let total = 0;
    for (let j = 0; j < bound; j++) total += valid[j];
    if (total < 0.75 * bound) return null;
    // Ignore cells shared with the unknown next character. Unobserved
    // columns are restored before validating the complete message.
    for (const dx of [0, -0.5, 0.5, -1]) {
      const positions = (dx ? layout(off + dx, gw, k + 1) : grid).slice(0, k);
      const m = Math.min(2300, N),
        candidates = [];
      for (const dy of [0, 0.5, -1.5, -0.5, -1, 1]) {
        const V = basis(dy, positions, raw, m);
        for (const y of [0.4, 0.2, 0.6, 0.8, 0.04, 0.96]) {
          const p = [0.395, y, -0.0034, -0.021, 0.46];
          const path = solve(V, p, m, 26, 0.12);
          const a = refine(V, path, p);
          candidates.push({ dx, dy, p: a.p, loss: fitCost(a) });
        }
      }
      const seen = new Set();
      for (const c of candidates.sort((a, b) => a.loss - b.loss)) {
        if (seen.has(c.dy)) continue;
        seen.add(c.dy);
        const V = basis(c.dy, positions, raw, N);
        let q;
        for (const seed of [c.p, [0.395, c.p[1], -0.0034, -0.021, 0.46]]) {
          const r = refine(V, solve(V, seed, N, 78, 0.075), seed);
          if (!q || fitCost(r) < fitCost(q)) q = r;
        }
        const mae = (q.error * obs.length) / total;
        if (mae < 0.42 && q.maxError < 1.55 && (!best || best.cost > fitCost(q))) {
          const p = q.p.slice();
          // Pitch drift is poorly determined from just the first cells.
          p[2] = -0.0034;
          p[3] = -0.021;
          best = { dx: c.dx, dy: c.dy, p, cost: fitCost(q), mae };
        }
        if (best?.mae < 0.3 || seen.size >= 3) break;
      }
      if (best) break;
      if (dx === 0 && candidates[0].loss > 180) break;
    }
  } finally {
    valid.set(backup, bound);
  }
  if (!best) return null;
  const { dx, dy, p } = best;
  const g = dx ? layout(off + dx, gw, count) : grid;
  const V = basis(dy, g, raw, N);
  const path = solve(V, p, N, 80, 0.07);
  const { target } = project(V, p, N);
  const v = new Float32Array(target.length);
  for (let i = 0; i < path.length; i++) {
    const { lo, Q, len } = V[i];
    for (let j = 0; j < len; j++) v[lo + j] += Q[path[i] * len + j];
  }
  let c = 0,
    miss = 0;
  for (; c < cols; c++) {
    let worst = 0;
    for (let i = c * K; i < (c + 1) * K; i++)
      if (valid[i]) worst = Math.max(worst, Math.abs(v[i] - target[i]));
    if (worst > 1.9) miss += 2;
    else if (worst > 1.25) miss++;
    else miss = 0;
    if (miss >= 2) break;
  }
  const breakAt = Math.max(0, Math.min(count, Math.floor((xg + B * (c + 0.5) - origin) / f)));
  // A strong monospaced hypothesis must still satisfy the entire bubble.
  let plain;
  if (Math.abs(width - count * f) <= 1) {
    let q = refine(V, path, p);
    for (let i = 0; i < 2 && q.error < 0.72; i++) {
      const t = refine(V, solve(V, q.p, N, 118, 0.07), q.p);
      if (fitCost(t) >= fitCost(q)) break;
      q = t;
    }
    if (q.error <= 0.307 && q.maxError <= 0.84) plain = { ...q, dx, dy, V };
  }
  return { ...best, breakAt, path, plain };
};
