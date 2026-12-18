'use strict';
function solveDark(data, dict, progress) {
  'use strict';
  const { w: W, h: H, rgba: img } = data,
    { chars, freq } = dict;
  const rect = data.rect || { x: 0, y: 0, w: W, h: H },
    green = data.mode === 'green';
  const report = typeof progress === 'function' ? progress : () => {};
  const clip = (v, a, b) => Math.min(b, Math.max(a, v)),
    sq = (x) => x * x,
    at = (x, y) => 4 * (x + W * y);
  const median = (a) => a.sort((a, b) => a - b)[a.length >> 1];
  function bubble(x, y) {
    const i = at(x, y),
      r = img[i],
      g = img[i + 1],
      b = img[i + 2];
    return green
      ? r >= 20 && r < 244 && g > r + 4 && Math.abs(r - b) < 13
      : r >= 34 && r < 238 && Math.abs(r - g) < 6 && Math.abs(r - b) < 9;
  }
  if (data.mode === 'light') return lightFit(data, dict, report);
  const bad = { message: '没定位到单行马赛克。请框住一条完整气泡，保留四周边缘。' };
  const card = rect.card;
  if (card) {
    const raw = dict.card21;
    const { n, start, xg, yg, cols, rows } = card;
    const gw = 22,
      gh = 27,
      N = chars.length;
    if (raw?.length !== N * gw * gh || !data.canMix?.())
      return { message: '卡片字形需 Windows 原生渲染。' };
    return sample({
      small: false,
      f: 21,
      step: 1.5,
      B: 13.5,
      base: yg + 20,
      raw,
      gw,
      gh,
      N,
      n,
      start,
      xg,
      yg,
      cols,
      rows,
      spanStart: start,
      spanWidth: n * 21,
      val: (x, y) => img[at(x, y)] - 47,
    });
  }
  const X0 = clip(Math.round(rect.x), 0, W - 1),
    X1 = clip(Math.round(rect.x + rect.w), 1, W),
    Y0 = clip(Math.round(rect.y), 0, H - 1),
    Y1 = clip(Math.round(rect.y + rect.h), 1, H);
  if (X1 - X0 < 8 || Y1 - Y0 < 4) return bad;
  report(0.01, '定位气泡与色块网格');
  // Only long nearly flat spans can vote for the centre of a mosaic.
  let peak = 0,
    px = 0,
    py = 0;
  for (let y = Y0; y < Y1; y++) {
    let score = 0,
      mid = 0;
    for (let x = X0; x < X1; ) {
      let i = at(x, y),
        v = green ? 242 - img[i + 1] : img[i] - 47,
        x0 = x++;
      if (v < 6 || !bubble(x0, y)) continue;
      while (
        x < X1 &&
        img[at(x, y)] === img[i] &&
        img[at(x, y) + 1] === img[i + 1] &&
        img[at(x, y) + 2] === img[i + 2]
      )
        x++;
      if (x - x0 >= 6) {
        const m = Math.min(x - x0, 20) * (Math.min(v, 85) + 12);
        mid += (m * (x + x0 - 1)) / 2;
        score += m;
      }
    }
    if (!score) continue;
    const s = score * (1 - (0.42 * Math.abs(2 * y - Y0 - Y1)) / (Y1 - Y0));
    if (s > peak) {
      peak = s;
      px = Math.round(mid / score);
      py = y;
    }
  }
  if (!peak || !bubble(px, py)) return bad;
  function scan(x, y) {
    let l = x,
      r = x + 1;
    while (l > 0 && bubble(l - 1, y)) l--;
    while (r < W && bubble(r, y)) r++;
    return [l, r];
  }
  const [left, right] = scan(px, py);
  let tt = [],
    bb = [];
  for (let x = left + 5; x < right - 5; x += Math.max(1, Math.floor((right - left) / 50))) {
    let t = py,
      b = t + 1;
    while (t > 0 && py - t < 70 && bubble(x, t - 1)) t--;
    while (b < H && b - py < 70 && bubble(x, b)) b++;
    tt.push(t);
    bb.push(b);
  }
  if (!tt.length) return bad;
  let top = median(tt),
    bottom = median(bb);
  // A mosaic stroke can also cover part of a green bubble's exterior. Estimate
  // the fractional edge coverage from the green-on-white background contrast.
  if (green) {
    const t = [],
      b = [];
    for (let x = left + 9; x < right - 9; x += 2) {
      let hi = py,
        lo = py;
      for (let y = top; y < py; y++) lo -= clip((250 - img[at(x, y)]) / 93, 0, 1);
      for (let y = py; y < bottom; y++) hi += clip((250 - img[at(x, y)]) / 93, 0, 1);
      t.push(lo);
      b.push(hi);
    }
    if (t.length) {
      top = Math.round(median(t));
      bottom = Math.round(median(b));
    }
  }
  const height = bottom - top;
  let ls = [],
    rs = [];
  for (let y = top + 3; y < bottom - 3; y++) {
    if (!bubble(px, y)) continue;
    const [l, r] = scan(px, y);
    if (green) {
      let left = px,
        right = px;
      for (let x = l; x < px; x++) left -= clip((250 - img[at(x, y)]) / 93, 0, 1);
      for (let x = px; x < r; x++) right += clip((250 - img[at(x, y)]) / 93, 0, 1);
      ls.push(Math.round(left));
      rs.push(Math.round(right));
    } else {
      ls.push(l);
      rs.push(r);
    }
  }
  if (!ls.length) return bad;
  const L = median(ls),
    R = median(rs),
    small = data.font
      ? Math.abs(data.font - 14) < 2
      : data.block
        ? Math.abs(data.block - 9) < 1
        : height < 44;
  const f = small ? 14 : 21,
    step = f / 14,
    B = step * 9,
    base = top + (small ? 24 : 35),
    textLeft = L + (small ? 12 : 17);
  const raw = small ? dict.raw14 : dict.raw,
    gw = small ? 16 : 22,
    gh = small ? 16 : 27;
  if (
    !raw ||
    Math.abs(height - 36 * step) > 5 ||
    (data.block && Math.abs(data.block - B) > 0.75) ||
    (data.font && Math.abs(data.font - f) > 1.5)
  )
    return { message: '未匹配到内置字号和网格。请保留完整气泡，使用原始大小的截图。' };
  const N = Math.min(chars.length, Math.floor(raw.length / (gw * gh))),
    n = Math.round(data.count || (R - L - 24 * step) / f);
  if (n < 1 || N < 1 || n * f > R - L + f) return bad;
  const start =
    !green && Math.abs(R - L - n * f - 24 * step) <= 3
      ? R - n * f - 24 * step + (small ? 12 : 17)
      : textLeft;
  const val = (x, y) => (green ? 242 - img[at(x, y) + 1] : img[at(x, y)] - 47);
  const hx = new Float64Array(W),
    hy = new Float64Array(H);
  for (let y = Math.max(2, top + 4); y < Math.min(H - 2, bottom - 3); y++)
    for (let x = Math.max(2, L + 4); x < Math.min(W - 2, R - 3); x++) {
      const v = val(x, y),
        l = val(x - 1, y),
        u = val(x, y - 1);
      if (v !== l && v === val(x + 2, y) && l === val(x - 2, y) && l >= -3 && v >= -3)
        hx[x] += Math.min(15, Math.abs(v - l));
      if (v !== u && v === val(x, y + 2) && u === val(x, y - 2) && u >= -3 && v >= -3)
        hy[y] += Math.min(15, Math.abs(v - u));
    }
  function phase(hist, lo, hi, pivot) {
    let best = -1,
      pos = 0;
    for (let i = 0; i < 2 * B; i += small ? 2 : 1) {
      const origin = pivot - i * 0.5;
      let cost = 0;
      for (let a = origin + Math.ceil((lo - origin) / B) * B; a < hi; a += B)
        cost += hist[Math.ceil(a)] || 0;
      if (cost > best) {
        best = cost;
        pos = origin;
      }
    }
    return pos;
  }
  // Do not derive the observed extent from the rounded full-width count.
  // The tail of variable-width text can reach into one more measured column.
  const autoWidth = !green && !data.count && data.canMix?.() && R - L - 24 * step !== f * n;
  const spanStart = autoWidth ? textLeft : start;
  const spanWidth = autoWidth ? R - L - 24 * step : f * n;
  let xg = phase(hx, L + 4, R - 3, spanStart),
    yg = phase(hy, top + 4, bottom - 3, base - (small ? 12 : 17));
  let cols = Math.ceil((spanStart + spanWidth - xg) / B),
    rows = Math.ceil((base + 2 - yg) / B);
  if (cols < 1 || rows < 1 || rows > 4) return bad;
  return sample({
    small,
    f,
    step,
    B,
    base,
    raw,
    gw,
    gh,
    N,
    n,
    start,
    xg,
    yg,
    cols,
    rows,
    spanStart,
    spanWidth,
    val,
    L,
    R,
  });
  function sample({
    small,
    f,
    step,
    B,
    base,
    raw,
    gw,
    gh,
    N,
    n,
    start,
    xg,
    yg,
    cols,
    rows,
    spanStart,
    spanWidth,
    val,
    L,
    R,
  }) {
    const levels = green
      ? [242, 157, 159].map((bg) =>
          Array.from(
            { length: 9 },
            (_, i) => bg - (bg ** 1.41 + ((22.85 ** 1.41 - bg ** 1.41) * i) / 8) ** (1 / 1.41),
          ),
        )
      : [
          [0, 56, 82, 102, 121, 137, 151, 165, 178],
          [0, 57, 83, 105, 123, 139, 154, 167, 181],
        ];
    const C = levels.length,
      K = rows * C,
      size = cols * K;
    const obs = new Float64Array(size),
      valid = new Uint8Array(size);
    let good = 0;
    // A short bright stroke can survive just outside the mosaic brush.
    // Count only repeated, flat RGB spans on adjacent scan lines. Neither a
    // bright fragment nor an unpainted background is a replacement tile.
    const retained = [];
    function stableTile(x1, y1, x2, y2) {
      const width = x2 - x1,
        height = y2 - y1;
      if (width < B * 0.75 || height < B * 0.75) return;
      const colors = new Map();
      for (let y = y1; y < y2; y++) {
        for (let x = x1; x < x2; ) {
          const start = x++,
            p = at(start, y),
            rgb = (img[p] << 16) | (img[p + 1] << 8) | img[p + 2];
          while (
            x < x2 &&
            img[at(x, y)] === img[p] &&
            img[at(x, y) + 1] === img[p + 1] &&
            img[at(x, y) + 2] === img[p + 2]
          )
            x++;
          const run = x - start;
          if (run < 0.6 * width || !bubble(start, y) || val(start, y) <= 0 || val(start, y) >= 163)
            continue;
          let band = colors.get(rgb);
          if (!band || band.end !== y - 1) {
            band = { p, area: 0, lines: 0 };
            colors.set(rgb, band);
          }
          band.area += run;
          band.end = y;
          band.lines++;
          if (
            band.lines >= Math.max(3, Math.ceil(height * 0.55)) &&
            band.area >= width * height * 0.55
          )
            return band.p;
        }
      }
    }
    // Prefer a flat horizontal run on the inner edge of the first and last rows.
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const i = c * K + r * C;
        let x1 = Math.max(0, Math.ceil(xg + B * c)),
          x2 = Math.min(W, Math.ceil(xg + B * (c + 1)));
        let y1 = Math.max(0, Math.ceil(yg + B * r)),
          y2 = Math.min(H, Math.ceil(yg + B * (r + 1)));
        let best = -1,
          j = 0,
          damaged = false;
        for (let y = y1; y < y2; y++) {
          const dist = Math.abs(y - (base - (small ? 5 : 8)));
          for (let x = x1; x < x2; ) {
            const x0 = x++,
              p = at(x0, y),
              v = val(x0, y);
            while (
              x < x2 &&
              img[at(x, y)] === img[p] &&
              img[at(x, y) + 1] === img[p + 1] &&
              img[at(x, y) + 2] === img[p + 2]
            )
              x++;
            if (v >= (green ? 191 : 102) && x - x0 <= 6) damaged = true;
            // A narrow, still-flat portion of a terminal tile is evidence too.
            const edge = !green && (c === 0 || c === cols - 1);
            const minimum = edge ? Math.max(3, Math.floor(B * 0.25)) : B * 0.4;
            if (v < 0 || v >= (green ? 201 : 163) || x - x0 < minimum) continue;
            const weight = x - x0 - 0.05 * dist + (v > 0 ? B : 0) + Math.min(1, v / 50);
            if (weight > best) {
              best = weight;
              j = p;
            }
          }
        }
        if (best <= 0) continue;
        if (damaged) {
          if (green) continue;
          const sample = stableTile(x1, y1, x2, y2);
          if (sample === undefined) continue;
          j = sample;
          retained.push({ column: c + 1, row: r + 1, ink: img[j] - 47 });
        }
        for (let ch = 0; ch < C; ch++) {
          const value = green
            ? [242, 157, 159][ch] - img[j + [1, 0, 2][ch]]
            : img[j + 2 * ch] - 47 - ch;
          valid[i + ch] = 1;
          obs[i + ch] = Math.max(value, 0);
          good++;
        }
      }
    // A fractional lattice can project a terminal column that starts
    // entirely beyond the last painted pixel. A bare gutter there is not
    // a measured zero. Keep every column with actual tile evidence.
    if (
      !green &&
      cols > 1 &&
      Math.ceil(xg + (cols - 1) * B) >= Math.ceil(spanStart + spanWidth) &&
      !obs.subarray(size - K).some((v) => v > 0)
    ) {
      for (let k = size - K; k < size; k++) {
        good -= valid[k];
        valid[k] = 0;
      }
    }
    if (good < Math.max(2, size * 0.45)) return bad;
    const result = fit(data, dict, report, {
      green,
      small,
      f,
      step,
      B,
      base,
      raw,
      gw,
      gh,
      N,
      n,
      start,
      xg,
      yg,
      cols,
      rows,
      levels,
      C,
      K,
      size,
      obs,
      valid,
      good,
      L,
      R,
    });
    if (result.sampling && retained.length) result.sampling.retained = retained;
    return result;
  }
}

