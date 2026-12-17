'use strict';

// Recover the lattice from repeated colour steps, independent of the text font.
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
function mode(a) {
  const f = new Map();
  let n = 0,
    b;
  for (const v of a) {
    const m = (f.get(v) || 0) + 1;
    f.set(v, m);
    if (m > n) {
      n = m;
      b = v;
    }
  }
  return b;
}
function lattice(peaks, hint, initial) {
  if (peaks.length < 2) return hint || initial ? [hint || initial, peaks[0]?.x] : null;
  const n = peaks.length;
  const pitches = new Set();
  if (hint) pitches.add(hint);
  else {
    if (initial) pitches.add(initial);
    for (let i = 1; i < n; i++) {
      const d = peaks[i].x - peaks[i - 1].x;
      if (d < 3 || d > 50) continue;
      for (let k = -4; k <= 4; k++) pitches.add(d + k * 0.25);
    }
  }
  let high = 0,
    step,
    origin;
  const sum = peaks.reduce((v, p) => v + p.w, 0);
  const anchors = peaks
    .slice()
    .sort((a, b) => b.w - a.w)
    .slice(0, 12);
  for (const b of pitches) {
    if (b < 3 || b > 50) continue;
    const tol = Math.min(1.55, b * 0.22);
    for (const a of anchors) {
      let score = 0,
        last = -9999;
      for (const p of peaks) {
        const k = Math.round((p.x - a.x) / b);
        const d = Math.abs(p.x - k * b - a.x);
        if (d > tol) continue;
        score += p.w * (1 - 0.35 * (d / tol) ** 2 + (k === last + 1 ? 0.22 : 0));
        last = k;
      }
      if (initial && Math.abs(b - initial) < 0.1) score += 0.04 * sum;
      if (score > high) {
        high = score;
        step = b;
        origin = a.x;
      }
    }
  }
  if (!step || high < 0.59 * sum) return null;
  if (!hint && n >= 6 && high < sum * 1.1) {
    const inliers = peaks.filter(
      (p) => Math.abs(p.x - origin - step * Math.round((p.x - origin) / step)) < 1.5,
    );
    const first = inliers[0],
      last = inliers.at(-1);
    if (first && last && last.x - first.x > step * 4) {
      const estimate = (last.x - first.x) / Math.round((last.x - first.x) / step);
      if (Math.abs(estimate - step) < 0.25) step = estimate;
    }
  }
  const offsets = peaks.map((p) => p.x - step * Math.round((p.x - origin) / step));
  const b2 = Math.round(step * 2) / 2;
  if (Math.abs(b2 - step) < 0.05 && n < 12) step = b2;
  origin = median(offsets);
  if (Number.isInteger(step)) origin = Math.round(origin);
  else if (step === b2) {
    const options = [
      Math.floor(origin),
      Math.round(origin) - 0.5,
      Math.floor(origin) + 0.5,
      Math.ceil(origin),
    ];
    const loss = (z) =>
      peaks.reduce(
        (s, p) =>
          s + p.w * Math.min(1, Math.abs(p.x - Math.ceil(z + step * Math.round((p.x - z) / step)))),
        0,
      );
    origin = options.sort((a, b) => loss(a) - loss(b))[0];
  }
  return [step, origin];
}

