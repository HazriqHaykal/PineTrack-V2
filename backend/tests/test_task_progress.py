"""
Phase 3 (Seri Nenas Farm site visit): admin assigns post-harvest tasks, workers
report progress, the admin monitors. Overdue uses the farm timezone.
"""

from datetime import date, datetime, time, timedelta

import pytest
from sqlalchemy import create_engine, text

from app.models import Schedule, Transport, User
from app.schema_upgrade import upgrade_schema
from app.services import schedule_service
from app.services.schedule_service import FARM_TZ, is_overdue

from tests.test_grading_yield import (  # noqa: F401 - fixtures
    auth, client, create, db_session, details, users,
)


def today():
    return schedule_service.farm_today()


def task(client, admin, worker, **extra):
    body = {"title": "Sort Block A-3 fruit", "task_type": "sorting_grading", "assigned_date": str(today()),
            "worker_id": worker.id, "priority": "medium", **extra}
    return client.post("/api/schedule", headers=auth(admin), json=body)


# ── 1, 2, 3: creation ────────────────────────────────────────────────────────

def test_admin_creates_and_assigns_a_task(client, users):
    res = task(client, users["admin"], users["hazriq"], priority="high", scheduled_time="08:00", due_time="12:00",
               details="Use the new crates")
    assert res.status_code == 201, res.text
    t = res.json()
    assert (t["title"], t["task_type"], t["priority"], t["status"]) == ("Sort Block A-3 fruit", "sorting_grading", "high", "pending")
    assert (t["worker_id"], t["worker_name"]) == (users["hazriq"].id, "Hazriq")
    assert t["created_by_id"] == users["admin"].id and t["created_by_name"] == "Admin"
    assert t["started_at"] is None and t["completed_at"] is None


def test_assigned_worker_is_validated(client, users, db_session):
    assert task(client, users["admin"], users["hazriq"], worker_id=9999).status_code == 400
    users["arif"].is_active = False
    db_session.commit()
    res = task(client, users["admin"], users["arif"])
    assert res.status_code == 400 and "deactivated" in res.json()["detail"]


def test_tasks_cannot_be_created_already_completed(client, users):
    res = task(client, users["admin"], users["hazriq"], status="completed")
    assert res.status_code == 400


def test_workers_cannot_create_tasks(client, users):
    assert task(client, users["hazriq"], users["hazriq"]).status_code == 403


# ── 4: visibility ────────────────────────────────────────────────────────────

def test_worker_sees_only_own_tasks(client, users):
    mine = task(client, users["admin"], users["hazriq"]).json()
    theirs = task(client, users["admin"], users["arif"]).json()
    items = client.get("/api/schedule", headers=auth(users["hazriq"])).json()["items"]
    assert [t["id"] for t in items] == [mine["id"]]
    assert client.get(f"/api/schedule/{theirs['id']}", headers=auth(users["hazriq"])).status_code == 403
    assert client.post(f"/api/schedule/{theirs['id']}/complete", headers=auth(users["hazriq"])).status_code == 403


# ── 5, 6, 7, 8: progress ─────────────────────────────────────────────────────

def test_start_then_complete_with_notes(client, users):
    t = task(client, users["admin"], users["hazriq"]).json()
    started = client.post(f"/api/schedule/{t['id']}/start", headers=auth(users["hazriq"])).json()
    assert started["status"] == "in_progress" and started["started_at"] is not None

    res = client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["hazriq"]),
                      json={"notes": "Sorting completed"})
    assert res.status_code == 200, res.text
    done = res.json()
    assert done["status"] == "completed"
    assert done["completion_notes"] == "Sorting completed"
    assert done["completed_by_id"] == users["hazriq"].id and done["completed_by_name"] == "Hazriq"
    assert done["completed_at"] is not None and done["started_at"] == started["started_at"]


def test_direct_completion_without_start(client, users):
    t = task(client, users["admin"], users["hazriq"]).json()
    done = client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["hazriq"])).json()
    assert done["status"] == "completed"
    assert done["started_at"] is None  # not invented
    assert done["completion_notes"] is None  # notes are optional


def test_completion_is_recorded_once(client, users):
    t = task(client, users["admin"], users["hazriq"]).json()
    first = client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["hazriq"]), json={"notes": "a"}).json()
    again = client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["hazriq"]), json={"notes": "b"}).json()
    assert again["completed_at"] == first["completed_at"] and again["completion_notes"] == "a"


@pytest.mark.parametrize("start, target", [
    ("completed", "pending"), ("completed", "in_progress"), ("in_progress", "pending"), ("pending", "cancelled"),
])
def test_worker_transitions_are_validated(client, users, start, target):
    t = task(client, users["admin"], users["hazriq"]).json()
    if start != "pending":
        client.patch(f"/api/schedule/{t['id']}/status", headers=auth(users["hazriq"]), params={"new_status": start})
    res = client.patch(f"/api/schedule/{t['id']}/status", headers=auth(users["hazriq"]), params={"new_status": target})
    assert res.status_code == 400