function lightFit(data, dict, report) {
  const {
    bg,
    bb,
    ink,
    blueInk,
    xg,
    yg,
    cols,
    rows,
    bw: B,
    bh,
    base,
    count: n,
    start,
    f,
  } = data.rect.measured;
  const gamma = data.gamma || 1.45;
  const levels = [bg, bb].map((v, c) =>
    Array.from(
      { length: 9 },
      (_, i) => v - (v ** gamma + (((25 + c) ** gamma - v ** gamma) * i) / 8) ** (1 / gamma),
    ),
  );
  const C = 2,
    K = rows * C,
    size = cols * K;
  const obs = new Float64Array(size),
    valid = new Uint8Array(size);
  let good = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (ink[r][c] === null) continue;
      const j = c * K + r * C;
      obs[j] = ink[r][c];
      obs[j + 1] = blueInk[r][c];
      valid[j] = valid[j + 1] = 1;
      good += 2;
    }
  const raw = dict['raw' + f],
    N = Math.min(dict.chars.length, Math.floor(raw.length / 256));
  const result = fit(data, dict, report, {
    green: false,
    light: true,
    small: true,
    f,
    step: 1,
    B,
    bh,
    base,
    raw,
    gw: 16,
    gh: 16,
    N,
    n,
    start,
    xg,
    yg,
    cols,
    rows,
    levels,
    C,
    K,
    size,
    obs,
    valid,
    good,
    L: data.rect.x,
    R: data.rect.x + data.rect.w,
  });
  // A different blending curve is sometimes enough to reverse two close
  // glyphs. Retain a disagreement even when the new rendering improves.
  if (
    !data.gamma &&
    n <= 8 &&
    result.error > 0.36 &&
    result.error < 0.9 &&
    !result.detail.terms.length
  ) {
    const other = lightFit({ ...data, gamma: 1.41, canMix: false }, dict, report);
    if (other?.text) {
      const [best, next] = other.error < result.error ? [other, result] : [result, other];
      if (best.text !== next.text && next.error < best.error + 0.32) best.detail.other = next.text;
      return best;
    }
  }
  return result;
}

