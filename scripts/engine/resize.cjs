'use strict';
// Geometric calibration only. Re-sample existing flat tile colours on the
// native lattice if the estimated outline and both edge projections agree.
const clip = (v, a, b) => Math.min(b, Math.max(a, v));
const median = (a) => a.sort((u, v) => u - v)[a.length >> 1];
const sq = (v) => v * v;
function outline(raw, w, h, box) {
  const x0 = Math.max(0, Math.floor(box.x)),
    x1 = Math.min(w, Math.ceil(box.x + box.w));
  const y0 = Math.max(0, Math.floor(box.y)),
    y1 = Math.min(h, Math.ceil(box.y + box.h));
  if (x1 - x0 < 15 || y1 - y0 < 8) return;
  const counts = [0, 0, 0],
    channels = [new Map(), new Map(), new Map()];
  function record(i, r, g, b) {
    counts[i]++;
    const c = (r << 16) | (g << 8) | b,
      a = channels[i];
    a.set(c, (a.get(c) || 0) + 1);
  }
  for (let y = y0; y < y1; y += Math.max(1, Math.floor((y1 - y0) / 60))) {
    for (let x = x0; x < x1; x += Math.max(1, Math.floor((x1 - x0) / 150))) {
      const k = 4 * (y * w + x),
        r = raw[k],
        g = raw[k + 1],
        b = raw[k + 2];
      if (g - r > 30 && Math.abs(r - b) < 10) record(2, r, g, b);
      if (Math.abs(r - g) > 3 || Math.abs(r - b) > 5) continue;
      if (Math.abs(r - 47) <= 1) record(0, r, g, b);
      if (Math.abs(r - 238) <= 1) record(1, r, g, b);
    }
  }
  const top = Math.max(...counts);
  if (top < 10) return;
  const kind = ['dark', 'light', 'green'][counts.indexOf(top)];
  const dark = kind === 'dark',
    green = kind === 'green';
  const bg = green ? 157 : dark ? 47 : 238;
  const outside = dark ? 30 : 250;
  // Find the half-level crossing. Sum fractional edge coverage across
  // the following pixels to account for bilinear/bicubic interpolation.
  function coverage(p) {
    return clip((raw[p] - outside) / (bg - outside), 0, 1);
  }
  function bounds(i, start, limit, delta, span) {
    const p = i + start * delta;
    if (coverage(p) < 0.5) return;
    let a = start,
      b = start + 1;
    while (a > 0 && start - a < span && coverage(i + (a - 1) * delta) >= 0.5) a--;
    while (b < limit && b - start < span && coverage(i + b * delta) >= 0.5) b++;
    if (start - a >= span || b - start >= span || b - a < 8) return;
    let lo = a,
      hi = b;
    for (let t = -2; t < 2; t++) {
      if (a + t >= 0 && a + t < limit) lo -= coverage(i + (a + t) * delta) - (t >= 0 ? 1 : 0);
      if (b + t >= 0 && b + t < limit) hi += coverage(i + (b + t) * delta) - (t < 0 ? 1 : 0);
    }
    return [lo, hi];
  }
  let cx = (x0 + x1) >> 1,
    cy = (y0 + y1) >> 1;
  // Permit an imprecise manual selection or a thin line through a mosaic.
  if (coverage((cy * w + cx) * 4) < 0.5) {
    let best = null;
    for (let y = y0; y < y1; y += 3)
      for (let x = x0; x < x1; x += 3) {
        if (coverage((y * w + x) * 4) < 0.5) continue;
        const d = sq(x - cx) + sq(y - cy);
        if (!best || d < best.d) best = { x, y, d };
      }
    if (!best) return;
    cx = best.x;
    cy = best.y;
  }
  const left = [],
    right = [],
    tops = [],
    bottoms = [];
  for (
    let x = Math.max(x0, cx - Math.floor((x1 - x0) * 0.38));
    x <= Math.min(x1 - 1, cx + Math.floor((x1 - x0) * 0.38));
    x += Math.max(1, Math.floor((x1 - x0) / 75))
  ) {
    const b = bounds(x * 4, cy, h, w * 4, 300);
    if (b) {
      tops.push(b[0]);
      bottoms.push(b[1]);
    }
  }
  if (tops.length < 4) return;
  const t = median(tops),
    b = median(bottoms),
    height = b - t;
  if (height < 19 || height > 270 || height > 2.5 * (y1 - y0)) return;
  for (let y = Math.ceil(t + 0.13 * height); y < b - 0.13 * height; y++) {
    if (Math.abs(y - (t + b) * 0.5) < height * 0.12) continue;
    const a = bounds(y * w * 4, cx, w, 4, 2200);
    if (a) {
      left.push(a[0]);
      right.push(a[1]);
    }
  }
  if (left.length < 5) return;
  let l = median(left),
    r = median(right);
  if (r - l < 0.84 * height || r - l > 2200) return;
  const palette = channels[counts.indexOf(top)];
  let background,
    occ = 0;
  for (const [c, n] of palette)
    if (n > occ) {
      background = c;
      occ = n;
    }
  return { l, t, r, b, kind, background };
}

