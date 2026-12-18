'use strict';

// Some photos contain a few long, flat runs that the classic detector sees as
// text. Only remove a detection if it is inside a textured, separate square in
// an avatar column. A short message or a repeated position alone does not count.
module.exports = function filterAvatars(image, boxes, opts = {}) {
  if (opts.rect || opts.mode === 'red' || boxes.length < 2) return boxes;
  const anchors = boxes
    .map((r) => r.adaptiveBox || r)
    .filter((b) => b.gridFit?.bubble && b.w >= b.h && b.gridFit.cols >= 3);
  if (!anchors.length) return boxes;
  const found = [];
  for (const r of boxes) {
    const g = (r.adaptiveBox || r).gridFit;
    // A small patch of real mosaic can itself be embedded in a photo. Keep
    // measured grids; only inspect unconfirmed hits and tiny strip fragments.
    if (r.normalized || r.kind === 'red' || (g && (g.bubble || g.rows !== 1 || g.cols >= 4)))
      continue;
    const cx = Math.floor(r.x + r.w / 2),
      cy = Math.floor(r.y + r.h / 2);
    // Use the gap to a measured bubble edge to estimate the search scale,
    // including when the screenshot has been cropped on either side.
    for (const a of anchors) {
      const side = cx < a.x ? -1 : 1;
      const distance = side < 0 ? a.x - cx : cx - a.x - a.w;
      if (
        distance < 0.42 * a.h ||
        distance > 1.65 * a.h ||
        r.w > 2.4 * distance ||
        r.h > 1.85 * distance
      )
        continue;
      const square = portrait(image, cx, cy, distance);
      if (!square) continue;
      const { x, y, size } = square;
      const gap = side < 0 ? a.x - x - size : x - a.x - a.w;
      if (gap < size * 0.1 || gap > size * 0.85) continue;
      found.push({
        r,
        x,
        size,
        side,
        adjacent: anchors.some((b) => {
          const space = side < 0 ? b.x - x - size : x - b.x - b.w;
          return space >= size * 0.1 && space <= size * 0.85 && Math.abs(b.y - y) < size;
        }),
      });
      break;
    }
  }
  // A non-adjacent photo may belong to an unmasked message. Require a
  // second, adjacent portrait in the same column to establish that layout.
  const reject = new Set(
    found
      .filter((p) =>
        found.some(
          (q) =>
            q.adjacent &&
            q.side === p.side &&
            Math.abs(q.x - p.x) < p.size * 0.15 &&
            Math.abs(q.size - p.size) < p.size * 0.15,
        ),
      )
      .map((p) => p.r),
  );
  // A measured strip can be a band of a photo, sometimes extended across
  // the gutter into plain text. Require a repeated, independently measured
  // portrait column and check the entire strip for actual tile evidence.
  if (anchors.length >= 2) {
    for (const r of boxes) {
      if (
        r.normalized ||
        r.adaptiveBox ||
        !r.gridFit ||
        r.gridFit.bubble ||
        r.kind === 'red' ||
        !Number.isFinite(r.gridFit.bg)
      )
        continue;
      if (isPhotoBand(image, r, anchors)) reject.add(r);
    }
  }
  return boxes.filter((r) => !reject.has(r));
};

// A dark or light two-dimensional flat patch inside the band might be
// real text mosaic. Ignore only the page and the measured bubble colour.
function containsTile({ w, h, rgba }, r, bg, photo) {
  if (r.x <= 0 || r.y <= 0 || r.x + r.w >= w || r.y + r.h >= h || !Number.isFinite(bg)) return true;
  const channel = r.gridFit.channel || 0;
  // Outside the photo the strip must be mostly paper and bubble colour.
  // Keep uncertain overlays or resampled text even without exact plateaus.
  let outside = 0,
    other = 0;
  for (let y = r.y; y + 2 < r.y + r.h; y++) {
    next: for (let x = r.x; x + 2 < r.x + r.w; x++) {
      const i = 4 * (x + w * y),
        v = rgba[i + channel];
      const bare = Math.abs(v - bg) <= 2 || Math.abs(v - r.gridFit.bg) <= 2;
      if (x < photo.x || x >= photo.x + photo.size) {
        outside++;
        if (!bare) other++;
      }
      if (bare) continue;
      for (let dy = 0; dy < 3; dy++)
        for (let dx = 0; dx < 3; dx++) {
          const j = i + 4 * (dx + dy * w);
          for (let c = 0; c < 3; c++) if (rgba[j + c] !== rgba[i + c]) continue next;
        }
      return true;
    }
  }
  return outside > 0 && other > outside * 0.1;
}

