"""Create a web worker dictionary of quantized glyph samples and block statistics.

Run on Windows with Microsoft YaHei UI. Requires Python 3.10+ and the local
recognition scripts. No font files or screenshot data are read from the project.
"""
import argparse
import base64
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import sys


LIGHT = ("raw12", "raw13", "raw14H", "latin")
BASE = ("raw", "raw14", "rawQ", "rawD", "green", "red")


def encode(raw):
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def decode(value):
    return gzip.decompress(base64.b64decode(value, validate=True))


def profile(scripts, name, count):
    if name == "green":
        return gzip.decompress((scripts / "data/green.bin.gz").read_bytes())
    answer = subprocess.check_output([
        sys.executable, "-B", "-X", "utf8", str(scripts / "glyphs.py"), name
    ], timeout=100)
    if answer[:1] != b"D":
        raise RuntimeError(f"{name} needs the DirectWrite renderer, not a fallback")
    raw = answer[1:]
    if name == "latin":
        if len(raw) != 95 * (4 + 2 * 256):
            raise ValueError("Unexpected Latin profile length")
        if any(not (math.isfinite(x) and 0 < x < 32) for x in struct.unpack_from("<95f", raw)):
            raise ValueError("Invalid Latin character advances")
        if max(raw[380:]) > 8:
            raise ValueError("Expected nine-level samples")
    elif name != "red":
        stride = 256 if name in (*LIGHT, "raw14") else 594
        length = (10 if name == "rawD" else count) * stride
        if len(raw) != length or max(raw) > 8:
            raise ValueError(f"Unexpected {name} profile")
    return raw


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--scripts", type=Path, default=Path(__file__).resolve().parents[1] / "scripts")
    p.add_argument("--out", type=Path, required=True, help="Destination JSON dictionary")
    p.add_argument("--light-only", action="store_true", help="Emit only new light profiles")
    p.add_argument("--verify-html", type=Path, help="Check a worker dictionary in an existing HTML file")
    args = p.parse_args()
    if sys.platform != "win32":
        p.error("Building the fixed DirectWrite profiles requires Windows.")
    scripts = args.scripts.resolve()
    lex = json.loads((scripts / "data/chars.json").read_bytes())
    count = len(lex["chars"])
    if count != len(lex["freq"]):
        raise ValueError("Character and frequency counts disagree")
    data = {} if args.light_only else {k: lex[k] for k in ("chars", "freq")}
    old = {}
    if args.verify_html:
        html = args.verify_html.read_text(encoding="utf-8")
        match = re.search(r"\bconst\s+dict\s*=\s*\{", html)
        if not match:
            raise ValueError("Cannot find a worker dictionary")
        old, _ = json.JSONDecoder().raw_decode(html, match.end() - 1)
        if any(old.get(k) != lex[k] for k in ("chars", "freq")):
            raise ValueError("Character order or frequency mismatch")
    for k in BASE + LIGHT:
        if args.light_only and not old and k in BASE:
            continue
        raw = profile(scripts, k, count)
        if old and (k in BASE or k in old):
            if decode(old[k]) != raw:
                raise ValueError(f"HTML differs from local samples at {k}")
        if not args.light_only or k in LIGHT:
            data[k] = encode(raw)
            if decode(data[k]) != raw:
                raise ValueError(f"Corrupt compression for {k}")
        print(k, len(raw), len(data.get(k, "")), hashlib.sha256(raw).hexdigest())
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    print("Wrote", args.out, args.out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
