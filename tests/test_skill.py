"""Integration tests. Inputs are synthetic, without screenshots from real chats."""

import gzip
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts/recognize.py"
DARK = ROOT / "tests/sample.png"
LIGHT = ROOT / "tests/light.png"


def make_green(path):
    # Exercise detection, shared columns, decoding and word order without any OS fonts.
    data = ROOT / "scripts/data"
    chars = json.loads((data / "chars.json").read_bytes())["chars"] + "+＋－／＝％·＆＃＄＊"
    table = gzip.decompress((data / "green.bin.gz").read_bytes())
    sentence = "明天去公园"
    grid = [0.0] * ((len(sentence) * 2 + 1) * 3)
    for i, c in enumerate(sentence):
        start = 9 * (5 * len(chars) + chars.index(c))
        for j, value in enumerate(table[start:start+9]):
            grid[6*i+j] += (value / 18.25) ** 2
    img = Image.new("RGB", (300, 125), (250, 250, 250))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((25, 16, 267, 101), radius=10, fill=(157, 242, 159))
    for k, mass in enumerate(grid):
        x, y = 45 + 18 * (k // 3), 32 + 18 * (k % 3)
        color = tuple(max(0, v - round(mass * (v - 23) / 219)) for v in (157, 242, 159))
        draw.rectangle((x, y, x+17, y+17), fill=color)
    img.save(path)
    return sentence


def run(*args, code=0):
    proc = subprocess.run([sys.executable, "-B", CLI, *args], cwd=tempfile.gettempdir(),
                          capture_output=True, encoding="utf-8", timeout=120)
    if proc.returncode != code:
        raise AssertionError((proc.returncode, proc.stdout, proc.stderr))
    return json.loads(proc.stdout)


class RecognitionTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite")
    def test_dark_notification_and_punctuation(self):
        item, = run(ROOT / "tests/dark_card.png")
        row, = item["rows"]
        self.assertEqual(row["surface"], "card")
        self.assertEqual(row["status"], "review")
        self.assertGreaterEqual(row["alignedLines"], 2)
        self.assertEqual(row["text"], "你已加入“读书会”和“创作社”")

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite")
    def test_dark_unprompted_runs(self):
        cases = {"dark_word14": "Python可以用来写脚本", "dark_word21": "今天用app看天气",
                 "dark_runs": "36人一起 出发后用app签到"}
        items = run(*(ROOT / "tests" / (key + ".png") for key in cases))
        self.assertEqual(len(items), len(cases))
        for item, expected in zip(items, cases.values()):
            row, = item["rows"]
            self.assertEqual(row["text"], expected)
            self.assertEqual("".join(p["text"] for p in row["segments"]), expected)
            self.assertEqual(row["status"], "review")

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite")
    def test_dark_paragraph(self):
        item, = run(ROOT / "tests/dark_lines.png")
        a, b = item["rows"]
        self.assertEqual((a["text"], b["text"]), ("下午五点一起去公园", "记得带水"))
        self.assertEqual(a["messageIndex"], b["messageIndex"])
        self.assertEqual((a["lineIndex"], b["lineIndex"]), (1, 2))
        self.assertEqual(a["sourceBox"], b["sourceBox"])

    @unittest.skipUnless(sys.platform == "win32", "Windows local fonts")
    def test_adaptive_fonts_and_tiles(self):
        names = ["adaptive_dark", "adaptive_green", "adaptive_scale", "adaptive_canvas"]
        results = run(*(ROOT / "tests" / (name + ".png") for name in names))
        for result, text, font, size, grid, factor in zip(
            results, ["今天下班早", "周末天气不错", "牛奶买了吗", "一起回家"],
            ["微软雅黑", "黑体", "微软雅黑", "楷体"], [17, 18, 16, 20],
            [(7, 7), (7, 6), (7.5, 7.5), (8, 7)], [1, 1, 1.25, 1]
        ):
            row, = result["rows"]
            self.assertEqual(row["text"], text)
            self.assertIn("adaptive", row["model"])
            self.assertEqual((row["fontFamily"], row["fontSize"]), (font, size))
            self.assertEqual((row["grid"]["block"], row["grid"]["blockY"]), grid)
            self.assertAlmostEqual(row["scale"], factor, delta=0.02)
            self.assertGreater(row["tried"]["fonts"], 1)
            self.assertIn(size, row["tried"]["sizes"])

    @unittest.skipUnless(sys.platform == "win32", "Windows local fonts")
    def test_override(self):
        sample = ROOT / "tests/adaptive_dark.png"
        item = run("--mode", "dark", "--font-size", "17", "--block", "7",
                   "--block-y", "7", sample)[0]["rows"][0]
        self.assertEqual(item["text"], "今天下班早")
        self.assertEqual(item["tried"]["sizes"], [17])

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_projection_without_duplicate_boxes(self):
        with tempfile.TemporaryDirectory() as folder:
            filenames = []
            for source, ratio, kernel in [
                ("dark_pair", 2, Image.Resampling.LANCZOS),
                ("mix_app", 1.25, Image.Resampling.BICUBIC),
                ("light", 0.75, Image.Resampling.BILINEAR),
            ]:
                dest = Path(folder) / (source + ".png")
                with Image.open(ROOT / "tests" / dest.name) as img:
                    img.resize(tuple(round(k * ratio) for k in img.size), kernel).save(dest)
                filenames.append(dest)
            for out, texts, scale in zip(run(*filenames), [
                ["今晚一起去看电影吗", "下班了吗"], ["这是app吗"], ["你好", "我们去吃饭"]
            ], [2, 1.25, .75]):
                self.assertEqual([r["text"] for r in out["rows"]], texts)
                for r in out["rows"]:
                    self.assertIn("resampled", r["model"])
                    self.assertAlmostEqual(r["scale"], scale, delta=0.02)
                    self.assertAlmostEqual(r["grid"]["block"], scale * r["sourceBlock"][0], delta=.15)
                    x, y, width, height = r["box"]
                    a, b = r["grid"]["origin"]
                    self.assertTrue(x <= a <= x + width and y <= b <= y + height)


    def test_two_inputs(self):
        with tempfile.TemporaryDirectory() as folder:
            one = Path(folder) / "绿色 测试.png"
            expected = make_green(one)
            blank = Path(folder) / "空白.png"
            Image.new("RGB", (190, 70), (250, 250, 250)).save(blank)
            green, empty = run(one, blank)
            row = green["rows"][0]
            self.assertEqual(row["text"], expected)
            self.assertEqual(row["mode"], "green")
            self.assertEqual(row["grid"]["block"], 18)
            self.assertEqual(row["model"], ["pooled"])
            self.assertEqual(row["status"], "close")
            self.assertLess(row["error"], 1.0)
            self.assertEqual(empty["rows"][0]["status"], "unmatched")
            self.assertIsNone(empty["rows"][0]["text"])

    def test_invalid_box(self):
        self.assertIn("error", run("--rect", "10,10,1000,60", DARK, code=1)[0])

    def test_failure_does_not_hide_success(self):
        with tempfile.TemporaryDirectory() as folder:
            valid = Path(folder) / "second.png"
            expected = make_green(valid)
            first, second = run(Path(folder) / "missing.png", valid, code=1)
            self.assertIn("error", first)
            self.assertEqual(second["rows"][0]["text"], expected)

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_dark_directwrite(self):
        row = run("--rect", "72,60,235,67", DARK)[0]["rows"][0]
        self.assertEqual(row["text"], "周六一起去吃饭吗")
        self.assertEqual(row["model"], ["DirectWrite"])
        self.assertEqual(row["grid"]["block"], 13.5)
        self.assertEqual(row["status"], "close")
        self.assertLess(row["error"], 0.7)
        self.assertEqual("".join(v[0] for v in row["charOptions"]), row["text"])

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_dark_fractional_alignment(self):
        pair, shift = run(ROOT / "tests/dark_pair.png", ROOT / "tests/dark_shift.png")
        self.assertEqual([r["text"] for r in pair["rows"]], ["今晚一起去看电影吗", "下班了吗"])
        for row in pair["rows"]:
            self.assertEqual(row["fontSize"], 21)
            self.assertEqual(row["grid"]["block"], 13.5)
            # Shifting the window by one whole 1.5 px step can place the
            # same phase in the neighbouring interpolation interval.
            dx, dy = row["grid"]["offset"]
            self.assertEqual((dx, dy % 1.5), (0, 0.5))
            self.assertLess(row["maxError"], 0.8)
            self.assertEqual(len(row["ink"]), 2)
        rows = shift["rows"]
        self.assertEqual([r["text"] for r in rows], ["明天见", "明天见", "今天晚上吃什么"])
        self.assertEqual([r["fontSize"] for r in rows], [21, 14, 21])
        self.assertEqual(rows[0]["grid"]["offset"][0], -0.5)
        self.assertEqual(rows[2]["grid"]["offset"][1], -0.5)
        for row in rows:
            if row["uncertain"]:
                self.assertIn("□", row["masked"])
                self.assertEqual(row["status"], "review")

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_dark_inconsistent_one_row(self):
        # One stripe can produce low means when blank rows dominate the crop.
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / "stripe.png"
            im = Image.new("RGB", (198, 86), (30, 30, 31))
            draw = ImageDraw.Draw(im)
            draw.rectangle((24, 13, 143, 66), fill=(47, 47, 48))
            for i, ink in enumerate((38, 41, 33, 70, 53, 31, 22)):
                x = 35 + (27*i+1)//2
                draw.rectangle((x, 34, 34+(27*(i+1)+1)//2, 46), fill=(47+ink, 47+ink, 48+ink))
            im.save(filename)
            row = run("--mode", "dark", filename)[0]["rows"][0]
            self.assertEqual(row["status"], "unmatched")
            self.assertIsNone(row["text"])

    def test_multiple_bubbles(self):
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / "pair.png"
            with Image.open(ROOT / "tests/green.png") as one:
                image = Image.new("RGB", (300, 250), (250, 250, 250))
                image.paste(one, (0, 0))
                image.paste(one, (0, 125))
                image.save(filename)
            rows = run(filename)[0]["rows"]
            self.assertEqual([row["text"] for row in rows], ["明天去公园"] * 2)
            self.assertLess(rows[0]["box"][1], rows[1]["box"][1])

    def test_light_single_row_retains_measurements(self):
        # Four isolated cells cannot constrain two glyphs. This path must
        # return the measured ink without requiring any installed font.
        image = Image.new("RGB", (80, 50), (238, 238, 240))
        draw = ImageDraw.Draw(image)
        ink = [31, 55, 78, 42]
        for col, value in enumerate(ink):
            x = 15 + 9*col
            draw.rectangle((x, 17, x+8, 25), fill=(238-value, 238-value, 240-value))
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / "strip.png"
            image.save(filename)
            row = run("--mode", "light", filename)[0]["rows"][0]
        self.assertEqual(row["status"], "unmatched")
        self.assertIsNone(row["text"])
        self.assertEqual(row["grid"]["rows"], 1)
        self.assertEqual(row["ink"], [ink])

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_light_bubbles_and_negative(self):
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / "negative.png"
            with Image.open(LIGHT) as source:
                ImageOps.invert(source.convert("RGB")).save(filename)
            before = filename.read_bytes()
            normal, negative = run(LIGHT, filename)
            self.assertEqual(filename.read_bytes(), before)
        self.assertNotIn("inputInverted", normal)
        self.assertTrue(negative["inputInverted"])
        rows = normal["rows"]
        self.assertEqual(rows, negative["rows"])
        self.assertEqual([r["mode"] for r in rows], ["light", "light"])
        self.assertEqual([r["text"] for r in rows], ["你好", "我们去吃饭"])
        self.assertEqual([r["status"] for r in rows], ["review", "close"])
        self.assertEqual(rows[0]["masked"], "□好")
        self.assertEqual(rows[0]["uncertain"][0]["position"], 1)
        self.assertEqual(rows[0]["grid"]["origin"], [33, 17])
        self.assertEqual(rows[0]["ink"][0], [2, 2, 7, 5])

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_tight_light_selection_includes_faint_edges(self):
        # Selecting only the middle row should retain both outer rows.
        row, = run("--mode", "light", "--rect", "33,26,36,9", LIGHT)[0]["rows"]
        self.assertEqual(row["text"], "你好")
        self.assertEqual(row["grid"]["rows"], 3)
        self.assertEqual(row["ink"][-1], [7, 14, 22, 2])

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_rectangular_grid(self):
        image = ROOT / "tests/rect.png"
        for flags in ([], ["--mode", "light", "--block", "9", "--block-y", "8"]):
            with self.subTest(flags=flags):
                row, = run(*flags, image)[0]["rows"]
                self.assertEqual(row["text"], "今天下雨")
                self.assertEqual(row["grid"]["block"], 9)
                self.assertEqual(row["grid"]["blockY"], 8)
                self.assertEqual(row["status"], "review")

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_mixed_terms(self):
        first, second = run(ROOT / "tests/mix_app.png", ROOT / "tests/mix_code.png")
        for item, text, word in ((first, "这是app吗", "app"), (second, "今天写code了", "code")):
            row, = item["rows"]
            self.assertEqual(row["mode"], "light")
            self.assertEqual(row["text"], text)
            self.assertEqual(row["latinTerms"], [word])
            self.assertEqual(row["status"], "review")
            self.assertIn(word, row["charOptions"])
        # Each Latin span counts as a single position in the uncertainty list.
        self.assertEqual(first["rows"][0]["masked"], "这是app□")
        self.assertEqual(first["rows"][0]["uncertain"][0]["position"], 4)

    @unittest.skipUnless(sys.platform == "win32", "Windows DirectWrite calibration")
    def test_red_pen_keeps_uncertainty(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        try:
            from dwrite import render
        finally:
            sys.path.pop(0)
        glyph = render("人")
        image = Image.new("RGB", (100, 85), (250, 250, 250))
        draw = ImageDraw.Draw(image)
        for gy in range(0, 32, 6):
            for gx in range(0, 38, 6):
                x, y = gx+31, gy+14
                ink = 0
                for u in range(gx-9, gx-3):
                    for v in range(gy-4, gy+2):
                        if 0 <= u < 22 and 0 <= v < 27:
                            ink += glyph[32*(v+3)+u+4]
                covered = gx in (0, 36) or gy in (0, 30) or (gx == gy == 12)
                pen = .2 + ((gy*57+gx*61) % 19)*.026 if covered else 0
                rgb = tuple(round(250-pen*k-(1-pen)*ink*221/288) for k in (13, 223, 217))
                draw.rectangle((x, y, x+5, y+5), fill=rgb)
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / "pen.png"
            image.save(filename)
            row = run("--mode", "red", filename)[0]["rows"][0]
            self.assertEqual(row["status"], "low")
            self.assertIn("人", row["charOptions"][0])
            self.assertEqual(row["metric"], "outside_covered_interval")


if __name__ == "__main__":
    unittest.main()
