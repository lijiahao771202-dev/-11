#!/usr/bin/env python3
"""Local quiz event & reading-note tracker for english-quiz.

Listens on 127.0.0.1:18765 with CORS enabled, appends every widget answer to
the workspace's events.jsonl, reading highlights/questions to
/Users/lijiahao/英语学习/reading_notes.jsonl, updates tracker_stats.json, and
keeps the AUTO-TRACKER block inside /Users/lijiahao/英语学习/profile.md in sync.
"""

import json
import re
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

DATA_DIR = Path(__file__).resolve().parent
EVENTS_FILE = DATA_DIR / "events.jsonl"
NOTES_FILE = DATA_DIR / "reading_notes.jsonl"
STATS_FILE = DATA_DIR / "tracker_stats.json"
PROFILE_FILE = DATA_DIR / "profile.md"
STUDY_TIMEZONE = ZoneInfo("Asia/Shanghai")

START_MARKER = "<!-- AUTO-TRACKER-START -->"
END_MARKER = "<!-- AUTO-TRACKER-END -->"


def load_stats() -> dict:
    if STATS_FILE.exists():
        try:
            data = json.loads(STATS_FILE.read_text(encoding="utf-8"))
            data.setdefault("recent_notes", [])
            return data
        except Exception:
            pass
    return {
        "categories": {},
        "recent_misses": [],
        "recent_notes": [],
        "total_answered": 0,
        "total_correct": 0,
    }


