'use strict';
// The launcher sends a JSON line and exactly one unscaled RGBA raster on stdin.
// Font subprocesses receive rendering settings, never the input image.
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const locate = require('./regions.cjs');
const solveDark = require('./dark.cjs');
const solveRed = require('./red.cjs');
const solveGreen = require('./green.cjs');
const base = path.join(__dirname, '..');
const data = path.join(base, 'data');
const chars = require('../data/chars.json');
const clampError = (v) => Math.round(v * 1000) / 1000;

function makeDictionary(options) {
  const dict = { ...chars };
  const used = new Set();
  for (const key of [
    'raw',
    'card21',
    'card21h',
    'cardmarks',
    'raw14',
    'raw12',
    'raw13',
    'raw14H',
    'latin',
    'latin21',
    'latin21e',
    'e1',
    'e3',
    'e5',
    'e7',
    'latin14',
    'tail21a',
    'tail21b',
    'tail14b',
    'tail14d',
    'rawQ',
    'rawD',
    'red',
    'green',
  ]) {
    let value;
    Object.defineProperty(dict, key, {
      get() {
        if (key === 'green') {
          used.add('pooled');
          return (value ??= gunzipSync(fs.readFileSync(path.join(data, 'green.bin.gz')), {
            maxOutputLength: 2000000,
          }));
        }
        if (!value) {
          const cmd = ['-B', '-X', 'utf8', path.join(base, 'glyphs.py'), key, options.font || ''];
          const answer = spawnSync(process.argv[2], cmd, {
            timeout: 90000,
            windowsHide: true,
            maxBuffer: 8 * 1024 * 1024,
          });
          if (answer.error || answer.status !== 0 || !answer.stdout?.length)
            throw Error(
              answer.error?.message || answer.stderr?.toString('utf8').trim() || '字模生成失败。',
            );
          value = answer.stdout;
        }
        used.add(value[0] === 68 ? 'DirectWrite' : 'Pillow');
        return value.subarray(1);
      },
    });
  }
  return { dict, used };
}

const solveAdaptive = require('./adaptive.cjs');
function makeProfiles(options) {
  const cache = new Map();
  let bytes = 0;
  return function render(size, count, face, kind) {
    const key = [size, count, face, kind].join('/');
    if (cache.has(key)) return cache.get(key);
    const command = [
      '-B',
      '-X',
      'utf8',
      path.join(base, 'profiles.py'),
      String(size),
      String(count),
      face,
      options.font || '',
      kind,
    ];
    const result = spawnSync(process.argv[2], command, {
      timeout: 26000,
      windowsHide: true,
      maxBuffer: 56 * 1024 * 1024,
    });
    if (result.status !== 0 || !result.stdout?.length)
      throw Error('无法生成自适应字形，请检查 Pillow 和本机中文字体。');
    const end = result.stdout.indexOf(10);
    const names = JSON.parse(result.stdout.subarray(0, end).toString('utf8'));
    const length = count * size * (size + Math.ceil(size / 3) + 2);
    if (result.stdout.length !== end + 1 + length * names.length)
      throw Error('本机字形尺寸不匹配。');
    const items = names.map(([key, label], i) => ({
      key,
      label,
      data: result.stdout.subarray(end + 1 + i * length, end + 1 + (i + 1) * length),
    }));
    if (bytes + result.stdout.length > 48 * 1024 * 1024) {
      cache.clear();
      bytes = 0;
    }
    bytes += result.stdout.length;
    cache.set(key, items);
    return items;
  };
}

