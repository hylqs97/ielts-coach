from pathlib import Path
import datetime
import json
import subprocess
import sys

SCRIPTS = Path(__file__).resolve().parents[1] / ".agents/skills/ielts-strategy/scripts"
sys.path.insert(0, str(SCRIPTS))
from plan import prepare, schedule

today = datetime.date(2026, 1, 20)


def row(n, score=7, source="模考", subject="阅读", ago=1, **tags):
    meta = dict(mode="整套", first=True, timed=True, paper=str(n), errors=[])
    meta.update(tags)
    return dict(
        id=str(n),
        title=str(n),
        subject=subject,
        date=str(today - datetime.timedelta(days=ago)),
        kind="练习",
        score=score,
        source=source,
        notes="IELTS1 " + json.dumps(meta),
    )


checks = 0


def check_stage(rs, stage, j=1):
    global checks
    ds = prepare(rs, today)
    assert ds[j]["stage"] == stage, (ds[j], stage)
    assert len(schedule(ds)) == 7
    checks += 1
    return ds[j]


check_stage([], "摸底")
check_stage(
    [
        row(1, 9, ago=14),
        row(2, 9, ago=-1),
        row(3, 9, repeat=True),
        row(4, 8, mode="专项"),
    ],
    "摸底",
)
check_stage([row(1, 8.5), row(2, 8, paper="1")], "套题")
check_stage([row(1, 8.5), row(2, 8)], "维持")
check_stage([row(1, 7.5)], "混合")
check_stage([row(1, 9, source="AI 估分")], "核验")
check_stage([row(1, 9, subject="口语")], "摸底", 3)
check_stage([row(1, 9, subject="口语", audio=True)], "套题", 3)
weak = [row(n, 7.5, errors=["范围"], ago=3) for n in (1, 2)]
check_stage(weak, "分类")
check_stage(
    weak + [row(n, None, mode="专项", focus="范围", **{"pass": True}) for n in (3, 4)],
    "混合",
)
check_stage(
    weak + [row(n, None, mode="专项", focus="词汇", **{"pass": True}) for n in (3, 4)],
    "分类",
)
check_stage([row(1, 8, subject="写作", source="实考")], "套题", 2)
for ok, expected in ((True, "套题"), (False, "分类")):
    check_stage(
        weak + [row(n, None, mode="混合", ago=0, **{"pass": ok}) for n in (5, 6)],
        expected,
    )
check_stage([dict(row(1, 9), kind="计划")], "摸底")

# A quoted tag in the practice text must never override the final metadata.
full = row(1, 8)
check_stage([dict(full, notes=full["notes"] + "\r\n  ")], "套题")
check_stage([dict(full, notes=full["notes"] + "\nIELTS1 {}")], "摸底")
check_stage([dict(full, notes=full["notes"] + "\n正文")], "摸底")
check_stage([dict(full, notes=full["notes"] + "\nIELTS1 {")], "摸底")

# Different blog titles/entry IDs are not evidence of different papers.
unknown = [row(n, 9, paper=None, errors=["范围"]) for n in (1, 2)]
assert check_stage(unknown, "摸底")["unverified"] == 2
check_stage([dict(full, source="实考", notes="")], "套题")
assert check_stage([row(1, 8.2)], "摸底")["unverified"] == 1
check_stage([row(1, 8.5), row(2, 8, paper=" 1 ")], "套题")

# Same-day mixed checks can promote only after an earlier full test.
mixed = [
    dict(row(n, None, mode="混合", **{"pass": True}), updated=n)
    for n in (2, 3)
]
check_stage(mixed + [dict(row(1, 6), updated=4)], "分类")
check_stage(mixed + [dict(row(1, 6), updated=1)], "套题")
check_stage([dict(r, postId=20) for r in mixed] + [dict(row(1, 6), updated=1)], "分类")
check_stage(mixed + [row(4, None, mode="混合", **{"pass": False})], "摸底")
check_stage([row(1, 8), row(2, 8), row(3, 7)], "混合")

# A successful drill clears only its own focus and needs two new papers.
multiple = [row(n, 7.5, errors=["范围", "词汇"], ago=3) for n in (1, 2)]
drills = [row(n, None, mode="专项", focus="范围", **{"pass": True}) for n in (3, 4)]
assert check_stage(multiple + drills, "分类")["errors"] == ["词汇"]
check_stage(weak + [dict(r, date=weak[0]["date"]) for r in drills], "分类")
check_stage(weak + [drills[0], dict(drills[0], id="4")], "分类")
check_stage(weak + drills + [row(n, 8, ago=0) for n in (5, 6)], "维持")
# A single MCP page is not necessarily a complete history.
for payload, options, message in (
    ({"entries": [full], "total": 2}, [], "combine all pages"),
    ({"entries": [], "warnings": [{"postId": 1}]}, [], "review notebook warnings"),
    ({"invalid": []}, [], "array of records"),
    ([], ["--targets", "8", "9.5", "7", "7"], "half-band"),
):
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "plan.py"), "-", *options],
        input=json.dumps(payload), text=True, capture_output=True, check=False,
    )
    assert proc.returncode == 2 and message in proc.stderr and not proc.stdout
    checks += 1
print(f"{checks} planner checks passed")
