"""Rebuild the optional 18 px green-bubble feature table without screenshots.

Build dependencies only: numpy 2.4.0, freetype-py 2.5.1 (FreeType 2.13.2).
Use local fonts you have permission to use and the jieba 0.42.1 dict.txt.
Example:
    python build_green.py --lexicon lexicon.json --dict dict.txt \
        --medium medium.otf --regular regular.otf --out green.bin.gz

The output uses two sets of 16 phases. Each phase contains 3 x 3 pooled
intensities per character, followed after all phases by 49,000 bigram
records. No glyph contours, full raster bitmaps or filenames are saved.
Different font versions and rendering libraries can change the output.
"""

import argparse
import ctypes
import gzip
import hashlib
import json
import math
import struct
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import freetype as ft
import numpy as np


EXTRA = "+＋－／＝％·＆＃＄＊"
HEIGHT, WIDTH = 60, 48
ORIGIN, BASELINE = 4, 44
PAIR_COUNT = 49_000
CHARSET_SHA256 = "cc9799b791e7e64b722aa0abb5ac08ea3da851758fad37d9b3edfdc1a66b9570"


@dataclass(frozen=True)
class Profile:
    phases: tuple
    size: float
    embolden: float
    baseline_shift: float
    top: float
    py: float
    sy: float
    contrast: float
    left: float
    px: float
    sx: float
    gamma: float


# Keep phase order in sync with the JavaScript green model.
MEDIUM = Profile(
    (0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 13.5, 14, 14.5, 15, 16, 17),
    36, 0, 0, -40, .075, -.01, 219., 0, .10, 0, 1.,
)
REGULAR = Profile(
    (0, 2, 4, 6, 8, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15),
    35.617, .7032, -.2827, -33.9868, .001, -.0042, 218.52,
    -10.079, .0075, .003, 1.0218,
)


def plus(dx, dy):
    """Model the narrower Latin plus separately from the CJK face."""
    def bar(axis, center, width):
        a = np.minimum(axis + 1, center + width / 2)
        b = np.maximum(axis, center - width / 2)
        return np.maximum(0, a - b)

    x, y = ORIGIN + 18.5 + dx, BASELINE - 10.25 + dy
    xs, ys = np.arange(WIDTH), np.arange(HEIGHT)
    return 255 * np.maximum(
        bar(xs, x, 20) * bar(ys, y, 3)[:, None],
        bar(xs, x, 3) * bar(ys, y, 20)[:, None],
    )


def rasterize(face, chars, profile, fraction):
    """Use 26.6 fixed-point coordinates and keep only the 60 x 48 viewport."""
    weight = profile.embolden
    x = ORIGIN + fraction - weight / 2
    y = BASELINE + profile.baseline_shift + weight / 2
    face.set_char_size(round(profile.size * 64))
    face.set_transform(
        ft.Matrix(65536, 0, 0, 65536),
        ft.Vector(round((x % 1) * 64), round((-y % 1) * 64)),
    )
    out = np.zeros((len(chars), HEIGHT, WIDTH), dtype=np.float32)
    for i, char in enumerate(chars):
        if char == "+":
            out[i] = plus(fraction, profile.baseline_shift)
            continue
        face.load_char(char, ft.FT_LOAD_NO_HINTING)
        glyph = face.glyph
        if weight:
            code = ft.FT_Outline_Embolden(
                ctypes.byref(glyph.outline._FT_Outline), round(weight * 64)
            )
            if code:
                raise ft.FT_Exception(code)
        glyph.render(ft.FT_RENDER_MODE_NORMAL)
        bm = glyph.bitmap
        if not bm.width or not bm.rows:
            continue
        if bm.pitch < bm.width or bm.pixel_mode != ft.FT_PIXEL_MODE_GRAY:
            raise ValueError("Expected a top-down grayscale FreeType bitmap")
        view = np.ctypeslib.as_array(bm._FT_Bitmap.buffer, shape=(bm.rows, bm.pitch))
        u = math.floor(x) + glyph.bitmap_left
        v = math.ceil(y) - glyph.bitmap_top
        left, right = max(0, -u), min(bm.width, WIDTH - u)
        top, bottom = max(0, -v), min(bm.rows, HEIGHT - v)
        if top < bottom and left < right:
            out[i, v + top:v + bottom, u + left:u + right] = view[top:bottom, left:right]
    if profile.gamma != 1:
        out = 255 * (out / 255) ** profile.gamma
    return out


