'use strict';
function solveRed(data, dict, progress) {
  'use strict';
  const info = typeof progress === 'function' ? progress : () => {};
  const { w, h, rgba } = data,
    ro = data.rect || { x: 0, y: 0, w, h };
  const limit = (x, a, b) => (x < a ? a : x > b ? b : x),
    left = limit(Math.floor(ro.x), 0, w),
    top = limit(Math.floor(ro.y), 0, h),
    right = limit(Math.ceil(ro.x + ro.w), 0, w),
    bottom = limit(Math.ceil(ro.y + ro.h), 0, h);
  const fail = (message) => ({ message }),
    redAt = (i) =>
      rgba[i + 3] >= 128 &&
      rgba[i] >= 105 &&
      rgba[i] - rgba[i + 1] > 14 &&
      rgba[i] - rgba[i + 2] > 11 &&
      Math.abs(rgba[i + 1] - rgba[i + 2]) < 45;
  if (Number(data.count) > 1)
    return fail('红笔模式只对单个汉字进行比对。请单独框选一个字，并保留周边色块。');
  if (right - left < 7 || bottom - top < 7) return fail('选区太小。请保留红笔和周边几个完整色块。');
  info(0.02, '定位红笔区域');
  let l = right,
    r = left,
    t = bottom,
    b = top,
    nr = 0,
    nb = 0;
  const bgHist = new Int32Array(256);
  for (let y = top; y < bottom; y++)
    for (let x = left, i = 4 * (y * w + left); x < right; x++, i += 4) {
      if (redAt(i)) {
        l = Math.min(l, x);
        r = Math.max(r, x + 1);
        t = Math.min(t, y);
        b = Math.max(b, y + 1);
        nr++;
      } else if (
        rgba[i] > 188 &&
        Math.abs(rgba[i] - rgba[i + 1]) < 3 &&
        Math.abs(rgba[i] - rgba[i + 2]) < 4
      ) {
        bgHist[rgba[i]]++;
        nb++;
      }
    }
  if (nr < 12 || r - l < 5 || b - t < 5)
    return fail('没有检测到成片红色。请框选带红笔的马赛克，普通文字可切换到相应模式。');
  if (nb < 4) return fail('缺少浅色背景参照。请扩大选区，保留文字旁的空白。');
  let bg = 250;
  for (let k = 189; k <= 255; k++) if (bgHist[k] > bgHist[bg]) bg = k;
  const edge = [new Map(), new Map()],
    runs = new Map(),
    sum = [0, 0];
  const eq = (i, j) =>
    rgba[i] === rgba[j] && rgba[i + 1] === rgba[j + 1] && rgba[i + 2] === rgba[j + 2];
  function record(m, k, v) {
    m.set(k, (m.get(k) || 0) + v);
  }
  const scan = (dir, a0, a1, c0, c1) => {
    const step = dir ? 4 * w : 4;
    for (let c = c0; c < c1; c++) {
      let x = a0,
        i = dir ? 4 * (x * w + c) : 4 * (c * w + x),
        prev = 0;
      while (x < a1) {
        let end = x + 1;
        while (end < a1 && eq(i, i + (end - x) * step)) end++;
        const len = end - x,
          on = redAt(i);
        if (len >= 2 && on && x > a0 && end < a1) record(runs, len, 1);
        if (len >= 2 && prev >= 2 && (on || redAt(i - step))) {
          const m = Math.max(
            Math.abs(rgba[i] - rgba[i - step]),
            Math.abs(rgba[i + 1] - rgba[i - step + 1]),
          );
          if (m >= 3) {
            record(edge[dir], x, 1);
            sum[dir]++;
          }
        }
        prev = len;
        x = end;
        i += step * len;
      }
    }
  };
  scan(0, Math.max(0, l - 3), Math.min(w, r + 3), t, b);
  scan(1, Math.max(0, t - 3), Math.min(h, b + 3), l, r);
  if (Math.min(...sum) < 2) return fail('红色区域缺少规则色块边缘。请使用带方块马赛克的原始截图。');
  const phase = (dir, B) => {
    let peak = -1,
      p = 0;
    for (let a = 0; a < B; a += Number.isInteger(B) ? 1 : 0.5) {
      let q = 0;
      for (const [k, v] of edge[dir]) if (Math.round(a + B * Math.round((k - a) / B)) === k) q += v;
      if (q > peak) {
        peak = q;
        p = a;
      }
    }
    return [p, peak / sum[dir]];
  };
  const fixed = Number(data.block) > 0 ? Math.round(Number(data.block) * 2) / 2 : 0;
  if (fixed < 0 || fixed > 96) return fail('方块边长超出支持范围，建议先用自动检测。');
  const mx = Math.min(48, Math.ceil(Math.min(r - l, b - t) * 0.65));
  let best = -1,
    B = 0,
    px = 0,
    py = 0;
  const runMax = Math.max(1, ...runs.values());
  for (let q = fixed || 2; q <= (fixed || mx); q += 0.5) {
    const [a, f] = phase(0, q),
      [c, g] = phase(1, q);
    const hit = (((runs.get(Math.floor(q)) || 0) + (runs.get(Math.ceil(q)) || 0)) * 0.5) / runMax;
    const merit = (f + g) * 0.32 + hit * 0.36;
    if (merit > best) {
      B = q;
      px = a;
      py = c;
      best = merit;
    }
  }
  if (B < 2 || B > 96 || best < 0.37)
    return fail('没有找到稳定的方块间距。请用未缩放的截图，或手动指定方块边长。');
  const xg = (i) => Math.round(px + B * i),
    yg = (i) => Math.round(py + B * i);
  const xl = Math.floor((l - px + 0.5) / B),
    xr = Math.ceil((r - px - 0.5) / B),
    yt = Math.floor((t - py + 0.5) / B),
    yb = Math.ceil((b - py - 0.5) / B);
  const nx = xr - xl,
    ny = yb - yt;
  if (nx * ny > 600 || nx < 2 || ny < 2)
    return fail('请单独框选一个有红笔遮挡的汉字，在边缘多留一格。');
  function cell(gx, gy) {
    const m = new Map();
    const x0 = limit(xg(xl + gx), 0, w),
      x1 = limit(xg(xl + gx + 1), 0, w),
      y0 = limit(yg(yt + gy), 0, h),
      y1 = limit(yg(yt + gy + 1), 0, h);
    let k = 0,
      v = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0, i = 4 * (w * y + x); x < x1; x++, i += 4) {
        const c = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
        record(m, c, 1);
        if (m.get(c) > v) {
          v = m.get(c);
          k = c;
        }
      }
    const R = k >> 16,
      G = (k >> 8) & 255;
    return { gx, gy, R, diff: Math.max(0, R - G), conf: v / Math.max(1, (x1 - x0) * (y1 - y0)) };
  }
  const grid = Array.from({ length: ny * nx }, (_, i) => cell(i % nx, Math.floor(i / nx)));
  const ratio = grid
    .filter((o) => o.diff > 53 && o.conf > 0.4)
    .map((o) => (bg - o.R) / o.diff)
    .sort((a, b) => a - b);
  if (!ratio.length) return fail('红笔和背景的色差太小，无法分离残余笔画。');
  const slope = limit(ratio[Math.floor(0.32 * ratio.length)], -0.1, 0.45);
  const contrast = limit(Math.max(210, ...grid.map((o) => o.diff)), 150, 255);
  const measure = (o) => {
    const d = bg - o.R - slope * o.diff - 0.15;
    o.d = d < 1.2 ? 0 : d;
    o.red = limit(o.diff / contrast, 0, 1);
    return o;
  };
  grid.forEach(measure);
  const cells = grid.filter((o) => o.d > 4 && o.d < 175 && o.conf > 0.45);
  if (cells.length < 3) return fail('分离红笔后，含深色痕迹的完整色块不足。无法可靠列出候选字。');
  const thr = Math.max(4, Math.max(...cells.map((o) => o.d)) * 0.055);
  const visible = cells.filter((o) => o.d > thr);
  const clusters = [],
    rest = new Set(visible);
  for (const src of visible) {
    if (!rest.delete(src)) continue;
    const cc = [src];
    for (let k = 0; k < cc.length; k++)
      for (const to of rest)
        if (Math.max(Math.abs(cc[k].gx - to.gx), Math.abs(cc[k].gy - to.gy)) <= 1) {
          cc.push(to);
          rest.delete(to);
        }
    clusters.push(cc);
  }
  const mass = (cc) => cc.reduce((s, c) => s + c.d, 0);
  clusters.sort((a, b) => mass(b) - mass(a));
  const cc = clusters[0];
  if (cc.length < 3 || mass(cc) < 58 || cc.filter((o) => o.red < 0.06).length < 2)
    return fail('红色覆盖后能辨别的深色笔画过少，无法给出可信的候选字。');
  if (clusters.length > 1 && mass(clusters[1]) > mass(cc) * 0.47 && clusters[1].length > 2)
    return fail('选区中有多个深色区域。请分别框选一个字。');
  const minX = Math.min(...cc.map((o) => o.gx)),
    maxX = Math.max(...cc.map((o) => o.gx)),
    minY = Math.min(...cc.map((o) => o.gy)),
    maxY = Math.max(...cc.map((o) => o.gy));
  const spanX = maxX - minX + 1,
    spanY = maxY - minY + 1;
  if (spanX > 2.15 * spanY || spanY > 2.6 * spanX || Math.max(spanX, spanY) > 13)
    return fail('可见痕迹范围与单个汉字不符。请缩小选区，或核对方块间距。');
  const x0 = Math.max(0, minX - 1),
    x1 = Math.min(nx, maxX + 2),
    y0 = Math.max(0, minY - 1),
    y1 = Math.min(ny, maxY + 2);
  const cols = x1 - x0,
    rows = y1 - y0;
  if (Math.min(cols, rows) < 3 || rows * cols < 11)
    return fail('可用色块太少。请扩大选区，保留文字周围的浅色背景。');
  const cells2 = grid.filter(
    (o) => o.gx >= x0 && o.gx < x1 && o.gy >= y0 && o.gy < y1 && o.conf > 0.28,
  );
  for (const c of cells2) {
    c.x = c.gx - x0;
    c.y = c.gy - y0;
    c.hi = c.d + (bg - 29) * c.red;
    const interior = c.x > 0 && c.y > 0 && c.x < cols - 1 && c.y < rows - 1;
    c.rank = (interior ? 100 : 0) + (c.red < 0.008 ? 70 : 0) + c.d - 90 * c.red;
  }
  cells2.sort((a, b) => b.rank - a.rank);
  info(0.08, '按背景色分离红笔和深色痕迹');
  const chars = dict.chars,
    forms = [];
  const size = Number(data.font) || 0;
  if (!chars || !dict.raw || dict.raw.length < 594 * chars.length)
    return fail('没有读到字模，请检查本地字模。');
  forms.push({ raw: dict.raw, fs: 21, sw: 22, base: 20, n: chars.length, index: null });
  if (dict.red && dict.red.length) {
    const buf = dict.red;
    let off = 0;
    while (off + 3 < buf.length) {
      const n = buf[off] | (buf[off + 1] << 8),
        fs = buf[off + 2];
      off += 3;
      if (n < 1 || fs < 10 || fs > 29 || off + n * (2 + 27 * (fs + 1)) > buf.length) break;
      const index = new Uint16Array(n);
      for (let j = 0; j < n; j++, off += 2) index[j] = buf[off] | (buf[off + 1] << 8);
      const stop = off + n * 27 * (fs + 1);
      forms.push({ raw: buf.subarray(off, stop), fs, sw: fs + 1, base: 21, n, index });
      off = stop;
    }
  }
  const estimated = B * (0.6 * spanX + 0.4 * spanY);
  const scale = size || (estimated > 23 + Math.max(2, B * 0.8) || estimated < 15 ? estimated : 0);
  if (size && (estimated > size * 1.65 || estimated < size * 0.45))
    return fail('字号与可见痕迹范围相差太大，请改用自动字号。');
  const low = new Float32Array(9),
    high = new Float32Array(9),
    mid = new Float32Array(9);
  for (let j = 0; j < 9; j++) {
    low[j] = bg - Math.pow(Math.pow(bg, 2.2) * (1 - j / 8) + (Math.pow(29, 2.2) * j) / 8, 1 / 2.2);
    high[j] = ((bg - 29) * j) / 8;
    mid[j] = 0.5 * (low[j] + high[j]);
  }
  const N = cells2.length,
    lo = new Float32Array(N),
    hi = new Float32Array(N),
    red = new Float32Array(N);
  for (let j = 0; j < N; j++) {
    lo[j] = cells2[j].d;
    hi[j] = cells2[j].hi;
    red[j] = cells2[j].red;
  }
  // Every visible cell constrains an interval. Red can only obscure ink, never restore it.
  const result = new Map();
  for (let fi = 0; fi < forms.length; fi++) {
    const f = forms[fi],
      { sw, fs, raw, n, base } = f,
      stride = 27 * sw;
    if (size >= 20 && size <= 23 && fs !== size && fi !== 0) continue;
    const bin = scale ? Math.round((2 * B * fs) / scale) / 2 : B;
    if (bin < 1.5 || bin > 15) continue;
    const centreX = (fs - cols * bin) * 0.5,
      centreY = base - 0.37 * fs - 0.5 * rows * bin;
    const rad = Math.max(4, Math.min(8, Math.ceil(bin * 0.95)));
    info(0.09 + (0.88 * fi) / forms.length, '初筛 ' + fs + ' 像素字模');
    // First pass over the dictionary uses integral images, then resample the shortlist.
    const scenarios = [];
    const pitch = sw + 1,
      integ = new Float32Array(28 * pitch);
    for (let dy = Math.round(centreY) - rad; dy <= Math.round(centreY) + rad; dy++)
      for (let dx = Math.round(centreX) - rad; dx <= Math.round(centreX) + rad; dx++) {
        const boxes = new Int16Array(N * 4);
        for (let k = 0; k < N; k++) {
          const c = cells2[k],
            l = limit(Math.round(dx + c.x * bin), 0, sw),
            r = limit(Math.round(dx + (c.x + 1) * bin), 0, sw);
          const t = limit(Math.round(dy + c.y * bin), 0, 27) * pitch,
            b = limit(Math.round(dy + (c.y + 1) * bin), 0, 27) * pitch;
          boxes[k * 4] = t + l;
          boxes[k * 4 + 1] = b + r;
          boxes[k * 4 + 2] = b + l;
          boxes[k * 4 + 3] = t + r;
        }
        scenarios.push({ boxes, dx, dy });
      }
    const picks = [];
    for (let z = 0; z < n; z++) {
      const id = f.index ? f.index[z] : z,
        code = chars.charCodeAt(id);
      if (!(code >= 0x3400 && code <= 0x9fff)) continue;
      for (let y = 0, o = z * stride; y < 27; y++) {
        let sum = 0;
        for (let x = 1, i = pitch * (y + 1) + 1; x <= sw; x++, i++, o++) {
          sum += mid[raw[o]];
          integ[i] = sum + integ[i - pitch];
        }
      }
      let rank = Infinity,
        sel;
      for (let j = 0; j < scenarios.length; j++) {
        const box = scenarios[j].boxes;
        let s = 0;
        for (let k = 0, q = 0; k < N; k++, q += 4) {
          const val =
            (integ[box[q]] + integ[box[q + 1]] - integ[box[q + 2]] - integ[box[q + 3]]) / (bin * bin);
          const delta = val < lo[k] ? val - lo[k] : val > hi[k] ? val - hi[k] : 0;
          const exp = val * (1 - red[k]) - lo[k];
          s += delta * delta + 0.02 * exp * exp;
          if (s >= rank) break;
        }
        if (s < rank) {
          rank = s;
          sel = scenarios[j];
        }
      }
      picks.push({ z, id, rank, cx: sel.dx, cy: sel.dy });
    }
    picks.sort((a, b) => a.rank - b.rank);
    const keep = picks.slice(0, fi ? 95 : 150);
    info(0.09 + (0.88 * (fi + 0.28)) / forms.length, '复核未遮挡的色块');
    const samples = [...new Set([1.5, 2, 1].map((t) => Math.max(2, Math.round(bin / t))))];
    for (const m of samples) {
      const step = bin / m,
        inc = step === 1 ? 1 : 0.5;
      const nx = Math.floor((2 * rad) / inc) + 1,
        ny = nx;
      const axis = (ctr, count, dim) => {
        const start = Math.round(ctr) - rad;
        const table = [],
          map = new Map(),
          index = new Uint16Array(nx * count * 2);
        for (let j = 0; j < count; j++)
          for (let i = 0; i < nx; i++)
            for (let end = 0; end < 2; end++) {
              const x = start + j * bin + i * inc + end * step,
                key = Math.round(x * 1000);
              let id = map.get(key);
              if (id === undefined) {
                const ind = [];
                for (let d = 0; d < m; d++) {
                  const q = Math.floor(x + d * step + 1e-6);
                  if (q >= 0 && q < dim) ind.push(q);
                }
                id = table.length;
                map.set(key, id);
                table.push(ind);
              }
              index[(j * nx + i) * 2 + end] = id;
            }
        return { table, index, start, len: table.length };
      };
      const X = axis(centreX, cols, sw),
        Y = axis(centreY, rows, 27);
      const surX = new Float32Array(X.len * 27 * 2),
        pool = new Float32Array(X.len * Y.len * 2);
      const ki = new Uint16Array(nx * N * 2),
        kj = new Uint16Array(ny * N * 2);
      for (let i = 0; i < nx; i++)
        for (let k = 0; k < N; k++) {
          const c = cells2[k];
          for (let z = 0; z < 2; z++) {
            ki[(i * N + k) * 2 + z] = X.index[(c.x * nx + i) * 2 + z] * 2;
            kj[(i * N + k) * 2 + z] = Y.index[(c.y * ny + i) * 2 + z] * X.len * 2;
          }
        }
      const val = new Float32Array(N * 8);
      function error(p, q, g, cut, absolute = false) {
        const a = (1 - p) * (1 - q),
          b = p * (1 - q),
          c = (1 - p) * q,
          d = p * q;
        let s = 0,
          u = 0;
        for (let j = 0, k = 0; j < N; j++, k += 8) {
          const A = val[k] * a + val[k + 2] * b + val[k + 4] * c + val[k + 6] * d;
          const D = val[k + 1] * a + val[k + 3] * b + val[k + 5] * c + val[k + 7] * d;
          const z = A + (D - A) * g,
            err = z < lo[j] ? lo[j] - z : z > hi[j] ? z - hi[j] : 0;
          if (absolute) {
            if (z > 1 || lo[j] > 1) {
              s += err;
              u++;
            }
          } else {
            const est = z * (1 - red[j]) - lo[j];
            s += err * err + (red[j] > 0.001 ? 0.02 * est * est : 0);
            if (s >= cut) break;
          }
        }
        return absolute ? s / Math.max(1, u) : s;
      }
      for (let a = 0; a < keep.length; a++) {
        const { z, id, cx, cy } = keep[a],
          o = z * stride;
        for (let j = 0; j < X.len; j++) {
          const xs = X.table[j];
          for (let y = 0, ix = j * 2; y < 27; y++, ix += 2 * X.len) {
            let h = 0,
              l = 0;
            const off = o + y * sw;
            for (let k = 0; k < xs.length; k++) {
              const u = raw[off + xs[k]];
              h += high[u];
              l += low[u];
            }
            surX[ix] = h;
            surX[ix + 1] = l;
          }
        }
        for (let j = 0; j < Y.len; j++) {
          const ys = Y.table[j];
          for (let x = 0, ix = 2 * j * X.len; x < X.len; x++, ix += 2) {
            let h = 0,
              l = 0;
            for (let k = 0; k < ys.length; k++) {
              let u = 2 * (ys[k] * X.len + x);
              h += surX[u];
              l += surX[u + 1];
            }
            pool[ix] = h / (m * m);
            pool[ix + 1] = l / (m * m);
          }
        }
        let best = result.get(id)?.score ?? 1e7,
          err = Infinity;
        for (let yy = 0; yy < ny; yy++)
          for (let xx = 0; xx < nx; xx++) {
            if (
              a >= 12 &&
              (Math.abs(cx - X.start - xx * inc) > 3.5 || Math.abs(cy - Y.start - yy * inc) > 3.5)
            )
              continue;
            let floor = 0,
              f0 = 0,
              f1 = 0,
              f2 = 0,
              f3 = 0;
            for (let j = 0; j < N; j++) {
              const ix = (xx * N + j) * 2,
                iy = (yy * N + j) * 2,
                off = j * 8;
              const i0 = ki[ix],
                i1 = ki[ix + 1],
                j0 = kj[iy],
                j1 = kj[iy + 1];
              val[off] = pool[i0 + j0];
              val[off + 1] = pool[i0 + j0 + 1];
              val[off + 2] = pool[i1 + j0];
              val[off + 3] = pool[i1 + j0 + 1];
              val[off + 4] = pool[i0 + j1];
              val[off + 5] = pool[i0 + j1 + 1];
              val[off + 6] = pool[i1 + j1];
              val[off + 7] = pool[i1 + j1 + 1];
              const lowbound = Math.min(val[off + 1], val[off + 3], val[off + 5], val[off + 7]),
                highbound = Math.max(val[off], val[off + 2], val[off + 4], val[off + 6]);
              const delta =
                lowbound > hi[j] ? lowbound - hi[j] : highbound < lo[j] ? lo[j] - highbound : 0;
              floor += delta * delta;
              // Completely white cells must stay effectively blank at a common sampling phase.
              if (lo[j] === 0 && red[j] < 0.001) {
                f0 += val[off + 1];
                f1 += val[off + 3];
                f2 += val[off + 5];
                f3 += val[off + 7];
                if (Math.min(f0, f1, f2, f3) > 3.0) {
                  floor = Infinity;
                  break;
                }
              }
              if (floor >= best) break;
            }
            if (floor >= best) continue;
            let bp = 0,
              bq = 0,
              bg1 = 0,
              local = best;
            for (let g = 0; g <= 1; g += 0.5)
              for (let p = 0; p <= 1; p += 0.125)
                for (let q = 0; q <= 1; q += 0.125) {
                  const e = error(p, q, g, local);
                  if (e < local) {
                    local = e;
                    bp = p;
                    bq = q;
                    bg1 = g;
                  }
                }
            if (local < best) {
              best = local;
              err = error(bp, bq, bg1, Infinity, true);
            }
          }
        if (Number.isFinite(err)) result.set(id, { id, score: best, error: err, fs });
      }
    }
  }
  const ordered = [...result.values()].sort((a, b) => a.score - b.score);
  info(1, '已核对单字候选');
  if (!ordered.length || ordered[0].error > 14 || ordered[0].score > 150 * cc.length)
    return fail('剩余深色痕迹与常用单字字形不够吻合，无法可靠辨认。');
  const lead = ordered[0];
  const alts = ordered
    .filter((o) => o.score < Math.max(lead.score * 4.5, lead.score + 160))
    .slice(0, 5)
    .map((o) => chars[o.id])
    .join('');
  return {
    text: chars[lead.id],
    error: lead.error,
    alts: [alts],
    cols,
    rows,
    block: B,
    message: '按单个汉字比对。红笔可能盖住笔画，候选仅供参考，误差按超出遮挡范围的部分计算。',
  };
}

module.exports = solveRed;
