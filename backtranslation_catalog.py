#!/usr/bin/env python3
"""Validate and import backtranslation sets without replacing existing work."""

import argparse
import json
import os
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from article_practice import validate_link

ROOT = Path(__file__).resolve().parent
SETS = ROOT / "translation_sets"
LEGACY = ROOT / "translation_practice.json"
ARCHIVE = ROOT / "translation_archive.json"


def validate(data):
    if not isinstance(data, dict):
        raise ValueError("题组必须是 JSON 对象")
    practice_id = data.get("id")
    if not isinstance(practice_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", practice_id):
        raise ValueError("题组 id 只能包含字母、数字、下划线和连字符")
    if not isinstance(data.get("title"), str) or not data["title"].strip():
        raise ValueError("题组缺少 title")
    if data.get("level") not in ("CET-4", "CET-6", "IELTS", "其他"):
        raise ValueError("level 须为 CET-4、CET-6、IELTS 或其他")
    def check_source(value, location):
        if not isinstance(value, dict) or any(not isinstance(value.get(k), str) or not value[k].strip()
                                              for k in ("materialLabel", "path", "page")):
            raise ValueError(f"{location}须提供 source.materialLabel、path 和 page")
    check_source(data.get("source"), "题组")
    if not isinstance(data["source"].get("kind"), str) or not data["source"]["kind"].strip():
        raise ValueError("题组须提供 source.kind")
    questions = data.get("questions")
    if not isinstance(questions, list) or not questions:
        raise ValueError("题组至少需要一道题")
    ids = set()
    for index, question in enumerate(questions, 1):
        if not isinstance(question, dict):
            raise ValueError(f"第 {index} 题格式无效")
        qid = question.get("id")
        if not isinstance(qid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", qid) or qid in ids:
            raise ValueError(f"第 {index} 题 id 无效或重复")
        ids.add(qid)
        for key in ("english", "chinese", "explanation"):
            if not isinstance(question.get(key), str) or not question[key].strip():
                raise ValueError(f"第 {index} 题缺少 {key}")
        hints = question.get("hints")
        if not isinstance(hints, list) or not all(isinstance(h, str) and h.strip() for h in hints):
            raise ValueError(f"第 {index} 题 hints 必须是字符串数组")
        vocabulary = question.get("vocabulary", [])
        if not isinstance(vocabulary, list) or not all(
                isinstance(entry, dict) and all(isinstance(entry.get(key), str) and entry[key].strip()
                                                for key in ("term", "meaning"))
                for entry in vocabulary):
            raise ValueError(f"第 {index} 题 vocabulary 须为包含非空 term 和 meaning 的对象数组")
        check_source(question.get("source"), f"第 {index} 题")
    validate_link(data, ROOT)
    return practice_id


def check_available(practice_id):
    if ARCHIVE.exists():
        archived = json.loads(ARCHIVE.read_text(encoding="utf-8"))
        if not isinstance(archived, dict) or not isinstance(archived.get("practices"), dict):
            raise ValueError("回译回收站数据无效，未导入，请先检查")
        if practice_id in archived["practices"]:
            raise ValueError("题组 id 已在回收站中，请从网站恢复，不会重复导入")
    if (SETS / (practice_id + ".json")).exists():
        raise ValueError("题组 id 已存在，不会覆盖")
    if LEGACY.exists() and json.loads(LEGACY.read_text(encoding="utf-8")).get("id") == practice_id:
        raise ValueError("题组 id 与旧练习重复，不会覆盖")


def import_set(path, check=False):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    practice_id = validate(data)
    check_available(practice_id)
    if not check:
        imported_at = datetime.now(ZoneInfo("Asia/Shanghai")).isoformat()
        data["createdAt"] = imported_at
        data["importedAt"] = imported_at
        SETS.mkdir(parents=True, exist_ok=True)
        temp = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=SETS, delete=False) as out:
                temp = Path(out.name)
                json.dump(data, out, ensure_ascii=False, indent=2)
                out.write("\n")
            try:
                os.link(temp, SETS / (practice_id + ".json"))
            except FileExistsError as exc:
                raise ValueError("题组 id 已存在，不会覆盖") from exc
        finally:
            if temp:
                temp.unlink(missing_ok=True)
    return practice_id, len(data["questions"])


def main():
    parser = argparse.ArgumentParser(description="校验或导入回译题组")
    parser.add_argument("file", help="题组 JSON 文件")
    parser.add_argument("--check", action="store_true", help="仅校验，不导入")
    args = parser.parse_args()
    try:
        practice_id, count = import_set(args.file, args.check)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"题组未导入：{exc}", file=sys.stderr)
        return 1
    print(f"{'校验通过' if args.check else '已导入'}：{practice_id}（{count} 题）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
