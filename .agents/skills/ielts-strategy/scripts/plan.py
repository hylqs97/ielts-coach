"""Read-only IELTS practice triage. No network or dependencies."""

import argparse
import json
import re
import statistics
import sys
from datetime import date, timedelta
from collections import Counter
from pathlib import Path

SUBJECTS = ["听力", "阅读", "写作", "口语"]
BASE = [
    "未见完整听力 40 题，原速只放一次。保留首答和猜题，按答案键核对。",
    "未见完整阅读 40 题，60 分钟，记录各篇用时和定位依据。",
    "Task 1 与 Task 2 同场 60 分钟，保存原稿和四维反馈。",
    "录一场 Part 1–3，11–14 分钟，不看示范。记录卡顿位置，音频不可用时仅做文本诊断。",
]


def _tags(note):
    """Only the last nonblank line is metadata, even if the text quotes a tag."""
    line = note.rstrip().rsplit("\n", 1)[-1] if isinstance(note, str) else ""
    if not line.startswith("IELTS1 "):
        return {}
    try:
        tag = json.loads(line.removeprefix("IELTS1 "))
    except ValueError:
        return {}
    return tag if isinstance(tag, dict) else {}


def _history(rows, today):
    start = today - timedelta(days=13)
    data = {s: [] for s in SUBJECTS}
    uncertain = set()
    for r in rows:
        if not isinstance(r, dict):
            continue
        s = r.get("subject")
        if s not in SUBJECTS or r.get("kind") not in ("练习", "错题"):
            continue
        try:
            day = date.fromisoformat(r.get("date"))
        except (TypeError, ValueError):
            continue
        if not start <= day <= today or day.isoformat() != r["date"]:
            continue
        # Blog sections share their parent post's modification time. When the
        # order is unknown, don't let same-day passes override a later failure.
        stamp = r.get("updated")
        if (
            r.get("postId") is not None
            or type(stamp) not in (int, float)
            or not stamp > 0
        ):
            uncertain.add((s, r["date"]))
            stamp = 0
        data[s].append(((r["date"], stamp), r))
    for s, records in data.items():
        records.sort(key=lambda item: item[0], reverse=True)
        seen = set()
        data[s] = []
        for (day, stamp), r in records:
            record_id = r.get("id")
            if isinstance(record_id, (str, int)) and record_id:
                if record_id in seen:
                    continue
                seen.add(record_id)
            when = (day, 0 if (s, day) in uncertain else stamp)
            data[s].append((when, r, _tags(r.get("notes"))))
    return data