// All colour profiles solve the same sparse adjacent-column fitting problem.
// Integer light grids integrate the actual width and height independently.
function fit(
  data,
  dict,
  report,
  {
    green,
    light = false,
    small,
    f,
    step,
    B,
    bh = B,
    base,
    raw,
    gw,
    gh,
    N,
    n,
    start,
    xg,
    yg,
    cols,
    rows,
    levels,
    C,
    K,
    size,
    obs,
    valid,
    good,
    L,
    R,
  },
) {
  const { chars, freq } = dict;
  const bad = { message: '有效色块与字形范围没有对齐。' };
  const clip = (v, a, b) => Math.min(b, Math.max(a, v)),
    sq = (x) => x * x;
  const nx = light ? B : 9,
    ny = light ? bh : 9,
    area = nx * ny,
    subtract = green || light;
  const prior = Float32Array.from({ length: N }, (_, k) =>
    Math.log(1300000 / ((freq[k] || 0) + 150)),
  );
  const dark = !light && !green;
  const shiftX = xg - start,
    shiftY = yg - base + (small ? 13 : 20);
  const layout = (offset = 0, width = gw, nSlots = n, keepEdge = dark && !small && width === gw) =>
    Array.from({ length: nSlots }, (_, i) => {
      // At 150% the baseline starts at a half pixel. The last antialiased
      // column sometimes belongs to the bubble even though the first does not.
      const list = [];
      const relative = i * f - offset - shiftX;
      const first = Math.max(0, Math.floor((relative - nx * step) / B));
      const stop = Math.min(cols, Math.ceil((relative + width) / B));
      for (let c = first; c < stop; c++) {
        const xs = [];
        const ix = shiftX + c * B - i * f + offset;
        for (let t = 0; t <= nx; t++) {
          const x = Math.floor(ix + t * step);
          xs.push(
            x >= 0 &&
              x < width &&
              (data.rect?.card || i > 0 || x > 0) &&
              (i + 1 < nSlots || keepEdge || x < width - 1)
              ? x
              : -1,
          );
        }
        if (xs.some((x) => x >= 0)) list.push({ c, xs });
      }
      return { list, lo: list[0]?.c * K, hi: (list.at(-1)?.c + 1) * K, len: list.length * K };
    });
  const gx = layout();
  if (gx.some((g) => !g.len)) return bad;
  // The working set depends on the measured rows, channels and overlaps.
  // Five float32 coefficients per sample per glyph for a full pass.
  const passBytes = gx.reduce((sum, g) => sum + g.len, 0) * N * 20;
  if (passBytes > 512 * 1024 * 1024)
    return { message: '当前网格的字形采样超出内存预算，请分段选取。' };
  // A glyph projects only onto neighbouring columns. Store the four bilinear
  // coefficients per covered colour sample to reuse for many grid phases.
  function basis(dy, gx = layout(), raw = dict.raw, N = prior.length, digit = 0, width = gw) {
    // digit is the alphabet size for a non-CJK variable slot, zero for CJK.
    const Y = new Float32Array(N * width * K * 2);
    for (let r = 0; r < rows; r++) {
      const yy = Array.from({ length: ny + 1 }, (_, j) =>
        Math.floor(shiftY + dy + bh * r + step * j),
      ).map((y) => (y < 0 || y >= gh ? -1 : y * width));
      for (let ch = 0; ch < C; ch++) {
        const lut = levels[ch];
        for (let a = 0; a < N; a++) {
          const base = a * width * gh;
          for (let x = 0; x < width; x++) {
            let sum = 0;
            for (let j = 1; j < ny; j++) if (yy[j] >= 0) sum += lut[raw[base + yy[j] + x]];
            const ix = ((a * width + x) * K + r * C + ch) * 2;
            Y[ix] = sum + (yy[0] < 0 ? 0 : lut[raw[base + yy[0] + x]]);
            Y[ix + 1] = sum + (yy[ny] < 0 ? 0 : lut[raw[base + yy[ny] + x]]);
          }
        }
      }
    }
    const cache = new Map();
    return gx.map(({ lo, hi, len, list }, index) => {
      const key = list.map((p) => p.xs.join(',')).join(';');
      let A = cache.get(key);
      if (!A) {
        A = new Float32Array(N * len * 4);
        for (let j = 0; j < list.length; j++) {
          const xx = list[j].xs,
            mid = xx
              .slice(1, nx)
              .filter((x) => x >= 0)
              .map((x) => x * K * 2),
            s = xx[0] * K * 2,
            e = xx[nx] * K * 2;
          for (let a = 0; a < N; a++)
            for (let k = 0; k < K; k++) {
              const p = (a * width * K + k) * 2;
              let t = 0,
                u = 0;
              for (let b = 0; b < mid.length; b++) {
                t += Y[p + mid[b]];
                u += Y[p + mid[b] + 1];
              }
              const v = t + (s < 0 ? 0 : Y[p + s]),
                w = u + (s < 0 ? 0 : Y[p + s + 1]),
                m = t + (e < 0 ? 0 : Y[p + e]),
                q = u + (e < 0 ? 0 : Y[p + e + 1]);
              const b = (a * len + j * K + k) * 4;
              A[b] = v / area;
              A[b + 1] = (m - v) / area;
              A[b + 2] = (w - v) / area;
              A[b + 3] = (q - m - w + v) / area;
            }
        }
        cache.set(key, A);
      }
      return { A, lo, hi, len, digit, Q: new Float32Array(len * N) };
    });
  }
  // Sparse Viterbi search. Shared columns close when their right glyph arrives.
  // The bounded frontier uses an admissible estimate for not-yet-closed columns.
  function project(V, p, m) {
    const [x, y, sx, sy, z] = p,
      target = new Float32Array(size),
      maximum = new Float32Array(size);
    for (let k = 0; k < size; k++)
      if (valid[k]) target[k] = Math.max(0, obs[k] + (subtract ? -z : z));
    for (const { A, Q, len, lo, digit, word } of V) {
      for (let k = 0; k < len; k++) {
        const j = lo + k,
          c = Math.floor(j / K),
          r = Math.floor((j % K) / C),
          a = x + c * sx,
          b = y + r * sy;
        if (!valid[j]) continue;
        let mx = 0;
        for (let h = k; h < (word ? 1 : digit || m) * len; h += len) {
          const i = 4 * h;
          const v = A[i] + a * A[i + 1] + b * A[i + 2] + a * b * A[i + 3];
          Q[h] = v;
          if (v > mx) mx = v;
        }
        maximum[j] = mx;
      }
    }
    return { target, maximum };
  }
  function solve(V, p, maxCount, beam, alpha) {
    const n = V.length;
    const { target, maximum } = project(V, p, maxCount);
    let m = maxCount;
    let cost = new Float64Array(m),
      ids = [],
      paths = [];
    for (let i = 0; i < n; i++) {
      const { Q, len, lo, hi } = V[i],
        prev = V[i - 1];
      m = V[i].word ? 1 : V[i].digit || maxCount;
      const left = i ? Math.max(0, prev.hi - lo) : 0,
        own = i + 1 < n ? Math.min(len, V[i + 1].lo - lo) : len;
      const values = new Float64Array(m),
        parents = new Int32Array(m),
        bounds = new Float64Array(m);
      const edge = ids.length;
      let active = new Float32Array(edge * left);
      if (i)
        for (let k = 0; k < edge; k++)
          for (let j = 0; j < left; j++)
            active[k * left + j] = prev.Q[ids[k] * prev.len + lo - prev.lo + j] - target[lo + j];
      for (let a = 0; a < m; a++) {
        const q0 = a * len;
        let cur = V[i].word || V[i].digit ? 0 : prior[a] * alpha;
        for (let b = left; b < own; b++) cur += sq(Q[q0 + b] - target[lo + b]);
        if (i) {
          let best = Infinity,
            id = -1;
          for (let k = 0; k < edge; k++) {
            let sc = cost[ids[k]];
            if (sc >= best) continue;
            for (let j = 0; j < left; j++) {
              const d = active[k * left + j] + Q[q0 + j];
              sc += d * d;
              if (sc >= best) break;
            }
            if (sc < best) {
              best = sc;
              id = ids[k];
            }
          }
          cur += best;
          parents[a] = id;
        }
        values[a] = cur;
        for (let b = own; b < len; b++) {
          const d = target[lo + b] - Q[q0 + b];
          if (d < 0) cur += d * d;
          else if (d > maximum[lo + b]) cur += sq(d - maximum[lo + b]);
        }
        bounds[a] = cur;
      }
      paths.push(parents);
      cost = values;
      ids = [];
      const keep = i + 1 === n ? 1 : beam;
      for (let a = 0; a < m; a++) {
        if (ids.length === keep && bounds[ids[keep - 1]] <= bounds[a]) continue;
        let j = ids.length;
        if (j < keep) ids.push(a);
        else j--;
        while (j > 0 && bounds[ids[j - 1]] > bounds[a]) {
          ids[j] = ids[j - 1];
          j--;
        }
        ids[j] = a;
      }
      ids.sort((u, v) => cost[u] - cost[v]);
    }
    let k = ids[0],
      path = new Array(n);
    for (let i = n - 1; i >= 0; i--) {
      path[i] = k;
      k = paths[i][k];
    }
    return path;
  }
  function refine(V, path, initial) {
    const n = V.length;
    const M = new Float64Array(size * 4);
    for (let i = 0; i < n; i++) {
      const { lo, len, A } = V[i];
      for (let j = 0; j < len * 4; j++) M[4 * lo + j] += A[4 * len * path[i] + j];
    }
    const p = initial.slice(),
      anchor = light
        ? [0.64, initial[1], 0.008, -0.012, 0.48]
        : small
          ? [0.81, initial[1], 0.009, -0.02, 0.44]
          : [0.395, initial[1], -0.0035, -0.021, 0.48],
      reg = [25, 2, 4000, 300, 8];
    const low = [-0.18, -0.14, -0.018, -0.1, 0.23],
      high = [1.2, 1.16, 0.018, 0.1, 0.72];
    function measure(grad) {
      let maxError = 0,
        excess = 0;
      let sse = 0,
        abs = 0;
      for (let k = 0; k < size; k++)
        if (valid[k]) {
          const q = k * 4,
            c = Math.floor(k / K),
            r = Math.floor((k % K) / C),
            x = p[0] + c * p[2],
            y = p[1] + r * p[3];
          const d =
            M[q] +
            x * M[q + 1] +
            y * M[q + 2] +
            x * y * M[q + 3] +
            (subtract ? p[4] : -p[4]) -
            obs[k];
          if (obs[k] === 0 && d < 0) continue;
          maxError = Math.max(maxError, Math.abs(d));
          excess += sq(Math.max(0, Math.abs(d) - 0.55));
          sse += d * d;
          abs += Math.abs(d);
          if (grad) {
            const a = M[q + 1] + y * M[q + 3],
              b = M[q + 2] + x * M[q + 3],
              jac = [a, b, c * a, r * b, subtract ? 1 : -1];
            for (let i = 0; i < 5; i++) {
              for (let j = 0; j < 5; j++) grad[i][j] += jac[i] * jac[j];
              grad[i][5] -= d * jac[i];
            }
          }
        }
      return {
        maxError,
        excess,
        p: p.slice(),
        path,
        score:
          sse +
          (light ? 0.22 : 0.06) *
            path.reduce((acc, a, i) => acc + (V[i].word || V[i].digit ? 0 : prior[a]), 0),
        error: abs / good,
      };
    }
    for (let iteration = 0; iteration < 6; iteration++) {
      const mat = Array.from({ length: 5 }, () => new Float64Array(6));
      measure(mat);
      for (let i = 0; i < 5; i++) {
        mat[i][i] += reg[i];
        mat[i][5] += reg[i] * (anchor[i] - p[i]);
      }
      for (let i = 0; i < 5; i++)
        for (let j = 0; j < 5; j++)
          if (j !== i) {
            let d = mat[j][i] / mat[i][i];
            for (let k = i; k < 6; k++) mat[j][k] -= d * mat[i][k];
          }
      for (let i = 0; i < 5; i++) p[i] = clip(p[i] + mat[i][5] / mat[i][i], low[i], high[i]);
    }
    return measure(null);
  }
  const variants = [];
  let transition;
  // A 150% scaled grid samples every 1.5 device pixels. Rounding a
  // 13.5-pixel cell to its bounds does not determine the sampling lattice.
  // Search fractional origins before spending a full dictionary pass.
  function searchDark() {
    const m = Math.min(2300, N);
    const trials = [];
    const ySeeds = [0.045, 0.195, 0.325, 0.48, 0.62, 0.78, 0.95];
    const ix = small ? [0.78, 0.41] : [0.395];
    const ys = small ? [0, -1, 1] : [0, -1.5, 0.5, -1, -0.5, 1];
    const xs = small ? [0] : [0, -0.5, 0.5, -1];
    const rating = (t) => t.score + t.excess * 1.5;
    const byFit = (a, b) => rating(a) - rating(b);
    const strong = (t) => t && t.maxError < 0.67 && t.error < 0.295;
    function examine(dx, dy, xSeeds) {
      const g = dx === 0 ? gx : layout(dx);
      if (g.some((cell) => !cell.len)) return;
      const V = basis(dy, g, raw, m);
      const rough = [];
      for (const x of xSeeds)
        for (const y of ySeeds) {
          const p = small ? [x, y, 0.009, -0.024, 0.43] : [x, y, -0.0034, -0.025, 0.48];
          const path = solve(V, p, m, 36, 0.15);
          rough.push({ ...refine(V, path, p), dx, dy });
        }
      rough.sort(byFit);
      trials.push(...rough.slice(0, 3));
      trials.sort(byFit);
    }
    report(0.08, '测量字形与色块的相对位置');
    for (let i = 0; i < xs.length; i++) {
      for (const dy of ys) examine(xs[i], dy, ix);
      report(0.08 + (0.3 * (i + 1)) / xs.length, '核对色块的水平和垂直采样位置');
      if (strong(trials[0])) break;
    }
    if (!small && !strong(trials[0])) {
      // A nonstandard horizontal interpolation weight can hide the
      // correct vertical position in the first pass. Always retry the
      // zero-horizontal-offset family as well as the highest scoring fits.
      const pending = new Set(ys.map((dy) => '0,' + dy));
      for (const a of trials.slice(0, 6)) pending.add(a.dx + ',' + a.dy);
      for (const key of pending) {
        const [dx, dy] = key.split(',').map(Number);
        examine(dx, dy, [0.16, 0.57, 0.85]);
      }
    }
    report(0.42, '用完整字库复核候选');
    // Keep the large basis for just the winning phase. Other projections
    // can be reconstructed from their two offsets.
    let leader;
    const phases = new Set();
    for (const a of trials) {
      const key = a.dx + ',' + a.dy;
      if (phases.has(key)) continue;
      phases.add(key);
      const same = trials.filter((t) => t.dx === a.dx && t.dy === a.dy);
      const V = basis(a.dy, a.dx === 0 ? gx : layout(a.dx), raw, N);
      for (const seed of same.slice(0, 3)) {
        let trial = seed;
        for (let i = 0; i < 3; i++) {
          const path = solve(V, trial.p, N, i ? 118 : 72, 0.08);
          const next = { ...refine(V, path, trial.p), dx: a.dx, dy: a.dy };
          if (rating(next) >= rating(trial) - 1e-5) break;
          trial = next;
        }
        variants.push(trial);
        if (!leader || rating(trial) < rating(leader)) {
          if (leader) delete leader.V;
          leader = trial;
          leader.V = V;
        }
      }
      if (strong(leader) || phases.size >= 3) break;
    }
    // Compare the alternate right boundary if the rasterizer may have
    // clipped the final bearing. Only the last glyph projection changes.
    if (!small && (leader.error > 0.265 || leader.maxError > 0.55)) {
      const last = layout(leader.dx, gw, n, false).at(-1);
      if (last.len) {
        const V = leader.V.slice();
        V[n - 1] = basis(leader.dy, [last], raw, N)[0];
        const seeds = [leader.p, ...ySeeds.map((y) => [0.395, y, -0.0034, -0.025, 0.48])];
        const pool = seeds.map((p) => refine(V, solve(V, p, m, 38, 0.15), p)).sort(byFit);
        for (let trial of pool.slice(0, 2)) {
          for (let i = 0; i < 3; i++) {
            const next = refine(V, solve(V, trial.p, N, i ? 118 : 72, 0.08), trial.p);
            if (rating(next) >= rating(trial) - 1e-5) break;
            trial = next;
          }
          variants.push({ ...trial, V, dx: leader.dx, dy: leader.dy, clipped: true });
        }
      }
    }
    variants.sort(byFit);
    // Also keep close paths reached before refinement to detect ambiguous
    // characters. These hypotheses never replace the selected full fit.
    variants.push(...trials.slice(0, 10));
  }
  if (data.rect?.card) {
    variants.push(
      ...require('./fit-card.cjs')({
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
        extend: !data.count && xg + cols * B - start - f * n >= 7,
      }),
    );
    if (!variants.length) return bad;
  } else if (dark) {
    const ctx = {
      project,
      cols,
      rows,
      step,
      levels,
      base,
      yg,
      good,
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
    };
    const searchLatin = () => require('./mixed-dark.cjs')(ctx);
    const enabled = !data.count && n >= 2 && data.canMix?.();
    const drift = Math.abs(R - L - 24 * step - f * n);
    const hasRoom = enabled && f === 21 && rows >= 2 && cols >= 3 && good >= size * 0.8;
    const long = hasRoom && n >= 15;
    if (long) {
      ctx.longLine = true;
      ctx.longFit = require('./align-line.cjs')(ctx);
      transition = ctx.longFit?.breakAt;
      if (ctx.longFit?.plain) variants.push(ctx.longFit.plain);
      data.mixInfo = { width: R - L - 36 };
    }
    const early = enabled && drift > 1 && !long;
    const multi = hasRoom && !variants.length && n >= 7 && !data.terms?.length;
    // A regular full-width line or a late change can use the cheaper
    // detector first. Preserve the other pass for genuinely mixed layouts.
    const deferMulti = !long ? drift <= 1 : ctx.longFit?.breakAt >= n - 4;
    let spans = multi && !deferMulti ? require('./multi-runs.cjs')(ctx) : [];
    if (!spans.length && early) spans = searchLatin();
    let searched = false;
    function retryRuns() {
      searched = true;
      const runs = require('./sequence.cjs')(ctx);
      if (runs.length && (!spans.length || runs[0].score < spans[0].score)) spans = runs;
    }
    if (hasRoom && !variants.length && (long || drift > 2) && !spans.length) retryRuns();
    if (long && multi && deferMulti && !spans.length) spans = require('./multi-runs.cjs')(ctx);
    if (long && !variants.length && !spans.length) spans = searchLatin();
    if (
      !variants.length &&
      (!spans.length ||
        (!spans[0].freeRun &&
          !spans[0].multiRun &&
          (spans[0].error > 0.32 || spans[0].maxError > 0.84)))
    ) {
      searchDark();
      if (
        !long &&
        multi &&
        deferMulti &&
        !spans.length &&
        (variants[0].error > 0.34 || variants[0].maxError > 1.15)
      )
        spans = require('./multi-runs.cjs')(ctx);
      if (
        !spans.length &&
        !early &&
        !long &&
        enabled &&
        (variants[0].error > 0.34 ||
          variants[0].maxError > 1.15 ||
          (data.terms?.length && variants[0].error > 0.29))
      )
        spans = searchLatin();
    }
    if (
      hasRoom &&
      !searched &&
      !long &&
      (!spans.length || spans[0].error > 0.35) &&
      (!variants.length || variants[0].maxError > 1.25 || variants[0].error > 0.38)
    )
      retryRuns();
    if (spans.length && (!variants.length || spans[0].score < variants[0].score)) {
      variants.length = 0;
      variants.push(...spans);
    }
  } else {
    for (let d = 0; d < 2; d++) {
      report(0.08 + d * 0.35, '建立字形采样模型');
      const V = basis(-d * step, gx, raw, N),
        shortlist = [];
      for (const y of [0.045, 0.195, 0.325, 0.48, 0.62, 0.78, 0.95]) {
        const p = light
          ? [0.64, y, 0.008, -0.012, 0.47]
          : small
            ? [0.78, y, 0.012, -0.024, 0.41]
            : [0.395, y, -0.0034, -0.025, 0.48];
        const path = solve(
          V,
          p,
          Math.min(N, light ? 2600 : 1900),
          light ? 90 : 30,
          light ? 0.22 : 0.13,
        );
        shortlist.push(refine(V, path, p));
      }
      report(0.25 + 0.35 * d, '比对常用字和相邻色块');
      shortlist.sort((a, b) => a.score - b.score);
      for (const start of shortlist.slice(0, 2)) {
        let best = start;
        for (let iter = 0; iter < 3; iter++) {
          const path = solve(V, best.p, N, iter ? 118 : 70, 0.06);
          const next = refine(V, path, best.p);
          if (next.score >= best.score - 1e-5) break;
          best = next;
        }
        variants.push({ ...best, V });
      }
    }

    variants.sort((a, b) => a.score - b.score);
  }
  function mixedSearch() {
    const choices = require('./latin.cjs')(dict.latin, R - L - 24, data.terms || [], f, B);
    if (!choices.length) return;
    // Bound the expense by ranking terms using cells fully covered by the
    // Latin span. Partial cells may contain ink from either neighbour.
    let tests = [];
    for (const term of choices) {
      const { raw: letters, word, count, width, shift } = term;
      const g = layout(0, width, count + 1);
      for (let d = 0; d < 2; d++) {
        const pieces = basis(-d, g, letters, 1, false, width);
        for (let pos = 0; pos <= count; pos++) {
          const piece = pieces[pos];
          if (!piece.len) continue;
          piece.word = word;
          let best = Infinity,
            initial;
          for (const y of [0.015, 0.23, 0.48, 0.75, 0.98]) {
            const p = [0.63, y, 0.007, -0.011, 0.49];
            let score = 0,
              num = 0;
            for (let j = 0; j < piece.len; j++) {
              const k = piece.lo + j,
                c = Math.floor(k / K),
                r = Math.floor((k % K) / C);
              if (!valid[k]) continue;
              const xx = shiftX + c * B - pos * f;
              const a = p[0] + c * p[2],
                b = y + r * p[3];
              const A = piece.A,
                l = 4 * j;
              const v = A[l] + a * A[l + 1] + b * A[l + 2] + a * b * A[l + 3] + p[4] - obs[k];
              if ((pos === 0 || xx >= 1) && (pos === count || xx + B <= shift - 1)) {
                score += sq(v);
                num++;
              } else if (v > 0) score += sq(v);
            }
            score =
              (score + 18) / (num + 1) +
              Math.abs(Math.ceil(shift) + f * count - (R - L - 24)) * 0.4;
            if (score < best) {
              best = score;
              initial = p;
            }
          }
          tests.push({ pos, piece, term, d, best, initial });
        }
      }
    }
    tests.sort((a, b) => a.best - b.best);
    const ranked = [];
    let before;
    const chosen = tests.slice(0, 16);
    for (const d of [0, 1]) {
      const list = chosen.filter((a) => a.d === d);
      if (!list.length) continue;
      before = basis(-d, gx, raw, N);
      const afterCache = new Map();
      for (const t of list) {
        const {
          piece,
          pos,
          initial,
          term: { shift, count },
        } = t;
        if (!afterCache.has(shift)) {
          const post = layout(-Math.floor(shift), gw, count);
          afterCache.set(shift, basis(-d, post, shift % 1 ? dict.raw14H : raw, N));
        }
        const V = before.slice(0, pos).concat(piece, afterCache.get(shift).slice(pos));
        if (V.length !== count + 1 || V.some((v) => !v.len)) continue;
        let trial;
        for (const yy of new Set([initial[1], 0.025, 0.5, 0.95])) {
          const p = [0.62, yy, 0.007, -0.011, 0.49];
          const path = solve(V, p, Math.min(N, 1700), 65, 0.22);
          const a = refine(V, path, p);
          if (!trial || a.score < trial.score) trial = a;
        }
        ranked.push({ ...trial, V });
      }
    }
    ranked.sort((a, b) => a.score - b.score);
    for (let trial of ranked.slice(0, 4)) {
      const V = trial.V;
      for (let it = 0; it < 3; it++) {
        const path = solve(V, trial.p, N, 150, 0.21);
        const a = refine(V, path, trial.p);
        if (a.score >= trial.score) break;
        trial = { ...a, V };
      }
      variants.push(trial);
    }
    variants.sort((a, b) => a.score - b.score);
  }
  if (
    light &&
    data.canMix &&
    data.canMix() &&
    !data.count &&
    f === 14 &&
    data.rect.measured.bubble &&
    n >= 2 &&
    (variants[0].error > 0.55 ||
      data.terms?.length ||
      (variants[0].error > 0.36 && Math.abs(R - L - 24 - f * n) > 1))
  ) {
    mixedSearch();
  }

  let bestFit = variants[0];
  const missing = data.rect?.card ? 0 : 21 * n + 36 - (R - L);
  if (
    !bestFit.mixed &&
    bestFit.error > 0.44 &&
    !green &&
    !small &&
    missing >= 6 &&
    missing <= 11 &&
    n >= 2 &&
    dict.rawQ?.length === N * gw * gh &&
    dict.rawD?.length === 10 * gw * gh
  ) {
    // One half-width numeral moves following origins by -8.75 pixels,
    // changing the subpixel raster phase from .50 to .75.
    variants.length = 0;
    const afterGrid = layout(9),
      numericGrid = layout(0, 13);
    for (const [k, dy] of [0.5, 0, -1.5, -1].entries()) {
      report(0.65 + 0.065 * k, '核对夹有一位半角数字的排版');
      const before = basis(dy, gx, raw, N),
        after = basis(dy, afterGrid, dict.rawQ, N),
        digits = basis(dy, numericGrid, dict.rawD, 10, 10);
      const tests = [];
      // An isolated digit shifts the following full-width lattice. A known
      // transition keeps the number of full-line trials independent of length.
      const lo = transition == null ? 0 : Math.max(0, transition - 5);
      const hi = transition == null ? n : Math.min(n, transition + 4);
      for (let i = lo; i < hi; i++) {
        const V = before.slice(0, i).concat(digits[i], after.slice(i + 1));
        for (const y of [0.2, 0.58, 0.92]) {
          const p = [0.4, y, -0.0036, -0.025, 0.5];
          const path = solve(V, p, Math.min(N, 1100), 20, 0.15);
          tests.push({ ...refine(V, path, p), V });
        }
      }
      tests.sort((a, b) => a.score - b.score);
      for (let trial of tests.slice(0, 2)) {
        const V = trial.V;
        for (let iter = 0; iter < 3; iter++) {
          const path = solve(V, trial.p, N, iter ? 118 : 70, 0.06);
          const next = refine(V, path, trial.p);
          if (next.score >= trial.score - 1e-5) break;
          trial = { ...next, V };
        }
        if (trial.score < bestFit.score) bestFit = trial;
      }
      if (bestFit.error < 0.38) break;
    }
  }
  report(0.92, '逐字核对候选');
  let { V, path, p, error } = bestFit;
  const charAt = (a, i) => V[i].word || (V[i].digit ? String(a) : chars[a]);
  const { target } = project(V, p, N),
    delta = new Float32Array(size);
  for (let i = 0; i < V.length; i++) {
    const { Q, lo, len } = V[i];
    for (let k = 0; k < len; k++) delta[lo + k] += Q[path[i] * len + k];
  }
  const nearby = dark
    ? variants.filter((v) => v.score <= bestFit.score + 2.8 && v.error <= error + 0.135)
    : [];
  const gaps = [];
  const alts = V.map(({ Q, lo, len }, i) => {
    if (V[i].word) {
      gaps.push(null);
      return V[i].word;
    }
    const scores = new Float64Array(V[i].digit ? 10 : N);
    for (let a = 0; a < scores.length; a++)
      for (let k = 0; k < len; k++)
        if (valid[lo + k]) {
          const d = delta[lo + k] - target[lo + k] + Q[a * len + k] - Q[path[i] * len + k];
          scores[a] += d * d;
        }
    let next = Infinity;
    for (let j = 0; j < scores.length; j++) if (j !== path[i]) next = Math.min(next, scores[j]);
    gaps.push(Math.round(100 * (next - scores[path[i]])) / 100);
    return [
      path[i],
      ...Array.from(scores.keys())
        .filter((k) => k !== path[i])
        .sort((a, b) => scores[a] - scores[b])
        .slice(0, 4),
    ]
      .map((a) => charAt(a, i))
      .join('');
  });
  report(1, '比对完成');
  return {
    text: path.map(charAt).join(''),
    error,
    sampling: dark
      ? {
          fontSize: f,
          origin: [xg, yg],
          maxError: bestFit.maxError,
          excess: bestFit.excess,
          dx: bestFit.dx,
          dy: bestFit.dy,
          observed: good / C,
          cells: size / C,
          gaps,
          near: nearby
            .filter((t) => t.path.length === V.length)
            .map((t) => t.tokens || t.path.map(charAt)),
          terms: V.filter((v) => v.word?.trim()).map((v) => v.word),
          mixedSearch: data.mixInfo,
          tokens: path.map(charAt),
          support: Array.from({ length: rows }, (_, r) =>
            Array.from({ length: cols }, (_, c) =>
              valid[c * K + r * C] ? obs[c * K + r * C] : null,
            ),
          ),
        }
      : undefined,
    detail: light
      ? { gaps, terms: V.filter((a) => a.word).map((a) => a.word), tokens: path.map(charAt) }
      : undefined,
    alts,
    cols,
    rows,
    block: B,
    message:
      data.mixInfo?.strategy === 'multi-run' && bestFit.multiRun
        ? '按字符宽度连续搜索多段半角文字及空格，再以整行色块复核。数字、拼写和空格请复核。'
        : bestFit.multiRun
          ? '按字形分别搜索各段数字或字母，联合比对中间汉字。缩写与数字均需复核。'
          : bestFit.freeRun
            ? '按字宽逐字符搜索半角拼写，按整句色块复核。可能有其他同形拼写。'
            : bestFit.mixed
              ? '按实际字宽联合比对中文和一段半角文本。英文或数字来自有限候选集，整段计一个位置，需要复核。'
              : V.some((v) => v.digit)
                ? '已按单个半角数字和中文混排比对，数字需另行核对。'
                : '按单行等宽中文比对，候选需结合语境核对。',
  };
}

module.exports = solveDark;
