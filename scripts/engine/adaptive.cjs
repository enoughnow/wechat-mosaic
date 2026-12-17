'use strict';
// Fallback for a measured rectangular block grid. The size of the glyph,
// source-to-screen resampling and the dimensions of each block are distinct.
const round3 = (n) => Math.round(n * 1000) / 1000;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const order = (a, b) => a.cost - b.cost;
const heightOf = (f) => f + Math.ceil(f / 3) + 2;

function shapes(box, g, opts) {
  const choices = [];
  const { bw, bh, cols, xg, yg } = g;
  const w = box.w,
    h = box.h;
  const approx = (h * 14) / 36;
  const length = opts.count || Math.round((w - (h * 2) / 3) / approx);
  const add = (f, n, s = 1, penalty = 0) => {
    if (f < 10 || f > 42 || n < 1 || n > 40 || (opts.fontSize && opts.fontSize !== f)) return;
    const bx = Math.round(bw / s),
      by = Math.round(bh / s);
    if (
      bx < 3 ||
      by < 3 ||
      bx > 28 ||
      by > 28 ||
      bx >= f ||
      by > f ||
      n * f < bx * (cols - 2.5) ||
      n * f > bx * (cols + 1)
    )
      return;
    const sx = s === 1 ? 1 : bw / bx,
      sy = s === 1 ? 1 : bh / by;
    if (Math.abs(sx - sy) > 0.08 * s || Math.abs(sx - s) > 0.09 * s) return;
    const dx = (box.x - xg + w * 0.5) / sx - n * f * 0.5;
    const dy = (box.y - yg + h * 0.5) / sy + 0.4 * f;
    const widthDiff = Math.abs(w / sx - n * f - 2 * Math.round((f * 12) / 14));
    const heightDiff = Math.abs(h / sy - Math.round((f * 36) / 14));
    const cost = widthDiff * 0.59 + heightDiff * 0.7 + penalty;
    if (!choices.some((m) => m.f === f && m.n === n && m.bx === bx && m.by === by && m.sx === sx))
      choices.push({ f, n, bx, by, sx, sy, dx: Math.round(dx), dy: Math.round(dy), cost });
  };
  if (!g.bubble) {
    const f = opts.fontSize || clamp(Math.round(Math.max(bw, bh) * 1.6), 10, 42);
    // Without the outline, measure the extent of the active rows too.
    const activeRows = g.ink.filter((row) => row.some((v) => v > 2)).length;
    const height = Math.round(Math.max(bh, (activeRows - 0.6) * bh));
    for (const size of new Set([f, f - 1, f + 1, height, height - 1, height + 1]))
      add(size, opts.count || Math.max(1, Math.round((cols * bw) / size)));
  } else {
    for (let f = 10; f <= 42; f++) {
      const n = opts.count || Math.round((w - 2 * Math.round((12 * f) / 14)) / f);
      if (Math.abs(f - approx) <= Math.max(3, approx * 0.21) || opts.fontSize) add(f, n);
      // A resized capture often still has integral source cells. Infer candidate
      // source sizes using cell periods and the independent bubble dimensions.
      const scale = h / Math.round((f * 36) / 14);
      if (scale < 0.55 || scale > 2.55 || Math.abs(scale - 1) < 0.04) continue;
      if (
        Math.abs(bw / scale - Math.round(bw / scale)) > 0.25 ||
        Math.abs(bh / scale - Math.round(bh / scale)) > 0.25
      )
        continue;
      const sn = opts.count || Math.round((w / scale - 2 * Math.round((12 * f) / 14)) / f);
      if (Math.abs(sn - length) > 1) continue;
      add(f, sn, scale, 1.5 + Math.abs(Math.log(scale)));
    }
  }
  return choices.sort(order);
}

// Integral alpha images allow arbitrary rectangular sums with four lookups.
function integral(pixels, f, count) {
  const h = heightOf(f),
    stride = f + 1,
    len = stride * (h + 1);
  const table = new Uint32Array(len * count);
  for (let id = 0, k = 0; id < count; id++) {
    for (let y = 1, pos = id * len + stride; y <= h; y++, pos += stride) {
      let t = 0;
      for (let x = 1; x <= f; x++) {
        t += pixels[k++];
        table[pos + x] = table[pos + x - stride] + t;
      }
    }
  }
  return { table, len, stride, h, count };
}

