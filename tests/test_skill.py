"""Integration tests. Inputs are synthetic, without screenshots from real chats."""

import gzip
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts/recognize.py"
DARK = ROOT / "tests/sample.png"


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
