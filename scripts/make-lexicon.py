#!/usr/bin/env python3
"""Build a word list for suggestions, packs/<ns>/words.tsv, from a source's word frequencies.

Usage:
  python3 scripts/make-lexicon.py aosp --name English --blocked packs/en/blocked.sha256 en_US_wordlist.combined.gz \\
      > packs/en/words.tsv
  python3 -I scripts/make-lexicon.py leipzig --name Korean --letters '[가-힣]' --max-length 10 --min-corpora 2 \\
      --keep 150000 kor_news_2022_1M-words.txt kor-kr_web_2020_1M-words.txt kor_newscrawl_2016_1M-words.txt

aosp: an AOSP LatinIME word list in any language (Apache-2.0), from
https://android.googlesource.com/platform/packages/inputmethods/LatinIME/+/refs/heads/main/dictionaries/.
Keeps the --keep most frequent words (profanity included; 60,000 by default), drops AOSP's not-a-word
entries and, with --blocked, blocked words. The header names the list's file, version and year as its
first line gives them.

leipzig: the word lists (*-words.txt: id, word, count) of Leipzig Corpora Collection corpora in one
language (CC BY 4.0), from https://wortschatz.uni-leipzig.de/en/download. They are downloaded data: run
this with python3 -I. Words are taken in NFC, with ’ as the ' a keyboard types, and kept whole: 1 to
--max-length of --letters (a regular expression for one letter), in at least --min-corpora of the corpora,
their counts summed. Spellings that differ only in case are one word, in lower case if 1/--lower of its
count is (by default 1/50: hallo, though it mostly starts a sentence), else as most often spelled (Spiel,
Москва, США). Counts are scaled to 0-255 as AOSP's are, and the --keep most frequent words kept. The header
is built from the arguments and the corpora's file names. DEVELOP.md has the command that builds
packs/ko/words.tsv.
"""

from __future__ import annotations

import argparse
import gzip
import math
import re
import sys
import textwrap
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sidecar"))
from polykey.lexicon import word_hash
from polykey.swipe import FREQUENCY_SCALE

KEEP = 60_000  # aosp's --keep by default
LOWER = 50  # leipzig's --lower by default
HEADER = "# {name} word list for polykey suggestions: word<TAB>frequency (0-255), most frequent first."


def read_blocked(path: str) -> set[str]:
    return {line.strip() for line in Path(path).read_text(encoding="utf-8").splitlines() if not line.startswith("#")}


def scaled(counts: dict[str, int]) -> dict[str, int]:
    """Counts as 0-255 frequencies, as AOSP's word lists have them: FREQUENCY_SCALE steps per natural-log
    unit of count, the most frequent word 255."""
    top = max(counts.values(), default=1)
    return {w: max(0, round(255 + FREQUENCY_SCALE * math.log(c / top))) for w, c in counts.items()}


def aosp(name: str, source: str, blocked_path: str | None, keep: int = KEEP) -> tuple[list[str], list[tuple[str, int]]]:
    blocked = read_blocked(blocked_path) if blocked_path else set()
    entries = []
    with gzip.open(source, "rt", encoding="utf-8") as lines:
        # dictionary=main:en_us,locale=en_US,description=English (US),date=1414726260,version=54
        about = dict(re.findall(r"\b(locale|date|version)=([^,\n]+)", next(lines, "")))
        if len(about) < 3:
            raise SystemExit(
                f"{Path(source).name}: not an AOSP word list (its first line names no locale, date and version)"
            )
        for line in lines:
            m = re.match(r" word=([^,]+),f=(\d+),flags=([^,]*)(.*)", line)
            if not m or "not_a_word=true" in m.group(4) or word_hash(m.group(1)) in blocked:
                continue
            entries.append((m.group(1), int(m.group(2))))
    entries.sort(key=lambda e: -e[1])  # stable: AOSP order breaks ties
    year = datetime.fromtimestamp(int(about["date"]), timezone.utc).year
    wordlist = f"{about['locale']}_wordlist.combined.gz (version {about['version']}, {year})"
    removed = ", blocked words removed" if blocked_path else ""
    header = [
        HEADER.format(name=name),
        f"# Derived from AOSP LatinIME dictionaries/{wordlist}:",
        "# Copyright (c) 2008, The Android Open Source Project. Licensed under the Apache License 2.0;",
        f"# see LICENSE.words beside it. Modified: cut to the most frequent words{removed}.",
    ]
    return header, entries[:keep]


CORPUS = re.compile(r"([a-z]{3})(?:-[a-z]{2})?_([a-z]+(?:-[a-z]+)?)_(\d{4})_")


def corpus(path: str) -> tuple[str, str]:
    """kor_news_2022_1M-words.txt: ("kor", "news 2022"), its language's code at Leipzig and its name."""
    m = CORPUS.match(Path(path).name)
    if not m:
        raise SystemExit(f"{Path(path).name}: not a Leipzig corpus word list, like kor_news_2022_1M-words.txt")
    return m.group(1), f"{m.group(2)} {m.group(3)}"