def test_admin_can_cancel_and_reopen_but_not_undo_completion(client, users):
    t = task(client, users["admin"], users["hazriq"]).json()
    admin = auth(users["admin"])
    assert client.patch(f"/api/schedule/{t['id']}/status", headers=admin, params={"new_status": "cancelled"}).status_code == 200
    assert client.patch(f"/api/schedule/{t['id']}/status", headers=admin, params={"new_status": "pending"}).status_code == 200
    client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["hazriq"]))
    assert client.patch(f"/api/schedule/{t['id']}/status", headers=admin, params={"new_status": "pending"}).status_code == 400
    assert client.put(f"/api/schedule/{t['id']}", headers=admin, json={"status": "in_progress"}).status_code == 400


def test_reassignment(client, users):
    t = task(client, users["admin"], users["hazriq"]).json()
    res = client.post(f"/api/schedule/{t['id']}/assign", headers=auth(users["admin"]), params={"worker_id": users["arif"].id})
    assert res.status_code == 200 and res.json()["worker_id"] == users["arif"].id
    client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["arif"]))
    res = client.post(f"/api/schedule/{t['id']}/assign", headers=auth(users["admin"]), params={"worker_id": users["hazriq"].id})
    assert res.status_code == 400


# ── 9: monitoring ────────────────────────────────────────────────────────────

def test_progress_overview(client, users, db_session):
    a = task(client, users["admin"], users["hazriq"]).json()
    task(client, users["admin"], users["hazriq"])
    c = task(client, users["admin"], users["arif"]).json()
    old = task(client, users["admin"], users["arif"], assigned_date=str(today() - timedelta(days=2))).json()
    cancelled = task(client, users["admin"], users["arif"]).json()
    client.post(f"/api/schedule/{a['id']}/complete", headers=auth(users["hazriq"]))
    client.post(f"/api/schedule/{c['id']}/start", headers=auth(users["arif"]))
    client.patch(f"/api/schedule/{cancelled['id']}/status", headers=auth(users["admin"]), params={"new_status": "cancelled"})

    p = client.get("/api/schedule/stats/progress?period=7d", headers=auth(users["admin"])).json()
    assert p["start_date"] == str(today() - timedelta(days=6)) and p["end_date"] == str(today())
    assert {k: p["totals"][k] for k in ("assigned", "completed", "in_progress", "pending", "overdue")} == \
        {"assigned": 4, "completed": 1, "in_progress": 1, "pending": 2, "overdue": 1}
    assert p["totals"]["completion_rate_percent"] == 25.0
    rows = {r["name"]: r for r in p["workers"]}
    assert (rows["Hazriq"]["assigned"], rows["Hazriq"]["completion_rate_percent"]) == (2, 50.0)
    assert (rows["Arif"]["overdue"], rows["Arif"]["in_progress"]) == (1, 1)
    assert client.get("/api/schedule/stats/progress?period=year", headers=auth(users["admin"])).status_code == 400
    assert client.get("/api/schedule/stats/progress", headers=auth(users["hazriq"])).status_code == 403
    assert old["id"]


# ── 11: overdue rule (Asia/Kuala_Lumpur) ─────────────────────────────────────

def _t(day, due=None, status="pending"):
    return Schedule(assigned_date=day, due_time=due, status=status)


def test_overdue_rule():
    now = datetime(2026, 12, 1, 14, 30, tzinfo=FARM_TZ)
    d = now.date()
    assert not is_overdue(_t(d), now)                         # date only: due by the end of today
    assert is_overdue(_t(d - timedelta(days=1)), now)         # yesterday, still open
    assert is_overdue(_t(d, time(14, 0)), now)                # complete-by time passed
    assert not is_overdue(_t(d, time(15, 0)), now)            # not yet
    assert not is_overdue(_t(d + timedelta(days=1)), now)     # future never overdue
    assert not is_overdue(_t(d - timedelta(days=3), status="completed"), now)
    assert not is_overdue(_t(d - timedelta(days=3), status="cancelled"), now)


def test_overdue_uses_farm_time_not_utc(monkeypatch):
    # 00:30 on 2 Dec in Kuala Lumpur is still 1 Dec in UTC
    fake = datetime(2026, 12, 2, 0, 30, tzinfo=FARM_TZ)
    monkeypatch.setattr(schedule_service, "farm_now", lambda: fake)
    assert is_overdue(_t(date(2026, 12, 1)))


