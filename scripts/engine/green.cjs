'use strict';
// Single-line outgoing (light theme), approximately two tiles per full-width glyph.
// All templates contain only 3 x 3 pooled intensities, never font outlines.
function solveGreen(data, dict, progress) {
  'use strict';
  const { w, h, rgba } = data,
    rect = data.rect || { x: 0, y: 0, w, h };
  const ping = typeof progress === 'function' ? progress : () => {};
  const X0 = Math.max(0, Math.floor(rect.x)),
    Y0 = Math.max(0, Math.floor(rect.y)),
    X1 = Math.min(w, Math.ceil(rect.x + rect.w)),
    Y1 = Math.min(h, Math.ceil(rect.y + rect.h));
  const fail = (message) => ({ message });
  if (X1 - X0 < 12 || Y1 - Y0 < 10) return fail('请框选完整的一行绿色气泡，保留上下边缘。');
  const bytes = dict.green,
    base = dict.chars,
    chars = base + '+＋－／＝％·＆＃＄＊',
    N = chars.length,
    stride = 9 * N;
  if (!bytes || base.length !== 6016 || bytes.length !== 1980776)
    return fail('绿色字库不完整，请检查数据文件 green.bin.gz。');
  ping(0.015, '定位绿色气泡与马赛克边界');
  function intensity(pos) {
    const g = rgba[pos + 1];
    if (g < 58 || g > 248 || rgba[pos + 3] < 160) return -1;
    return Math.abs(rgba[pos] - g * 0.609 - 9.7) < 11 && Math.abs(rgba[pos + 2] - g * 0.618 - 9.45) < 11
      ? Math.max(0, 242 - g)
      : -1;
  }
  const xx = new Float64Array(w),
    yy = new Float64Array(h);
  let samples = 0;
  for (let y = Y0; y < Y1; y++) {
    let prev = -1;
    for (let x = X0, p = 4 * (y * w + X0); x < X1; x++, p += 4) {
      const v = intensity(p);
      if (v >= 0) {
        if (v > 9) samples++;
        if (prev >= 0 && Math.abs(v - prev) >= 3) xx[x] += Math.min(30, Math.abs(v - prev));
        if (y > Y0) {
          let u = intensity(p - 4 * w);
          if (u >= 0 && Math.abs(v - u) >= 3) yy[y] += Math.min(30, Math.abs(v - u));
        }
      }
      prev = v;
    }
  }
  if (samples < 40) return fail('没有检测到足够的绿色文字色块，请框选单行浅色微信气泡。');
  function phase(profile, lo, hi, b) {
    const hist = new Float64Array(b);
    let total = 0;
    for (let i = lo; i < hi; i++) {
      total += profile[i];
      hist[i % b] += profile[i];
    }
    let max = -1,
      offset = 0;
    for (let j = 0; j < b; j++) {
      const v = hist[j] + 0.22 * (hist[(j + b - 1) % b] + hist[(j + 1) % b]);
      if (v > max) {
        max = v;
        offset = j;
      }
    }
    return { offset, score: max / Math.max(total, 1) };
  }
  let bestGrid = null;
  const manual = data.block > 0 ? Math.round(data.block) : 0;
  if (manual && (manual < 5 || manual > 128)) return fail('请输入实际马赛克块宽，或设为自动。');
  for (let b = manual || 7; b <= (manual || 48); b++) {
    const px = phase(xx, X0, X1, b),
      py = phase(yy, Y0, Y1, b);
    const quality = px.score * 0.67 + py.score * 0.33;
    const val = quality * (1 + 0.1 * Math.log(b / 18)) + (b === 18 ? 0.035 : 0);
    if (!bestGrid || val > bestGrid.val) bestGrid = { b, px, py, val, quality };
  }
  const { b, px, py, quality } = bestGrid;
  if (!manual && quality < 0.32) return fail('绿色色块边界不清楚，请用原始截图，或填写实际块宽。');
  if (data.font > 0 && Math.abs(data.font / b - 2) > 0.2)
    return fail('绿色模型适合字宽约等于两格的截图，请检查字号和块宽。');
  const half = Math.floor(b * 0.5),
    radius = Math.max(1, Math.floor(b * 0.32));
  const hist = new Uint32Array(256);
  const tile = (left, top) => {
    hist.fill(0);
    const l = Math.max(0, left + half - radius),
      r = Math.min(w, left + half + radius),
      u = Math.max(0, top + half - radius),
      d = Math.min(h, top + half + radius);
    let mode = 0,
      max = 0;
    for (let y = u; y < d; y++) {
      for (let x = l, p = 4 * (y * w + l); x < r; x++, p += 4) {
        const v = intensity(p);
        if (v >= 0 && ++hist[v] > max) {
          mode = v;
          max = hist[v];
        }
      }
    }
    return max < 0.18 * Math.max(1, (r - l) * (d - u)) ? 0 : Math.max(0, mode - 0.5);
  };
  const xbase = px.offset + Math.floor((X0 - px.offset + half) / b) * b - b;
  const ybase = py.offset + Math.floor((Y0 - py.offset + half) / b) * b - b;
  const nx = Math.ceil((X1 - xbase - half) / b) + 1,
    ny = Math.ceil((Y1 - ybase - half) / b) + 1;
  const grid = [],
    rowmass = [];
  for (let j = 0; j < ny; j++) {
    const row = new Float32Array(nx);
    let m = 0;
    for (let i = 0; i < nx; i++) {
      const v = tile(xbase + i * b, ybase + j * b);
      row[i] = v;
      if (i > 0 && i < nx - 1) m += v;
    }
    rowmass.push(m);
    grid.push(row);
  }
  if (ny < 3 || nx < 3) return fail('框选范围太小，建议保留文字周围的绿色背景。');
  let ycenter = 1,
    high = -1;
  for (let j = 1; j < ny - 1; j++) {
    const val = rowmass[j] + 0.4 * (rowmass[j - 1] + rowmass[j + 1]);
    if (val > high) {
      high = val;
      ycenter = j;
    }
  }
  const row = grid.slice(ycenter - 1, ycenter + 2);
  const table = new Float32Array(nx * 3);
  let left = nx,
    right = -1,
    covered = 0;
  for (let i = 0; i < nx; i++) {
    const v = row[0][i] + row[1][i] + row[2][i];
    for (let j = 0; j < 3; j++) table[3 * i + j] = row[j][i];
    if (v >= 10) {
      left = Math.min(left, i);
      right = Math.max(right, i);
      if (v >= 40) covered++;
    }
  }
  if (right <= left || covered < 1) return fail('请框选打码的文字部分，避免包含多行或头像。');
  const span = right - left + 1,
    count = Math.floor(data.count || span / 2);
  if (count < 1 || count > 96) return fail('请框选单行短消息，每次最多识别 96 个全角字符。');
  if (Math.abs(span - count * 2) > 3)
    return fail('字数和色块列数差异过大，请改用自动字数，或调整框选范围。');
  const phases = [
    [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 13.5, 14, 14.5, 15, 16, 17],
    [0, 2, 4, 6, 8, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15],
  ];
  const weights = new Float32Array(N),
    pairs = Array.from({ length: N }, () => new Map());
  for (let i = 0; i < N; i++) {
    const f = dict.freq[i] || 0;
    weights[i] = i < 9 || i >= base.length ? 6 : Math.log(5000000 / (f + 150));
  }
  for (let j = 32 * stride; j + 4 < bytes.length; j += 5) {
    const a = bytes[j] + 256 * bytes[j + 1],
      c = bytes[j + 2] + 256 * bytes[j + 3];
    if (a < N && c < N) pairs[a].set(c, bytes[j + 4] / 14);
  }
  const decompress = Float32Array.from({ length: 256 }, (_, i) => (i / 18.25) ** 2);
  const cache = new Map();
  function lookup(model, offset) {
    const key = model * 200 + Math.round(2 * offset);
    if (cache.has(key)) return cache.get(key);
    const points = phases[model];
    let j = 0;
    while (j < 15 && points[j + 1] <= offset) j++;
    const mix = j === 15 ? 0 : Math.max(0, (offset - points[j]) / (points[j + 1] - points[j]));
    const k = (model * 16 + j) * stride;
    const f = new Float32Array(stride);
    if (!mix) for (let a = 0; a < stride; a++) f[a] = decompress[bytes[k + a]];
    else
      for (let a = 0; a < stride; a++)
        f[a] = decompress[bytes[k + a]] * (1 - mix) + decompress[bytes[k + a + stride]] * mix;
    cache.set(key, f);
    return f;
  }
  const configurations = [];
  const ratio = rowmass[ycenter + 1] / (rowmass[ycenter - 1] + 0.001);
  const models = ratio < 0.33 ? [1] : ratio > 0.62 ? [0] : [0, 1];
  const starts = new Set([left, right - count * 2]);
  if (span > 2 * count + 1) starts.add(left + 1);
  for (const origin of starts) {
    const t = new Float32Array((count * 2 + 1) * 3);
    for (let j = 0; j < t.length; j++) t[j] = table[origin * 3 + j] || 0;
    const separators = new Set();
    for (let i = 1; i < count - 1; i++) {
      const k = 6 * i + 3;
      if (t[k] + t[k + 1] + t[k + 2] + t[k + 3] + t[k + 4] + t[k + 5] < 145) separators.add(i);
    }
    for (const model of models)
      for (const x of phases[model]) {
        for (const delta of [0, 0.5]) {
          if (delta > 0 && x + (count - 1) * delta > 18.5 && !separators.size) continue;
          for (const adjust of delta && separators.size ? [0, -2.5, -2, -3] : [0]) {
            let off = x;
            const offsets = [];
            for (let i = 0; i < count; i++) {
              offsets.push(off);
              off += delta;
              if (separators.has(i)) off += adjust;
            }
            if (Math.min(...offsets) < -1 || Math.max(...offsets) > 19) continue;
            configurations.push({ origin, model, t, offsets });
          }
        }
      }
  }
  if (!configurations.length) return fail('字宽和网格未对齐，建议重新框选。');
  ping(0.12, '按字宽、笔画分布和符号间距检索候选字');
  // The centre column belongs to one glyph. At a shared boundary we add
  // neighbouring glyph intensities before comparing them to the screenshot.
  const sq = (x) => x * x;
  function decode(cfg, limit, beam) {
    const t = cfg.t,
      q = cfg.offsets.map((k) => lookup(cfg.model, k));
    const cands = [],
      back = [];
    let costs = null,
      last = null;
    const center = new Float32Array(N),
      key = new Float32Array(N);
    const ids = new Uint16Array(N);
    for (let i = 0; i < count; i++) {
      const z = q[i],
        u = 6 * i;
      for (let k = 0, p = 0; k < N; k++, p += 9) {
        ids[k] = k;
        center[k] =
          sq(z[p + 3] - t[u + 3]) + sq(z[p + 4] - t[u + 4]) + sq(z[p + 5] - t[u + 5]) + 6 * weights[k];
        let val = center[k];
        for (let j = 0; j < 3; j++) {
          const a = z[p + j] - t[u + j],
            r = z[p + 6 + j] - t[u + 6 + j];
          if (a > 0 || !i) val += a * a;
          if (r > 0 || i === count - 1) val += r * r;
        }
        key[k] = val;
      }
      // Quickselect enough admissible candidates before sorting the beam.
      let low = 0,
        hi = N - 1;
      while (low < hi) {
        const pv = key[ids[(low + hi) >>> 1]];
        let l = low,
          r = hi;
        while (l <= r) {
          while (key[ids[l]] < pv) l++;
          while (key[ids[r]] > pv) r--;
          if (l <= r) {
            const temp = ids[l];
            ids[l++] = ids[r];
            ids[r--] = temp;
          }
        }
        if (limit <= r) hi = r;
        else if (limit >= l) low = l;
        else break;
      }
      const cut = ids.slice(0, limit);
      cands.push(cut);
      const next = new Float64Array(limit),
        prev = new Uint16Array(limit);
      const prior = i ? cands[i - 1] : null,
        pq = q[i - 1];
      for (let j = 0; j < limit; j++) {
        const k = cut[j],
          p = 9 * k;
        const a = z[p] - t[u],
          d = z[p + 1] - t[u + 1],
          f = z[p + 2] - t[u + 2];
        let edge = a * a + d * d + f * f;
        if (i) {
          edge = Infinity;
          for (let ii = 0; ii < beam; ii++) {
            const bidx = last[ii],
              l = prior[bidx],
              off = l * 9 + 6;
            let cost = costs[bidx] + sq(a + pq[off]) + sq(d + pq[off + 1]) + sq(f + pq[off + 2]);
            if (cost < edge + 75) {
              cost -= 5 * (pairs[l].get(k) || 0);
              if (cost < edge) {
                edge = cost;
                prev[j] = bidx;
              }
            }
          }
        }
        next[j] =
          center[k] +
          edge +
          (i === count - 1
            ? sq(z[p + 6] - t[u + 6]) + sq(z[p + 7] - t[u + 7]) + sq(z[p + 8] - t[u + 8])
            : 0);
      }
      back.push(prev);
      costs = next;
      last = Array.from({ length: limit }, (_, k) => k).sort((a, b) => next[a] - next[b]);
    }
    const pick = new Uint16Array(count);
    let index = last[0];
    for (let j = count - 1; j >= 0; j--) {
      pick[j] = cands[j][index];
      index = back[j][index];
    }
    return { cfg, pick, value: costs[last[0]] };
  }
  const scan = [];
  for (let i = 0; i < configurations.length; i++) {
    scan.push(decode(configurations[i], 110, 38));
    if (i % 4 === 0) ping(0.13 + (0.67 * (i + 1)) / configurations.length, '比对不同网格起点和字间距');
  }
  scan.sort((a, b) => a.value - b.value);
  const finalists = scan
    .slice(0, Math.min(6, scan.length))
    .map((r, i) => {
      ping(0.82 + 0.02 * i, '核对整句色块及相邻字符');
      return decode(r.cfg, 440, 130);
    })
    .sort((a, b) => a.value - b.value);
  const { cfg, pick } = finalists[0],
    q = cfg.offsets.map((k) => lookup(cfg.model, k));
  const residual = Float32Array.from(cfg.t, (x) => -x);
  let text = '';
  for (let i = 0; i < count; i++) {
    text += chars[pick[i]];
    for (let j = 0; j < 9; j++) residual[6 * i + j] += q[i][pick[i] * 9 + j];
  }
  const error = residual.reduce((s, r) => s + Math.abs(r), 0) / residual.length;
  if (error > 8) return fail('绿色字样与当前模型偏差较大，建议选取原尺寸、完整的一行气泡。');
  const alts = [];
  for (let i = 0; i < count; i++) {
    const z = q[i],
      best = pick[i],
      rank = [];
    for (let k = 0; k < N; k++) {
      let val = 6 * weights[k];
      if (i) val -= 5 * (pairs[pick[i - 1]].get(k) || 0);
      if (i + 1 < count) val -= 5 * (pairs[k].get(pick[i + 1]) || 0);
      for (let j = 0; j < 9; j++) val += sq(residual[6 * i + j] - z[9 * best + j] + z[9 * k + j]);
      rank.push({ k, val });
    }
    rank.sort((a, b) => a.val - b.val);
    alts.push(
      chars[best] +
        rank
          .filter((r) => r.k !== best)
          .slice(0, 4)
          .map((r) => chars[r.k])
          .join(''),
    );
  }
  ping(1, '已完成绿色气泡比对');
  return {
    text,
    error,
    alts,
    cols: count * 2 + 1,
    rows: 3,
    block: b,
    message:
      (error > 3 || quality < 0.6 ? '匹配较弱，请逐字检查。' : '') +
      '按绿色通道和常用词频排序，空格与半角符号仅供参考。',
  };
}

module.exports = solveGreen;