function project(g, shape, atlas, x, y) {
  const { bx, by, f, n } = shape;
  const { table, len, stride, h, count } = atlas;
  const { rows, cols } = g;
  const rate = 1 / (255 * bx * by);
  const out = [];
  for (let i = 0; i < n; i++) {
    const start = x + i * f;
    const first = Math.max(0, Math.floor(start / bx));
    const last = Math.min(cols, Math.ceil((start + f) / bx));
    if (first >= last) return null;
    const width = (last - first) * rows;
    const Q = new Float32Array(count * width);
    for (let c = first; c < last; c++) {
      const x1 = Math.max(0, c * bx - start),
        x2 = Math.min(f, (c + 1) * bx - start);
      for (let r = 0; r < rows; r++) {
        const y1 = clamp(r * by - y + f, 0, h) * stride,
          y2 = clamp((r + 1) * by - y + f, 0, h) * stride;
        if (y2 <= y1) continue;
        const a = y1 + x1,
          b = y1 + x2,
          d = y2 + x1,
          e = y2 + x2;
        for (let j = 0, k = (c - first) * rows + r; j < count * len; j += len, k += width)
          Q[k] = (table[j + e] - table[j + b] - table[j + d] + table[j + a]) * rate;
      }
    }
    out.push({ Q, width, lo: first * rows, hi: last * rows });
  }
  return out;
}

function decode(V, model, level, bias, m, beam) {
  const { target, valid, prior } = model;
  const prevIds = [];
  let paths = [{ id: 0, cost: 0 }];
  const obs = new Float32Array(target.length);
  for (let j = 0; j < obs.length; j++) obs[j] = Math.max(0, target[j] - bias);
  const rank = new Float64Array(m),
    costs = new Float64Array(m),
    links = new Int32Array(m);
  for (let i = 0; i < V.length; i++) {
    const { Q, width, lo, hi } = V[i],
      p = V[i - 1];
    const left = i ? Math.max(0, p.hi - lo) : 0;
    const end = i + 1 === V.length ? width : Math.min(hi, V[i + 1].lo) - lo;
    const partial = new Float32Array(paths.length * left);
    if (left)
      for (let j = 0; j < paths.length; j++)
        for (let k = 0; k < left; k++)
          partial[j * left + k] = p.Q[paths[j].id * p.width + lo - p.lo + k] * level - obs[k + lo];
    let keep = 0;
    for (let a = 0; a < m; a++) {
      let score = prior[a] * (beam > 10 ? 0.05 : 0.22);
      const at = a * width;
      for (let k = left; k < end; k++)
        if (valid[k + lo]) {
          const e = Q[at + k] * level - obs[k + lo];
          score += e * e;
        }
      let best = Infinity,
        link = 0;
      for (let j = 0; j < paths.length; j++) {
        let v = paths[j].cost;
        if (v >= best) continue;
        for (let k = 0; k < left; k++)
          if (valid[k + lo]) {
            const e = partial[j * left + k] + Q[at + k] * level;
            v += e * e;
            if (v >= best) break;
          }
        if (v < best) {
          best = v;
          link = j;
        }
      }
      links[a] = link;
      costs[a] = score += best;
      for (let k = end; k < width; k++)
        if (valid[k + lo]) {
          const e = Q[at + k] * level - obs[k + lo];
          if (e > 0) score += e * e;
        }
      rank[a] = score;
      if (keep >= beam && rank[prevIds[keep - 1]] <= score) continue;
      let j = keep < beam ? keep++ : keep - 1;
      while (j > 0 && rank[prevIds[j - 1]] > score) {
        prevIds[j] = prevIds[j - 1];
        j--;
      }
      prevIds[j] = a;
    }
    paths = prevIds
      .slice(0, keep)
      .map((id) => ({ id, cost: costs[id], parent: paths[links[id]] }))
      .sort(order);
  }
  const ids = Array(V.length);
  let node = paths[0];
  for (let i = ids.length - 1; i >= 0; i--) {
    ids[i] = node.id;
    node = node.parent;
  }
  return ids;
}