function match(image, rect, options, lib) {
  const q = rect.adaptiveBox || (rect.gridFit ? rect : null);
  const g = q?.gridFit;
  const mode = rect.kind;
  const f = options.fontSize;
  const oldLight = mode === 'light' && rect.measured && (!f || [12, 13, 14].includes(f));
  if (mode === 'red') return classicMatch(image, rect, options, lib);
  if (rect.card) {
    const t = classicMatch(image, rect, options, lib);
    if (t.grid)
      return {
        ...t,
        box: rect.card.box,
        surface: 'card',
        fontFamily: 'Microsoft YaHei',
        alignedLines: rect.card.refs,
        status: t.text ? 'review' : 'unmatched',
        note: '由同一卡片内多行文字的共同左边界定位。' + t.note,
      };
    rect = { ...rect, card: undefined };
  }
  const native =
    !g ||
    !g.bubble ||
    (mode === 'light'
      ? Math.abs(q.h - 36) <= 2
      : [[9, 36], [13.5, 54], ...(mode === 'green' ? [[18, 86]] : [])].some(
          ([b, height]) =>
            Math.abs(g.bw - b) < 0.51 && Math.abs(g.bh - b) < 0.51 && Math.abs(q.h - height) <= 2,
        ));
  // Brush edges can form false *vertical* subharmonics. Validate a square
  // grid independently from the horizontal runs and bubble outline. The
  // calibrated solver still checks the full boundary and reprojection.
  const recheck =
    mode === 'dark' &&
    !options.font &&
    g?.bubble &&
    [
      [9, 36],
      [13.5, 54],
    ].some(
      ([b, h]) =>
        (!options.block || options.block === b) &&
        (!options.blockY || Math.abs(options.blockY - b) <= 0.51) &&
        Math.abs(g.bw - b) < 0.55 &&
        (Math.abs(q.h - h) <= 3 || Math.abs(rect.h - h) <= 7),
    );
  const oldSize = !f || (mode === 'light' ? oldLight : [14, 21].includes(f));
  let prior, failure;
  if (!rect.normalized && (native || recheck) && oldSize && (mode !== 'light' || oldLight)) {
    try {
      prior = classicMatch(image, rect, options, lib);
      if (
        prior.text &&
        (!f || f === prior.fontSize) &&
        (mode !== 'green' || prior.error <= 1.5) &&
        (native || (prior.error <= 0.36 && prior.maxError <= 1.25))
      )
        return describe(prior, options);
      if (prior.text) prior = null;
    } catch (e) {
      failure = e;
    }
  }
  // A rescaled WeChat capture can retain a calibrated sampling kernel. Only
  // try a projection when both the outline and the cell pitches support it.
  if (rect.normalized) {
    let projected;
    try {
      projected = matchProjected(rect, options, lib);
    } catch (e) {
      failure = e;
    }
    if (projected) return describe(projected, options);
  }
  if (g) {
    const attempt = solveAdaptive(q, options, lib.dict, lib.render, lib.progress);
    if (attempt?.text) return attempt;
    if (prior?.grid && (native || recheck))
      return { ...prior, ...(attempt ? { tried: attempt.tried } : {}) };
    if (attempt) return attempt;
    return {
      box: [q.x, q.y, q.w, q.h],
      mode,
      ink: g.ink,
      background: g.bg,
      grid: { cols: g.cols, rows: g.rows, block: g.bw, blockY: g.bh, origin: [g.xg, g.yg] },
      status: 'unmatched',
      text: null,
      note: '已测量网格。有效色块、可用中文字体或排版依据不足，无法区分候选。',
    };
  }
  if (prior) return prior;
  if (failure) throw failure;
  return {
    box: [rect.x, rect.y, rect.w, rect.h],
    mode,
    status: 'unmatched',
    text: null,
    note: '没有测到稳定网格。请保留气泡轮廓，按一行框选。',
  };
}

function describe(item, opts) {
  // These are template assumptions, not an identification of the OS font.
  if (!item.fontFamily && item.model?.includes('DirectWrite'))
    item.fontFamily = 'Microsoft YaHei UI';
  if (!item.fontFamily && item.model?.includes('Pillow') && opts.font) item.fontFamily = '指定字体';
  if (!item.fontFamily && item.model?.includes('pooled')) item.fontFamily = '苹方统计模板';
  return item;
}

function matchProjected(rect, options, lib) {
  const z = rect.normalized,
    mode = rect.kind;
  const probe = { mode, classicOnly: true, count: options.count };
  const nativeBox = locate(z.rgba, z.w, z.h, probe)[0];
  if (!nativeBox || nativeBox.kind !== mode) return null;
  const found = classicMatch(z, nativeBox, { ...options, rect: null }, lib);
  if (!found.text || found.error > (found.metric === 'green_mae' ? 1.55 : 0.66)) return null;
  const { grid } = found,
    { sx, sy, origin } = z;
  found.sourceBlock = [grid.block, grid.blockY || grid.block];
  grid.block = clampError(grid.block * sx);
  grid.blockY = clampError(found.sourceBlock[1] * sy);
  if (grid.origin)
    grid.origin = grid.origin.map((v, i) => clampError(origin[i] + v * (i ? sy : sx)));
  if (grid.offset) grid.offset = grid.offset.map((v, i) => clampError(v * (i ? sy : sx)));
  return {
    ...found,
    box: [rect.x, rect.y, rect.w, rect.h],
    scale: clampError(z.scale),
    model: [...found.model, 'resampled'],
    note: '已按气泡和格距估计二次缩放。' + found.note,
  };
}

