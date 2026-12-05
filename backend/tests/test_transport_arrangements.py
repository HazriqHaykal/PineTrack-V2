"""
Phase 2 (Seri Nenas Farm site visit): buyer pickup and farm delivery arrangements,
collection confirmation, and their place in the batch quantity reconciliation.
"""

from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, text

from app.schema_upgrade import upgrade_schema

from tests.test_grading_yield import (  # noqa: F401 - fixtures
    auth, client, create, db_session, details, users,
)

FIVE = {"AA": 50, "A": 80, "B": 60, "C": 30, "D": 20}  # 240 kg, all marketable
TODAY = str(date.today())


def batch(client, users):
    res = create(client, users["hazriq"], kg=240, grades=FIVE)
    assert res.status_code == 201, res.text
    return res.json()["id"]


def pickup(client, user, batch_id, kg=100, **extra):
    body = {"arrangement_type": "buyer_pickup", "buyer_name": "Syarikat Buah Segar", "harvest_id": batch_id,
            "scheduled_date": TODAY, "cargo_weight_kg": kg, **extra}
    return client.post("/api/transport", headers=auth(user), json=body)


def delivery(client, user, batch_id, kg=50, **extra):
    body = {"arrangement_type": "farm_delivery", "destination": "Pasar Borong Selayang", "harvest_id": batch_id,
            "driver_name": "Ali", "vehicle_number": "JQA 1234", "scheduled_date": TODAY,
            "cargo_weight_kg": kg, **extra}
    return client.post("/api/transport", headers=auth(user), json=body)


def confirm(client, user, transport_id, kg, **extra):
    return client.post(f"/api/transport/{transport_id}/confirm-collection", headers=auth(user),
                       json={"actual_quantity_kg": kg, **extra})


def status(client, user, transport_id, new):
    return client.patch(f"/api/transport/{transport_id}/status?new_status={new}", headers=auth(user))


def quantities(client, users, batch_id):
    return details(client, users["admin"], batch_id)["quantities"]


# ── 1, 2, 3: creation and required fields ────────────────────────────────────

def test_buyer_pickup_creation_reserves_stock(client, users):
    b = batch(client, users)
    res = pickup(client, users["admin"], b, buyer_contact="012-3456789", vehicle_number="BKE 88")
    assert res.status_code == 201, res.text
    t = res.json()
    assert t["arrangement_type"] == "buyer_pickup"
    assert t["status"] == "pending"
    assert t["destination"] == "Collection at PineTrack Farm"  # the farm's location, not typed
    assert t["driver_name"] == ""  # no farm driver needed
    assert (t["buyer_name"], t["buyer_contact"], t["vehicle_number"]) == ("Syarikat Buah Segar", "012-3456789", "BKE 88")
    q = quantities(client, users, b)
    assert (q["reserved_kg"], q["available_kg"], q["collected_kg"]) == (100, 140, 0)


def test_collection_point_comes_from_farm_settings(client, users):
    res = client.put("/api/settings", headers=auth(users["admin"]), json={
        "farm_name": "Seri Nenas Farm", "farm_location": "Pontian, Johor", "timezone": "Asia/Kuala_Lumpur",
        "language": "English",
    })
    assert res.status_code == 200, res.text
    t = pickup(client, users["admin"], batch(client, users)).json()
    assert t["destination"] == "Collection at Seri Nenas Farm, Pontian, Johor"


@pytest.mark.parametrize("missing, message", [
    ("buyer_name", "buyer's name"), ("harvest_id", "harvest batch"), ("cargo_weight_kg", "planned collection quantity"),
])
def test_buyer_pickup_required_fields(client, users, missing, message):
    b = batch(client, users)
    body = {"arrangement_type": "buyer_pickup", "buyer_name": "Buyer", "harvest_id": b,
            "scheduled_date": TODAY, "cargo_weight_kg": 10}
    body.pop(missing)
    res = client.post("/api/transport", headers=auth(users["admin"]), json=body)
    assert res.status_code == 400
    assert message in res.json()["detail"]


