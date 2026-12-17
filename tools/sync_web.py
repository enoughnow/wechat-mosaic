"""Refresh shared matcher code in the self-contained Pages/desktop HTML.

Use --dict to install the complete dictionary produced by build_web_samples.py.
The default reuses the embedded data and requires only the Python standard library.
"""
import argparse
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / 'scripts/engine'
PAGE = ROOT / 'docs/index.html'


def embed(name, symbol):
    text = (ENGINE / (name + '.cjs')).read_text('utf8').strip()
    text = text.replace("require('./latin.cjs')", "latinTerms")
    text = text.replace("require('./light.cjs')", "lightRegions")
    text = text.replace("require('./resize.cjs')", "normalizeScale")
    text = text.replace("require('./measure.cjs')", "measure")
    if 'require(' in text or '</script' in text.lower():
        raise ValueError(f"Unsupported dependency in {name}")
    return f"const {symbol} = (() => {{\nconst module = {{}};\n{text}\nreturn module.exports;\n}})();"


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
    for key in ['raw','raw14','raw12','raw13','raw14H','latin','green','rawD','rawQ','red']:
        if not data[key]:
            raise ValueError(f"Missing profile {key}")
    dictionary = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<',r'\u003c')
    regions = '\n'.join([embed('light','lightRegions'),embed('measure','measure'), embed('resize','normalizeScale'), embed('regions','locate')])
    runner = (ENGINE / 'run.cjs').read_text('utf8')
    # Share the CLI's matching and confidence policy. Skip all platform I/O.
    matching = runner[runner.index('function match('):runner.index('function main()')].strip()
    if 'require(' in matching or 'process.' in matching or '</script' in matching.lower():
        raise ValueError("Unexpected dependencies in match()")
    worker = '\n'.join([regions, embed('adaptive','solveAdaptive'),
                        embed('latin','latinTerms'), embed('dark','fitDark'),
                        embed('green','fitGreen'), embed('red','fitRed'),
                        'const clampError = v => Math.round(v*1000)/1000;', matching,
                        'const dict='+dictionary+';'])
    replace('// BEGIN SHARED MATCHER','// END SHARED MATCHER',worker)
    replace('// BEGIN SHARED LOCATOR','// END SHARED LOCATOR',regions)
    sample = base64.b64encode((ROOT / 'tests/mix_app.png').read_bytes()).decode()
    replace('// BEGIN LIGHT SAMPLE','// END LIGHT SAMPLE',"const lightPNG='data:image/png;base64,"+sample+"';")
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
        print('Embedded matcher, dictionary order and light demo verified.')
    elif updated != page:
        PAGE.write_text(updated, encoding='utf8', newline='\n')
        print('Updated docs/index.html')
