from pathlib import Path
import sys, datetime, json

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1] / ".agents/skills/ielts-strategy/scripts"),
)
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


def test(rs, stage, j=1):
    ds = prepare(rs, today)
    assert ds[j]["stage"] == stage, (ds[j], stage)
    assert len(schedule(ds)) == 7


test([], "摸底")
test(
    [
        row(1, 9, ago=14),
        row(2, 9, ago=-1),
        row(3, 9, repeat=True),
        row(4, 8, mode="专项"),
    ],
    "摸底",
)
test([row(1, 8.5), row(2, 8, paper="1")], "套题")
test([row(1, 8.5), row(2, 8)], "维持")
test([row(1, 7.5)], "混合")
test([row(1, 9, source="AI 估分")], "核验")
test([row(1, 9, subject="口语")], "摸底", 3)
test([row(1, 9, subject="口语", audio=True)], "套题", 3)
weak = [row(n, 7.5, errors=["范围"], ago=3) for n in (1, 2)]
test(weak, "分类")
test(
    weak + [row(n, None, mode="专项", focus="范围", **{"pass": True}) for n in (3, 4)],
    "混合",
)
test(
    weak + [row(n, None, mode="专项", focus="词汇", **{"pass": True}) for n in (3, 4)],
    "分类",
)
test([row(1, 8, subject="写作", source="实考")], "套题", 2)
print("12 checks passed")
for ok, expected in ((True, "套题"), (False, "分类")):
    test(
        weak + [row(n, None, mode="混合", ago=0, **{"pass": ok}) for n in (5, 6)],
        expected,
    )
test([dict(row(1, 9), kind="计划")], "摸底")
print("3 additional checks passed")
