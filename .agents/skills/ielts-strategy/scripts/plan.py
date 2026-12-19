"""Read-only IELTS practice triage. No network or dependencies."""

import json, argparse, statistics, re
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


def prepare(rows, today, targets=None):
    targets = targets or dict.fromkeys(SUBJECTS, 8)
    start = (today - timedelta(days=13)).isoformat()
    end = today.isoformat()
    seen = set()
    data = {s: [] for s in SUBJECTS}
    for r in sorted(
        rows, key=lambda x: (x.get("date", ""), x.get("updated", 0)), reverse=True
    ):
        s = r.get("subject")
        if (
            s not in data
            or r.get("kind") not in ("练习", "错题")
            or not start <= r.get("date", "") <= end
        ):
            continue
        if r.get("id") and r["id"] in seen:
            continue
        if r.get("id"):
            seen.add(r["id"])
        note = r.get("notes") or ""
        m = re.search(r"^IELTS1 (\{[^\n]+\})$", note, re.M)
        try:
            tag = json.loads(m[1]) if m else {}
        except ValueError:
            tag = {}
        if not isinstance(tag, dict):
            tag = {}
        data[s].append((r, tag))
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
        for r, t in data[s]:
            src = r.get("source")
            if t.get("repeat") or re.search("重做|二刷|复答|重写", r.get("title", "")):
                continue
            ref = str(t.get("paper") or r.get("title") or r.get("id") or "").strip()
            if t.get("first") is True:
                for label in (
                    (t.get("errors") or []) if isinstance(t.get("errors"), list) else []
                ):
                    if isinstance(label, str) and label and (ref, label) not in cases:
                        errors[label] += 1
                        cases.add((ref, label))
                        last_error.setdefault(label, r["date"])
                if (
                    t.get("mode") == "混合"
                    and t.get("timed") is True
                    and isinstance(t.get("pass"), bool)
                ):
                    mixed.setdefault(ref, (t["pass"], r["date"]))
                if (
                    t.get("mode") == "专项"
                    and t.get("pass") is True
                    and t.get("focus")
                    and isinstance(t.get("focus"), str)
                ):
                    drills.setdefault((ref, t["focus"]), r["date"])
            if r.get("kind") != "练习":
                continue
            v = r.get("score")
            if (
                isinstance(v, bool)
                or not isinstance(v, (int, float))
                or not 0 <= v <= 9
            ):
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
            if not ref or (ref, group) in samples:
                continue
            samples.add((ref, group))
            (reliable if group == "main" else proxy).append((v, src, r["date"]))
        recent = reliable[:3]
        mid = statistics.median(v for v, _, _ in recent) if recent else None
        weak = [k for k, v in errors.most_common() if v >= 2]
        passed = (
            bool(weak)
            and len(
                {
                    ref
                    for (ref, label), day in drills.items()
                    if label == weak[0] and day >= last_error[weak[0]]
                }
            )
            >= 2
        )
        two = list(mixed.values())[:2]
        boundary = max(
            [
                last_error.get(weak[0], "") if weak else "",
                recent[0][2] if recent else "",
            ]
        )
        move = len(two) == 2 and all(ok and day >= boundary for ok, day in two)
        back = (
            len(two) == 2
            and all(
                not ok and day >= (recent[0][2] if recent else "") for ok, day in two
            )
            and max(drills.values(), default="") <= two[-1][1]
        )
        if move and not (
            len(recent) >= 2 and all(x[0] >= target for x in recent[:2]) and not weak
        ):
            stage = "套题"
            weight = 2
            action = "两次混合已过关，换一套未见卷限时验证。"
        elif back:
            stage = "分类"
            weight = 4
            action = "两次混合未过关，找共同失分点，回到对应专项。"
        elif mid is None and weak:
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
            if weak or proxy:
                action = "先限时验证，" + action
        elif len(recent) >= 2 and all(x[0] >= target for x in recent[:2]) and not weak:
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
        elif mid < target or weak or recent[0][0] < target:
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
                proxy=proxy[:3],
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
    import sys

    rows = json.loads(
        sys.stdin.buffer.read().decode("utf-8-sig")
        if ns.input == "-"
        else Path(ns.input).read_text(encoding="utf-8-sig")
    )
    if isinstance(rows, dict):
        rows = rows["entries"]
    result = prepare(rows, ns.today, dict(zip(SUBJECTS, ns.targets)))
    print(
        json.dumps(
            dict(subjects=result, days=schedule(result)), ensure_ascii=False, indent=2
        )
    )
