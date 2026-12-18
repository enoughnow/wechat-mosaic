'use strict';
// Fixed ASCII runs share a continuous advance with all subsequent glyphs.
// Round each raster origin, never the accumulated design advance.
const faces = ['tail21a', 'e1', 'tail21b', 'e3', 'raw', 'e5', 'rawQ', 'e7'];
const stride = 24;

module.exports = function build(ctx, phases, slots, dx = 0, dy = 0, m = ctx.N) {
  const { dict, layout, basis, start, L, gw, gh, f } = ctx;
  if (f !== 21 || gw !== 22 || !slots.length || !(phases === 4 || phases === 8)) return [];
  const atlas = phases === 4 ? dict.latin21 : dict.latin21e;
  if (!atlas || atlas.length !== 380 + phases * 95 * stride * gh) return [];
  const V = new Array(slots.length);
  const groups = new Map();
  let advance = 0.5;
  const at = (i, x, w) => {
    const k = i === 0 ? 0 : 1;
    return layout(start - L - 17 + dx + k * f - x, w, k + 1, true)[k];
  };
  for (let i = 0; i < slots.length; i++) {
    const word = slots[i],
      q = Math.round(advance * phases),
      x = Math.floor(q / phases);
    if (word === null) {
      const grid = at(i, x, gw);
      if (!grid.len) return [];
      const face = faces[((q % phases) * 8) / phases];
      if (!groups.has(face)) groups.set(face, []);
      groups.get(face).push({ grid, i });
      advance += f;
      continue;
    }
    if (typeof word !== 'string' || !word.length) return [];
    const letters = [];
    for (const ch of word) {
      const code = ch.charCodeAt(0) - 32;
      if (code < 0 || code >= 95) return [];
      const z = Math.round(advance * phases);
      letters.push([Math.floor(z / phases) - x, 380 + ((z % phases) * 95 + code) * gh * stride]);
      advance += atlas.readFloatLE(code * 4);
    }
    const width = Math.floor(Math.round(advance * phases) / phases) - x + 2;
    const grid = at(i, x, width);
    if (!grid.len) return [];
    const pixels = new Uint8Array(width * gh);
    for (const [left, src] of letters) {
      for (let y = 0; y < gh; y++)
        for (let j = 0; j < stride && left + j < width; j++) {
          const k = y * width + left + j;
          pixels[k] = Math.min(8, pixels[k] + atlas[src + y * stride + j]);
        }
    }
    V[i] = basis(dy, [grid], pixels, 1, 0, width)[0];
    V[i].word = word;
  }
  for (const [face, list] of groups) {
    const pixels = dict[face];
    if (!pixels || pixels.length < m * gw * gh) return [];
    const cells = basis(
      dy,
      list.map((t) => t.grid),
      pixels,
      m,
    );
    list.forEach(({ i }, k) => {
      V[i] = cells[k];
    });
  }
  V.advance = advance - 0.5;
  V.solve = solver(ctx, V);
  return V;
};

// The ordinary decoder assumes a grid column touches at most two neighbours.
// Blanks only shift the origin. Merge adjacent fixed slots and fold a narrow
// fixed run onto its neighbour if a cell also touches both variable slots.
function solver(ctx, V) {
  const compact = [],
    indices = [];
  for (let i = 0; i < V.length; i++) {
    const v = V[i];
    if (v.word && !v.word.trim()) continue;
    const prev = compact.at(-1);
    if (v.word && prev?.word) {
      const lo = prev.lo,
        hi = Math.max(prev.hi, v.hi),
        len = hi - lo;
      const A = new Float32Array(len * 4);
      A.set(prev.A);
      for (let j = 0; j < v.A.length; j++) A[(v.lo - lo) * 4 + j] += v.A[j];
      compact[compact.length - 1] = {
        lo,
        hi,
        len,
        A,
        Q: new Float32Array(len),
        word: prev.word + v.word,
      };
    } else {
      compact.push(v);
      indices.push(i);
    }
  }
  for (let i = 1; i < compact.length - 1; i++) {
    const v = compact[i],
      a = compact[i - 1],
      b = compact[i + 1];
    if (!v.word || a.hi <= b.lo) continue;
    if (v.lo < a.lo || v.hi > b.hi) continue;
    for (const [index, lo, hi] of [
      [i - 1, v.lo, Math.min(v.hi, a.hi)],
      [i + 1, Math.max(a.hi, v.lo), v.hi],
    ]) {
      if (hi <= lo) continue;
      const cell = compact[index],
        A = cell.A.slice();
      for (let start = 0; start < A.length; start += cell.len * 4)
        for (let j = lo * 4; j < hi * 4; j++) A[start + j - cell.lo * 4] += v.A[j - v.lo * 4];
      compact[index] = { ...cell, A, Q: new Float32Array(cell.Q.length) };
    }
    compact.splice(i, 1);
    indices.splice(i, 1);
    i--;
  }
  return (p, m, beam, alpha) => {
    const path = new Array(V.length).fill(0);
    if (!compact.length) return path;
    const ids = ctx.solve(compact, p, m, beam, alpha);
    indices.forEach((dst, i) => {
      path[dst] = ids[i];
    });
    return path;
  };
}
