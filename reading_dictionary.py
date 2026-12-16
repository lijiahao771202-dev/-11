"""Build and query the local ECDICT English-Chinese dictionary."""

import csv
from contextlib import closing
import re
import sqlite3
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
DATABASE = DATA_DIR / "ecdict.sqlite3"
WORD_TOKEN = r"[a-z]+(?:['-][a-z]+)*"
WORD = re.compile(WORD_TOKEN)
PHRASE = re.compile(rf"{WORD_TOKEN}(?: {WORD_TOKEN}){{0,9}}")


def build_database(source=DATA_DIR / "ecdict.csv", destination=DATABASE):
    temp = destination.with_suffix(".sqlite3.tmp")
    temp.unlink(missing_ok=True)
    try:
        with source.open(encoding="utf-8", newline="") as source_file, sqlite3.connect(temp) as db:
            db.execute("CREATE TABLE entry (word TEXT PRIMARY KEY COLLATE NOCASE, phonetic TEXT, translation TEXT, exchange TEXT)")
            rows = csv.DictReader(source_file)
            db.executemany(
                "INSERT OR IGNORE INTO entry VALUES (?, ?, ?, ?)",
                ((row["word"].strip(), row["phonetic"].strip(), row["translation"].strip(), row["exchange"].strip())
                 for row in rows if row.get("word")),
            )
            count = db.execute("SELECT count(*) FROM entry").fetchone()[0]
            if count < 1000:
                raise ValueError("词典数据不完整")
        temp.replace(destination)
        return count
    finally:
        temp.unlink(missing_ok=True)


def lookup(raw_word, *, phrases=False):
    word = raw_word.strip().lower().replace("’", "'")
    if len(word) > (100 if phrases else 64) or not (PHRASE if phrases else WORD).fullmatch(word):
        raise ValueError("请输入一个英文单词")
    if not DATABASE.exists():
        raise RuntimeError("本地词典暂不可用")
    with closing(sqlite3.connect(f"file:{DATABASE}?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row

        def find(term):
            row = db.execute("SELECT word, phonetic, translation, exchange FROM entry WHERE word = ?", (term,)).fetchone()
            if row is None:
                return None
            return {"word": row["word"], "phonetic": row["phonetic"],
                    "translation": row["translation"].replace("\\n", "\n"), "exchange": row["exchange"]}

        result = find(word)
        if not result and word.endswith("'s"):
            base = find(word[:-2])
            if base:
                base.pop("exchange")
                return {"word": word, "phonetic": "", "translation": "所有格，表示“……的”",
                        "lemma": base, "source": "ECDICT"}
        if not result:
            return None
        parts = dict(part.split(":", 1) for part in result.pop("exchange").split("/") if ":" in part)
        base = parts.get("0", "")
        result["lemma"] = None
        if base and base.lower() != word:
            lemma = find(base)
            if lemma:
                lemma.pop("exchange")
                result["lemma"] = lemma
        result["source"] = "ECDICT"
        return result


if __name__ == "__main__":
    print(f"词典已建立，共 {build_database():,} 个词条")
