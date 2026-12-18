'use strict';
// The card has no bubble baseline. Estimate a vertical phase from the
// centroid, rank positions on a prefix, then verify the entire line.
module.exports = function fitCard({
  basis,
  layout,
  refine,
  solve,
  n,
  raw,
  N,
  dict,
  obs,
  valid,
  C,
  K,
  rows,
  cols,
  extend,
}) {
  let mass = 0,
    total = 0;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      let v = obs[c * K + r * C];
      mass += v;
      total += v * (r + 0.5);
    }
  if (!mass) return [];
  const center = Math.round(2 * (12 - (13.5 * total) / mass)) * 0.5;
  const dyList = [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2].map((d) => center + d);
  const seeds = [0.1, 0.28, 0.45, 0.61, 0.77, 0.93];
  const init = (x, y) => [x, y, -0.0034, -0.021, 0.45];
  const rating = (t) => t.score + 1.5 * t.excess;
  const cmp = (a, b) => rating(a) - rating(b);
  const trials = [],
    finals = [];
  let leader;
  const strong = (t) => t && t.maxError < 0.74 && t.error < 0.295;
  function rank(face, dx) {
    // Include all punctuation in the coarse dictionary, even rare glyphs
    // that sort below the prefix. Only full passes return character IDs.
    const m = Math.min(N, 2150);
    const coarse = Buffer.from(face.subarray(0, m * 22 * 27));
    let dest = m - 1;
    for (let i = m; i < N; i++)
      if (/\p{P}/u.test(dict.chars[i])) {
        face.copy(coarse, dest * 22 * 27, i * 22 * 27, (i + 1) * 22 * 27);
        dest--;
      }

    const grid = layout(dx);
    if (grid.some((g) => !g.len)) return;
    const h = Math.min(n, 6);
    const bound = grid[h]?.lo ?? valid.length;
    const saved = valid.slice(bound);
    valid.fill(0, bound);
    try {
      for (const dy of dyList) {
        const V = basis(dy, grid.slice(0, h), coarse, m);
        const local = [];
        for (const y of seeds) {
          const p = init(0.36, y);
          const test = refine(V, solve(V, p, m, 34, 0.1), p);
          local.push(test);
        }
        local.sort(cmp);
        trials.push({ ...local[0], face, dx, dy, params: local.slice(0, 2).map((t) => t.p) });
      }
    } finally {
      valid.set(saved, bound);
    }
  }
  function alternate(face) {
    const buf = Buffer.from(face),
      marks = dict.cardmarks;
    const off = face === raw ? 0 : marks.length / 2;
    for (let i = off; i < off + marks.length / 2; i += 596) {
      const id = marks.readUInt16LE(i);
      marks.copy(buf, id * 594, i + 2, i + 596);
    }
    return buf;
  }
  function full(a, face = a.face, count = n, seed = null) {
    const { dx, dy } = a;
    const grid = layout(dx, 22, count);
    if (grid.some((g) => !g.len)) return;
    const V = basis(dy, grid, face, N);
    const p0 = a.params[0];
    const opts = seed ? [seed] : [...a.params, ...[0.31, 0.4].map((x) => init(x, p0[1]))];
    let local;
    for (const p of opts) {
      let q = { p };
      for (let i = 0; i < 3; i++) {
        const path = solve(V, q.p, N, i ? 128 : 84, 0.065);
        const next = { ...refine(V, path, q.p), dx, dy };
        if (i && rating(next) >= rating(q) - 1e-5) break;
        q = next;
      }
      if (!local || cmp(q, local) < 0) local = q;
      finals.push(q);
      if (!leader || cmp(q, leader) < 0) {
        if (leader) delete leader.V;
        leader = q;
        leader.V = V;
      }
      if (strong(leader)) break;
    }
    // A closing mark can leave most of its advance blank. Compare the
    // longer path on the same observed cells, without inventing zero tiles.
    if (
      !strong(leader) &&
      !seed &&
      local.error < 0.4 &&
      local.path.some((i) => /\p{P}/u.test(dict.chars[i]))
    )
      full(a, alternate(face), count, local.p);
    if (!strong(leader) && !seed && extend && count === n) full(a, face, n + 1);
    a.tested = true;
  }
  for (const offset of [0, 1]) {
    const face = offset ? dict.card21h : raw;
    for (const dx of [0, 0.5, -0.5]) {
      rank(face, dx);
      trials.sort(cmp);
      const best = trials.find((t) => !t.tested);
      if (best && trials.indexOf(best) < 3) full(best);
      if (strong(leader)) break;
    }
    if (strong(leader)) break;
  }
  if (!strong(leader)) {
    for (const trial of trials.filter((t) => !t.tested).slice(0, 4)) {
      full(trial);
      if (strong(leader)) break;
    }
  }
  return finals.sort(cmp);
};
