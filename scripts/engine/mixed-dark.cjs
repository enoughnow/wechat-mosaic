'use strict';
// Fit a variable-width ASCII span inside a single Windows WeChat line.
// Only glyph advances, the bubble outline and observed tile colours enter
// the fit. The surrounding Chinese text is always decoded from the image.
const { common } = require('./latin.cjs');
const compare = (a, b) => a.cost - b.cost;

function wordShapes(atlas, extra, target, f, B, gh, bare = false) {
  const wide = f === 21;
  const advance = wide ? 0.5 : 0;
  const stride = wide ? 24 : 17;
  const choices = [];
  const phases = (atlas.length - 380) / (95 * stride * gh);
  // Expand casing without any knowledge of the sender or the sentence.
  // This is a bounded vocabulary. Out-of-list strings may be supplied by
  // the owner via --term. Never insert a word without checking its pixels.
  const words = new Set(bare ? extra : [...extra, ...common, '@']);
  // All pairs are cheap to test; a local vocabulary cannot cover numbers.
  if (
    !bare &&
    wide &&
    Math.abs(
      (target - 2 * atlas.readFloatLE((48 - 32) * 4)) / f -
        Math.round((target - 2 * atlas.readFloatLE((48 - 32) * 4)) / f),
    ) < 0.115
  )
    for (let n = 0; n < 100; n++) words.add(String(n).padStart(2, '0'));
  if (!bare)
    for (const w of [...words]) {
      if (!/^[A-Za-z]{2,12}$/.test(w)) continue;
      words.add(w.toLowerCase());
      words.add(w.toUpperCase());
      words.add(w[0].toUpperCase() + w.slice(1).toLowerCase());
    }
  for (const word of words) {
    let x = advance;
    const runs = [];
    for (const ch of word) {
      const code = ch.charCodeAt(0) - 32;
      if (code < 0 || code >= 95) break;
      const pos = Math.round(phases * x);
      runs.push([Math.floor(pos / phases), 380 + stride * gh * (code + 95 * (pos % phases))]);
      x += atlas.readFloatLE(code * 4);
    }
    const count = Math.round((target - x + advance) / f);
    const mismatch = Math.abs(Math.ceil(x - advance) + count * f - target);
    if (runs.length !== word.length || x - advance < B + 1 || count < 1 || mismatch > 1.5) continue;
    const end = Math.round(phases * x),
      move = Math.floor(end / phases),
      phase = end % phases;
    const width = move + 2;
    const pixels = new Uint8Array(width * gh);
    for (const [left, offset] of runs)
      for (let row = 0; row < gh; row++)
        for (let j = 0; j < stride && j + left < width; j++) {
          const k = row * width + j + left;
          pixels[k] = Math.min(8, pixels[k] + atlas[offset + row * stride + j]);
        }
    choices.push({ word, pixels, width, count, move, phase, phases, mismatch });
  }
  return choices;
}