def one_case(counts: Counter[str], lower: int) -> dict[str, int]:
    """Spellings that differ only in case as one word, their counts summed: in lower case if 1/lower of its
    count is, else as it is most often spelled."""
    spellings: dict[str, Counter[str]] = {}
    for word, count in counts.items():
        spellings.setdefault(word.lower(), Counter())[word] = count
    return {
        (word if forms[word] * lower >= sum(forms.values()) else forms.most_common(1)[0][0]): sum(forms.values())
        for word, forms in spellings.items()
    }


def leipzig(
    name: str, letters: str, max_length: int, min_corpora: int, keep: int, sources: list[str], lower: int = LOWER
) -> tuple[list[str], list[tuple[str, int]]]:
    whole = re.compile(f"(?:{letters}){{1,{max_length}}}")
    codes, names = zip(*map(corpus, sources))
    if len(set(codes)) > 1:
        raise SystemExit(f"corpora of more than one language: {', '.join(sorted(set(codes)))}")
    counts: Counter[str] = Counter()
    corpora: Counter[str] = Counter()  # how many corpora each word is in
    folded = False
    for source in sources:
        mine: Counter[str] = Counter()
        with open(source, encoding="utf-8") as lines:
            for line in lines:
                parts = line.rstrip("\n").split("\t")
                if len(parts) != 3 or not parts[2].isdigit():
                    continue
                word = unicodedata.normalize("NFC", parts[1]).replace("’", "'")
                if whole.fullmatch(word):
                    mine[word] += int(parts[2])
                    folded |= "’" in parts[1]
        counts.update(mine)
        corpora.update({w.lower() for w in mine})
    words = one_case(counts, lower)
    kept = sorted((w for w in words if corpora[w.lower()] >= min_corpora), key=lambda w: (-words[w], w))[:keep]
    frequency = scaled({w: words[w] for w in kept})
    taken = "NFC, ’ as '" if folded else "NFC"
    one = f", spellings that differ only in case taken as one (lower case if 1/{lower} of the count is)"
    cased = one if len(words) < len(counts) else ""
    listed = f"{', '.join(names[:-1])} and {names[-1]} word lists" if len(names) > 1 else f"{names[0]} word list"
    notes = [
        f"Derived from the Leipzig Corpora Collection's {name} {listed}"
        f" (https://wortschatz.uni-leipzig.de/en/download/{codes[0]}), licensed CC BY 4.0; see LICENSE.words"
        " beside it.",
        f"Modified: only whole words of 1 to {max_length} letters {letters} ({taken}){cased}, counts summed over"
        f" the corpora, words in fewer than {min_corpora} of them dropped, counts scaled to 0-255, cut to the"
        f" {keep:,} most frequent.",
    ]
    header = [HEADER.format(name=name), *(f"# {line}" for note in notes for line in textwrap.wrap(note, 104))]
    return header, [(w, frequency[w]) for w in kept]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sources = parser.add_subparsers(dest="source", required=True)
    aosp_args = sources.add_parser("aosp")
    aosp_args.add_argument("--name", required=True, help="the language, in English: English")
    aosp_args.add_argument("--blocked", help="hashes of words to leave out: packs/en/blocked.sha256")
    aosp_args.add_argument(
        "--keep", type=int, default=KEEP, help=f"how many of the most frequent words to keep ({KEEP:,})"
    )
    aosp_args.add_argument("wordlist", help="en_US_wordlist.combined.gz")
    leipzig_args = sources.add_parser("leipzig")
    leipzig_args.add_argument("--name", required=True, help="the language, in English: Korean")
    leipzig_args.add_argument("--letters", required=True, help="a regular expression for one letter: [가-힣]")
    leipzig_args.add_argument("--max-length", type=int, required=True, help="the most letters a word kept has")
    leipzig_args.add_argument("--min-corpora", type=int, required=True, help="the fewest corpora a word kept is in")
    leipzig_args.add_argument("--keep", type=int, required=True, help="how many of the most frequent words to keep")
    leipzig_args.add_argument(
        "--lower",
        type=int,
        default=LOWER,
        metavar="N",
        help=f"store a word in lower case if 1/N of its count is ({LOWER})",
    )
    leipzig_args.add_argument("corpora", nargs="+", help="each corpus's *-words.txt")
    args = parser.parse_args(argv)
    if args.source == "aosp":
        header, entries = aosp(args.name, args.wordlist, args.blocked, args.keep)
    else:
        header, entries = leipzig(
            args.name, args.letters, args.max_length, args.min_corpora, args.keep, args.corpora, args.lower
        )
    print("\n".join(header))
    for word, freq in entries:
        print(f"{word}\t{freq}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