function isPhotoBand(image, r, anchors) {
  const cy = Math.floor(r.y + r.h / 2);
  for (const a of anchors) {
    if (a.kind !== r.kind || r.h > a.h * 0.55 || r.w > 3.4 * a.h || r.w < a.h * 0.4) continue;
    for (const side of [-1, 1]) {
      const edge = side < 0 ? a.x : a.x + a.w;
      const cx = Math.floor((side < 0 ? r.x : r.x + r.w) - (side * Math.min(r.w, a.h)) / 2);
      const d = side * (cx - edge);
      if (d < 0.6 * a.h || d > 1.4 * a.h) continue;
      const q = portrait(image, cx, cy, d);
      if (!q || Math.abs(q.size - a.h) > a.h * 0.2 || r.h > 0.5 * q.size) continue;
      const mid = q.x + Math.floor(q.size / 2);
      const gap = side * (mid - edge) - q.size / 2;
      if (gap < q.size * 0.1 || gap > q.size * 0.85 || Math.abs(mid - cx) > q.size * 0.25) continue;
      if (containsTile(image, r, a.gridFit.bg, q)) return false;
      // Two different rows must corroborate this column. Do not infer an
      // avatar from the relative position or the shape of one box alone.
      const matched = [];
      for (const b of anchors) {
        const bx = side < 0 ? b.x : b.x + b.w;
        if (
          b.kind !== r.kind ||
          Math.abs(bx - edge) > q.size * 0.14 ||
          Math.abs(b.h - q.size) > 0.2 * q.size
        )
          continue;
        const other = portrait(image, mid, b.y + Math.floor(b.h * 0.15), Math.abs(bx - mid));
        if (
          !other ||
          Math.abs(other.x - q.x) > q.size * 0.15 ||
          Math.abs(other.size - q.size) > q.size * 0.15
        )
          continue;
        if (Math.abs(other.y - q.y) < q.size || matched.some((y) => Math.abs(y - other.y) < q.size))
          continue;
        matched.push(other.y);
        if (matched.length >= 2) return true;
      }
    }
  }
  return false;
}

function portrait({ w, h, rgba }, cx, cy, distance) {
  const x0 = Math.max(0, Math.round(cx - 0.84 * distance));
  const x1 = Math.min(w, Math.round(cx + 0.84 * distance));
  const y0 = Math.max(0, Math.round(cy - 1.3 * distance));
  const y1 = Math.min(h, Math.round(cy + 1.3 * distance));
  const offset = (x, y) => 4 * (x + y * w);
  const delta = (i, j) =>
    Math.max(
      Math.abs(rgba[i] - rgba[j]),
      Math.abs(rgba[i + 1] - rgba[j + 1]),
      Math.abs(rgba[i + 2] - rgba[j + 2]),
    );

  // Find the page colour in a local gutter. The central strip can be the
  // same colour as the page in parts of quite dark photographs.
  const votes = new Map();
  let page = 0,
    best = 0;
  for (let y = y0; y < y1; y++) {
    for (const x of [x0, x1 - 1]) {
      const i = offset(x, y);
      const rgb = rgba[i] * 65536 + rgba[i + 1] * 256 + rgba[i + 2];
      const value = (votes.get(rgb) || 0) + 1;
      votes.set(rgb, value);
      if (value > best) {
        best = value;
        page = i;
      }
    }
  }
  if (best < y1 - y0) return null;
  function span(center, lo, hi, occupied) {
    if (!occupied(center)) return [center, center];
    let l = center,
      r = center + 1;
    while (l > lo && occupied(l - 1)) l--;
    while (r < hi && occupied(r)) r++;
    return [l, r];
  }
  const [top, bottom] = span(cy, y0, y1, (y) => {
    let count = 0;
    for (let x = x0; x < x1; x++) if (delta(offset(x, y), page) > 5) count++;
    return count >= distance * 0.56;
  });
  const size = bottom - top;
  if (size < 0.7 * distance || size > 1.55 * distance || top === y0 || bottom === y1) return null;
  const [left, right] = span(cx, x0, x1, (x) => {
    let count = 0;
    for (let y = top; y < bottom; y++) if (delta(offset(x, y), page) > 5) count++;
    return count >= size * 0.6;
  });
  if (left === x0 || right === x1 || Math.abs(right - left - size) > 0.13 * size) return null;

  // Inside genuine mosaic tiles most pixels match at least one neighbour,
  // even on a grid boundary. A photograph has fine variation on both axes.
  const inset = Math.max(1, Math.round(size * 0.06));
  let detail = 0,
    total = 0;
  for (let y = top + inset; y < bottom - inset; y++) {
    for (let x = left + inset; x < right - inset; x++) {
      const i = offset(x, y);
      total++;
      if (
        delta(i, i - 4) > 6 &&
        delta(i, i + 4) > 6 &&
        delta(i, i - 4 * w) > 6 &&
        delta(i, i + 4 * w) > 6
      )
        detail++;
    }
  }
  return detail > total * 0.045 ? { x: left, y: top, size } : null;
}
