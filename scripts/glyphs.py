"""Generate quantized samples in memory. Called on demand by the matcher."""

import json
import math
import os
import struct
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
LEXICON = json.loads((BASE / "data/chars.json").read_bytes())["chars"]


def portable_font(request):
    choices = [Path(request)] if request else [
        Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts/msyh.ttc",
        Path("/System/Library/Fonts/PingFang.ttc"),
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
        Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
        Path("/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf"),
    ]
    for file in choices:
        if file.is_file():
            return file
    raise RuntimeError("缺少可用的中文字体，请用 --font 指定本地中文字体文件。")


def pillow_renderer(file):
    from PIL import Image, ImageDraw, ImageFont

    def render(chars, size=21, x=4.5, y=23):
        font = ImageFont.truetype(str(file), size * 2)
        if len({bytes(font.getmask(c)) for c in "我们今天出发"}) < 5:
            raise RuntimeError("所选字体可能没有中文字形，请更换中文字体。")
        slot = Image.new("L", (64, 64))
        draw = ImageDraw.Draw(slot)
        levels = bytes(round(v * 8 / 255) for v in range(256))
        blocks = bytearray()
        for c in chars:
            draw.rectangle((0, 0, 63, 63), fill=0)
            draw.text((x * 2, y * 2), c, font=font, fill=255, anchor="ls")
            blocks.extend(slot.resize((32, 32), Image.Resampling.BOX).tobytes().translate(levels))
        return bytes(blocks)

    return render


def crop(raster, x, y, width, height):
    # Source format is an array of row-major 32x32 cells.
    return b"".join(raster[i:i+width] for start in range(0, len(raster), 1024)
                    for i in range(start+y*32+x, start+(y+height)*32+x, 32))


def generate(key, render):
    # The start of each Latin glyph is quantized after adding the unrounded
    # design advances. Four subpixel phases are shared with the CJK tail.
    if key in ("e1", "e3", "e5", "e7"):
        return crop(render(LEXICON, 21, 4+int(key[1])/8, 23), 4, 3, 22, 27)
    if key in ("latin21", "latin14", "latin21e"):
        from advances import advances
        letters = "".join(chr(i) for i in range(32, 127))
        f = int(key[5:7])
        steps = 8 if key.endswith("e") else 4
        y, x0, y0, w, h = (23, 4, 3, 24, 27) if f == 21 else (18, 3, 5, 17, 16)
        return struct.pack("<95f", *advances(letters, f)) + b"".join(
            crop(render(letters, f, 4 + q / steps, y), x0, y0, w, h) for q in range(steps)
        )
    if key in ("tail21a", "tail21b", "tail14b", "tail14d"):
        f, q = int(key[4:6]), ord(key[-1]) - ord("a")
        if f == 21:
            return crop(render(LEXICON, f, 4 + q / 4, 23), 4, 3, 22, 27)
        return crop(render(LEXICON, f, 4 + q / 4, 18), 3, 5, 16, 16)
    if key == "latin":
        from advances import advances
        letters = "".join(chr(i) for i in range(32, 127))
        return struct.pack("<95f", *advances(letters)) + b"".join(
            crop(render(letters, 14, x, 18), 3, 5, 16, 16) for x in (4, 4.5)
        )
    if key in ("raw12", "raw13", "raw14H"):
        return crop(render(LEXICON, int(key[3:5]), 4.5 if key.endswith("H") else 4, 18), 3, 5, 16, 16)
    if key == "cardmarks":
        # Proportional UI punctuation centered on the ink of its full-width
        # counterpart. Derive the bearing for each font, rather than forcing
        # all opening marks to the same pixel offset.
        import unicodedata
        from dwrite import _texture, _LEVELS
        marks = "".join(c for c in LEXICON if unicodedata.category(c).startswith("P"))
        data = bytearray()
        for x in (4, 4.5):
            ui = crop(render(marks, 21, x, 23), 4, 3, 22, 27)
            body = crop(_texture(marks, 21, x, 23, 32, 32, "Microsoft YaHei",
                                 400, 4, 2, False).translate(_LEVELS), 4, 3, 22, 27)
            def center(glyph):
                return sum(i % 22 * v for i, v in enumerate(glyph)) / max(1, sum(glyph))
            for j, c in enumerate(marks):
                part = slice(j*594, (j+1)*594)
                shift = round(center(body[part]) - center(ui[part]))
                data.extend(struct.pack("<H", LEXICON.index(c)))
                data.extend(ui[j*594+i-shift] if 0 <= i % 22-shift < 22 else 0 for i in range(594))
        return data
    if key in ("card21", "card21h"):
        return crop(render(LEXICON, 21, 4 if key == "card21" else 4.5, 23), 4, 3, 22, 27)
    if key == "raw14":
        return crop(render(LEXICON, 14, 4, 18), 3, 5, 16, 16)
    if key == "rawD":
        return crop(render("0123456789"), 4, 3, 22, 27)
    if key == "rawQ":
        return crop(render(LEXICON, 21, 4.75), 4, 3, 22, 27)
    if key not in ("raw", "red"):
        raise ValueError("Unknown glyph profile")
    data = crop(render(LEXICON), 4, 3, 22, 27)
    if key == "raw":
        return data

    # Sparse ink and common characters form the additional red-pen search set.
    def cost(i):
        return sum(data[i*594:(i+1)*594]) + 50 * math.log1p(i / 1200)

    ids = sorted(sorted(range(len(LEXICON)), key=cost)[:1700])
    subset = "".join(LEXICON[i] for i in ids)
    payload = bytearray()
    for size, x in ((21, 4), (22, 4.5), (20, 4.5), (23, 4.5)):
        payload.extend(struct.pack("<HB", len(ids), size))
        payload.extend(struct.pack(f"<{len(ids)}H", *ids))
        payload.extend(crop(render(subset, size, x), 4, 2, size+1, 27))
    return payload


def main(key, file=""):
    if not file and sys.platform == "win32":
        from dwrite import render
        try:
            if key in ("card21", "card21h"):
                # The non-UI family has different punctuation bearings.
                from dwrite import _texture, _LEVELS
                def card(chars, size, x, y):
                    return _texture(chars, size, x, y, 32, 32, "Microsoft YaHei",
                                    400, 4, 2, False).translate(_LEVELS)
                return b"D" + generate(key, card)
            return b"D" + generate(key, render)
        except (OSError, RuntimeError) as exc:
            print(f"DirectWrite: {exc}", file=sys.stderr)
    return b"P" + generate(key, pillow_renderer(portable_font(file)))


if __name__ == "__main__":
    try:
        sys.stdout.buffer.write(main(*sys.argv[1:]))
    except (ValueError, RuntimeError, OSError) as error:
        sys.exit(str(error))