def prepare(rows, today, targets=None):
    targets = targets or dict.fromkeys(SUBJECTS, 8)
    data = _history(rows, today)
    out = []
    for j, s in enumerate(SUBJECTS):
        target = targets[s]
        reliable = []
        proxy = []
        errors = Counter()
        samples = set()
        cases = set()
        drills = {}
        mixed = {}
        last_error = {}
        unclear = 0
        for when, r, t in data[s]:
            src = r.get("source")
            if t.get("repeat") or re.search(
                "重做|二刷|复答|重写", str(r.get("title") or "")
            ):
                continue
            paper = t.get("paper")
            ref = paper.strip() if isinstance(paper, str) else ""
            if not ref and src == "实考":
                ref = "实考-" + r["date"]
            if not ref:
                if r.get("kind") == "练习" and r.get("score") is not None:
                    unclear += 1
                continue
            if t.get("first") is True:
                for label in (
                    (t.get("errors") or []) if isinstance(t.get("errors"), list) else []
                ):
                    if isinstance(label, str) and label and (ref, label) not in cases:
                        errors[label] += 1
                        cases.add((ref, label))
                        last_error.setdefault(label, when)
                if (
                    t.get("mode") == "混合"
                    and t.get("timed") is True
                    and isinstance(t.get("pass"), bool)
                ):
                    mixed.setdefault(ref, (t["pass"], when))
                if (
                    t.get("mode") == "专项"
                    and t.get("pass") is True
                    and t.get("focus")
                    and isinstance(t.get("focus"), str)
                ):
                    drills.setdefault((ref, t["focus"]), when)
            if r.get("kind") != "练习":
                continue
            v = r.get("score")
            if (
                isinstance(v, bool)
                or not isinstance(v, (int, float))
                or not 0 <= v <= 9
                or (v * 2) % 1
            ):
                if v is not None:
                    unclear += 1
                continue
            if src != "实考" and not (
                t.get("first") is True
                and t.get("mode") == "整套"
                and t.get("timed") is True
            ):
                unclear += 1
                continue
            if src != "实考" and s == "口语" and t.get("audio") is not True:
                unclear += 1
                continue
            if src not in ("实考", "模考", "AI 估分", "自评"):
                continue
            group = "main" if src in ("实考", "模考") else "proxy"
            if (ref, group) in samples:
                continue
            samples.add((ref, group))
            (reliable if group == "main" else proxy).append((v, src, when))
        # Tied attempts must not qualify for maintenance on input order alone.
        reliable.sort(key=lambda sample: (sample[2], -sample[0]), reverse=True)
        recent = [(v, src, when[0]) for v, src, when in reliable[:3]]
        mid = statistics.median(v for v, _, _ in recent) if recent else None
        repeated = [k for k, v in errors.most_common() if v >= 2]
        successes = Counter(
            label
            for (ref, label), when in drills.items()
            if label in last_error
            and when > last_error[label]
            and (ref, label) not in cases
        )
        weak = [label for label in repeated if successes[label] < 2]
        passed = bool(repeated) and not weak
        checks = list(mixed.values())
        if len(checks) >= 2:
            # Keep all ties at the cutoff so contradictory results block promotion.
            cutoff = checks[1][1]
            checks = [(ok, when) for ok, when in checks if when >= cutoff]
        latest = reliable[0][2] if reliable else ("", 0)
        issue = max((last_error[label] for label in repeated), default=("", 0))
        boundary = max(latest, issue)
        move = len(checks) >= 2 and all(ok and when > boundary for ok, when in checks)
        reset = max(latest, max(drills.values(), default=("", 0)))
        back = len(checks) >= 2 and all(not ok and when > reset for ok, when in checks)
        stable = (
            len(reliable) >= 2
            and not weak
            and all(v >= target and when > issue for v, _, when in reliable[:2])
        )
        if move and not stable:
            stage = "套题"
            weight = 2
            action = "两次混合已过关，换一套未见卷限时验证。"
        elif back:
            stage = "分类"
            weight = 4
            action = "两次混合未过关，找共同失分点，回到对应专项。"
        elif mid is None and repeated:
            stage = "混合" if passed else "分类"
            weight = 4
            action = "验证重复错因，随后补整套基线。"
        elif mid is None and proxy:
            stage = "核验"
            weight = 3
            action = "用独立评分或新整套核验已有估分，暂不宣布达标。"
        elif mid is None:
            stage = "摸底"
            action = BASE[j]
            weight = 3
        elif stable:
            stage = "维持"
            action = "保留一次未见整套，专项只回测历史错因。"
            weight = 1
        elif (weak or mid <= target - 1) and not passed:
            stage = "分类"
            action = (
                "选一个反复出现的错因，做两组不同材料，分别复测。"
                if weak
                else "拆解最近首答，确定失分最集中的一项，再做分类练习。"
            )
            weight = 4
        elif mid < target or repeated or recent[0][0] < target:
            stage = "混合"
            action = "将专项放回混合任务，限时验证后再做整套。"
            weight = 3
        else:
            stage = "套题"
            action = "独立完成另一套未见题，检查能否复现。"
            weight = 2
        if weak:
            action = "重点检查" + weak[0] + "。" + action
        out.append(
            dict(
                subject=s,
                stage=stage,
                target=target,
                median=mid,
                tests=recent,
                proxy=[(v, src, when[0]) for v, src, when in proxy[:3]],
                unverified=unclear,
                errors=weak,
                action=action,
                weight=weight,
            )
        )
    return out


def schedule(data, days=7):
    used = [0] * 4
    seq = []
    for day in range(days):
        i = max(
            range(4),
            key=lambda i: (
                not used[i],
                data[i]["weight"] / (1 + used[i]),
                -used[i],
                -i,
            ),
        )
        used[i] += 1
        seq.append(
            [
                day + 1,
                data[i]["subject"],
                data[i]["action"]
                if used[i] == 1
                else "用新材料验证前次错因；已有新成绩时先重算。",
            ]
        )
    return seq


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("input", help="notebook JSON export or - for stdin")
    a.add_argument("--today", type=date.fromisoformat, default=date.today())
    a.add_argument("--targets", nargs=4, type=float, default=[8] * 4)
    ns = a.parse_args()
    if any(not 0 <= v <= 9 or (v * 2) % 1 for v in ns.targets):
        a.error("targets must be from 0 to 9 in half-band steps")
    try:
        rows = json.loads(
            sys.stdin.buffer.read().decode("utf-8-sig")
            if ns.input == "-"
            else Path(ns.input).read_text(encoding="utf-8-sig")
        )
    except (ValueError, OSError) as exc:
        a.error(f"unable to read history: {exc}")
    if isinstance(rows, dict):
        entries = rows.get("entries")
        if rows.get("warnings"):
            a.error("incomplete history: review notebook warnings before planning")
        if isinstance(entries, list) and rows.get("total", len(entries)) != len(entries):
            a.error("incomplete history: combine all pages before planning")
        rows = entries
    if not isinstance(rows, list):
        a.error("expected an array of records or an object with entries")
    result = prepare(rows, ns.today, dict(zip(SUBJECTS, ns.targets)))
    print(
        json.dumps(
            dict(subjects=result, days=schedule(result)), ensure_ascii=False, indent=2
        )
    )