def save_stats(stats: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STATS_FILE.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")


def next_review_date(streak: int, ok: bool) -> str:
    days_map = {0: 1, 1: 1, 2: 3, 3: 7}
    days = days_map.get(streak, 14) if ok else 1
    return (datetime.now(STUDY_TIMEZONE) + timedelta(days=days)).strftime("%Y-%m-%d")


def update_stats_with_event(data: dict) -> dict:
    stats = load_stats()
    cat = data.get("cat") or data.get("tag") or "未分类"
    ok = bool(data.get("ok"))
    hints = int(data.get("hintsUsed") or 0)
    now_str = datetime.now(STUDY_TIMEZONE).strftime("%Y-%m-%d %H:%M")

    cats = stats.setdefault("categories", {})
    c = cats.setdefault(cat, {"attempts": 0, "correct": 0, "misses": 0, "streak": 0, "hints": 0})
    c["attempts"] += 1
    c["hints"] += hints
    if ok:
        c["correct"] += 1
        c["streak"] = c["streak"] + 1 if hints == 0 else max(1, c["streak"])
    else:
        c["misses"] += 1
        c["streak"] = 0

    c["last_at"] = now_str
    c["next_review"] = next_review_date(c["streak"], ok)
    c["status"] = "已拿下" if c["streak"] >= 3 else ("复习中" if c["streak"] > 0 else "待巩固")

    stats["total_answered"] = stats.get("total_answered", 0) + 1
    if ok:
        stats["total_correct"] = stats.get("total_correct", 0) + 1

    if not ok:
        miss_item = {
            "ts": now_str,
            "cat": cat,
            "prompt": (data.get("prompt") or "")[:90],
            "chosen": data.get("chosen") or "",
            "answer": data.get("answer") or "",
            "rule": data.get("rule") or "",
            "hintsUsed": hints,
        }
        recent = stats.setdefault("recent_misses", [])
        recent.insert(0, miss_item)
        stats["recent_misses"] = recent[:15]

    save_stats(stats)
    sync_profile_auto_block(stats)
    return stats


def record_reading_note(data: dict) -> dict:
    stats = load_stats()
    now_str = datetime.now(STUDY_TIMEZONE).strftime("%Y-%m-%d %H:%M")
    note = {
        "ts": now_str,
        "passage": (data.get("passage") or "阅读文章")[:60],
        "kind": data.get("kind") or "highlight",
        "color": data.get("color") or "重点",
        "quote": (data.get("quote") or "").strip()[:240],
        "question": (data.get("question") or "").strip()[:240],
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with NOTES_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(note, ensure_ascii=False) + "\n")

    notes = stats.setdefault("recent_notes", [])
    notes.insert(0, note)
    stats["recent_notes"] = notes[:20]
    save_stats(stats)
    sync_profile_auto_block(stats)
    return note


def format_auto_block(stats: dict) -> str:
    total = stats.get("total_answered", 0)
    correct = stats.get("total_correct", 0)
    acc = f"{(correct / total * 100):.0f}%" if total else "0%"

    lines = [
        START_MARKER,
        "## 5. 自动实时答题流水（沙盒静默回传）",
        f"- **累计自动记录**：共答题 `{total}` 次，正确 `{correct}` 次（正确率 `{acc}`），最近同步：`{datetime.now(STUDY_TIMEZONE).strftime('%Y-%m-%d %H:%M')}`",
        "",
        "### 各维度自动统计",
        "| 考点类别 | 答题数 | 错次 | 连对 | 下次提醒 | 状态 |",
        "|---|---:|---:|---:|---|---|",
    ]
    cats = stats.get("categories", {})
    if not cats:
        lines.append("| 暂无记录 | 0 | 0 | 0 | - | - |")
    else:
        for cat, c in cats.items():
            lines.append(
                f"| `{cat}` | {c['attempts']} | {c['misses']} | {c['streak']} | {c.get('next_review', '-')} | {c.get('status', '-')} |"
            )

    lines.append("")
    lines.append("### 最近错题明细（含错选与提示次数）")
    recent = stats.get("recent_misses", [])
    if not recent:
        lines.append("- 暂无错题记录")
    else:
        for item in recent[:8]:
            lines.append(
                f"- [{item['ts']}] **{item['cat']}**：{item['prompt']} | 误选：`{item['chosen']}` → 正解：`{item['answer']}`（用提示 {item['hintsUsed']} 次）"
            )

    lines.append("")
    lines.append("### 最近阅读划线与待答疑问")
    notes = stats.get("recent_notes", [])
    if not notes:
        lines.append("- 暂无划线记录")
    else:
        for n in notes[:8]:
            if n.get("kind") == "question" or n.get("question"):
                lines.append(
                    f"- [{n['ts']}] ❓ **{n['passage']}**：`\"{n['quote']}\"` → 提问：{n['question']}"
                )
            else:
                lines.append(
                    f"- [{n['ts']}] 🖍️ **{n['color']}**（{n['passage']}）：`\"{n['quote']}\"`"
                )

    lines.append(END_MARKER)
    return "\n".join(lines)


def sync_profile_auto_block(stats: dict) -> None:
    block = format_auto_block(stats)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if PROFILE_FILE.exists():
        content = PROFILE_FILE.read_text(encoding="utf-8")
        pattern = re.compile(re.escape(START_MARKER) + r"[\s\S]*?" + re.escape(END_MARKER))
        if pattern.search(content):
            new_content = pattern.sub(block, content)
        else:
            new_content = content.rstrip() + "\n\n" + block + "\n"
    else:
        new_content = "# 个人英语长期学习档案\n\n" + block + "\n"
    PROFILE_FILE.write_text(new_content, encoding="utf-8")


class Handler(BaseHTTPRequestHandler):
    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors()
        self.end_headers()

    def do_GET(self):
        if self.path == "/ping":
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))
        elif self.path == "/stats":
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(load_stats(), ensure_ascii=False).encode("utf-8"))
        elif self.path == "/notes":
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(load_stats().get("recent_notes", []), ensure_ascii=False).encode("utf-8"))
        else:
            self.send_response(404)
            self._send_cors()
            self.end_headers()

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        try:
            data = json.loads(raw)
        except Exception:
            data = {"raw": raw}

        DATA_DIR.mkdir(parents=True, exist_ok=True)
        entry = {"ts": datetime.now(STUDY_TIMEZONE).isoformat(timespec="seconds"), "path": self.path, "data": data}
        with EVENTS_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

        if self.path == "/event":
            stats = update_stats_with_event(data)
            resp = {"saved": True, "total_answered": stats.get("total_answered", 0)}
        elif self.path == "/note":
            note = record_reading_note(data)
            resp = {"saved": True, "note": note}
        elif self.path == "/finish":
            sync_profile_auto_block(load_stats())
            resp = {"saved": True, "finished": True}
        else:
            resp = {"saved": True}

        self.send_response(200)
        self._send_cors()
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(resp, ensure_ascii=False).encode("utf-8"))

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    server = HTTPServer(("127.0.0.1", 18765), Handler)
    print("english-quiz tracker listening on 127.0.0.1:18765", flush=True)
    server.serve_forever()
