"""Explicit article feedback, revisions and time-aware course writing evidence."""

import json
from datetime import datetime
from zoneinfo import ZoneInfo


TZ = ZoneInfo("Asia/Shanghai")
DIMENSIONS = [
    {"id": "depth", "label": "知识深度", "group": "内容价值", "choices": ["很浅", "偏浅", "适中", "深入", "很有深度"]},
    {"id": "clarity", "label": "讲解清晰度", "group": "讲解质量", "choices": ["很难理解", "不够清楚", "基本清楚", "清楚", "非常清楚"]},
    {"id": "examples", "label": "例子帮助", "group": "讲解质量", "choices": ["缺少帮助", "帮助较少", "一般", "有帮助", "很有启发"]},
    {"id": "interest", "label": "内容吸引力", "group": "阅读体验", "choices": ["没兴趣", "兴趣较低", "一般", "有兴趣", "很想继续读"]},
    {"id": "english", "label": "英文难度", "group": "阅读体验", "directional": True, "choices": ["太简单", "偏简单", "刚好", "偏难", "太难"]},
    {"id": "insight", "label": "知识收获", "group": "内容价值", "advanced": True,
     "hint": "是否带来新认识，而非重复常识；仅表示你的阅读感受。", "choices": ["几乎没有", "收获较少", "一些收获", "收获不少", "很有启发"]},
    {"id": "evidence", "label": "证据与来源", "group": "内容价值", "advanced": True,
     "hint": "观点是否有支撑、出处是否清楚；无法判断可跳过。", "choices": ["缺少支撑", "支撑较少", "基本有据", "支撑充分", "非常扎实"]},
    {"id": "coherence", "label": "逻辑衔接", "group": "讲解质量", "advanced": True,
     "hint": "段落是否连贯，推理有没有跳步。", "choices": ["很跳跃", "不够连贯", "基本连贯", "连贯", "层层推进"]},
    {"id": "length", "label": "篇幅感受", "group": "阅读体验", "advanced": True, "directional": True,
     "choices": ["太短", "偏短", "刚好", "偏长", "太长"]},
    {"id": "density", "label": "信息密度", "group": "阅读体验", "advanced": True, "directional": True,
     "choices": ["太稀", "偏稀", "刚好", "偏密", "太密"]},
]
DIMENSION_IDS = {d["id"] for d in DIMENSIONS}


class FeedbackConflict(ValueError):
    pass


def authorship_label(article):
    value = article.get("authorship")
    if not isinstance(value, dict) or not isinstance(value.get("assistant"), str) or not value["assistant"].strip():
        return "作者未记录"
    name = value["assistant"].strip()[:80]
    model = value.get("model")
    return name + (f"（{model.strip()[:100]}）" if isinstance(model, str) and model.strip() else "")


def validate_authorship(value):
    if not isinstance(value, dict) or set(value) - {"assistant", "model"}:
        raise ValueError("authorship 请填写 assistant 和可核实的 model")
    for key, limit in (("assistant", 80), ("model", 100)):
        if key == "model" and key not in value:
            continue
        text = value.get(key)
        if not isinstance(text, str) or not text.strip() or len(text) > limit or any(ord(c) < 32 for c in text):
            raise ValueError(f"authorship.{key} 请填写有效的作者信息")


def load_feedback(path):
    if not path.exists():
        return {"version": 1, "articles": {}}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("articles"), dict):
        raise ValueError("文章反馈记录格式无效，请保留原文件后检查")
    return data