def test_overdue_flag_and_dashboard_alerts(client, users, db_session):
    task(client, users["admin"], users["hazriq"], assigned_date=str(today() - timedelta(days=1)))
    task(client, users["admin"], users["hazriq"], priority="high")
    task(client, users["admin"], users["arif"])
    users["arif"].is_active = False
    db_session.commit()

    items = client.get("/api/schedule", headers=auth(users["admin"])).json()["items"]
    assert sorted(t["is_overdue"] for t in items) == [False, False, True]

    alerts = [a["msg"] for a in client.get("/api/analytics/overview", headers=auth(users["admin"])).json()["alerts"]]
    assert "1 post-harvest task(s) are overdue" in alerts
    assert "1 high-priority task(s) due by today have not been started" in alerts
    assert "1 open task(s) are assigned to deactivated accounts and need reassignment" in alerts


# ── 12, 13: linked records stay independent ──────────────────────────────────

FIVE = {"AA": 50, "A": 80, "B": 60, "C": 30, "D": 20}


def test_linked_records_and_independence(client, users, db_session):
    batch = create(client, users["hazriq"], kg=240, grades=FIVE).json()
    pickup = client.post("/api/transport", headers=auth(users["admin"]), json={
        "arrangement_type": "buyer_pickup", "buyer_name": "Kedai Ah Seng", "harvest_id": batch["id"],
        "scheduled_date": str(today()), "cargo_weight_kg": 100,
    }).json()

    t = task(client, users["admin"], users["arif"], task_type="pickup_preparation",
             harvest_id=batch["id"], transport_id=pickup["id"]).json()
    assert (t["batch_number"], t["transport_label"], t["transport_arrangement_type"]) == \
        (batch["batch_number"], "Pickup by Kedai Ah Seng", "buyer_pickup")

    client.post(f"/api/schedule/{t['id']}/complete", headers=auth(users["arif"]), json={"notes": "Crates ready"})
    # The pickup is still only scheduled and the farmer's grading is untouched
    assert client.get(f"/api/transport/{pickup['id']}", headers=auth(users["admin"])).json()["status"] == "pending"
    after = details(client, users["admin"], batch["id"])
    assert after["batch"]["grade_quantities"] == batch["grade_quantities"]
    assert after["quantities"]["reserved_kg"] == 100

    # A linked record cannot be deleted out from under the task
    assert client.delete(f"/api/transport/{pickup['id']}", headers=auth(users["admin"])).status_code == 409


def test_links_are_validated(client, users):
    assert task(client, users["admin"], users["hazriq"], harvest_id=9999).status_code == 400
    assert task(client, users["admin"], users["hazriq"], transport_id=9999).status_code == 400
    a = create(client, users["hazriq"], kg=240, grades=FIVE).json()
    b = create(client, users["hazriq"], kg=240, grades=FIVE).json()
    d = client.post("/api/transport", headers=auth(users["admin"]), json={
        "arrangement_type": "farm_delivery", "destination": "KL", "harvest_id": a["id"],
        "scheduled_date": str(today()), "cargo_weight_kg": 10,
    }).json()
    res = task(client, users["admin"], users["hazriq"], harvest_id=b["id"], transport_id=d["id"])
    assert res.status_code == 400 and "different harvest batch" in res.json()["detail"]


# ── 14: existing records ─────────────────────────────────────────────────────

def test_historical_task_keeps_working(client, users, db_session):
    old = Schedule(worker_id=users["hazriq"].id, task_type="maintenance", assigned_date=date(2025, 1, 5),
                   status="completed", details="Old task")
    db_session.add(old)
    db_session.commit()
    t = client.get(f"/api/schedule/{old.id}", headers=auth(users["admin"])).json()
    assert (t["title"], t["completed_at"], t["is_overdue"]) == (None, None, False)  # nothing invented


OLD_SCHEDULES = """CREATE TABLE schedules (
    id INTEGER PRIMARY KEY, worker_id INTEGER NOT NULL, task_type VARCHAR(50) NOT NULL, assigned_date DATE NOT NULL,
    scheduled_time TIME, priority VARCHAR(20), status VARCHAR(20), details TEXT,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)"""


def test_migration_adds_columns_and_keeps_tasks(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text(OLD_SCHEDULES))
        conn.execute(text("INSERT INTO schedules (id, worker_id, task_type, assigned_date, priority, status, details) "
                          "VALUES (7, 1, 'packaging', '2025-06-01', 'high', 'completed', 'Pack batch')"))
    upgrade_schema(engine)
    upgrade_schema(engine)
    with engine.begin() as conn:
        row = conn.execute(text("SELECT id, task_type, status, title, started_at, completed_at, completion_notes "
                                "FROM schedules")).one()
    assert tuple(row) == (7, "packaging", "completed", None, None, None, None)
    engine.dispose()
