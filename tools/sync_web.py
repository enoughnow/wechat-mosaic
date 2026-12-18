"""Refresh shared matcher code in the self-contained Pages/desktop HTML.

Use --dict to install the complete dictionary produced by build_web_samples.py.
The default reuses the embedded data and requires only the Python standard library.
"""
import argparse
import base64
import json
import re
from pathlib import Path

from build_web_samples import PROFILES, decode, validate

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / 'scripts/engine'
PAGE = ROOT / 'docs/index.html'


IMPORT = re.compile(r"require\('\./([a-z0-9-]+)\.cjs'\)")


def bundle(roots, tail):
    """Bundle local matcher modules in dependency order, without eval or a runtime loader."""
    imports = {}
    modules = []
    def compile_module(m):
        name = m[1]
        if name not in imports:
            source = (ENGINE / (name + '.cjs')).read_text('utf8').strip()
            symbol = 'wm_' + name.replace('-', '_')
            body = IMPORT.sub(compile_module, source)
            modules.append(f"const {symbol} = (() => {{\nconst module = {{}};\n{body}\nreturn module.exports;\n}})();")
            imports[name] = symbol
        return imports[name]
    aliases = '\n'.join(f"const {symbol} = require('./{name}.cjs');" for symbol, name in roots.items())
    entry = IMPORT.sub(compile_module, aliases + '\n' + tail)
    result = '\n'.join([*modules, entry])
    if 'require(' in result or 'process.' in result or '</script' in result.lower():
        raise ValueError("Unexpected platform dependency in browser modules")
    return result


def shared_code(runner):
    """Build both entry points from the same run.cjs as the CLI.

    The page shows one selectable box per line. Only its source box and row
    index cross the worker boundary. Recreate the lazy pixel view in the worker.
    """
    def between(start, end):
        i = runner.index(start)
        return runner[i:runner.index(end, i)]
    setup = between('  const boxes = ', ',\n    lib = makeDictionary(opts);')
    visible = between('  const image = { w, h, rgba };', '  const groups = visible.map')
    # Fixed Windows templates are available offline on every browser platform.
    visible = visible.replace("process.platform === 'win32' && ", '')
    grouping = between('  const groups = visible.map', '  const rows = groups.flat().map')
    regions = """function locateVisible(rgba, w, h, opts) {
""" + setup + ';\n' + visible + grouping + """
  return groups.flat().map(({r,line,group})=>{
    const [x,y,w,h] = line?.box || r.card?.box || [r.x,r.y,r.w,r.h];
    if(line)return {x,y,w,h,kind:r.kind,parent:r,group,lineIndex:line.lineIndex,lineCount:line.lineCount};
    return {...r,x,y,w,h,group};
  });
}"""
    matching = between('function match(', 'function main()')
    body = between('    try {\n      if (!line) return', '\n  });\n  return { version:')
    solve = """
function solveWeb(image, selected, opts, lib, i) {
    const r=selected.parent || selected, group=selected.group || i+1;
    const line=selected.parent && require('./multiline.cjs')(image,r,opts)[selected.lineIndex-1];
    if(selected.parent && !line) throw Error('未能重新定位选中的文字行。');
""" + body + '\n}'
    locator = bundle({'locate':'regions'}, regions)
    worker = bundle({'locate':'regions', 'solveAdaptive':'adaptive', 'fitDark':'dark',
                     'fitGreen':'green', 'fitRed':'red'},
                    'const clampError = v => Math.round(v*1000)/1000;\n' + matching + solve)
    return locator, worker


def sync(html, data):
    def replace(start, end, updated):
        nonlocal html
        first, rest = html.split(start)
        _, last = rest.split(end, 1)
        html = first + start + '\n' + updated + '\n' + end + last

    values = json.loads((ROOT/'scripts/data/chars.json').read_bytes())
    for key in ['chars','freq']:
        if values[key] != data[key]:
            raise ValueError("Character order or frequencies differ. Rebuild the dictionary.")
    for key in PROFILES:
        if not data.get(key):
            raise ValueError(f"Missing profile {key}")
        validate(key, decode(data[key]), data['chars'])
    dictionary = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<',r'\u003c')
    runner = (ENGINE / 'run.cjs').read_text('utf8')
    regions, worker = shared_code(runner)
    worker += '\nconst dict=' + dictionary + ';'
    adapter = (ROOT/'tools/web_worker.js').read_text('utf8').strip()
    replace('// BEGIN WEB ADAPTER','// END WEB ADAPTER',adapter)
    replace('// BEGIN SHARED MATCHER','// END SHARED MATCHER',worker)
    replace('// BEGIN SHARED LOCATOR','// END SHARED LOCATOR',regions)
    samples = {}
    for key, name in [('light','mix_app'), ('mixed','dark_runs'), ('card','dark_card')]:
        png = base64.b64encode((ROOT / 'tests' / (name + '.png')).read_bytes()).decode()
        samples[key] = 'data:image/png;base64,' + png
    replace('// BEGIN LIGHT SAMPLE','// END LIGHT SAMPLE',
            'const samplePNG=' + json.dumps(samples, separators=(',', ':')) + ';')
    return html


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--dict', type=Path, help='Full dictionary from build_web_samples.py')
    p.add_argument('--check', action='store_true', help='Fail on stale embedded code')
    args = p.parse_args()
    page = PAGE.read_text('utf8')
    dictionary = (json.loads(args.dict.read_bytes()) if args.dict else
                  json.JSONDecoder().raw_decode(page.split('const dict=',1)[1])[0])
    updated = sync(page, dictionary)
    if args.check:
        if updated != page:
            raise SystemExit('Stale HTML. Run python tools/sync_web.py')
        print('Embedded matcher, all profiles and synthetic examples verified.')
    elif updated != page:
        PAGE.write_text(updated, encoding='utf8', newline='\n')
        print('Updated docs/index.html')
