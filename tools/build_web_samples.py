"""Create a web worker dictionary of quantized glyph samples and block statistics.

Run on Windows with Microsoft YaHei and Microsoft YaHei UI. Requires Python
3.10+ and the local recognition scripts. No font files or screenshot data
are read from the project.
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
import unicodedata


LIGHT = ("raw12", "raw13", "raw14H", "latin")
BASE = ("raw", "raw14", "rawQ", "rawD", "green", "red")
MIXED = ("latin14", "latin21", "latin21e", "tail14b", "tail14d",
         "tail21a", "tail21b", "e1", "e3", "e5", "e7")
CARDS = ("card21", "card21h", "cardmarks")
PROFILES = BASE + LIGHT + MIXED + CARDS
LATIN = {
    # Number of subpixel phases, bytes per glyph in each phase.
    "latin": (2, 16 * 16),
    "latin14": (4, 17 * 16),
    "latin21": (4, 24 * 27),
    "latin21e": (8, 24 * 27),
}
SMALL = {"raw12", "raw13", "raw14", "raw14H", "tail14b", "tail14d"}


def encode(raw):
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def decode(value):
    return gzip.decompress(base64.b64decode(value, validate=True))


def validate(name, raw, chars):
    """Check the layout consumed by the corresponding matcher, including headers."""
    count = len(chars)
    if name == "green":
        if count != 6016 or len(raw) != 1_980_776:
            raise ValueError("Unexpected pooled green profile")
    elif name in LATIN:
        phases, stride = LATIN[name]
        if len(raw) != 95 * (4 + phases * stride):
            raise ValueError(f"Unexpected {name} profile length")
        if any(not (math.isfinite(x) and 0 < x < 32) for x in struct.unpack_from("<95f", raw)):
            raise ValueError("Invalid Latin character advances")
        if max(raw[380:]) > 8:
            raise ValueError("Expected nine-level samples")
    elif name == "cardmarks":
        indices = [i for i, c in enumerate(chars) if unicodedata.category(c).startswith("P")]
        stride = 2 + 22 * 27
        if not indices or len(raw) != 2 * len(indices) * stride:
            raise ValueError("Unexpected card punctuation table length")
        for i, expected in enumerate(indices * 2):
            start = i * stride
            index = struct.unpack_from("<H", raw, start)[0]
            if index != expected or max(raw[start + 2:start + stride]) > 8:
                raise ValueError(f"Invalid card punctuation record {i}")
    elif name == "red":
        start = 0
        for size in (21, 22, 20, 23):
            if start + 3 > len(raw):
                raise ValueError("Truncated red profile")
            n, font_size = struct.unpack_from("<HB", raw, start)
            first = start + 3 + n * 2
            end = first + n * (size + 1) * 27
            if n != min(1700, count) or font_size != size or end > len(raw):
                raise ValueError(f"Unexpected red profile at {size} px")
            ids = struct.unpack_from(f"<{n}H", raw, start + 3)
            if max(ids) >= count or len(set(ids)) != n or max(raw[first:end]) > 8:
                raise ValueError(f"Invalid red profile at {size} px")
            start = end
        if start != len(raw):
            raise ValueError("Extra bytes in red profile")
    else:
        stride = 16 * 16 if name in SMALL else 22 * 27
        length = (10 if name == "rawD" else count) * stride
        if len(raw) != length or max(raw) > 8:
            raise ValueError(f"Unexpected {name} profile")


def profile(scripts, name, chars):
    if name == "green":
        raw = gzip.decompress((scripts / "data/green.bin.gz").read_bytes())
    else:
        answer = subprocess.check_output([
            sys.executable, "-B", "-X", "utf8", str(scripts / "glyphs.py"), name
        ], timeout=100)
        if answer[:1] != b"D":
            raise RuntimeError(f"{name} needs the DirectWrite renderer, not a fallback")
        raw = answer[1:]
    validate(name, raw, chars)
    return raw


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--scripts", type=Path, default=Path(__file__).resolve().parents[1] / "scripts")
    p.add_argument("--out", type=Path, required=True, help="Destination JSON dictionary")
    p.add_argument("--light-only", action="store_true", help="Emit only the four light profiles")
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
    emit = LIGHT if args.light_only else PROFILES
    verify = set()
    old = {}
    if args.verify_html:
        html = args.verify_html.read_text(encoding="utf-8")
        match = re.search(r'\bconst\s+dict\s*=\s*\{(?=\s*")', html)
        if not match:
            raise ValueError("Cannot find a worker dictionary")
        old, _ = json.JSONDecoder().raw_decode(html, match.end() - 1)
        if any(old.get(k) != lex[k] for k in ("chars", "freq")):
            raise ValueError("Character order or frequency mismatch")
        # A light-only refresh may target an older page with just the base
        # profiles. A full verification requires every current profile.
        verify = set(PROFILES) if not args.light_only else set(BASE).union(old)
    for k in PROFILES:
        if k not in emit and k not in verify:
            continue
        raw = profile(scripts, k, lex["chars"])
        if k in verify and (k not in old or decode(old[k]) != raw):
            raise ValueError(f"HTML differs from local samples at {k}")
        if k in emit:
            data[k] = encode(raw)
            if decode(data[k]) != raw:
                raise ValueError(f"Corrupt compression for {k}")
        print(k, len(raw), len(data.get(k, "")), hashlib.sha256(raw).hexdigest())
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    print("Wrote", args.out, args.out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
