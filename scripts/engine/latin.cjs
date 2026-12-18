'use strict';
// Width-constrained search for a single short Latin span inside Chinese text.
// All advances and two half-pixel phases are from the same system typeface.
// The word list only provides hypotheses. Each one must match the observed cells.
const common = (
  'AI ai API api APP App app bot Bot ChatGPT chat GPT gpt Codex codex Claude claude ' +
  'Gemini DeepSeek agent Agent Agents agents Skill skill SKILL skills Skills MCP mcp ' +
  'LLM SDK RAG GUI UI UX CSS css XML HTML html http https web Web URL url ' +
  'Python python Java java JS js Vue vue SQL sql Linux Mac iOS Android Windows ' +
  'GitHub Github github git Git code Code Vibe vibe Codex IDE VSCode ZIP zip rar ' +
  'exe EXE PDF pdf PPT ppt doc docx Word word Excel excel xls xlsx txt TXT csv CSV ' +
  'JSON json YAML yaml JPG jpg PNG png GIF gif mp3 MP4 mp4 PC pc QQ WeChat ' +
  'VIP vip ID IP bug BUG Bug OK ok yes Yes no No hi Hi hello Hello test Test ' +
  'demo Demo link plus Pro pro Max max mini Mini game lol LOL haha happy nice ' +
  '123 456 789 888 666 999 520 100 404 2024 2025 2026 2027 10 11 12 20 30 50'
).split(' ');
module.exports = function terms(atlas, target, extra, fw, bw) {
  const spans = [];
  for (const word of new Set([...extra, ...common])) {
    const runs = [];
    let x = 0;
    for (const letter of word) {
      const i = letter.charCodeAt(0) - 32;
      const pos = Math.round(2 * x);
      runs.push([pos >> 1, 380 + 256 * (i + 95 * (pos % 2))]);
      x += atlas.readFloatLE(4 * i);
    }
    const count = Math.round((target - x) / fw);
    if (count < 1 || x < bw + 2 || Math.abs(Math.ceil(x) + fw * count - target) > 1)
      continue;
    const shift = Math.round(x * 2) / 2;
    const width = Math.ceil(shift) + 2;
    const raw = new Uint8Array(width * 16);
    for (const [left, index] of runs)
      for (let y = 0; y < 16; y++)
        for (let u = 0; u < 16 && u + left < width; u++) {
          const j = y * width + u + left;
          raw[j] = Math.min(8, raw[j] + atlas[index + 16 * y + u]);
        }
    spans.push({ word, shift, width, raw, count });
  }
  return spans;
};
module.exports.common = common;
