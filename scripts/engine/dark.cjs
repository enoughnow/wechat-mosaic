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
  const X0 = clip(Math.round(rect.x), 0, W - 1),
    X1 = clip(Math.round(rect.x + rect.w), 1, W),
    Y0 = clip(Math.round(rect.y), 0, H - 1),
    Y1 = clip(Math.round(rect.y + rect.h), 1, H);
  const bad = { message: '没定位到单行马赛克。请框住一条完整气泡，保留四周边缘。' };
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
  if (n < 1 || n > 64 || N < 1 || n * f > R - L + f) return bad;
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
  let xg = phase(hx, L + 4, R - 3, start),
    yg = phase(hy, top + 4, bottom - 3, base - (small ? 12 : 17));
  let cols = Math.ceil((start + f * n - xg) / B),
    rows = Math.ceil((base + 2 - yg) / B);
  if (cols < 1 || rows < 1 || rows > 4) return bad;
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
          if (v < 0 || v >= (green ? 201 : 163) || x - x0 < B * 0.4) continue;
          const weight = x - x0 - 0.05 * dist + (v > 0 ? B : 0) + Math.min(1, v / 50);
          if (weight > best) {
            best = weight;
            j = p;
          }
        }
      }
      if (best <= 0 || damaged) continue;
      for (let ch = 0; ch < C; ch++) {
        const value = green ? [242, 157, 159][ch] - img[j + [1, 0, 2][ch]] : img[j + 2 * ch] - 47 - ch;
        valid[i + ch] = 1;
        obs[i + ch] = Math.max(value, 0);
        good++;
      }
    }
  if (good < Math.max(2, size * 0.45)) return bad;
  const prior = Float32Array.from({ length: N }, (_, k) => Math.log(1300000 / ((freq[k] || 0) + 150)));
  const shiftX = xg - start,
    shiftY = yg - base + (small ? 13 : 20);
  const layout = (offset = 0, width = gw) =>
    Array.from({ length: n }, (_, i) => {
      const list = [];
      for (let c = 0; c < cols; c++) {
        const xs = [];
        const ix = shiftX + c * B - i * f + offset;
        for (let t = 0; t <= 9; t++) {
          const x = Math.floor(ix + t * step);
          xs.push(x >= 0 && x < width && (i > 0 || x > 0) && (i + 1 < n || x < gw - 1) ? x : -1);
        }
        if (xs.some((x) => x >= 0)) list.push({ c, xs });
      }
      return { list, lo: list[0]?.c * K, hi: (list.at(-1)?.c + 1) * K, len: list.length * K };
    });
  const gx = layout();
  if (gx.some((g) => !g.len)) return bad;
  // A glyph projects only onto neighbouring columns. Store the four bilinear
  // coefficients per covered colour sample to reuse for many grid phases.
  function basis(dy, gx = layout(), raw = dict.raw, N = prior.length, digit = false) {
    const Y = new Float32Array(N * gw * K * 2);
    for (let r = 0; r < rows; r++) {
      const yy = Array.from({ length: 10 }, (_, j) => Math.floor(shiftY + dy + B * r + step * j)).map(
        (y) => (y < 0 || y >= gh ? -1 : y * gw),
      );
      for (let ch = 0; ch < C; ch++) {
        const lut = levels[ch];
        for (let a = 0; a < N; a++) {
          const base = a * gw * gh;
          for (let x = 0; x < gw; x++) {
            let sum = 0;
            for (let j = 1; j < 9; j++) if (yy[j] >= 0) sum += lut[raw[base + yy[j] + x]];
            const ix = ((a * gw + x) * K + r * C + ch) * 2;
            Y[ix] = sum + (yy[0] < 0 ? 0 : lut[raw[base + yy[0] + x]]);
            Y[ix + 1] = sum + (yy[9] < 0 ? 0 : lut[raw[base + yy[9] + x]]);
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
              .slice(1, 9)
              .filter((x) => x >= 0)
              .map((x) => x * K * 2),
            s = xx[0] * K * 2,
            e = xx[9] * K * 2;
          for (let a = 0; a < N; a++)
            for (let k = 0; k < K; k++) {
              const p = (a * gw * K + k) * 2;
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
              A[b] = v / 81;
              A[b + 1] = (m - v) / 81;
              A[b + 2] = (w - v) / 81;
              A[b + 3] = (q - m - w + v) / 81;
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
    for (let k = 0; k < size; k++) if (valid[k]) target[k] = Math.max(0, obs[k] + (green ? -z : z));
    for (const { A, Q, len, lo, digit } of V) {
      for (let k = 0; k < len; k++) {
        const j = lo + k,
          c = Math.floor(j / K),
          r = Math.floor((j % K) / C),
          a = x + c * sx,
          b = y + r * sy;
        if (!valid[j]) continue;
        let mx = 0;
        for (let h = k; h < (digit ? 10 : m) * len; h += len) {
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
    const { target, maximum } = project(V, p, maxCount);
    let m = maxCount;
    let cost = new Float64Array(m),
      ids = [],
      paths = [];
    for (let i = 0; i < n; i++) {
      const { Q, len, lo, hi } = V[i],
        prev = V[i - 1];
      m = V[i].digit ? 10 : maxCount;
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
        let cur = V[i].digit ? 0 : prior[a] * alpha;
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
    const M = new Float64Array(size * 4);
    for (let i = 0; i < n; i++) {
      const { lo, len, A } = V[i];
      for (let j = 0; j < len * 4; j++) M[4 * lo + j] += A[4 * len * path[i] + j];
    }
    const p = initial.slice(),
      anchor = small
        ? [0.81, initial[1], 0.009, -0.02, 0.44]
        : [0.395, initial[1], -0.0035, -0.021, 0.48],
      reg = [25, 2, 4000, 300, 8];
    const low = [-0.18, -0.14, -0.018, -0.1, 0.23],
      high = [1.2, 1.16, 0.018, 0.1, 0.72];
    function measure(grad) {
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
            M[q] + x * M[q + 1] + y * M[q + 2] + x * y * M[q + 3] + (green ? p[4] : -p[4]) - obs[k];
          if (obs[k] === 0 && d < 0) continue;
          sse += d * d;
          abs += Math.abs(d);
          if (grad) {
            const a = M[q + 1] + y * M[q + 3],
              b = M[q + 2] + x * M[q + 3],
              jac = [a, b, c * a, r * b, green ? 1 : -1];
            for (let i = 0; i < 5; i++) {
              for (let j = 0; j < 5; j++) grad[i][j] += jac[i] * jac[j];
              grad[i][5] -= d * jac[i];
            }
          }
        }
      return {
        p: p.slice(),
        path,
        score: sse + 0.06 * path.reduce((acc, a) => acc + prior[a], 0),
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
  for (let d = 0; d < 2; d++) {
    report(0.08 + d * 0.35, '建立字形采样模型');
    const V = basis(-d * step, gx, raw, N),
      shortlist = [];
    for (const y of [0.045, 0.195, 0.325, 0.48, 0.62, 0.78, 0.95]) {
      const p = small ? [0.78, y, 0.012, -0.024, 0.41] : [0.395, y, -0.0034, -0.025, 0.48];
      const path = solve(V, p, Math.min(N, 1900), 30, 0.13);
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

  let bestFit = variants[0];
  const missing = 21 * n + 36 - (R - L);
  if (
    bestFit.error > 0.7 &&
    !green &&
    !small &&
    missing >= 6 &&
    missing <= 11 &&
    n >= 2 &&
    n <= 38 &&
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
        digits = basis(dy, numericGrid, dict.rawD, 10, true);
      const tests = [];
      for (let i = 0; i < n; i++) {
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
  const charAt = (a, i) => (V[i].digit ? String(a) : chars[a]);
  const { target } = project(V, p, N),
    delta = new Float32Array(size);
  for (let i = 0; i < n; i++) {
    const { Q, lo, len } = V[i];
    for (let k = 0; k < len; k++) delta[lo + k] += Q[path[i] * len + k];
  }
  const alts = V.map(({ Q, lo, len }, i) => {
    const scores = new Float64Array(V[i].digit ? 10 : N);
    for (let a = 0; a < scores.length; a++)
      for (let k = 0; k < len; k++)
        if (valid[lo + k]) {
          const d = delta[lo + k] - target[lo + k] + Q[a * len + k] - Q[path[i] * len + k];
          scores[a] += d * d;
        }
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
    alts,
    cols,
    rows,
    block: B,
    message: V.some((v) => v.digit)
      ? '已按单个半角数字和中文混排比对，数字需另行核对。'
      : '按单行等宽中文比对，候选需结合语境核对。',
  };
}

module.exports = solveDark;
