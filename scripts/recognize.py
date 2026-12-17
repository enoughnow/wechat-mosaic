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
    if src.getextrema()[3][0] < 255:
        bg = Image.new("RGBA", src.size, "white")
        bg.alpha_composite(src)
        src = bg
    options = dict(w=src.width, h=src.height, mode=args.mode, rect=args.rect,
                   count=args.count, block=args.block, font=args.font)
    header = (json.dumps(options, ensure_ascii=False) + "\n").encode("utf-8")
    result = subprocess.run(
        [node, str(ENGINE), sys.executable],
        input=header + src.tobytes(), capture_output=True, timeout=300, check=False
    )
    if result.returncode:
        raise ValueError(result.stderr.decode("utf-8", errors="replace").strip() or "匹配器运行失败。")
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("images", type=Path, nargs="+", help="local image file(s)")
    parser.add_argument("--mode", choices=("auto", "dark", "green", "red"), default="auto")
    parser.add_argument("--rect", type=parse_rect, metavar="X,Y,W,H",
                        help="select one region (pixels, top-left origin)")
    parser.add_argument("--count", type=int, default=0, help="expected character count (0 = auto)")
    parser.add_argument("--block", type=float, default=0,
                        help="grid size in pixels, e.g. 6, 9, 13.5 or 18 (0 = auto)")
    parser.add_argument("--font", help="optional local Chinese font for approximate Pillow rendering")
    args = parser.parse_args()
    if not 0 <= args.count <= 64 or not (args.block == 0 or 2 <= args.block <= 96):
        parser.error("字数范围为 1–64，色块边长范围为 2–96。自动选择请用 0。")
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
