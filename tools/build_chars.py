"""Rebuild the character and frequency table from a local jieba dictionary."""

import argparse
import json
from collections import Counter
from pathlib import Path


def from_file(source):
    count = Counter()
    with source.open(encoding="utf-8") as lines:
        for line in lines:
            word, frequency, *_ = line.split()
            count.update(dict.fromkeys(word, int(frequency)))
    common = "".join(c for c, _ in count.most_common() if "\u4e00" <= c <= "\u9fa5")
    base = "，。、？！：；…～" + common[:6000]
    chars = "".join(dict.fromkeys(base + "：！—（）《》“”"))
    return {"chars": chars, "freq": [count[c] for c in base] + [500] * (len(chars) - len(base))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dictionary", type=Path, help="jieba 0.42.1 dict.txt")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = from_file(args.dictionary)
    args.output.write_bytes((json.dumps(data, ensure_ascii=False) + "\n").encode("utf-8"))