function score(V, model, ids) {
  const { target, valid, nominal, prior } = model;
  const pred = new Float32Array(target.length);
  let penalty = 0;
  for (let i = 0; i < V.length; i++) {
    const { Q, width, lo } = V[i];
    penalty += prior[ids[i]];
    for (let k = 0; k < width; k++) pred[lo + k] += Q[ids[i] * width + k];
  }
  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0,
    count = 0;
  for (let j = 0; j < pred.length; j++)
    if (valid[j]) {
      sx += pred[j];
      sy += target[j];
      sxx += pred[j] ** 2;
      sxy += pred[j] * target[j];
      count++;
    }
  const bias = clamp((sy * sxx - sx * sxy) / Math.max(0.0001, sxx * count - sx * sx), -0.65, 0.65);
  const level = clamp(
    (sxy - bias * sx) / Math.max(0.001, sxx),
    nominal * 0.67,
    Math.min(255, nominal * 1.25),
  );
  let sse = 0,
    mae = 0,
    peak = 0;
  for (let j = 0; j < pred.length; j++)
    if (valid[j]) {
      const d = Math.abs(Math.max(0, pred[j] * level + bias) - target[j]);
      sse += d * d;
      mae += d;
      peak = Math.max(peak, d);
    }
  return { ids, level, bias, pred, error: mae / count, peak, cost: (sse + 0.05 * penalty) / count };
}
// Screen a small common-character set at multiple baselines first. Only
// finalists use all glyphs and the wider beam. Neither pass uses a phrase list.
module.exports = function adaptive(box, opts, dict, render, progress = () => {}) {
  const { gridFit: g, kind } = box;
  if (!g || !render || g.rows < 2 || g.cols < 2 || g.cols * g.rows > 700) return null;
  const { chars, freq } = dict,
    size = g.cols * g.rows;
  const target = new Float32Array(size),
    valid = new Uint8Array(size);
  let observed = 0,
    active = 0,
    ysum = 0,
    mass = 0;
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const a = g.ink[r][c],
        k = c * g.rows + r;
      if (a === null) continue;
      target[k] = a;
      valid[k] = 1;
      observed++;
      if (a > 2) {
        active++;
        ysum += a * (r + 0.5);
        mass += a;
      }
    }
  }
  if (active < 4 || !mass || g.ink.filter((row) => row.some((x) => x > 2)).length < 2) return null;
  const nominal = kind === 'dark' ? 225 - g.bg : g.bg - 24;
  const prior = Float32Array.from({ length: chars.length }, (_, j) =>
    Math.log(1300000 / ((freq[j] || 0) + 150)),
  );
  const model = { target, valid, prior, nominal };
  const layouts = shapes(box, g, opts);
  if (!layouts.length) return null;
  const coarse = [],
    finals = [];
  const fonts = new Set(),
    sizes = new Set();
  const seedCount = opts.browser ? 850 : 1200;
  const m = Math.min(seedCount, chars.length);
  const better = (a, b) => a.cost + 0.007 * a.shape.cost - (b.cost + 0.007 * b.shape.cost);
  let count = 0;
  for (const shape of layouts.slice(0, 5)) {
    const { f, n, dx, dy, by } = shape;
    if (observed < 2.4 * n || (g.bubble && shape.cost > 5 && coarse.length && count >= 2)) continue;
    progress(0.1 + 0.1 * count, '比较本机字体与字号 · ' + f + ' px');
    const options = render(f, m, '', kind);
    sizes.add(f);
    for (const { key, label, data } of options) {
      const A = integral(data, f, m);
      fonts.add(label);
      const seed = [];
      const ymid = Math.round((ysum / mass) * by + 0.38 * f);
      const positions = new Set([dy, dy - 1, dy + 1, dy - 2, dy + 2, ymid, ymid - 1, ymid + 1]);
      const offsets = shape.cost < 0.5 ? [0] : [0, -1, 1];
      for (const shift of offsets)
        for (const y of positions) {
          const x = dx + shift;
          const V = project(g, shape, A, x, y);
          if (!V) continue;
          const ids = decode(V, model, nominal, 0, m, 4);
          const v = score(V, model, ids);
          seed.push({ ...v, key, label, x, y, shape });
        }
      seed.sort(order);
      coarse.push(...seed.slice(0, 2));
    }
    count++;
    coarse.sort(better);
    if (coarse[0]?.cost < 0.24 && coarse[0].peak < 1) break;
    if (count >= 2 && coarse[0]?.cost < 1.3) break;
  }
  if (!coarse.length) return null;
  // Compare more than one face if the first pass was inconclusive.
  const groups = new Map();
  for (const cand of coarse) {
    const id = cand.key + '-' + cand.shape.f;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(cand);
  }
  for (const pool of [...groups.values()].slice(0, 4)) {
    const {
      shape: { f },
      key,
      label,
    } = pool[0];
    progress(0.68, '复核候选 · ' + label + ' ' + f + ' px');
    const face = render(f, chars.length, key, kind)[0];
    if (!face) continue;
    const A = integral(face.data, f, chars.length);
    const seen = new Set();
    const candidates = [];
    for (const u of pool.slice(0, 2)) {
      const { shape, x, y } = u;
      const tests = [
        [x, y],
        [x, y + 1],
        [x, y - 1],
      ];
      if (u.cost > 0.28) tests.push([x - 1, y], [x + 1, y]);
      for (const [x1, y1] of tests) {
        const id = [x1, y1, shape.bx, shape.by].join('/');
        if (seen.has(id)) continue;
        seen.add(id);
        const V = project(g, shape, A, x1, y1);
        if (!V) continue;
        let fit = score(V, model, decode(V, model, nominal, 0, chars.length, 12));
        candidates.push({ ...fit, shape, key, label, x: x1, y: y1 });
      }
    }
    candidates.sort(better);
    for (const u of candidates.slice(0, 2)) {
      const { shape, x, y } = u;
      const V = project(g, shape, A, x, y);
      let fit = u;
      for (let i = 0; i < 2; i++) {
        const refined = score(V, model, decode(V, model, fit.level, fit.bias, chars.length, 72));
        if (refined.cost >= fit.cost) break;
        fit = refined;
      }
      const current = { ...fit, shape, x, y, key, label };
      if (!finals.length || better(current, finals[0]) < 0) {
        if (finals.length) delete finals[0].V;
        current.V = V;
      }
      finals.push(current);
      finals.sort(better);
    }
    if (finals[0]?.cost < 0.26 && finals[0].peak < 1) break;
  }
  if (!finals.length) return null;
  const best = finals[0];
  const { error, peak, level, bias, pred, shape, ids, V, key, label } = best;
  const { n, f, sx, sy, bx, by } = shape;
  const text = ids.map((i) => chars[i]).join('');
  const diagnostics = {
    box: [box.x, box.y, box.w, box.h],
    mode: kind,
    grid: {
      cols: g.cols,
      rows: g.rows,
      block: round3(g.bw),
      blockY: round3(g.bh),
      origin: [round3(g.xg), round3(g.yg)],
    },
    ink: g.ink,
    background: g.bg,
    metric: 'sampled_mae',
    error: round3(error),
    maxError: round3(peak),
    tried: { fonts: fonts.size, sizes: [...sizes] },
  };
  const support = observed / n;
  const reliable = error <= 0.53 && peak <= 1.65 && support >= 4.1;
  const fallback = support >= 6 && error <= 1.0 && peak < 3.6;
  if (!(reliable || fallback || (error < 0.32 && peak < 1.05 && support >= 3)))
    return {
      ...diagnostics,
      status: 'unmatched',
      text: null,
      note: '测到网格，但不同字体、字号或位置的模拟结果都缺少足够支持。',
    };
  const alt = finals.filter((v) => v !== best && v.cost <= best.cost + 0.13 && v.ids.length === n);
  const uncertain = [];
  const masked = [];
  const charOptions = V.map(({ Q, width, lo }, i) => {
    const order = [];
    for (let id = 0; id < chars.length; id++) {
      let cost = 0;
      for (let k = 0; k < width; k++)
        if (valid[lo + k]) {
          const d =
            Math.max(0, level * (pred[lo + k] + Q[id * width + k] - Q[ids[i] * width + k]) + bias) -
            target[lo + k];
          cost += d * d;
        }
      if (order.length >= 5 && order[4].cost <= cost) continue;
      let pos = order.length;
      while (pos > 0 && order[pos - 1].cost > cost) pos--;
      order.splice(pos, 0, { id, cost });
      if (order.length > 5) order.pop();
    }
    const close = alt.filter((a) => a.ids[i] !== ids[i]).map((v) => v.ids[i]);
    const options = [...new Set([ids[i], ...close, ...order.map((a) => a.id)])]
      .slice(0, 5)
      .map((k) => chars[k]);
    const ambiguous =
      order.length < 2 ||
      order[0].id !== ids[i] ||
      order[1].cost - order[0].cost < Math.max(2, 6 * best.cost) ||
      close.length > 0;
    if (ambiguous || !reliable || support < 4) {
      uncertain.push({ position: i + 1, options: options.slice(0, 3) });
      masked.push('□');
    } else masked.push(options[0]);
    return options.join('');
  });
  const scale = round3((sx + sy) / 2);
  return {
    ...diagnostics,
    text,
    charOptions,
    uncertain,
    masked: masked.join(''),
    status: !uncertain.length && error < 0.38 && peak < 1.05 && n >= 2 ? 'close' : 'review',
    model: ['adaptive', opts.browser ? 'Canvas' : key.startsWith('dw-') ? 'DirectWrite' : 'Pillow'],
    fontFamily: label,
    fontSize: f,
    scale,
    sourceBlock: [bx, by],
    note: '按实测网格比较本机字形。字体、字号和缩放为匹配假设，不能确认原始设置。',
  };
};