def bins(size, start, phase, slope):
    """Three consecutive 18 px blocks with nine weighted samples per axis."""
    rows = np.arange(3)[:, None]
    samples = rows * 18 + np.arange(9)[None, :] * 2 + start

    def weights(loc):
        distances = np.abs(np.arange(size) - loc[:, :, None])
        return np.maximum(1 - distances, 0).sum(1)

    p = phase + slope * rows
    return ((1 - p) * weights(samples) + p * weights(samples + 2)).astype(np.float32)


def features(font, chars, profile):
    face = ft.Face(str(font))
    vertical = bins(HEIGHT, BASELINE + profile.top, profile.py, profile.sy)
    pooled = {}
    phases = []
    for shift in profile.phases:
        fraction = shift % 1
        if fraction not in pooled:
            g = rasterize(face, chars, profile, fraction)
            rows = (vertical @ g).transpose(0, 2, 1).copy()
            pooled[fraction] = rows * (profile.contrast / 255 / 81)
        left = ORIGIN - math.floor(shift) + (profile.left - round(profile.left))
        drift = (shift - profile.phases[5]) * 4
        horizontal = bins(WIDTH, left, profile.px + profile.sx * drift, profile.sx)
        phases.append(horizontal @ pooled[fraction])
    values = np.array(phases)
    return np.round(np.minimum(np.sqrt(np.maximum(values, 0)) * 18.25, 255)).astype("uint8").tobytes()


def bigrams(dictionary, chars):
    index = {c: i for i, c in enumerate(chars)}
    counter = Counter()
    with dictionary.open(encoding="utf-8-sig") as lines:
        for line in lines:
            if not line.strip():
                continue
            word, count, *_ = line.split()
            freq = int(count) if len(word) == 2 else int(count) // 3
            for a, b in zip(word, word[1:]):
                if a in index and b in index:
                    counter[a + b] += freq
    if len(counter) < PAIR_COUNT:
        raise ValueError("Need at least 49,000 distinct supported bigrams")
    records = bytearray()
    for word, count in counter.most_common(PAIR_COUNT):
        value = min(255, round(14 * math.log1p(count)))
        records.extend(struct.pack("<HHB", index[word[0]], index[word[1]], value))
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lexicon", type=Path, required=True, help="JSON with chars in model order")
    parser.add_argument("--dict", type=Path, required=True, help="jieba dict.txt")
    parser.add_argument("--medium", type=Path, required=True, help="Local medium CJK outline font")
    parser.add_argument("--regular", type=Path, required=True, help="Local regular CJK outline font")
    parser.add_argument("--out", type=Path, required=True, help="Destination green.bin.gz")
    args = parser.parse_args()
    if args.out.resolve() in {p.resolve() for p in (args.lexicon, args.dict, args.medium, args.regular)}:
        parser.error("Output cannot overwrite an input")
    base = json.loads(args.lexicon.read_text(encoding="utf-8-sig"))["chars"]
    if hashlib.sha256(base.encode("utf-8")).hexdigest() != CHARSET_SHA256:
        parser.error("Expected the bundled lexicon with the original 6,016 characters in order")
    chars = base + EXTRA
    packed = features(args.medium, chars, MEDIUM) + features(args.regular, chars, REGULAR)
    payload = packed + bigrams(args.dict, chars)
    if len(payload) != 1_980_776:
        raise ValueError("Unexpected table length")
    args.out.write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))
    print("Uncompressed SHA-256:", hashlib.sha256(payload).hexdigest())


if __name__ == "__main__":
    main()
