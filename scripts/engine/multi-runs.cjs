'use strict';
const search = require('./run-search.cjs');
const build = require('./multi-basis.cjs');
const align = require('./align-line.cjs');
const rank = (a, b) => a.cost - b.cost;

// A numeric prefix can supply a phase estimate even when the first few
// full-width slots contain no Chinese. Use only completely closed columns.
function numeric(ctx) {
  const { dict, L, start, B, xg, K, gh, layout, basis, valid, obs } = ctx;
  const out = [];
  for (const phases of [4, 8]) {
    const atlas = phases === 4 ? dict.latin21 : dict.latin21e;
    const advance = atlas.readFloatLE(16 * 4);
    const q = (x) => Math.round(phases * x);
    const end = (x) => Math.floor(q(x) / phases);
    const width = end(0.5 + 2 * advance) + 2;
    const pixels = Buffer.alloc(100 * width * gh);
    for (let n = 0; n < 100; n++) {
      for (let i = 0; i < 2; i++) {
        const x = 0.5 + i * advance;
        const off = end(x);
        const code = 16 + (i ? n % 10 : Math.floor(n / 10));
        const k = 380 + 24 * gh * (code + (q(x) % phases) * 95);
        for (let y = 0; y < gh; y++)
          for (let j = 0; j < 24 && off + j < width; j++) {
            const t = (n * gh + y) * width + off + j;
            pixels[t] = Math.min(8, pixels[t] + atlas[k + y * 24 + j]);
          }
      }
    }
    for (const dx of [0, -0.5, 0.5, -1]) {
      const stop = Math.floor((L + 17 + end(0.5 + 2 * advance) - xg - dx - 0.001) / B) * K;
      const g = layout(start - L - 17 + dx, width, 1, true);
      if (!g[0].len || g[0].lo || stop < K || stop > g[0].len) continue;
      for (const dy of [0, -0.5, 0.5, -1.5, -1, 1]) {
        const { A, len } = basis(dy, g, pixels, 100, 0, width)[0];
        let best = null;
        for (let n = 0; n < 100; n++) {
          let xx = 0,
            xy = 0,
            yy = 0,
            used = 0;
          for (let j = 0; j < stop; j++) {
            if (!valid[j]) continue;
            const t = 4 * (len * n + j),
              x = 0.395 - 0.0034 * Math.floor(j / K);
            const b = A[t + 2] + x * A[t + 3];
            const a = obs[j] + 0.46 - A[t] - x * A[t + 1] + 0.021 * Math.floor((j % K) / 2) * b;
            xx += b * b;
            xy += a * b;
            yy += a * a;
            used++;
          }
          if (used < K || xx < 3) continue;
          const y = Math.max(0, Math.min(1, xy / xx));
          const loss = (yy - 2 * xy * y + xx * y * y) / used;
          const cost = loss + 0.009 * Math.abs(dx) + 0.035 * (stop === K);
          if (loss < 0.29 && (!best || cost < best.cost))
            best = { p: [0.395, y, -0.0034, -0.021, 0.46], dx, dy, cost, phases, loss };
        }
        if (best) out.push(best);
      }
    }
  }
  return out.sort(rank);
}
// Only two initial full-width slots may precede a script change. When
// estimating pitch from such a short span, rank the constrained fits first.
// The unconstrained least-squares fit can bend a wrong glyph into place.
function initialPair(ctx) {
  const { K, valid, obs, raw, basis, layout, start, L, gw, N, solve, refine } = ctx;
  const g = layout(start - L - 17, gw, 3);
  const bound = g[2].lo;
  if (!bound || bound < 3 * K || g.some((t) => !t.len)) return [];
  const m = Math.min(2500, N),
    mask = valid.slice(bound),
    trials = [];
  try {
    valid.fill(0, bound);
    for (const dy of [0, -1.5, 0.5, -0.5, -1, 1]) {
      const V = basis(dy, g.slice(0, 2), raw, m);
      for (let i = 0; i <= 10; i++) {
        const p = [0.395, i / 10, -0.0034, -0.021, 0.46];
        const path = solve(V, p, m, 40, 0.09);
        let cost = 0,
          used = 0;
        for (let k = 0; k < bound; k++)
          if (valid[k]) {
            let d = -(obs[k] + p[4]);
            for (let t = 0; t < 2; t++) {
              const a = V[t];
              if (k >= a.lo && k < a.hi) d += a.Q[path[t] * a.len + k - a.lo];
            }
            cost += d * d;
            used++;
          }
        if (used < bound * 0.85 || cost > 0.24 * used) continue;
        const q = refine(V, path, p);
        p[1] = q.p[1];
        // Retain the native horizontal pitch during the first beam pass.
        trials.push({ cost: cost + 0.5 * q.score, p, dy, dx: 0 });
      }
    }
  } finally {
    valid.set(mask, bound);
  }
  return trials.sort(rank).slice(0, 2);
}