def test_farm_delivery_creation_and_compatibility(client, users):
    b = batch(client, users)
    t = delivery(client, users["admin"], b).json()
    assert t["arrangement_type"] == "farm_delivery"
    assert t["destination"] == "Pasar Borong Selayang"
    # Older clients send no arrangement type: still a farm delivery
    res = client.post("/api/transport", headers=auth(users["admin"]), json={
        "destination": "Johor Market", "scheduled_date": TODAY})
    assert res.status_code == 201 and res.json()["arrangement_type"] == "farm_delivery"
    res = client.post("/api/transport", headers=auth(users["admin"]), json={
        "arrangement_type": "farm_delivery", "scheduled_date": TODAY})
    assert res.status_code == 400 and "Destination" in res.json()["detail"]


# ── 4, 5, 6: confirmation and partial collection ─────────────────────────────

def test_pickup_ready_then_confirmed(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b).json()
    assert status(client, users["admin"], t["id"], "ready").json()["status"] == "ready"
    assert quantities(client, users, b)["reserved_kg"] == 100  # Ready still only reserves

    res = confirm(client, users["admin"], t["id"], 100, notes="Loaded onto buyer lorry")
    assert res.status_code == 200, res.text
    done = res.json()
    assert done["status"] == "collected"
    assert done["actual_quantity_kg"] == 100 and done["cargo_weight_kg"] == 100
    assert done["confirmed_by_id"] == users["admin"].id and done["confirmed_by_name"] == "Admin"
    assert done["completed_at"] is not None and done["confirmation_notes"] == "Loaded onto buyer lorry"
    q = quantities(client, users, b)
    assert (q["reserved_kg"], q["collected_kg"], q["delivered_kg"], q["available_kg"]) == (0, 100, 0, 140)


def test_ready_stage_is_optional_and_scheduling_never_completes(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b).json()
    assert t["status"] == "pending" and t["completed_at"] is None
    # Collected is reached only by confirming, never by a plain status change
    res = status(client, users["admin"], t["id"], "collected")
    assert res.status_code == 400 and "quantity the buyer collected" in res.json()["detail"]
    assert confirm(client, users["admin"], t["id"], 100).status_code == 200  # straight from Scheduled


def test_partial_collection_releases_the_shortfall(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b, kg=100).json()
    res = confirm(client, users["admin"], t["id"], 80)
    assert res.status_code == 200, res.text
    assert (res.json()["cargo_weight_kg"], res.json()["actual_quantity_kg"]) == (100, 80)  # planned vs actual kept
    q = quantities(client, users, b)
    assert (q["reserved_kg"], q["collected_kg"], q["available_kg"]) == (0, 80, 160)

    events = client.get(f"/api/harvest/{b}/events", headers=auth(users["admin"])).json()["items"]
    collected = next(e for e in events if e["event_type"] == "transport_collected")
    assert "80 kg collected by Syarikat Buah Segar" in collected["description"]
    assert "20 kg not collected, released back to available stock" in collected["description"]


def test_collecting_more_than_planned_needs_available_stock(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b, kg=100).json()
    pickup(client, users["admin"], b, kg=140)  # the rest of the batch is reserved
    res = confirm(client, users["admin"], t["id"], 101)
    assert res.status_code == 400 and "Only 100 kg" in res.json()["detail"]
    assert quantities(client, users, b)["available_kg"] == 0  # never negative


def test_collection_time_cannot_be_in_the_future(client, users):
    t = pickup(client, users["admin"], batch(client, users)).json()
    future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    res = confirm(client, users["admin"], t["id"], 100, collected_at=future)
    assert res.status_code == 400


# ── 7: farm delivery lifecycle is unchanged ──────────────────────────────────

def test_farm_delivery_lifecycle(client, users):
    b = batch(client, users)
    t = delivery(client, users["admin"], b, kg=50).json()
    assert status(client, users["admin"], t["id"], "ready").status_code == 400  # pickup-only status
    assert confirm(client, users["admin"], t["id"], 50).status_code == 400
    assert status(client, users["admin"], t["id"], "in_transit").json()["status"] == "in_transit"
    done = status(client, users["admin"], t["id"], "delivered").json()
    assert done["actual_delivery"] == TODAY
    assert done["confirmed_by_id"] == users["admin"].id and done["completed_at"] is not None
    q = quantities(client, users, b)
    assert (q["delivered_kg"], q["collected_kg"], q["fulfilled_kg"], q["available_kg"]) == (50, 0, 50, 190)


def test_pickup_has_no_in_transit_step(client, users):
    t = pickup(client, users["admin"], batch(client, users)).json()
    assert status(client, users["admin"], t["id"], "in_transit").status_code == 400


