'use strict';
// Fallback for an unseen run between two full-width sections. The boundary
// column can contain ink from both scripts. Only score excess there until
// the neighbouring Chinese characters are chosen in the final fit.
const mixed = require('./mixed-dark.cjs');
const order = (a, b) => a.cost - b.cost;
const letters = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ -_./';
const codes = Array.from(letters, (x) => x.charCodeAt(0) - 32);
const starts = [0, -1.5, 0.5, -1, -0.5, 1];

function discover(ctx, phases) {
  const { dict, data, L, R, cols, rows, K, base, xg, B, f, start, gh, obs, valid, basis, layout } =
    ctx;
  const target = R - L - 36,
    ox = L + 17,
    grid = xg - ox;
  const atlas = phases === 8 ? dict.latin21e : dict.latin21,
    glyphs = atlas.subarray(380),
    stride = 24;
  const advance = Array.from({ length: 95 }, (_, i) => atlas.readFloatLE(i * 4));
  const hits = new Map();

  const maxWidth = Math.min(196, target - f + 2);
  if (maxWidth < 35) return [];
  const anchors = [];
  // Check exposed bright dots, never interpret a tile average as a stroke.
  for (let y = base - 20; y <= base + 5; y++)
    for (let u = 1; u < target; u++) {
      const i = 4 * (y * data.w + ox + u),
        v = data.rgba[i] - 47;
      if (
        v >= 100 &&
        v <= 178 &&
        Math.abs(v - data.rgba[i + 1] + 47) <= 1 &&
        Math.abs(v - data.rgba[i + 2] + 48) <= 4 &&
        (data.rgba[i - 4] !== data.rgba[i] || data.rgba[i + 4] !== data.rgba[i])
      )
        anchors.push([u, y - base + 20, v]);
      // Large unmasked regions are outside the character beam's use case.
      if (anchors.length > 96) return [];
    }
  const fit = ctx.longFit;
  const dx = fit?.dx || 0;
  const offsets = Array.from({ length: target + 1 }, (_, x) => {
    const list = [];
    for (
      let c = Math.max(0, Math.floor((x - grid - dx) / B) - 1);
      c < cols && grid + dx + c * B < x + stride;
      c++
    ) {
      const t = grid + dx + c * B - x;
      if (t >= stride || t + B < 0) continue;
      const xs = Array.from({ length: 10 }, (_, k) => {
        const u = Math.floor(t + 1.5 * k);
        return u >= 0 && u < stride && (x || u) ? u : -1;
      });
      if (xs.some((u) => u !== -1)) list.push({ c, xs });
    }
    return { list, lo: list[0]?.c * K, hi: (list.at(-1)?.c + 1) * K, len: list.length * K };
  });
  const proj = new Float32Array(cols * rows);
  const perRow = (k) => Math.floor(k / rows) * K + 2 * (k % rows);
  for (let k = 0; k < proj.length; k++) {
    const i = perRow(k);
    proj[k] = valid[i] ? (obs[i] + obs[i + 1]) * 0.5 + 0.455 : -1;
  }
  // Shape phase repeats every 27 physical pixels. Reuse the sparse basis
  // while allowing the horizontal interpolation weight to drift by column.
  for (const dy of fit ? [fit.dy] : starts) {
    const pieces = basis(dy, offsets, glyphs, 95 * phases, false, stride);
    for (const py of fit
      ? [fit.p[1], fit.p[1] - 0.075, fit.p[1] + 0.075]
      : [0.04, 0.205, 0.395, 0.56, 0.73, 0.91]) {
      const init = fit
        ? [fit.p[0], py, fit.p[2], fit.p[3], fit.p[4]]
        : [0.395, py, -0.0034, -0.021, 0.46];
      const cache = new Array((target + 1) * phases);
      function samples(q) {
        if (cache[q]) return cache[q];
        const x = Math.floor(q / phases),
          g = pieces[x];
        if (!g?.len) return null;
        const lo = g.lo / 2,
          len = g.len / 2,
          a = g.A;
        const values = new Float32Array(95 * len);
        for (let j = 0; j < len; j++) {
          const xi = init[0] + init[2] * Math.floor((lo + j) / rows),
            yi = py + init[3] * (j % rows);
          let k = 8 * (95 * (q % phases) * len + j);
          for (let h = j; h < 95 * len; h += len, k += 8 * len) {
            values[h] =
              0.5 *
              (a[k] +
                a[k + 4] +
                xi * (a[k + 1] + a[k + 5]) +
                yi * (a[k + 2] + a[k + 6]) +
                xi * yi * (a[k + 3] + a[k + 7]));
          }
        }
        return (cache[q] = { lo, len, values });
      }
      const temp = new Float32Array(4 * rows);
      const low = fit ? Math.max(0, fit.breakAt - 5) : 0;
      const high = ctx.longLine ? (fit ? fit.breakAt + 3 : 7) : Infinity;
      for (let pos = low; pos <= high && pos * f + 14 <= target; pos++) {
        const left = pos * f,
          limit = Math.min(maxWidth, target - left + 1.1);
        const first = pos ? Math.ceil((left + 1 - grid - dx) / B) : 0;

        let beam = [{ word: '', length: 0, cost: 0, loss: 0, history: [], lo: 0, pen: 0 }];
        for (let depth = 0; depth < 16 && beam.length; depth++) {
          let next = [];
          for (const state of beam) {
            const q = Math.round(phases * (left + 0.5 + state.length));
            const column = samples(q);
            if (!column) continue;
            const { lo, len, values } = column;
            for (const code of codes) {
              const nw = advance[code] + state.length;
              if (nw > limit || (code === 0 && (!depth || state.word.endsWith(' ')))) continue;
              const end = left + nw;
              const rest = target - end;
              const trail = Math.round(rest / f);
              const done =
                depth >= 1 &&
                nw >= B + 1 &&
                pos + trail > 0 &&
                Math.abs(Math.ceil(nw) + (pos + trail) * f - target) <= 1.5 &&
                code !== 0;
              if (!done && rest < 4.5) continue;
              const stop = Math.min(
                cols,
                Math.floor((Math.floor(end + 0.5 + 0.5 / phases) - 0.001 - grid - dx) / B),
              );
              let bad = false,
                loss = state.loss,
                extra = 0,
                tail = 0;
              const close = stop * rows;
              if (anchors.length) {
                for (const [u, v, t] of anchors)
                  if (u >= Math.floor(q / phases) + 1 && u < end - 0.25) {
                    const i =
                      ((q % phases) * 95 + code) * gh * stride +
                      v * stride +
                      u -
                      Math.floor(q / phases);
                    if (ctx.levels[0][glyphs[i]] + 4 < t) {
                      bad = true;
                      break;
                    }
                  }
                if (bad) continue;
              }
              const b = code * len;
              for (let j = 0; j < len; j++) {
                const k = lo + j;
                const ink = values[b + j] + (state.history[k - state.lo] || 0);
                temp[j] = ink;
                if (proj[k] < 0) continue;
                const d = ink - proj[k],
                  e = d * d;
                if (k < first * rows) {
                  if (d > 0) loss += e;
                } else if (k < close) loss += e;
                else {
                  tail += e;
                  if (d > 0) extra += e;
                }
                if (loss + extra > 9 + Math.max(0, stop - first) * 2.75) {
                  bad = true;
                  break;
                }
              }
              if (bad) continue;
              const ch = String.fromCharCode(code + 32);
              const penalty =
                state.pen +
                (code >= 65 && code <= 90
                  ? 0
                  : code === 0
                    ? 0.08
                    : code >= 16 && code < 26
                      ? 0.16
                      : code >= 33 && code <= 58
                        ? 0.34
                        : 0.75);
              if (done) {
                const full = (trail === 0 ? cols : stop) - first;
                const total = loss + (trail === 0 ? tail : extra);
                if (full >= (ctx.longLine ? 1 : 2) && total < 4 + full * 1.8) {
                  const word = state.word + ch;
                  const cost = (total + penalty + 2.8) / (full + 0.5);
                  const key = pos + '/' + word;
                  if (!hits.has(key) || hits.get(key).cost > cost)
                    hits.set(key, { pos, word, dy, init, cost, full });
                  if (hits.size > 4096) {
                    const keep = [...hits.entries()]
                      .sort((a, b) => order(a[1], b[1]))
                      .slice(0, 384);
                    hits.clear();
                    for (const [key, hit] of keep) hits.set(key, hit);
                  }
                }
              }
              if (rest < 4.5 || nw + 4.5 > limit) continue;
              let cost = loss + extra + penalty - 0.32 * Math.max(0, stop - first);
              if (next.length >= 96 && cost >= next[95].cost) continue;
              const item = {
                word: state.word + ch,
                length: nw,
                cost,
                loss,
                lo,
                history: temp.slice(0, len),
                pen: penalty,
              };
              let index = next.length;
              while (index && next[index - 1].cost > cost) {
                next[index] = next[index - 1];
                index--;
              }
              next[index] = item;
              if (next.length > 96) next.pop();
            }
          }
          beam = next;
        }
      }
    }
  }
  const candidates = [];
  for (const hit of [...hits.values()].sort(order).slice(0, 80)) {
    const { word, dy, pos } = hit;
    const shape = mixed.shape(atlas, word, target, f, B, gh);
    if (!shape) continue;
    const offset = start - ox + dx;
    const slot = layout(offset, shape.width, shape.count + 1)[pos];
    const piece = basis(dy, [slot], shape.pixels, 1, false, shape.width)[0];
    piece.word = word;
    candidates.push({ ...hit, piece, shape, offset, dx });
  }
  if (!candidates.length) return [];
  const solutions = mixed(ctx, candidates);
  if (!solutions.length || solutions[0].error > 0.34 || solutions[0].maxError > 1.02) return [];
  for (const a of solutions) a.freeRun = true;
  return solutions;
}
module.exports = function run(ctx) {
  const { rows, cols, K, obs, valid, data } = ctx;
  const active = [];
  for (let r = 0; r < rows; r++) {
    let used = 0;
    for (let c = 0; c < cols; c++) {
      const i = K * c + 2 * r;
      if (valid[i] && obs[i] > 1) used++;
    }
    if (used) active.push(r);
  }
  if (active.length < 2) return [];
  // The normal half-pixel system origin is shared. Start with the cheapest
  // complete fits and verify the alternative quantization on a miss.
  const passes = ctx.longLine
    ? [
        ...(ctx.longFit &&
        ctx.longFit.breakAt > 6 &&
        ctx.longFit.breakAt < Math.round((ctx.R - ctx.L - 36) / ctx.f) - 5
          ? []
          : [[require('./edge-runs.cjs'), 'edge-search']]),
        [discover, 'character-search'],
        ...(ctx.longFit ? [[require('./short-run.cjs'), 'joint-pair']] : []),
        ...(!ctx.longFit ? [[require('./bookends.cjs'), 'separate-runs']] : []),
      ]
    : [
        [require('./bookends.cjs'), 'separate-runs'],
        [require('./edge-runs.cjs'), 'edge-search'],
        [require('./short-run.cjs'), 'joint-pair'],
        [discover, 'character-search'],
      ];
  for (const [fn, strategy] of passes) {
    let best, winner;
    for (const phases of ctx.longLine ? [8, 4] : [4, 8]) {
      const v = fn(ctx, phases);
      if (!v.length || v[0].error > 0.35 || v[0].maxError > 1.1) continue;
      if (!best || v[0].cost < best[0].cost) {
        best = v;
        winner = phases;
      }
      if (best[0].error <= 0.285 && best[0].maxError <= 0.8) break;
    }
    if (best) {
      data.mixInfo = { ...data.mixInfo, advance: best[0].latinWidth, strategy, phases: winner };
      return best;
    }
  }
  return [];
};