// Project edge energy onto each axis and estimate the centre of each
// transition, retaining enough precision to distinguish 13/14 alternation.
function edges(profile, lo, hi) {
  const out = [];
  let peak = 0;
  for (let j = lo; j < hi; j++) peak = Math.max(peak, profile[j]);
  if (peak < 30) return out;
  for (let j = lo; j < hi; j++) {
    const v = profile[j];
    if (v < Math.max(peak * 0.065, 10) || v <= profile[j - 1] || v < profile[j + 1]) continue;
    // A resized screenshot may exhibit ringing on either side of a
    // sharp edge. Keep the dominant transition within four pixels.
    if (
      [j - 4, j - 3, j - 2, j + 2, j + 3, j + 4].some(
        (k) => k >= lo && k < hi && profile[k] > 2 * v,
      )
    )
      continue;
    let mass = 0,
      moment = 0;
    for (let k = j - 2; k <= j + 2; k++) {
      if (k < lo || k >= hi) continue;
      const wt = profile[k];
      if (wt > v * 0.14) {
        mass += wt;
        moment += wt * k;
      }
    }
    out.push([moment / mass, Math.sqrt(mass)]);
  }
  return out;
}

function gridAxis(peaks, origin, scale, pitch) {
  let best = Infinity,
    phase = 0;
  for (let i = 0; i < pitch; i += pitch % 1 ? 0.5 : 1) {
    let error = 0,
      total = 0;
    for (const [edge, weight] of peaks) {
      const cell = Math.round(((edge - origin) / scale - i) / pitch);
      const delta = edge - origin - Math.ceil(i + pitch * cell) * scale;
      error += weight * Math.min(3, sq(delta));
      total += weight;
    }
    if (error / total < best) {
      best = error / total;
      phase = i;
    }
  }
  return { err: best, phase, pitch };
}