# ── 8: cancellation and final records ────────────────────────────────────────

def test_cancelling_a_pickup_releases_its_reservation(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b).json()
    assert status(client, users["admin"], t["id"], "cancelled").json()["status"] == "cancelled"
    assert quantities(client, users, b)["available_kg"] == 240
    assert confirm(client, users["admin"], t["id"], 100).status_code == 400  # nothing to confirm


def test_confirmed_collection_is_final(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b).json()
    confirm(client, users["admin"], t["id"], 90)
    assert status(client, users["admin"], t["id"], "cancelled").status_code == 400
    assert status(client, users["admin"], t["id"], "pending").status_code == 400
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]), json={"cargo_weight_kg": 50})
    assert res.status_code == 400
    assert client.delete(f"/api/transport/{t['id']}", headers=auth(users["admin"])).status_code == 409
    assert quantities(client, users, b)["collected_kg"] == 90


def test_editing_a_scheduled_pickup_updates_its_reservation(client, users):
    b = batch(client, users)
    t = pickup(client, users["admin"], b, kg=100).json()
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]), json={"cargo_weight_kg": 200})
    assert res.status_code == 200, res.text
    assert quantities(client, users, b)["reserved_kg"] == 200
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]), json={"cargo_weight_kg": 241})
    assert res.status_code == 400


def test_type_can_change_only_while_scheduled(client, users):
    b = batch(client, users)
    t = delivery(client, users["admin"], b).json()
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]), json={"arrangement_type": "buyer_pickup"})
    assert res.status_code == 400 and "buyer's name" in res.json()["detail"]
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]),
                       json={"arrangement_type": "buyer_pickup", "buyer_name": "Kedai Ah Seng"})
    assert res.status_code == 200, res.text
    assert res.json()["destination"].startswith("Collection at")
    status(client, users["admin"], t["id"], "ready")
    res = client.patch(f"/api/transport/{t['id']}", headers=auth(users["admin"]), json={"arrangement_type": "farm_delivery"})
    assert res.status_code == 400


# ── 9, 10: allocation limits and no double subtraction ───────────────────────

def test_pickups_and_deliveries_share_the_same_stock(client, users):
    b = batch(client, users)
    pickup(client, users["admin"], b, kg=150)
    delivery(client, users["admin"], b, kg=80)
    res = pickup(client, users["admin"], b, kg=11)
    assert res.status_code == 400 and "Only 10 kg" in res.json()["detail"]
    assert delivery(client, users["admin"], b, kg=11).status_code == 400


def test_completed_quantities_are_subtracted_once_and_yield_is_unchanged(client, users):
    b = batch(client, users)
    p = pickup(client, users["admin"], b, kg=100).json()
    d = delivery(client, users["admin"], b, kg=60).json()
    confirm(client, users["admin"], p["id"], 100)
    status(client, users["admin"], d["id"], "delivered")
    q = quantities(client, users, b)
    assert (q["reserved_kg"], q["fulfilled_kg"], q["available_kg"]) == (0, 160, 80)
    # Collected and delivered fruit is still part of the batch's marketable yield
    assert q["marketable_kg"] == 240 and q["marketable_yield_percent"] == 100.0
    lifecycle = details(client, users["admin"], b)["lifecycle"]
    assert lifecycle["code"] == "partially_delivered" and "collected or delivered" in lifecycle["reason"]


# ── 12: permissions ──────────────────────────────────────────────────────────

def test_worker_permissions(client, users):
    b = batch(client, users)
    other = pickup(client, users["admin"], b, kg=20).json()
    assigned = pickup(client, users["admin"], b, kg=30, driver_id=users["arif"].id).json()

    listed = client.get("/api/transport", headers=auth(users["arif"])).json()["items"]
    assert [t["id"] for t in listed] == [assigned["id"]]
    assert client.get(f"/api/transport/{other['id']}", headers=auth(users["arif"])).status_code == 403
    assert confirm(client, users["arif"], other["id"], 20).status_code == 403

    # The assigned worker may confirm and update status, but not edit the arrangement
    res = client.patch(f"/api/transport/{assigned['id']}", headers=auth(users["arif"]), json={"buyer_name": "X"})
    assert res.status_code == 403
    res = confirm(client, users["arif"], assigned["id"], 30)
    assert res.status_code == 200 and res.json()["confirmed_by_id"] == users["arif"].id


