'use strict';
// The launcher sends a JSON line and exactly one unscaled RGBA raster on stdin.
// No files are created. Font processes only receive a profile name and optional font path.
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
  for (const key of ['raw', 'raw14', 'rawQ', 'rawD', 'red', 'green']) {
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

function match(image, rect, options, lib) {
  const { dict, used } = lib;
  const mode = rect.kind;
  const settings = { ...image, rect, mode, count: options.count, block: options.block, font: 0 };
  const item = { box: [rect.x, rect.y, rect.w, rect.h], mode, status: 'unmatched', text: null };
  const skip = (note) => ({ ...item, note });
  const red = mode === 'red',
    green = mode === 'green';
  if (mode === 'unknown') return skip('未定位到支持的单行气泡或红笔色块。');
  if (mode === 'dark' && settings.block && ![9, 13.5].includes(settings.block))
    return skip('深色模型支持 9 或 13.5 像素网格。');
  if (green && settings.block && ![9, 13.5, 18].includes(settings.block))
    return skip('绿色模型支持 9、13.5 或 18 像素网格。');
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
