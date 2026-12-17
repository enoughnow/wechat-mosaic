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
    'raw14',
    'raw12',
    'raw13',
    'raw14H',
    'latin',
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
  const native =
    !g ||
    !g.bubble ||
    (mode === 'light'
      ? Math.abs(q.h - 36) <= 2
      : [[9, 36], [13.5, 54], ...(mode === 'green' ? [[18, 86]] : [])].some(
          ([b, height]) =>
            Math.abs(g.bw - b) < 0.51 && Math.abs(g.bh - b) < 0.51 && Math.abs(q.h - height) <= 2,
        ));
  const oldSize = !f || (mode === 'light' ? oldLight : [14, 21].includes(f));
  let prior, failure;
  if (!rect.normalized && native && oldSize && (mode !== 'light' || oldLight)) {
    try {
      prior = classicMatch(image, rect, options, lib);
      if (prior.text && (!f || f === prior.fontSize) && (mode !== 'green' || prior.error <= 1.5))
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
    if (prior?.grid && native) return { ...prior, ...(attempt ? { tried: attempt.tried } : {}) };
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
  const settings = { ...image, rect, mode, count: options.count, block: options.block, font: 0 };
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
    if (count < 1 || count > 48 || count * f > cols * bw + f || bw > f - 2)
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
    const activeRows = a.support.filter((row) => row.some((v) => v > 1)).length;
    if (activeRows < 2 || a.observed < Math.max(4, text.length * 2))
      return skip('有效色块排数或数量不足，仅保留实测数据。');
    if (error > 0.64 || a.maxError > 3.2)
      return skip('已尝试多个采样位置，仍有明显偏差。请检查原图缩放、选区及混排。');
    const uncertain = [];
    const masked = Array.from(text, (ch, i) => {
      const other = [...new Set(a.near.map((v) => v[i]).filter((v) => v && v !== ch))];
      if (other.length || a.gaps[i] < 2.5 || error > 0.48) {
        const options = [...new Set([ch, ...other, ...alts[i]])];
        alts[i] = options.slice(0, 5).join('');
        uncertain.push({ position: i + 1, options: options.slice(0, 3) });
        return '□';
      }
      return ch;
    }).join('');
    const reliable =
      !approximate &&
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
  const boxes = locate(rgba, w, h, opts),
    lib = makeDictionary(opts);
  lib.render = makeProfiles(opts);
  const image = { w, h, rgba };
  const rows = boxes.map((r, i) => {
    try {
      return { index: i + 1, ...match(image, r, opts, lib) };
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
  return { width: w, height: h, rows };
}
try {
  process.stdout.write(JSON.stringify(main()));
} catch (e) {
  process.stderr.write(e.message + '\n');
  process.exitCode = 1;
}