def test_type_filter(client, users):
    b = batch(client, users)
    pickup(client, users["admin"], b, kg=10)
    delivery(client, users["admin"], b, kg=10)
    items = client.get("/api/transport?arrangement_type=buyer_pickup", headers=auth(users["admin"])).json()["items"]
    assert [t["arrangement_type"] for t in items] == ["buyer_pickup"]
    assert client.get("/api/transport?arrangement_type=boat", headers=auth(users["admin"])).status_code == 400


# ── 13: dashboard and analytics ──────────────────────────────────────────────

def test_statistics_keep_pickups_and_deliveries_apart(client, users):
    b = batch(client, users)
    p1 = pickup(client, users["admin"], b, kg=50).json()
    pickup(client, users["admin"], b, kg=20)
    d = delivery(client, users["admin"], b, kg=30).json()
    confirm(client, users["admin"], p1["id"], 45)
    status(client, users["admin"], d["id"], "delivered")

    s = client.get("/api/transport/efficiency", headers=auth(users["admin"])).json()
    assert (s["delivered"], s["collected"], s["pending"]) == (1, 1, 1)
    assert s["delivery_rate_percent"] == 100.0  # the collected pickup is not a delivery
    pk, dv = s["by_arrangement"]["buyer_pickup"], s["by_arrangement"]["farm_delivery"]
    assert (pk["scheduled"], pk["completed"], pk["collected_kg"], pk["collected_vs_planned_percent"]) == (1, 1, 45, 90.0)
    assert (dv["scheduled"], dv["completed"], dv["delivered_kg"]) == (0, 1, 30)


def test_alerts_for_overdue_and_unconfirmed_collections(client, users):
    b = batch(client, users)
    yesterday = str(date.today() - timedelta(days=1))
    pickup(client, users["admin"], b, kg=10, scheduled_date=yesterday)
    pickup(client, users["admin"], b, kg=10)  # due today, not confirmed
    delivery(client, users["admin"], b, kg=10, scheduled_date=yesterday)

    alerts = [a["msg"] for a in client.get("/api/analytics/overview", headers=auth(users["admin"])).json()["alerts"]]
    assert "1 buyer collection(s) are past their scheduled date and not collected" in alerts
    assert "1 farm delivery(ies) are past their scheduled date and not delivered" in alerts
    assert "1 buyer collection(s) due today or ready are not yet confirmed" in alerts


# ── 11: historical delivery records ──────────────────────────────────────────

OLD_TRANSPORT = """CREATE TABLE transport (
    id INTEGER PRIMARY KEY, harvest_id INTEGER, user_id INTEGER NOT NULL, driver_id INTEGER,
    destination VARCHAR(200) NOT NULL, driver_name VARCHAR(100) NOT NULL, vehicle_number VARCHAR(50) NOT NULL,
    scheduled_date DATE NOT NULL, actual_delivery DATE, cargo_weight_kg FLOAT, status VARCHAR(20), notes TEXT,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)"""


def test_migration_classifies_history_as_farm_delivery_only(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
        conn.execute(text(OLD_TRANSPORT))
        conn.execute(text("INSERT INTO transport (id, user_id, destination, driver_name, vehicle_number, scheduled_date, "
                          "actual_delivery, cargo_weight_kg, status) VALUES "
                          "(1, 1, 'KL Market', 'Ali', 'JQA 1', '2025-05-01', '2025-05-02', 100, 'delivered'), "
                          "(2, 1, 'Johor', 'Abu', 'JQA 2', '2025-06-01', NULL, 50, 'pending'), "
                          "(3, 1, '', '', '', '2025-06-02', NULL, NULL, 'cancelled')"))

    upgrade_schema(engine)
    upgrade_schema(engine)  # a second start changes nothing

    with engine.begin() as conn:
        rows = conn.execute(text("SELECT id, arrangement_type, status, cargo_weight_kg, actual_quantity_kg "
                                 "FROM transport ORDER BY id")).all()
    assert rows == [(1, "farm_delivery", "delivered", 100, None),
                    (2, "farm_delivery", "pending", 50, None),
                    (3, None, "cancelled", None, None)]  # no destination: left unclassified, not guessed
    engine.dispose()
