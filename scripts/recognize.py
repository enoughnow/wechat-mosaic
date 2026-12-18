"""Compare pixelated WeChat text against local glyph samples. Output UTF-8 JSON."""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True
HOME = Path(__file__).resolve().parent
ENGINE = HOME / "engine" / "run.cjs"


def parse_rect(value):
    try:
        x, y, w, h = map(int, value.split(","))
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Use --rect X,Y,W,H in original pixels") from exc
    if min(x, y) < 0 or min(w, h) < 5:
        raise argparse.ArgumentTypeError("X/Y must be non-negative and W/H at least 5")
    return dict(x=x, y=y, w=w, h=h)


def inspect(file, args, node):
    from PIL import Image, ImageOps

    if not file.is_file():
        raise ValueError("未找到输入文件。")
    with Image.open(file, formats=("PNG", "JPEG", "BMP", "GIF", "WEBP")) as opened:
        if max(opened.size) > 15000 or opened.width * opened.height > 20_000_000:
            raise ValueError("图片过大，请先截取单行气泡，保留原始尺寸。")
        src = ImageOps.exif_transpose(opened).convert("RGBA")
    if args.count > src.width:
        raise ValueError("指定的字数超过了图片像素宽度。")
    if src.getextrema()[3][0] < 255:
        bg = Image.new("RGBA", src.size, "white")
        bg.alpha_composite(src)
        src = bg
    inverted = args.invert
    if not inverted and args.mode in ("auto", "light"):
        # Recognise a negative only when BOTH the chat canvas and grey bubble
        # have the inverted WeChat colours. Do not flip ordinary dark chats.
        pixels = src.convert("RGB")
        hist = pixels.histogram()
        if hist[5] > src.width * src.height * .08 and hist[17] > 45:
            pal = dict((rgb, count) for count, rgb in (pixels.getcolors(65536) or []))
            inverted = pal.get((5, 5, 5), 0) > src.width * src.height * .08 and pal.get((17, 17, 15), 0) > 45
    if inverted:
        src = ImageOps.invert(src.convert("RGB")).convert("RGBA")
    options = dict(w=src.width, h=src.height, mode=args.mode, rect=args.rect,
                   count=args.count, block=args.block, blockY=args.block_y, font=args.font,
                   fontSize=args.font_size, background=args.background, terms=args.term)
    header = (json.dumps(options, ensure_ascii=False) + "\n").encode("utf-8")
    result = subprocess.run(
        [node, str(ENGINE), sys.executable],
        input=header + src.tobytes(), capture_output=True, timeout=480, check=False
    )
    if result.returncode:
        raise ValueError(result.stderr.decode("utf-8", errors="replace").strip() or "匹配器运行失败。")
    report = json.loads(result.stdout)
    if inverted:
        report['inputInverted'] = True
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("images", type=Path, nargs="+", help="local image file(s)")
    parser.add_argument("--mode", choices=("auto", "light", "dark", "green", "red"), default="auto")
    parser.add_argument("--rect", type=parse_rect, metavar="X,Y,W,H",
                        help="select one region (pixels, top-left origin)")
    parser.add_argument("--count", type=int, default=0, help="expected character count (0 = auto)")
    parser.add_argument("--block", type=float, default=0,
                        help="grid size in pixels, e.g. 6, 9, 13.5 or 18 (0 = auto)")
    parser.add_argument("--invert", action="store_true", help="input is a negative, restore its polarity in memory")
    parser.add_argument("--block-y", type=int, default=0, help="tile height in pixels, e.g. 8 (0 = auto)")
    parser.add_argument("--font-size", type=int, metavar="PX", help="source glyph size (10-42) in pixels")
    parser.add_argument("--background", type=int, help="light: override background grey level, 210 to 255")
    parser.add_argument("--term", action="append", default=[], help="dark/light: extra short Latin term for mixed text, repeatable")
    parser.add_argument("--font", help="optional local Chinese font for approximate Pillow rendering")
    args = parser.parse_args()
    if args.count < 0 or not (args.block == 0 or 2 <= args.block <= 96):
        parser.error("字数应为正整数，色块边长范围为 2–96。自动选择请用 0。")
    if args.block_y and not 3 <= args.block_y <= 48:
        parser.error("网格高度范围为 3–48，自动选择请用 0。")
    if args.font_size is not None and not 10 <= args.font_size <= 42:
        parser.error("字号范围为 10–42。")
    if args.background is not None and not 210 <= args.background <= 255:
        parser.error("浅色底色范围为 210–255。")
    if len(args.term) > 30 or any(not (1 <= len(v) <= 12 and v.isascii() and v.isprintable()) for v in args.term):
        parser.error("最多追加 30 个英文词，每个限 1–12 个可打印的 ASCII 字符。")
    # Optional owner-maintained vocabulary. Ignore comments and never write
    # screenshots, recognized text or guesses back to this file.
    terms_path = HOME / "data" / "local-terms.txt"
    if terms_path.is_file() and not args.count:
        try:
            if terms_path.stat().st_size > 16384:
                parser.error("local-terms.txt 超过 16 KiB。")
            entries = terms_path.read_text(encoding="utf-8-sig").splitlines()
        except (OSError, UnicodeError) as exc:
            parser.error(f"无法读取 UTF-8 格式的 local-terms.txt，{exc}")
        words = [s.strip() for s in entries if s.strip() and not s.lstrip().startswith("#")]
        if len(words) > 100 or any(not (1 <= len(s) <= 12 and s.isascii() and s.isprintable())
                                   for s in words):
            parser.error("local-terms.txt 限 100 行词条，每行 1–12 个可打印的 ASCII 字符。")
        args.term = list(dict.fromkeys(args.term + words))
    if args.font:
        font = Path(args.font).expanduser()
        if not font.is_file():
            parser.error("找不到 --font 指定的字体文件。")
        args.font = str(font.resolve())
    node = shutil.which("node")
    if node is None:
        parser.error("请安装 Node.js 18 或更高版本并将 node 加入 PATH。")
    reports = []
    failed = False
    for file in args.images:
        item = {"image": file.name}
        try:
            item.update(inspect(file, args, node))
            failed |= any(row["status"] == "error" for row in item["rows"])
        except ModuleNotFoundError:
            parser.error("未安装 Pillow，请在当前 Python 环境中安装 requirements.txt。")
        except subprocess.TimeoutExpired:
            failed = True
            item["error"] = "分析超时，请按单行重新框选。"
        except (OSError, ValueError, SyntaxError, RuntimeError) as exc:
            failed = True
            item["error"] = str(exc)
        reports.append(item)
    print(json.dumps(reports, ensure_ascii=False, indent=2))
    return 1 if failed else 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
