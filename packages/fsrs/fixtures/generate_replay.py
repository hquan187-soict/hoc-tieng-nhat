import json
from datetime import datetime, timezone
from pathlib import Path
from fsrs import Card, Rating, Scheduler

output = Path(__file__).with_name("replay.json")
base = 1700000000000
default = "00000000-0000-4000-8000-000000000006"
config = "50000000-0000-4000-8000-000000000001"
device = "50000000-0000-4000-8000-000000000002"
legacy = "50000000-0000-4000-8000-000000000003"
day = 86_400_000
weights = json.loads(output.with_name("golden-vectors.json").read_text())["weights"]
weights[8] = 1.8

def utc(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)

def event_id(n):
    return f"51000000-0000-4000-8000-{n:012d}"

def review(n, at, rating, outcome, *, unit="fixture-unit", cfg=config, mode="recall", effective=None, legacy_skew=False, **optional):
    event = {
        "schemaVersion": 1,
        "type": "review.completed",
        "eventId": event_id(n),
        "memoryUnitId": unit,
        "occurredAt": utc(at).isoformat(timespec="milliseconds").replace("+00:00","Z"),
        "deviceSequence": n,
        "schedulerConfigId": cfg,
        "contentVersion": 2,
        "outcome": outcome,
        "rating": rating,
        **optional,
    }
    if mode:
        event["mode"] = mode
    body = {"type":"review.completed", "event":event, "deviceId":device}
    if effective is not None or legacy_skew:
        body["clockSkew"] = "future"
    if effective is not None:
        body["effectiveAtMs"] = effective
    return body

def invalid(n, reason):
    return {"type":"review.invalidated", "targetEventId":event_id(n), "reason":reason}

changes = [
    review(1, base, 3, "correct_independent", cfg=legacy, mode=None),
    {"type":"scheduler.configured", "configId":config, "retention":0.85, "weights":weights},
    review(3, base+day+600_000, 1, "incorrect"),
    review(4, base+day+600_000, 4, "correct_independent"),
    review(5, base+day+1000, 3, "correct_assisted", hintLevel=1),
    review(6, base+day+2000, 4, "correct_independent", mode="recognition"),
    review(7, base+day+3000, None, "skipped", mode="passive"),
    review(8, base+30*day, 1, "incorrect", effective=base+2*day+600_000, confusedWithUnitId="fixture-unit-v2"),
    review(9, base+300*day, 4, "correct_independent", cfg=legacy, mode=None, legacy_skew=True),
    review(10, base+3*day, 3, "correct_independent", questionRevisionId="q-rev-old"),
    review(11, base+day, 4, "correct_independent", unit="fixture-unit-v2", cfg=default),
    invalid(3,"undo"), invalid(10,"content_error"),
    review(2, base+600_000, 2, "correct_independent"),  # Occurred before several entries, delivered last.
]
journal = []
previous = None
for index, change in enumerate(changes, 1):
    cursor = f"52000000-0000-4000-8000-{index:012d}"
    journal.append({
        "changeId":f"53000000-0000-4000-8000-{index:012d}", "previousCursor":previous,
        "cursor": cursor, "change": change,
    })
    previous = cursor

# The Python oracle uses elapsed 24-hour days. Cross-midnight behavior
# within a day is tested separately by calendar-contract.json.
expected = {}
for unit, plan in [
    ("fixture-unit", [(1,base,3,.9),(2,base+600_000,2,.85),(4,base+day+600_000,4,.85),(8,base+2*day+600_000,1,.85)]),
    ("fixture-unit-v2", [(11,base+day,4,.9)]),
]:
    card = Card(card_id=1,due=utc(plan[0][1]))
    for _, at, rating, retention in plan:
        card, _ = Scheduler(enable_fuzzing=False, desired_retention=retention,
            **({"parameters": tuple(weights)} if retention == .85 else {})).review_card(card, Rating(rating), utc(at))
    expected[unit] = {
        "dueMs":int(round(card.due.timestamp()*1000)), "state":card.state.value, "learningStep":card.step or 0,
        "stability":card.stability, "difficulty":card.difficulty, "appliedIds":[event_id(row[0]) for row in plan],
    }
output.write_text(json.dumps({"oracle":"py-fsrs 6.3.3", "snapshot":{
    "schemaVersion":1, "changes":journal, "cursor":previous
}, "expected":expected, "previewAtMs":base+3*day}, indent=2)+"\n")
