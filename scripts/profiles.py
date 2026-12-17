"""Render short-lived CJK samples at an observed pixel size. No font files leave this device."""
import json
import os
from pathlib import Path
import sys

from PIL import Image, ImageFont

HOME = Path(__file__).resolve().parent
CHARS = json.loads((HOME / "data/chars.json").read_bytes())["chars"]


def font_files(custom):
    if custom:
        yield "custom", "指定字体", Path(custom)
        return
    if sys.platform == "win32":
        root = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
        for code, label, file in (
            ("yahei", "微软雅黑", "msyh.ttc"), ("song", "宋体", "simsun.ttc"),
            ("hei", "黑体", "simhei.ttf"), ("kai", "楷体", "simkai.ttf"),
            ("deng", "等线", "Deng.ttf"), ("fang", "仿宋", "simfang.ttf"),
            ("yaheib", "微软雅黑粗体", "msyhbd.ttc"), ("noto", "思源黑体", "NotoSansSC-VF.ttf"),
        ):
            yield code, label, root / file
    elif sys.platform == "darwin":
        base = Path("/System/Library/Fonts")
        yield "pingfang", "苹方", base / "PingFang.ttc"
        yield "song", "宋体", base / "Supplemental/Songti.ttc"
        yield "hei", "黑体", base / "STHeiti Light.ttc"
    else:
        base = Path("/usr/share/fonts")
        yield "noto", "Noto Sans CJK", base / "opentype/noto/NotoSansCJK-Regular.ttc"
        yield "wqy", "文泉驿正黑", base / "truetype/wqy/wqy-zenhei.ttc"
        yield "notosc", "Noto Sans SC", base / "truetype/noto/NotoSansSC-Regular.ttf"
        yield "notoserif", "Noto Serif CJK", base / "opentype/noto/NotoSerifCJK-Regular.ttc"


def render(path, size, count):
    font = ImageFont.truetype(str(path), size)
    if len({bytes(font.getmask(c, mode="L")) for c in "我们今天出发"}) < 5:
        return None
    # A monochrome alpha tile with the baseline at y=size. Each slot has
    # one em of advance. Left and right neighbours share boundary cells.
    height = size + (size + 2) // 3 + 2
    out = bytearray(size * height * count)
    for i, c in enumerate(CHARS[:count]):
        mask, (dx, dy) = font.getmask2(c, mode="L", anchor="ls")
        top = size + dy
        width, rows = mask.size
        left, right = max(0, -dx), min(width, size - dx)
        if right <= left:
            continue
        pixels = bytes(mask)
        for y in range(max(0, -top), min(rows, height - top)):
            j = (i * height + top + y) * size + dx + left
            out[j:j+right-left] = pixels[y*width+left:y*width+right]
    return out


def browser_profile(code, size, count, dark):
    import dwrite
    names = {"yahei": "Microsoft YaHei", "song": "SimSun", "hei": "SimHei",
             "kai": "KaiTi", "deng": "DengXian", "fang": "FangSong",
             "yaheib": "Microsoft YaHei"}
    if code not in names:
        return None
    raw = dwrite.subpixels(CHARS[:count], size, names[code], 700 if code == "yaheib" else 400)
    height = size + (size + 2) // 3 + 2
    rgb = Image.frombytes("RGB", (size, height * count), raw)
    # Approximate browser contrast for light and dark foregrounds separately.
    exponent = .45 if dark else 1.10
    table = bytes(round(255 * (i / 255) ** exponent) for i in range(256))
    return rgb.convert("L", (1/3, 1/3, 1/3, 0)).tobytes().translate(table)


def main():
    size, count = map(int, sys.argv[1:3])
    wanted, custom = sys.argv[3:5]
    if not 10 <= size <= 42 or not 1 <= count <= len(CHARS):
        raise ValueError("Invalid sample dimensions")
    packets = []
    names = []
    for code, label, path in font_files(custom):
        if not path.is_file():
            continue
        if sys.platform == "win32" and not custom and (not wanted or wanted == "dw-" + code):
            try:
                lcd = browser_profile(code, size, count, sys.argv[5] == "dark")
            except (ValueError, RuntimeError, OSError):
                lcd = None
            if lcd:
                names.append(["dw-" + code, label])
                packets.append(lcd)
        if wanted and code != wanted:
            continue
        try:
            samples = render(path, size, count)
        except (OSError, ValueError):
            continue
        if samples:
            names.append([code, label])
            packets.append(samples)
    stream = sys.stdout.buffer
    stream.write((json.dumps(names, ensure_ascii=False) + "\n").encode("utf-8"))
    for data in packets:
        stream.write(data)


if __name__ == "__main__":
    main()
