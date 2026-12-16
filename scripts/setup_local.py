#!/usr/bin/env python3
"""Initialize missing local data; optionally download and build ECDICT."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DICT_URL = (
    "https://raw.githubusercontent.com/skywind3000/ECDICT/"
    "9c46923fb81a2eb6c264a3a1689562ea7bc56b6a/ecdict.csv"
)
DICT_SHA256 = "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc"
PROFILE = """# 英语学习档案

## 1. 学习目标

通过英语学习知识；需要考试训练时按 CET-4 → CET-6 → IELTS 路线安排。

## 2. 当前评估

尚无本机学习证据，不预设水平或掌握情况。后续由 AI 根据真实反馈和练习维护。

## 3. 学习卡点

待学习者反馈和实际练习补充。

## 4. 教学约定

复用现有网站；答疑按需进行，回译和听写仅在用户明确选择后准备。

## 5. 自动统计

<!-- AUTO-TRACKER-START -->
暂无本机学习记录。
<!-- AUTO-TRACKER-END -->
"""


def initialize(root):
    created = []
    session_path = root / "current_session.json"
    if not session_path.exists():
        source = root / "readings" / "knowledge-ai-001.json"
        if not source.exists():
            raise FileNotFoundError("缺少初始文章 readings/knowledge-ai-001.json")
        session = json.loads(source.read_text(encoding="utf-8"))
        session.update(answers={}, notes=[])
        for field in ("completedAt", "readAt", "isRead", "progress"):
            session.pop(field, None)
        try:
            with session_path.open("x", encoding="utf-8") as out:
                json.dump(session, out, ensure_ascii=False, indent=2)
                out.write("\n")
            created.append(session_path.name)
        except FileExistsError:
            pass
    profile_path = root / "profile.md"
    try:
        with profile_path.open("x", encoding="utf-8") as out:
            out.write(PROFILE)
        created.append(profile_path.name)
    except FileExistsError:
        pass
    return created


def download_dictionary(root):
    sys.path.insert(0, str(root))
    from reading_dictionary import build_database

    directory = root / "data"
    directory.mkdir(exist_ok=True)
    database, csv_path = directory / "ecdict.sqlite3", directory / "ecdict.csv"
    if database.exists():
        print("已保留现有本地词典。")
        return
    if not csv_path.exists():
        print("正在下载 ECDICT（约 63 MB）…", flush=True)
        digest = hashlib.sha256()
        temp_path = None
        try:
            request = Request(DICT_URL, headers={"User-Agent": "english-reading-studio-setup"})
            with urlopen(request, timeout=60) as response:
                with tempfile.NamedTemporaryFile(dir=directory, delete=False) as out:
                    temp_path = Path(out.name)
                    while chunk := response.read(1024 * 1024):
                        digest.update(chunk)
                        out.write(chunk)
            if digest.hexdigest() != DICT_SHA256:
                raise ValueError("词典校验不一致，未使用下载结果；现有文件已保留。")
            os.replace(temp_path, csv_path)
        finally:
            if temp_path:
                temp_path.unlink(missing_ok=True)
    count = build_database(source=csv_path, destination=database)
    print(f"本地词典已建立：{count:,} 个词条。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download-dictionary", action="store_true", help="下载并建立本地查词数据库")
    args = parser.parse_args()
    created = initialize(ROOT)
    print("已创建：" + "、".join(created) if created else "已有本地学习文件均已保留。")
    if args.download_dictionary:
        download_dictionary(ROOT)
    print("就绪。可分别启动 reading_tracker.py 和 reading_studio_local.py。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        raise SystemExit(f"初始化未完成：{error}")