module.exports = function multi(ctx) {
  const { dict, N, L, R, data } = ctx;
  const width = R - L - 36;
  const { K, rows, cols, valid, obs } = ctx;
  let active = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = c * K + 2 * r;
      if (valid[i] && obs[i] > 1) {
        active++;
        break;
      }
    }
  }
  if (active < 2) return [];
  const done = new Set();
  function attempt(seed, phases) {
    const key = [seed.dx, seed.dy, Math.round(seed.p[1] * 50), phases].join('/');
    if (done.has(key)) return;
    done.add(key);
    const list = search(ctx, phases, seed, 80);
    // A single full-width glyph and several narrow letters can have the same
    // projected width. Keep simple explanations in contention. When they
    // satisfy the whole line, defer to the more specialised original pass.
    const layouts = new Set();

    list.sort((a, b) => a.runs - b.runs || a.rank - b.rank);
    for (const h of list) {
      const tokens = h.text.match(/[ -~]+|[^ -~]/gu);
      const slots = tokens.map((x) => (x.charCodeAt(0) < 127 ? x : null));
      if (slots.filter((x) => x === null).length < 2) continue;
      const shape = JSON.stringify(slots);
      if (layouts.has(shape)) continue;
      if (layouts.size >= 5) break;
      layouts.add(shape);
      const V = build(ctx, phases, slots, seed.dx, seed.dy, N);
      if (!V.length || V.advance - width > 1.01 || width - V.advance > 2.01) continue;
      const picked = tokens.map((x, i) => (slots[i] ? 0 : dict.chars.indexOf(x)));
      if (picked.some((k) => k < 0)) continue;
      const initial = ctx.refine(V, picked, seed.p);
      let best = { ...initial, cost: initial.score + initial.excess * 1.5 };
      for (let i = 0; i < 3; i++) {
        const p = best?.p || seed.p;
        const path = V.solve(p, N, i ? 120 : 74, 0.068);
        const q = ctx.refine(V, path, p);
        const cost = q.score + q.excess * 1.5;
        if (best && best.cost <= cost) break;
        best = { ...q, cost };
        if (i === 0 && (q.error > 0.55 || q.maxError > 3)) break;
      }
      if (best.error > 0.315 || best.maxError > 0.91) continue;
      if (h.runs < 2) return [];
      const text = best.path.map((a, i) => V[i].word || dict.chars[a]);
      data.mixInfo = {
        width,
        advance: V.advance,
        phases,
        strategy: 'multi-run',
        runCount: slots.filter(Boolean).length,
      };
      return [
        { ...best, V, tokens: text, dy: seed.dy, dx: seed.dx, phases, mixed: true, multiRun: true },
      ];
    }
  }
  const fit = ctx.longFit;
  if (fit?.plain) return [];
  if (fit && fit.breakAt > 2 && fit.mae < 0.395) {
    for (const phase of [4, 8]) {
      const hit = attempt(fit, phase);
      if (hit) return hit;
    }
  }
  const heads = numeric(ctx);
  for (const head of heads.slice(0, 4)) {
    const hit = attempt(head, head.phases);
    if (hit) return hit;
  }
  for (const head of heads.slice(0, 4)) {
    const hit = attempt(head, head.phases === 4 ? 8 : 4);
    if (hit) return hit;
  }
  if (!fit || fit.breakAt <= 2) {
    for (const pair of initialPair(ctx)) {
      for (const phase of [4, 8]) {
        const hit = attempt(pair, phase);
        if (hit) return hit;
      }
    }
    const short = align(ctx, 3);
    if (short && short.mae < 0.36) {
      for (const phase of [4, 8]) {
        const hit = attempt(short, phase);
        if (hit) return hit;
      }
    }
  }
  return [];
};