// With nearest-neighbour interpolation the subpixel edge centroids have
// already rounded to integers. Work backwards over scale intervals consistent
// with the observed height, fitting the whole-canvas rounding on each axis.
function nearestFits(w, h, bounds, X, Y, nh, pitch) {
  const { l, t, r, b, kind } = bounds;
  const W = r - l,
    H = b - t;
  const fits = [];
  function axis(peaks, a, z, scale, base, length, step) {
    let answer;
    const u = a - base * scale,
      v = z - (base + length) * scale;
    if (Math.abs(u) > 0.501 || Math.abs(v) > 0.501) return;
    for (let j = 0; j < step; j += step % 1 ? 0.5 : 1) {
      let score = 0,
        valid = true;
      for (const [edge] of peaks) {
        const cell = Math.round((edge / scale - base - j) / step);
        const e = edge - (base + Math.ceil(j + cell * step)) * scale;
        if (Math.abs(e) > 0.501) {
          valid = false;
          break;
        }
        score += sq(e);
      }
      if (valid) {
        const err = (score + 0.3 * (sq(u) + sq(v))) / (peaks.length + 0.6);
        if (!answer || err < answer.err) answer = { err, pitch: step, phase: j };
      }
    }
    return answer;
  }
  const checked = new Set();
  for (let den = 1; den <= 24; den++) {
    for (let num = Math.ceil((den * (H - 1.5)) / nh); num <= (den * (H + 1.5)) / nh; num++) {
      const sx = w / Math.round((w * den) / num),
        sy = h / Math.round((h * den) / num);
      const key = sx + '/' + sy;
      if (checked.has(key)) continue;
      checked.add(key);
      const yy = Math.round(t / sy);
      let uy = axis(Y, t, b, sy, yy, nh, pitch);
      if (kind === 'light' && !uy)
        for (const p of [8, 10, 7, 11]) {
          uy = axis(Y, t, b, sy, yy, nh, p);
          if (uy) break;
        }
      if (!uy) continue;
      const xx = Math.round(l / sx),
        zz = Math.round(r / sx);
      for (let nw = zz - xx - 1; nw <= zz - xx + 1; nw++) {
        if (nw > 2000 || nw < 25) continue;
        const ux = axis(X, l, r, sx, xx, nw, pitch);
        if (!ux) continue;
        const f = (nh * 14) / 36;
        const d = (nw - (nh * 2) / 3) / f;
        const err =
          ux.err +
          uy.err +
          0.006 * den +
          (kind === 'dark' && Math.abs(d - Math.round(d)) > 0.01 ? 0.12 : 0);
        fits.push({ ux, uy, nw, nh, sx, sy, err });
      }
    }
  }
  return fits;
}

function calibrate(raw, w, h, bounds) {
  const { l, t, r, b, kind } = bounds;
  const W = r - l,
    H = b - t;
  const channel = kind === 'green' ? 1 : 0;
  const dx = new Float32Array(w),
    dy = new Float32Array(h);
  const left = Math.ceil(l + 0.07 * H),
    right = Math.floor(r - 0.07 * H);
  const up = Math.ceil(t + 0.07 * H),
    down = Math.floor(b - 0.07 * H);
  for (let y = up; y < down; y++) {
    for (let x = left, p = 4 * (y * w + left) + channel; x < right; x++, p += 4) {
      dx[x] += Math.abs(raw[p] - raw[p - 4]);
      dy[y] += Math.abs(raw[p] - raw[p - 4 * w]);
    }
  }
  const X = edges(dx, left, right),
    Y = edges(dy, up, down);
  if (X.length < 3 || Y.length < 2 || X.length > 180 || Y.length > 11) return [];
  const types = kind === 'light' ? [36] : kind === 'green' ? [86, 54, 36] : [54, 36];
  const sharp =
    [l, t, r, b].every(Number.isInteger) &&
    [...X, ...Y].every(([p]) => Math.abs(Math.round(p) - p) < 0.001);
  const list = [],
    snapped = [];
  for (const nh of types) {
    const pitch = nh === 86 ? 18 : nh / 4;
    const sy = H / nh;
    if (sy < 0.48 || sy > 3.1) continue;
    if (sharp) snapped.push(...nearestFits(w, h, bounds, X, Y, nh, pitch));
    let uy = gridAxis(Y, t, sy, pitch);
    if (kind === 'light') {
      for (const py of [8, 10, 7, 11]) {
        const c = gridAxis(Y, t, sy, py);
        if (c.err + 0.1 < uy.err) uy = c;
      }
    }
    const count = Math.round((W / sy - (2 * nh) / 3) / ((nh * 14) / 36));
    const expected = (count * nh * 14) / 36 + (2 * nh) / 3;
    let best;
    const approx = Math.round(W / sy);
    const wiggle = Math.min(18, Math.ceil(approx * 0.015) + 1);
    for (let nw = approx - wiggle; nw <= approx + wiggle; nw++) {
      const sx = W / nw;
      if (Math.abs(sx / sy - 1) > 0.034 || nw < 25 || nw > 2000) continue;
      const ux = gridAxis(X, l, sx, pitch);
      const err =
        ux.err * 2 +
        uy.err +
        sq(sx / sy - 1) * 180 +
        (kind === 'dark' ? Math.min(0.24, 0.09 * sq(nw - expected)) : 0);
      if (!best || err < best.err) best = { ux, uy, nw, nh, sx, sy, err };
    }
    if (best) list.push(best);
  }
  if (snapped.length) return snapped.sort((a, b) => a.err - b.err);
  return list.sort((a, b) => a.err - b.err);
}