module.exports = function measure(raw, w, h, opts = {}) {
  const sel = opts.rect || { x: 0, y: 0, w, h };
  const x0 = Math.max(0, Math.floor(sel.x) - 4),
    x1 = Math.min(w, Math.ceil(sel.x + sel.w) + 4);
  const y0 = Math.max(0, Math.floor(sel.y) - 8),
    y1 = Math.min(h, Math.ceil(sel.y + sel.h) + 8);
  const g = (x, y) => raw[(y * w + x) * 4 + 1];
  const rgb = (x, y) => {
    const i = (y * w + x) * 4;
    return raw[i] * 65536 + raw[i + 1] * 256 + raw[i + 2];
  };
  const groups = [];
  // Require steps with a flat neighbourhood in the perpendicular direction.
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) {
    let line = [];
    const add = () => {
      if (line.length >= 3 && line.at(-1) - line[0] >= 10) {
        const l = line[0],
          r = line.at(-1);
        let group;
        for (let i = groups.length - 1; i >= 0 && groups[i].t > y - 120; i--) {
          const v = groups[i];
          if (y - v.b < 5 && v.b < y && v.l < r && v.r > l) {
            group = v;
            break;
          }
        }
        if (!group) groups.push((group = { t: y, l, r, lines: [] }));
        group.lines.push({ y, line });
        group.b = y;
        group.l = Math.min(l, group.l);
        group.r = Math.max(r, group.r);
      }
      line = [];
    };
    for (let x = Math.max(2, x0); x < Math.min(w - 1, x1); x++) {
      const i = (w * y + x) * 4 + 1,
        a = raw[i],
        b = raw[i - 4],
        v = Math.abs(a - b);
      if (v < 2 || v < Math.abs(raw[i - 8] - b) || v <= Math.abs(raw[i + 4] - a)) continue;
      if (
        Math.abs(raw[i + 4 * w] - raw[i - 4 * w]) > 3 ||
        Math.abs(raw[i + 4 * w - 4] - raw[i - 4 * w - 4]) > 3
      )
        continue;
      if (Math.abs(raw[i - 1] - raw[i + 1]) > 11 || Math.abs(raw[i - 5] - raw[i - 3]) > 11)
        continue;
      if (line.length && x - line.at(-1) > 72) add();
      line.push(x);
    }
    add();
    if (groups.length > 1500) break;
  }
  const out = [];
  for (const a of groups) {
    if (out.length >= 25) break;
    if (a.lines.length < 2 || a.r - a.l > 2400 || a.b - a.t > 115) continue;
    const span = a.r - a.l;
    const u0 = a.l + Math.floor(span * 0.18),
      u1 = a.r - Math.floor(span * 0.18);
    const delta = Math.max(1, Math.floor((u1 - u0) / 120));
    function centre(y) {
      let t = [];
      for (let x = u0; x < u1; x += delta) t.push(rgb(x, y));
      const z = mode(t);
      return t.filter((v) => v === z).length >= 0.58 * t.length ? z : null;
    }
    let sides = [];
    for (const dir of [-1, 1]) {
      for (let j = 0; j < 34; j++) {
        const y = (dir < 0 ? a.t : a.b) + dir * j;
        if (y < 0 || y >= h) break;
        const z = centre(y);
        if (z === null || (((z >> 8) & 255) > 100 && ((z >> 8) & 255) < 192)) continue;
        const depth =
          y + dir < 0 || y + dir >= h || centre(y + dir) !== z
            ? 1
            : y + dir * 2 < 0 || y + dir * 2 >= h || centre(y + dir * 2) !== z
              ? 2
              : 3;
        sides.push({ y, z, dir, depth, j });
        if (depth === 3) break;
      }
    }
    if (!sides.length) continue;
    const mid = (a.b + a.t) >> 1;
    for (const s of sides) {
      const value = (s.z >> 8) & 255;
      const same = (x, y) => Math.abs(g(x, y) - value) <= 1;
      const match = sides.some((p) => p.dir !== s.dir && Math.abs(((p.z >> 8) & 255) - value) <= 1);
      const surround =
        (a.l > 4 && same(a.l - 5, s.y) ? 1 : 0) + (a.r < w - 4 && same(a.r + 4, s.y) ? 1 : 0);
      let across = 0;
      for (let x = a.l; x < a.r; x += delta) if (same(x, s.y)) across++;
      s.score = s.depth - s.j * 0.1 + (match ? 3 : 0) - surround * 2 + (across * delta) / span;
    }
    const paper = sides.sort((p, q) => q.score - p.score)[0].z,
      bg = (paper >> 8) & 255;
    const green = bg - (paper >> 16) > 16 && Math.abs((paper >> 16) - (paper & 255)) <= 18;
    const kind = green ? 'green' : bg < 100 ? 'dark' : 'light',
      channel = green ? 1 : 0;
    let back = channel === 1 ? bg : paper >> 16,
      sign = kind === 'dark' ? 1 : -1;
    if (opts.mode && opts.mode !== 'auto' && opts.mode !== kind) continue;
    const inkAt = (x, y) => sign * (raw[4 * (w * y + x) + channel] - back);
    // A light bubble may sit on a darker page. Estimate the exterior from
    // both sides so a change of polarity does not erase the bubble boundary.
    const mx = Math.max(4, Math.ceil(span * 0.04));
    const outside = [];
    if (a.l >= mx && a.r + mx < w) {
      for (let j = -3; j <= 3; j++) {
        if (mid + j < 0 || mid + j >= h) continue;
        outside.push(rgb(a.l - mx, mid + j), rgb(a.r + mx, mid + j));
      }
    }
    const paperEdge = mode(outside);
    const rejectExterior =
      !green &&
      outside.length >= 8 &&
      outside.filter((i) => i === paperEdge).length >= outside.length * 0.75 &&
      sign * ((paperEdge >> 16) - back) >= 6;
    function inBubble(x, y) {
      const k = (w * y + x) * 4;
      if (rejectExterior && rgb(x, y) === paperEdge) return false;
      return green
        ? raw[k + 1] - raw[k] >= 8
        : Math.abs(raw[k] - raw[k + 2]) <= 11 &&
            Math.abs(raw[k + 1] - raw[k]) <= 8 &&
            inkAt(x, y) >= -5;
    }
    const tops = [],
      bottoms = [];
    for (let x = u0; x < u1; x += delta) {
      if (!inBubble(x, mid)) continue;
      let t = mid,
        b = mid;
      while (t > 0 && mid - t < 98 && inBubble(x, t - 1)) t--;
      while (b < h && b - mid < 98 && inBubble(x, b)) b++;
      tops.push(t);
      bottoms.push(b);
    }
    let T = median(tops),
      B = median(bottoms),
      L,
      R;
    let bubble = !!(B - T >= 18 && B - T < 164 && T <= a.t && B > a.b);
    if (bubble) {
      const ls = [],
        rs = [];
      for (let y = T + 3; y < B - 3; y++) {
        let l = (u0 + u1) >> 1,
          r = l + 1;
        if (!inBubble(l, y)) continue;
        while (l > 0 && inBubble(l - 1, y)) l--;
        while (r < w && inBubble(r, y)) r++;
        ls.push(l);
        rs.push(r);
      }
      const boundary = (xs) => {
        const key = mode(xs);
        return xs.filter((v) => v === key).length >= 0.25 * xs.length ? key : median(xs);
      };
      L = boundary(ls);
      R = boundary(rs);
      bubble = !!(
        R - L > 16 &&
        R - L < Math.max(span + 130, 4 * span) &&
        L < (u0 + u1) / 2 &&
        R > (u0 + u1) / 2
      );
      // Refine the sides of a resampled bubble using the strongest shared
      // transition across scanlines. A thin tail only contributes a few votes.
      if (bubble) {
        function edge(k, start, end, vert) {
          const score = [];
          const lo = Math.max(1, k - 3),
            hi = Math.min((vert ? h : w) - 1, k + 3);
          if (lo >= hi || !k || k === (vert ? h : w)) return k;
          for (let i = lo; i <= hi; i++) {
            const diffs = [];
            for (let j = start; j < end; j += Math.max(1, Math.floor((end - start) / 128))) {
              const u = 4 * (vert ? w * i + j : w * j + i),
                v = u - (vert ? 4 * w : 4);
              diffs.push(Math.abs(raw[u] - raw[v]));
            }
            const value = (median(diffs) || 0) / (1 + Math.abs(i - k) ** 2 * 0.3);
            score.push({ x: i, v: value });
          }
          score.sort((p, q) => q.v - p.v || Math.abs(p.x - k) - Math.abs(q.x - k));
          return score[0].v >= 2 ? score[0].x : k;
        }
        const px = Math.round((R - L) * 0.18),
          py = Math.round((B - T) * 0.1);
        T = edge(T, L + px, R - px, true);
        B = edge(B, L + px, R - px, true);
        L = edge(L, T + py, B - py, false);
        R = edge(R, T + py, B - py, false);
      }
    }
    if (bubble && R - L >= w - 1 && B - T >= h - 2) bubble = false;
    if (!bubble) {
      L = Math.max(a.l - 4, 0);
      R = Math.min(a.r + 4, w);
      T = Math.max(a.t - 4, 0);
      B = Math.min(a.b + 5, h);
    }
    if (bubble) {
      const region = [];
      for (let y = T + 1; y < B - 1; y += Math.max(1, Math.floor((B - T) / 64)))
        for (let x = L + 1; x < R - 1; x += delta) {
          const val = raw[4 * (w * y + x) + channel];
          if (Math.abs(val - back) <= 5) {
            region.push(val);
            if (x <= L + 2 || x >= R - 3 || y <= T + 2 || y >= B - 3) region.push(val, val, val);
          }
        }
      if (region.length >= 6) back = mode(region);
    }
    if (bubble) {
      // A brush may paint a few pixels into the tail. Prefer a nearby
      // boundary supported by clean padding on both sides of the message.
      function cleanEdge(k, dir) {
        if (!k || k === w) return k;
        const pad = Math.round(0.35 * (B - T)),
          scores = [];
        for (let x = Math.max(1, k - 3); x <= Math.min(w - 1, k + 3); x++) {
          let n = 0;
          for (let y = T + 2; y < B - 2; y++) {
            if (y >= T + pad && y < B - pad) continue;
            const inner = inkAt(dir > 0 ? x : x - 1, y),
              outer = inkAt(dir > 0 ? x - 1 : x, y);
            if (Math.abs(inner) <= 1 && Math.abs(outer - inner) >= 8) n++;
          }
          scores.push({ x, n });
        }
        scores.sort((a, b) => b.n - a.n || Math.abs(a.x - k) - Math.abs(b.x - k));
        const base = scores.find((s) => s.x === k)?.n || 0;
        return scores[0]?.n >= Math.max(4, 0.13 * (B - T), base + 3) ? scores[0].x : k;
      }
      L = cleanEdge(L, 1);
      R = cleanEdge(R, -1);
    }
    if (
      out.some((z) => z.gridFit.bubble && z.x === L && z.y === T && z.w === R - L && z.h === B - T)
    )
      continue;
    const pad = bubble ? Math.max(2, Math.floor((B - T) * 0.065)) : 0;
    function peaks(min, max, start, end, vert) {
      const src = vert ? (x, y) => inkAt(y, x) : inkAt;
      const bins = [];
      let best = 0;
      const inc = Math.max(1, Math.floor((end - start) / 250));
      for (let x = Math.max(2, min); x < Math.min(max, (vert ? h : w) - 1); x++) {
        let value = 0;
        for (let y = start; y < end; y += inc) {
          const l = src(x - 1, y),
            r = src(x, y),
            d = Math.abs(l - r);
          if (d < 1 || Math.max(l, r) < 2 || Math.min(l, r) < -4) continue;
          if (d < Math.abs(l - src(x - 2, y)) || d <= Math.abs(r - src(x + 1, y))) continue;
          value += Math.min(1, d / 4);
        }
        bins[x] = value;
        best = Math.max(best, value);
      }
      const pts = [];
      for (let x = min; x < max; x++) {
        const v = bins[x];
        if (!(v >= Math.max(1.75, best * 0.135))) continue;
        if ([1, 2].some((i) => (bins[x - i] || 0) > v || (bins[x + i] || 0) >= v)) continue;
        pts.push({ x, w: Math.sqrt(v) });
      }
      return pts;
    }
    const xp = peaks(L + pad, R - pad, T + pad, B - pad, false);
    if (xp.length < 3 || xp.length > 160) continue;
    const fx = lattice(xp, +opts.block);
    if (!fx) continue;
    const [bw, ox] = fx;
    const yp = peaks(T + pad, B - pad, L + pad, R - pad, true);
    if (!yp.length || yp.length > 20) continue;
    const fy = lattice(yp, +opts.blockY, bw);
    if (!fy) continue;
    const [bh, oy] = fy;
    const xStart = ox + bw * Math.floor((L + pad * 0.5 - ox) / bw);
    const yStart = oy + bh * Math.floor((T + pad * 0.5 - oy) / bh);
    const cols = Math.ceil((R - pad * 0.5 - xStart) / bw),
      rows = Math.ceil((B - pad * 0.5 - yStart) / bh);
    if (cols > 160 || rows > 20) continue;
    const ink = [];
    let left = cols,
      right = 0,
      top = rows,
      bottom = 0,
      strong = 0;
    for (let r = 0; r < rows; r++) {
      const line = [];
      const t = Math.max(T + pad, Math.ceil(yStart + bh * r + 0.16 * bh - 0.5)),
        b = Math.min(B - pad, Math.ceil(yStart + bh * r + 0.84 * bh - 0.5));
      for (let c = 0; c < cols; c++) {
        const l = Math.max(L + pad, Math.ceil(xStart + bw * c + 0.16 * bw - 0.5)),
          z = Math.min(R - pad, Math.ceil(xStart + bw * c + 0.84 * bw - 0.5));
        const values = [];
        for (let y = t; y < b; y++) for (let x = l; x < z; x++) values.push(inkAt(x, y));
        let v = values.length ? median(values) : null;
        if (
          v !== null &&
          (v < -3 ||
            v > 190 ||
            values.filter((x) => Math.abs(x - v) <= 3).length < 0.55 * values.length)
        )
          v = null;
        if (v !== null) {
          v = Math.max(0, v);
        }
        if (v > 0) {
          left = Math.min(left, c);
          right = Math.max(right, c + 1);
          top = Math.min(top, r);
          bottom = Math.max(bottom, r + 1);
          if (v >= 8) strong++;
        }
        line.push(v);
      }
      ink.push(line);
    }
    if (right - left < 2 || bottom <= top || strong < 2) continue;
    const crop = ink.slice(top, bottom).map((row) => row.slice(left, right));
    // Raw glyphs can also have repeated edges. Require at least one
    // intermediate tone and enough stable measurements inside the cells.
    const values = crop.flat();
    if (
      values.filter((x) => x !== null).length < values.length * (crop.length === 1 ? 0.75 : 0.68) ||
      !values.some((v) => v >= 5 && v <= 155)
    )
      continue;
    const xg = xStart + left * bw,
      yg = yStart + top * bh;
    const gridFit = {
      xg,
      yg,
      bw,
      bh,
      cols: right - left,
      rows: bottom - top,
      ink: crop,
      bg: back,
      channel,
      bubble,
    };
    out.push({ x: L, y: T, w: R - L, h: B - T, kind, gridFit });
  }
  // Multiple line segments can lead to the same bubble. Keep the most
  // complete grid when a partial strip has been seen near a clipped corner.
  const chosen = [];
  for (const b of out.sort(
    (u, v) => Number(v.gridFit.bubble) - Number(u.gridFit.bubble) || v.w * v.h - u.w * u.h,
  )) {
    if (
      chosen.some((z) => {
        const iw = Math.min(z.x + z.w, b.x + b.w) - Math.max(z.x, b.x);
        const ih = Math.min(z.y + z.h, b.y + b.h) - Math.max(z.y, b.y);
        return iw > 0 && ih > 0 && iw * ih > 0.5 * Math.min(z.w * z.h, b.w * b.h);
      })
    )
      continue;
    chosen.push(b);
  }
  return chosen.sort((a, b) => a.y - b.y || a.x - b.x);
};
