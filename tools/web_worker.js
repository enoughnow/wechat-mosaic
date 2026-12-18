// Node's glyph buffers use just these byte operations. Typed-array views
// preserve the byte offset for subarrays, including little-endian advances.
class Buffer extends Uint8Array {
  static alloc(length) {
    return new Buffer(length);
  }
  static concat(items) {
    const data = Buffer.alloc(items.reduce((n, a) => n + a.length, 0));
    let pos = 0;
    for (const a of items) {
      data.set(a, pos);
      pos += a.length;
    }
    return data;
  }
  copy(to, offset = 0, first = 0, last = this.length) {
    to.set(this.subarray(first, last), offset);
  }
  readFloatLE(i) {
    return (this.view ??= new DataView(this.buffer, this.byteOffset, this.byteLength)).getFloat32(
      i,
      true,
    );
  }
  readUInt16LE(i) {
    return this[i] | (this[i + 1] << 8);
  }
}

let progress;
const solveDark = (data, dict) => fitDark(data, dict, progress);
const solveGreen = (data, dict) => fitGreen(data, dict, progress);
const solveRed = (data, dict) => fitRed(data, dict, progress);

async function unpack(key) {
  if (dict[key] instanceof Buffer) return;
  const data =
    typeof Uint8Array.fromBase64 === 'function'
      ? Uint8Array.fromBase64(dict[key])
      : Uint8Array.from(atob(dict[key]), (ch) => ch.charCodeAt(0));
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  dict[key] = new Buffer(await new Response(stream).arrayBuffer());
}

function keysFor({ mode, rect }) {
  if (mode === 'red') return ['raw', 'red'];
  if (mode === 'green') return ['green', 'raw', 'raw14'];
  if (mode === 'light') return ['raw12', 'raw13', 'raw14', 'raw14H', 'latin'];
  if (rect.card) return ['card21', 'card21h', 'cardmarks'];
  return [
    'raw',
    'raw14',
    'rawD',
    'rawQ',
    'latin14',
    'latin21',
    'latin21e',
    'tail14b',
    'tail14d',
    'tail21a',
    'tail21b',
    'e1',
    'e3',
    'e5',
    'e7',
  ];
}

async function analyzeOne(d, index, total) {
  try {
    let last = 0;
    progress = (v, s) => {
      last = Math.max(last, v);
      postMessage({
        p: (index + last) / total,
        msg: total > 1 ? '区域 ' + (index + 1) + ' / ' + total + ' · ' + s : s,
      });
    };
    progress(0.02, '正在读取本地字形库');
    if (!self.DecompressionStream) throw Error('请使用支持本地解压的新版浏览器。');
    const keys = keysFor(d);
    // Limit simultaneous decompression on mobile. Decoded profiles are shared
    // across all messages in this batch and released on worker termination.
    for (let k = 0; k < keys.length; k += 3) await Promise.all(keys.slice(k, k + 3).map(unpack));
    const models = new Set();
    const table = new Proxy(dict, {
      get(target, key) {
        const value = target[key];
        if (value instanceof Buffer) models.add(key === 'green' ? 'pooled' : 'DirectWrite');
        else if (typeof value === 'string' && key !== 'chars')
          throw Error('Missing profile ' + key);
        return value;
      },
    });
    const r = solveWeb(
      { w: d.w, h: d.h, rgba: d.rgba },
      { ...d.rect, kind: d.mode },
      { ...d, browser: true },
      { dict: table, used: models, progress, render: d.mode === 'dark' ? whiteInk : blackInk },
      index,
    );
    return { ...r, ...r.grid, message: r.note, alts: r.charOptions };
  } catch (e) {
    console.error(e);
    return {
      status: 'error',
      message: e.message?.includes('浏览器') ? e.message : '无法完成比对，请检查选区和色块尺寸。',
    };
  }
}
self.onmessage = async ({ data }) => {
  if (data.multi) {
    const list = [];
    for (let i = 0; i < data.multi.length; i++) {
      const r = data.multi[i];
      list.push(
        await analyzeOne(
          { ...data, rect: r, mode: r.kind, count: 0, block: 0 },
          i,
          data.multi.length,
        ),
      );
    }
    postMessage({ list });
  } else postMessage({ res: await analyzeOne(data, 0, 1) });
};