function regrid(raw, w, h, bounds, fit) {
  const { l, t, kind } = bounds;
  const { ux, uy, nw, nh, sx, sy } = fit;
  const margin = 6,
    width = nw + 2 * margin,
    height = nh + 2 * margin;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const ax = [],
    ay = [];
  function lines(axis, limit, target) {
    for (let n = -1; n * axis.pitch + axis.phase < limit + axis.pitch; n++)
      target.push(clip(Math.ceil(n * axis.pitch + axis.phase), 0, limit));
  }
  lines(ux, nw, ax);
  lines(uy, nh, ay);
  const outside = kind === 'dark' ? 30 : 250;
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = rgba[i + 1] = rgba[i + 2] = outside;
    rgba[i + 3] = 255;
  }
  // Use the mode of the tile centre. Edge pixels contain interpolation
  // blends and cannot stand in for the original block average.
  const hist = new Map();
  for (let j = 1; j < ay.length; j++)
    for (let i = 1; i < ax.length; i++) {
      const x0 = ax[i - 1],
        x1 = ax[i],
        y0 = ay[j - 1],
        y1 = ay[j];
      if (x0 >= x1 || y0 >= y1) continue;
      hist.clear();
      const xmid = l + (x0 + x1) * 0.5 * sx,
        ymid = t + (y0 + y1) * 0.5 * sy;
      const rx = Math.max(0.5, (x1 - x0) * sx * 0.21),
        ry = Math.max(0.5, (y1 - y0) * sy * 0.21);
      const mid = (clip(Math.floor(ymid), 0, h - 1) * w + clip(Math.floor(xmid), 0, w - 1)) * 4;
      let best = -1,
        rgb = (raw[mid] << 16) | (raw[mid + 1] << 8) | raw[mid + 2];
      for (
        let y = Math.max(0, Math.floor(ymid - ry + 0.5));
        y < Math.min(h, Math.ceil(ymid + ry - 0.5));
        y++
      )
        for (
          let x = Math.max(0, Math.floor(xmid - rx + 0.5));
          x < Math.min(w, Math.ceil(xmid + rx - 0.5));
          x++
        ) {
          const k = (y * w + x) * 4;
          const colour = (raw[k] << 16) | (raw[k + 1] << 8) | raw[k + 2];
          const d = sq(x + 0.5 - xmid) + sq(y + 0.5 - ymid);
          const votes = (hist.get(colour) || 0) + 1 + 0.25 / (1 + d);
          hist.set(colour, votes);
          if (votes > best) {
            best = votes;
            rgb = colour;
          }
        }
      // A narrow slice at the frame boundary lies within the text gutter.
      // Interpolation there may include the outside canvas or rounded corners.
      if (x1 - x0 <= nh * 0.12 || y1 - y0 <= nh * 0.11) rgb = bounds.background;
      for (let y = y0; y < y1; y++)
        for (let x = x0, p = ((y + margin) * width + x + margin) * 4; x < x1; x++, p += 4) {
          rgba[p] = rgb >> 16;
          rgba[p + 1] = (rgb >> 8) & 255;
          rgba[p + 2] = rgb & 255;
        }
    }
  return {
    w: width,
    h: height,
    rgba,
    rect: { x: 0, y: 0, w: width, h: height, kind },
    margin,
    origin: [l - margin * sx, t - margin * sy],
    sx,
    sy,
    scale: (sx + sy) * 0.5,
  };
}

module.exports = function resize(raw, w, h, box, options = {}) {
  if (!box || box.kind === 'red') return [];
  const bounds = outline(raw, w, h, box);
  if (!bounds || (options.mode && options.mode !== 'auto' && options.mode !== bounds.kind))
    return [];
  const best = calibrate(raw, w, h, bounds)[0];
  if (!best || best.err > 1.1 || (Math.abs(best.sx - 1) < 0.016 && Math.abs(best.sy - 1) < 0.025))
    return [];
  return [regrid(raw, w, h, bounds, best)];
};