function classicMatch(image, rect, options, lib) {
  const { dict, used } = lib;
  const mode = rect.kind;
  const settings = {
    ...image,
    rect,
    mode,
    count: options.count,
    block: options.block,
    font: 0,
    terms: options.terms,
    canMix: () => !options.font && used.has('DirectWrite') && !used.has('Pillow'),
  };
  const item = { box: [rect.x, rect.y, rect.w, rect.h], mode, status: 'unmatched', text: null };
  const skip = (note) => ({ ...item, note });
  const red = mode === 'red',
    green = mode === 'green';
  if (mode === 'light') {
    used.clear();
    if (!rect.measured) return skip('未找到连续的浅底色块。保留原始网格和气泡边缘，按一行框选。');
    const g = rect.measured;
    const { cols, rows, bw, bh, xg, yg, bg, ink, count, f } = g;
    Object.assign(item, {
      grid: { cols, rows, block: bw, blockY: bh, origin: [xg, yg] },
      ink,
      background: bg,
      layout: g.bubble ? 'bubble' : 'strip',
      fontSize: f,
      estimatedSlots: count,
    });
    if (rows < 2 || g.useful < Math.max(4, count * 2))
      return skip('有效色块不足两排或列数过少，仅给出实测墨量。');
    if (count < 1 || count * f > cols * bw + f || bw > f - 2)
      return skip('网格、字宽或字数不匹配，仅给出实测墨量。');
    const res = solveDark(
      {
        ...settings,
        mode: 'light',
        terms: options.terms,
        canMix: () => !options.font && used.has('DirectWrite') && !used.has('Pillow'),
      },
      dict,
    );
    if (!res?.text) return skip(res?.message || '没有足够的有效色块。');
    const approx = used.has('Pillow');
    const err = res.error;
    item.model = [...used];
    item.error = clampError(err);
    item.metric = 'sampled_mae';
    if (!Number.isFinite(err) || err > (g.bubble && !approx ? 0.85 : 0.65))
      return skip('字模与实测色块偏差过大，保留网格供复核。');
    const { gaps, tokens, other, terms } = res.detail;
    const uncertain = [];
    item.text = res.text;
    item.charOptions = res.alts;
    item.masked = tokens
      .map((token, i) => {
        const alternate = other && other.length === res.text.length && other[i] !== token;
        const weak = gaps[i] !== null && (gaps[i] < 4 || alternate || err > 0.6 || !g.bubble);
        if (weak) {
          uncertain.push({
            position: i + 1,
            options: [...new Set([token, ...(alternate ? [other[i]] : []), ...res.alts[i]])].slice(
              0,
              3,
            ),
          });
          return '□';
        }
        return token;
      })
      .join('');
    item.uncertain = uncertain;
    if (terms.length) item.latinTerms = terms;
    item.status =
      !approx && g.bubble && rows >= 3 && !uncertain.length && !terms.length && err < 0.55
        ? 'close'
        : 'review';
    item.note =
      '浅底文字候选，误差表示色块平均偏差。' +
      (terms.length ? '英文仅在候选词表中比对，每个英文词按一个位置计。' : '') +
      (g.bubble ? '' : '缺失完整气泡，起点和基线为估计值。') +
      (approx ? '使用近似字模。' : '');
    return item;
  }
  if (mode === 'unknown') return skip('未定位到支持的单行气泡或红笔色块。');
  if (mode === 'dark' && settings.block && ![9, 13.5].includes(settings.block))
    return skip('指定的格距与深色预设不符，也未检测到可供自适应比对的网格。');
  if (green && settings.block && ![9, 13.5, 18].includes(settings.block))
    return skip('指定的格距与绿色预设不符，也未检测到可供自适应比对的网格。');
  let result,
    pooled = false;
  used.clear();
  if (red) result = solveRed(settings, dict);
  else if (green) {
    const wide = settings.block ? settings.block === 18 : rect.h > 63;
    for (const isWide of settings.block ? [wide] : [wide, !wide]) {
      pooled = isWide;
      used.clear();
      const res = isWide ? solveGreen(settings, dict) : solveDark(settings, dict);
      if (res.text || !result) result = res;
      if (res.text) break;
    }
  } else result = solveDark(settings, dict);
  if (!result?.text) return skip(result?.message || '没有足够的有效色块。');
  const { error, text, cols, rows, block, alts, message } = result;
  if (!Number.isFinite(error) || error > (red ? 14 : pooled ? 8 : 5))
    return skip('候选偏差过大。请保留原始分辨率和气泡边界，按单行复核。');
  const approximate = used.has('Pillow');
  if (approximate && !red && error > (pooled ? 2.5 : 1.1)) {
    return skip('本地近似字体与截图偏差过大，请用匹配的系统字体重新核对。');
  }
  if (mode === 'dark' && result.sampling) {
    const a = result.sampling;
    const grid = { cols, rows, block, blockY: block, origin: a.origin };
    if (a.retained) grid.retainedTiles = a.retained;
    if (a.dx !== undefined) grid.offset = [a.dx, a.dy];
    Object.assign(item, {
      grid,
      ink: a.support,
      fontSize: a.fontSize,
      background: 47,
      error: clampError(error),
      maxError: clampError(a.maxError),
      metric: 'sampled_mae',
      model: [...used],
    });
    item.layout = 'single-line';
    if (a.mixedSearch)
      item.mixedSearch = a.terms?.length
        ? a.mixedSearch
        : { width: a.mixedSearch.width, compatibleTerms: a.mixedSearch.compatibleTerms };
    const tokens = a.tokens || Array.from(text);
    if (a.terms?.length) {
      item.latinTerms = a.terms;
      item.segments = tokens.map((t) => ({
        text: t,
        kind: !t.trim() ? 'space' : /^[ -~]+$/.test(t) ? 'latin' : 'cjk',
      }));
    }
    const activeRows = a.support.filter((row) => row.some((v) => v > 1)).length;
    if (activeRows < 2 || a.observed < Math.max(4, tokens.length * 2))
      return skip('有效色块排数或数量不足，仅保留实测数据。');
    const span = a.mixedSearch;
    // A poor fixed-advance fit with a non-integral line width may be an
    // unseen Latin term. Avoid returning a string of arbitrary CJK glyphs.
    if (
      span &&
      !a.terms?.length &&
      !tokens.some((v) => /^[0-9]$/.test(v)) &&
      Math.abs(span.width / a.fontSize - Math.round(span.width / a.fontSize)) > 0.09 &&
      (error > 0.4 || a.maxError > 1.5)
    )
      return skip('已尝试中英混排，整句仍不吻合。可能含有词表外文字或其他排版，仅保留实测网格。');
    if (rect.card && (error > 0.36 || a.maxError > 1.25 || a.observed < a.cells * 0.8))
      return skip('卡片字形、字数或采样位置不吻合，仅保留网格。');
    if (error > 0.64 || a.maxError > 3.2)
      return skip('已尝试多个采样位置，仍有明显偏差。请检查原图缩放、选区及混排。');
    const uncertain = [];
    const masked = tokens
      .map((ch, i) => {
        const other = [...new Set(a.near.map((v) => v[i]).filter((v) => v && v !== ch))];
        if (a.gaps[i] === null) {
          if (other.length || error > 0.42) {
            uncertain.push({ position: i + 1, options: [ch, ...other].slice(0, 3) });
            return '□';
          }
          return ch;
        }
        if (other.length || a.gaps[i] < 2.5 || error > 0.48) {
          const options = [...new Set([ch, ...other, ...alts[i]])];
          alts[i] = options.slice(0, 5).join('');
          uncertain.push({ position: i + 1, options: options.slice(0, 3) });
          return '□';
        }
        return ch;
      })
      .join('');
    const reliable =
      !approximate &&
      !item.latinTerms &&
      !uncertain.length &&
      error <= 0.32 &&
      a.maxError <= 0.76 &&
      a.observed >= a.cells * 0.75 &&
      text.length >= 2;
    return {
      ...item,
      text,
      masked,
      uncertain,
      charOptions: alts,
      status: reliable ? 'close' : 'review',
      note:
        message +
        (approximate ? ' 使用近似字模。' : '') +
        (uncertain.length ? ' 有多个近似解，存疑位置用 □ 标出。' : ''),
    };
  }
  const status = red ? 'low' : approximate || error >= (pooled ? 2.5 : 0.7) ? 'review' : 'close';
  const metric = red ? 'outside_covered_interval' : pooled ? 'green_mae' : 'sampled_mae';
  return {
    ...item,
    text,
    status,
    grid: { cols, rows, block },
    error: clampError(error),
    metric,
    model: [...used],
    charOptions: alts,
    note: message + (approximate ? ' 使用近似字模，结果需要复核。' : ''),
  };
}
function main() {
  const bytes = fs.readFileSync(0);
  const k = bytes.indexOf(10);
  const opts = JSON.parse(bytes.subarray(0, k).toString('utf8'));
  const { w, h } = opts,
    rgba = bytes.subarray(k + 1);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w * h * 4 !== rgba.length)
    throw Error('图片数据长度错误。');
  const boxes = require('./filter-avatars.cjs')({ w, h, rgba }, locate(rgba, w, h, opts), opts),
    lib = makeDictionary(opts);
  lib.render = makeProfiles(opts);
  const image = { w, h, rgba };
  const detectCard = require('./card.cjs');
  const cards = [];
  for (const r of boxes) {
    const spec = process.platform === 'win32' && detectCard(image, r, opts);
    if (!spec) continue;
    if (spec.plain) {
      r.plain = true;
      continue;
    }
    if (cards.some((c) => c.card.start === spec.start && c.card.yg === spec.yg)) {
      r.duplicate = true;
      continue;
    }
    r.card = spec;
    cards.push(r);
  }
  const bubbles = boxes.filter((b) => (b.adaptiveBox || b).gridFit?.bubble);
  const visible = boxes
    .filter((r) => {
      if (r.duplicate || r.plain) return false;
      if (r.card) return true;
      // A submultiple of the pitch can produce a second measurement of the
      // same tiles. Compare grid footprints, not enclosing panel rectangles.
      const grid = (r.adaptiveBox || r).gridFit;
      if (
        !opts.rect &&
        r.kind === 'dark' &&
        grid?.bw < 8 &&
        cards.some(({ card }) => {
          const dx = Math.abs(grid.xg - card.xg);
          const dy = Math.abs(grid.yg - card.yg);
          const right = Math.abs(grid.xg + grid.cols * grid.bw - card.xg - card.cols * 13.5);
          const bottom = Math.abs(grid.yg + grid.rows * grid.bh - card.yg - card.rows * 13.5);
          const same = dx < 5 && dy < 5 && right < 6 && bottom < 6;
          const [x, y, w, h] = card.box;
          return (
            same ||
            (r.x <= x + 3 &&
              r.x + r.w >= x + w - 3 &&
              r.y <= y + 2 &&
              r.y + r.h >= y + h - 2 &&
              grid.rows > 3)
          );
        })
      )
        return false;
      if (!bubbles.length || opts.rect || !r.gridFit || r.gridFit.bubble) return true;
      // A readable quotation contains isolated antialiased strokes, not
      // repeated two-dimensional solid blocks of intermediate colour.
      if (r.kind !== 'dark') return true;
      const edge = Math.max(3, Math.floor(0.63 * Math.min(r.gridFit.bw, r.gridFit.bh)));
      let flat = 0;
      for (let y = r.y; y <= r.y + r.h - edge; y++)
        for (let x = r.x; x <= r.x + r.w - edge; x++) {
          const i = 4 * (x + w * y);
          if (rgba[i] < r.gridFit.bg + 4) continue;
          let ok = true;
          for (let dy = 0; dy < edge && ok; dy++)
            for (let dx = 0; dx < edge; dx++)
              if (Math.abs(rgba[i + 4 * (dx + dy * w)] - rgba[i]) > 2) {
                ok = false;
                break;
              }
          if (ok && ++flat >= 4) return true;
        }
      return false;
    })
    .slice(0, 25);
  const groups = visible.map((r, i) => {
    const lines =
      !r.card && !opts.count && !r.normalized ? require('./multiline.cjs')(image, r, opts) : [];
    return lines.length ? lines.map((line) => ({ r, line, group: i + 1 })) : [{ r, group: i + 1 }];
  });
  const rows = groups.flat().map(({ r, line, group }, i) => {
    try {
      if (!line) return { index: i + 1, messageIndex: group, ...match(image, r, opts, lib) };
      const item = describe(classicMatch(line.image, line.rect, opts, lib), opts);
      if (item.text && (item.error > 0.36 || item.maxError > 1.2)) {
        for (const key of ['masked', 'uncertain', 'charOptions', 'segments', 'latinTerms'])
          delete item[key];
        item.text = null;
        item.status = 'unmatched';
        item.note = '分行后仍有较大偏差，仅保留网格。';
      }
      if (item.text) item.status = 'review';
      return {
        index: i + 1,
        ...item,
        messageIndex: group,
        layout: 'multi-line',
        box: line.box,
        sourceBox: line.sourceBox,
        lineIndex: line.lineIndex,
        lineCount: line.lineCount,
        note: '同一气泡的第' + line.lineIndex + '行，共' + line.lineCount + '行。' + item.note,
      };
    } catch (e) {
      return {
        index: i + 1,
        mode: r.kind,
        box: [r.x, r.y, r.w, r.h],
        text: null,
        status: 'error',
        note: e.message,
      };
    }
  });
  return { version: '1.7.3', width: w, height: h, rows };
}
try {
  process.stdout.write(JSON.stringify(main()));
} catch (e) {
  process.stderr.write(e.message + '\n');
  process.exitCode = 1;
}