def revise_feedback(store, data, course_id, article, now=None):
    if not isinstance(data, dict) or set(data) != {"articleId", "courseId", "revision", "ratings", "suggestion", "lasting", "action"}:
        raise ValueError("文章反馈格式无效")
    if data["courseId"] != course_id or data["articleId"] != article["id"]:
        raise ValueError("反馈与文章不匹配")
    ratings, suggestion = data["ratings"], data["suggestion"]
    if (not isinstance(ratings, dict) or set(ratings) - DIMENSION_IDS
            or any(type(v) is not int or not 1 <= v <= 5 for v in ratings.values())):
        raise ValueError("请选择有效的分维度评价")
    if not isinstance(suggestion, str) or len(suggestion) > 3000 or any(ord(c) < 32 and c not in "\n\t" for c in suggestion):
        raise ValueError("建议请控制在 3000 字以内")
    if type(data["lasting"]) is not bool or type(data["revision"]) is not int or data["revision"] < 0:
        raise ValueError("反馈版本或偏好设置无效")
    if data["action"] not in {"save", "withdraw"}:
        raise ValueError("反馈操作无效")
    suggestion = suggestion.strip()
    if data["action"] == "save" and not ratings and not suggestion:
        raise ValueError("至少评价一个维度，或写下一条建议")
    if data["lasting"] and not suggestion and data["action"] == "save":
        raise ValueError("请写明希望长期保留的建议")
    previous = store["articles"].get(article["id"], {})
    if data["revision"] != previous.get("revision", 0):
        raise FeedbackConflict("这篇反馈已在另一页面修改。请先载入最新反馈，再决定如何保存。")
    if data["action"] == "withdraw" and (not previous or previous.get("withdrawn")):
        raise ValueError("没有可以撤回的反馈")
    effective = {"ratings": ratings, "suggestion": suggestion, "lasting": data["lasting"],
                 "withdrawn": data["action"] == "withdraw"}
    if all(previous.get(k) == v for k, v in effective.items()):
        return previous
    stamp = (now or datetime.now(TZ)).astimezone(TZ).isoformat(timespec="microseconds")
    saved = {**effective, "articleId": article["id"], "courseId": course_id,
             "title": article["title"], "authorLabel": authorship_label(article),
             "revision": previous.get("revision", 0) + 1,
             "createdAt": previous.get("createdAt", stamp), "updatedAt": stamp}
    saved["history"] = previous.get("history", []) + [dict(saved)]
    store["articles"][article["id"]] = saved
    return saved


def public_feedback(record):
    return {k: v for k, v in record.items() if k != "history"}


def course_feedback(store, course_id, article_ids, now=None):
    now = now or datetime.now(TZ)
    changes = sorted([public_feedback(r) for key, r in store["articles"].items()
                      if key in article_ids and r.get("courseId") == course_id],
                     key=lambda r: (r["updatedAt"], r["revision"]), reverse=True)
    records = [r for r in changes if not r.get("withdrawn")]
    rows = []
    for record in records:
        row = public_feedback(record)
        age = max(0, (now - datetime.fromisoformat(row["updatedAt"])).total_seconds() / 86400)
        row.update(ageDays=round(age, 2), recencyWeight=round(0.5 ** (age / 30), 6))
        rows.append(row)
    rows.sort(key=lambda r: (r["updatedAt"], r["revision"]), reverse=True)
    means = {}
    for dimension in DIMENSIONS:
        key = dimension["id"]
        rated = [r for r in rows if key in r["ratings"]]
        weight = sum(r["recencyWeight"] for r in rated)
        if weight:
            means[key] = {"value": round(sum(r["ratings"][key] * r["recencyWeight"] for r in rated) / weight, 2),
                          "count": len(rated)}
    return {"dimensions": DIMENSIONS, "count": len(rows), "recent": rows, "recentChanges": changes,
            "activePreferences": [r for r in rows if r.get("lasting") and r.get("suggestion")],
            "weightedDimensions": means,
            "policy": {"halfLifeDays": 30, "scope": "course",
                       "priority": "同学科最新明确建议优先；冲突时按时间和具体语境判断，旧意见降权。长期建议不因时间自动失效。",
                       "meaning": "评价文章体验，不代表知识掌握；英文难度、篇幅感受和信息密度均以 3 为合适，无总分。"}}