module.exports = function search(ctx, candidates) {
  const {
    dict,
    data,
    f,
    B,
    L,
    R,
    start,
    xg,
    small,
    gw,
    gh,
    K,
    C,
    N,
    raw,
    valid,
    obs,
    basis,
    layout,
    refine,
    solve,
    report,
  } = ctx;
  const shapes = candidates
    ? []
    : wordShapes(
        small ? dict.latin14 : dict.latin21,
        data.terms || [],
        R - L - (small ? 24 : 36),
        f,
        B,
        gh,
      );
  if (!candidates)
    data.mixInfo = { width: R - L - (small ? 24 : 36), compatibleTerms: shapes.length };
  if (!shapes.length && !candidates) return [];
  const origin = L + (small ? 12 : 17);
  const offsets = small ? [0] : [0, -0.5, 0.5, -1];
  const vertical = small ? [0, -1, 1] : [0, -1.5, 0.5, -1, -0.5, 1];
  const seeds = [];
  for (const y of [0.01, 0.22, 0.46, 0.7, 0.97])
    for (const x of small ? [0.79, 0.42] : [0.395])
      seeds.push(small ? [x, y, 0.009, -0.021, 0.44] : [x, y, -0.0035, -0.021, 0.48]);
  report(0.05, '按字体实际宽度测量半角文本');
  // Only the interior of the run can be scored symmetrically before we
  // know neighbouring glyphs. At either edge add only unavoidable excess.
  const pool = candidates || [];
  for (const shape of shapes) {
    const { word, count, move, width, pixels } = shape;
    for (const dx of offsets) {
      const offset = start - origin + dx;
      const grid = layout(offset, width, count + 1);
      for (const dy of vertical) {
        const pieces = basis(dy, grid, pixels, 1, false, width);
        for (let i = 0; i <= count; i++) {
          const piece = pieces[i];
          if (!piece.len) continue;
          const { lo, A, len } = piece;
          const x0 = origin + i * f - dx;
          let best = Infinity,
            init;
          for (const p of seeds) {
            let sse = 0,
              num = 0;
            for (let j = 0; j < len; j++) {
              const k = lo + j;
              if (!valid[k]) continue;
              const col = Math.floor(k / K),
                row = Math.floor((k % K) / C);
              const xx = xg + col * B - x0;
              const a = p[0] + col * p[2],
                b = p[1] + row * p[3],
                t = 4 * j;
              const diff = A[t] + a * A[t + 1] + b * A[t + 2] + a * b * A[t + 3] - p[4] - obs[k];
              if ((i === 0 || xx >= 1) && (i === count || xx + B <= move - 1)) {
                sse += diff * diff;
                num++;
              } else if (diff > 0) sse += diff * diff;
            }
            const v = (sse + 4) / (num + 1) + shape.mismatch * 0.06;
            if (v < best) {
              best = v;
              init = p;
            }
          }
          if (best > 42) continue;
          piece.word = word;
          pool.push({ piece, pos: i, shape, dx, dy, offset, init, cost: best });
        }
      }
    }
  }
  pool.sort(compare);
  const afterProfiles = small
    ? ['raw14', 'tail14b', 'raw14H', 'tail14d']
    : ['tail21a', 'tail21b', 'raw', 'rawQ'];
  const chosen = [],
    occupied = new Map();
  for (const t of pool) {
    const key = t.pos + '/' + t.shape.word;
    const seen = occupied.get(key) || 0;
    if (seen >= 5) continue;
    chosen.push(t);
    occupied.set(key, seen + 1);
    if (chosen.length === (ctx.longLine ? 80 : candidates ? 32 : 20)) break;
  }
  const fast = ctx.longLine;
  const picks = [];
  const rating = (a) => a.score + 1.5 * a.excess;
  function evaluate(t, m, exact) {
    const { shape, offset, dy, dx, pos, piece, init } = t;
    const { count, move, phase } = shape;
    const before = layout(offset, gw, count + 1).slice(0, pos);
    const after = layout(offset - move, gw, count, !small || phase !== 0).slice(pos);
    if (before.concat(after).some((g) => !g.len)) return;
    const phases =
      shape.phases === 8
        ? ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7']
        : afterProfiles;
    const tail = after.length ? basis(dy, after, dict[phases[phase]], m) : [];
    const V = (pos ? basis(dy, before, raw, m) : []).concat(piece, tail);
    let best;
    const starts = exact
      ? [t.p || init]
      : [init, ...seeds.filter((a) => a !== init && Math.abs(a[1] - init[1]) > 0.38)];
    for (const p of starts) {
      const path = solve(V, p, m, exact ? 96 : 24, exact ? 0.08 : 0.15);
      const q = refine(V, path, p);
      if (!best || rating(q) < rating(best)) best = q;
    }
    // The interior may span only one column. Use adjacent interpolation
    // phases to avoid committing the outer CJK paths to a noisy estimate.
    if (!fast && exact && t.cost < 3 && (best.error > 0.32 || best.maxError > 1.2)) {
      for (const delta of [-0.11, 0.11, -0.22, 0.22]) {
        const p = init.slice();
        p[1] += delta;
        if (p[1] < -0.07 || p[1] > 1.07) continue;
        const q = refine(V, solve(V, p, m, 80, 0.08), p);
        if (rating(q) < rating(best)) best = q;
        if (best.error < 0.285 && best.maxError < 0.8) break;
      }
    }
    if (fast && exact && (best.error > 0.8 || best.maxError > 8)) return;
    if (exact)
      for (let i = 0; i < (fast ? 2 : 3); i++) {
        const q = refine(V, solve(V, best.p, N, 128, 0.07), best.p);
        if (rating(q) >= rating(best) - 1e-5) break;
        best = q;
      }
    const tokens = best.path.map((a, i) => V[i].word || dict.chars[a]);
    return {
      ...best,
      dx,
      dy,
      tokens,
      mixed: true,
      phases: shape.phases,
      latinWidth: move + phase / shape.phases - (small ? 0 : 0.5),
      cost: rating(best),
      V: exact ? V : null,
    };
  }
  const finalists = [];
  const full = (t) => {
    const q = evaluate(t, N, true);
    if (!q) return;
    if (finalists.length && q.cost >= finalists[0].cost) delete q.V;
    else if (finalists.length) delete finalists[0].V;
    finalists.push(q);
    finalists.sort(compare);
  };
  // Full alphabet for the best local placements, including infrequent
  // characters which are intentionally absent from the broad screening pass.
  const shortlist = fast ? require('./score-window.cjs')(ctx, chosen) : chosen.slice(0, 3);
  for (const t of shortlist) {
    full(t);
    if (finalists[0]?.error < 0.29 && finalists[0]?.maxError < 0.78) break;
  }
  if (!fast && (!finalists.length || finalists[0].error > 0.31 || finalists[0].maxError > 0.9)) {
    for (const t of chosen.slice(3)) {
      const r = evaluate(t, Math.min(1800, N), false);
      if (r) picks.push({ ...t, cost: r.cost, p: r.p });
    }
    picks.sort(compare);
    for (const t of picks.slice(0, 5)) full(t);
  }
  // The fixed vocabulary and single punctuation marks also displace every
  // following full-width glyph. A coarse fit may be good enough to decode
  // the half-width run but one phase off for the rest of the line.
  if (
    !candidates &&
    !small &&
    finalists.length &&
    (finalists[0].error > 0.29 || finalists[0].maxError > 0.8) &&
    finalists[0].error < 0.9
  ) {
    const best = finalists[0];
    const refined = chosen.filter(
      (t) => t.dx === best.dx && t.dy === best.dy && t.shape.word === best.tokens[t.pos],
    );
    for (const t of [...new Set([...refined, ...chosen.slice(0, 3)])].slice(0, 4)) {
      const shape = wordShapes(dict.latin21e, [t.shape.word], R - L - 36, f, B, gh, true)[0];
      if (!shape || t.pos > shape.count) continue;
      const grid = layout(t.offset, shape.width, shape.count + 1)[t.pos];
      if (!grid.len) continue;
      const piece = basis(t.dy, [grid], shape.pixels, 1, false, shape.width)[0];
      piece.word = shape.word;
      full({ ...t, shape, piece });
      if (finalists[0].error < 0.29 && finalists[0].maxError < 0.77) break;
    }
  }
  if (!finalists.length || finalists[0].error > 0.39 || finalists[0].maxError > 1.4) return [];
  const winner = finalists[0];
  data.mixInfo.advance = winner.latinWidth;
  data.mixInfo.phases = winner.phases;
  return finalists;
};
module.exports.shape = function (atlas, word, target, f, B, gh) {
  return wordShapes(atlas, [word], target, f, B, gh, true)[0];
};
