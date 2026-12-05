"""
Phase 1 (Seri Nenas Farm site visit): five-grade system (AA-D), partial
classification, optional quality measurements and waste integration.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, inspect, text

from app.models import Harvest, HarvestGrade, MarketabilityPolicy, Waste
from app.schema_upgrade import upgrade_schema
from app.services.yield_calc import compute_yield

# Fixtures and helpers are shared with the FR08/FR09 tests
from tests.test_grading_yield import (  # noqa: F401
    auth, client, create, db_session, details, transport, users,
)

FIVE = {"AA": 50, "A": 80, "B": 60, "C": 30, "D": 20}  # 240 kg


# ── 1, 2, 5: five grades, all marketable ─────────────────────────────────────

def test_farmer_records_all_five_grades(client, users):
    res = create(client, users["hazriq"], kg=240, grades=FIVE)
    assert res.status_code == 201, res.text
    h = res.json()
    assert h["grade_quantities"] == {"AA": 50.0, "A": 80.0, "B": 60.0, "C": 30.0, "D": 20.0}
    assert list(h["grade_quantities"]) == ["AA", "A", "B", "C", "D"]  # best grade first
    assert h["marketable_grades"] == ["AA", "A", "B", "C", "D"]
    # Grade D is marketable: nothing is lost just because a grade is low
    assert h["marketable_yield_kg"] == 240.0
    assert h["marketable_yield_percent"] == 100.0
    assert h["pending_classification_kg"] == 0.0
    assert h["harvest_status"] == "graded"


def test_single_aa_batch_is_labelled_aa(client, users):
    h = create(client, users["hazriq"], kg=40, grades={"AA": 40}).json()
    assert h["quality_grade"] == "AA"


# ── 3, 4, 5, 9: rejected, pending and the reconciliation ─────────────────────

def test_partial_classification_and_reconciliation(client, users):
    """Total = Marketable + Damaged/Rejected + Pending; yield over the full harvest"""
    h = create(client, users["hazriq"], kg=300, grades=FIVE, non_marketable_kg=20).json()
    assert h["rejected_at_sorting_kg"] == 20.0
    assert h["pending_classification_kg"] == 40.0
    assert h["marketable_yield_kg"] == 240.0
    assert h["marketable_yield_percent"] == 80.0  # 240 / 300
    assert h["harvest_status"] == "pending"  # not fully classified yet
    assert h["marketable_yield_kg"] + h["rejected_at_sorting_kg"] + h["pending_classification_kg"] == 300.0

    q = details(client, users["admin"], h["id"])["quantities"]
    assert q["marketable_kg"] == 240.0
    assert q["pending_classification_kg"] == 40.0
    assert q["available_kg"] == 240.0

    # Transport is allocated from marketable stock only, never from pending kg
    res = client.post("/api/transport", headers=auth(users["admin"]), json={
        "harvest_id": h["id"], "destination": "Market", "scheduled_date": str(date.today()), "cargo_weight_kg": 241,
    })
    assert res.status_code == 400
    transport(client, users["admin"], h["id"], 240)

    # Grading the pending 40 kg later makes it marketable and completes the batch
    res = client.patch(f"/api/harvest/{h['id']}", headers=auth(users["hazriq"]), json={
        "grades": {**FIVE, "A": 120}, "non_marketable_kg": 20,
    })
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["pending_classification_kg"] == 0.0
    assert body["marketable_yield_kg"] == 280.0
    assert body["harvest_status"] == "graded"


def test_classified_quantities_cannot_exceed_harvest(client, users):
    res = create(client, users["hazriq"], kg=200, grades=FIVE)
    assert res.status_code == 400
    assert "more than the harvested quantity" in res.json()["detail"]
    res = create(client, users["hazriq"], kg=250, grades=FIVE, non_marketable_kg=20)
    assert res.status_code == 400


def test_pending_is_reported_in_farm_statistics(client, users):
    create(client, users["hazriq"], kg=300, grades=FIVE, non_marketable_kg=20)
    g = client.get("/api/harvest/statistics/summary", headers=auth(users["admin"])).json()["grading"]
    assert g["pending_kg"] == 40.0
    assert g["marketable_yield_percent"] == 80.0
    assert g["grade_kg"]["AA"] == 50.0


# ── 6, 8: optional quality measurements ──────────────────────────────────────

def test_quality_measurements_are_optional(client, users):
    h = create(client, users["hazriq"], kg=240, grades=FIVE).json()
    assert h["maturity_index"] is None
    assert h["brix"] is None
    assert h["hormone_application_date"] is None


def test_quality_measurements_save_and_admin_sees_them(client, users):
    hormone = date.today() - timedelta(days=150)
    h = create(client, users["hazriq"], kg=240, grades=FIVE,
               maturity_index=" 3 ", brix=14.25, hormone_application_date=str(hormone)).json()
    assert h["maturity_index"] == "3"
    assert h["brix"] == 14.25
    assert h["hormone_application_date"] == str(hormone)

    batch = details(client, users["admin"], h["id"])["batch"]
    assert (batch["maturity_index"], batch["brix"], batch["hormone_application_date"]) == ("3", 14.25, str(hormone))

    # Update one value; leaving the others out keeps them, null clears one
    res = client.patch(f"/api/harvest/{h['id']}", headers=auth(users["hazriq"]), json={"brix": 15.5})
    assert res.json()["brix"] == 15.5 and res.json()["maturity_index"] == "3"
    res = client.patch(f"/api/harvest/{h['id']}", headers=auth(users["hazriq"]), json={"maturity_index": None})
    assert res.json()["maturity_index"] is None and res.json()["brix"] == 15.5

    events = client.get(f"/api/harvest/{h['id']}/events", headers=auth(users["admin"])).json()["items"]
    assert any(e["event_type"] == "quality_updated" and "Brix: 15.5" in e["description"] for e in events)


@pytest.mark.parametrize("extra, message", [
    ({"brix": -1}, None),
    ({"brix": 85}, None),
    ({"hormone_application_date": str(date.today() + timedelta(days=1))}, "future"),
    ({"maturity_index": "x" * 21}, None),
])
def test_invalid_quality_measurements_are_rejected(client, users, extra, message):
    res = create(client, users["hazriq"], kg=240, grades=FIVE, **extra)
    assert res.status_code in (400, 422), res.text
    if message:
        assert message in res.json()["detail"]


def test_hormone_date_cannot_follow_the_harvest(client, users):
    res = create(client, users["hazriq"], kg=240, grades=FIVE,
                 harvest_date=str(date.today() - timedelta(days=10)),
                 hormone_application_date=str(date.today() - timedelta(days=2)))
    assert res.status_code == 400
    assert "after the harvest date" in res.json()["detail"]


# ── 7: historical A-D batches ────────────────────────────────────────────────

def test_historical_four_grade_batch_is_unchanged(client, users, db_session):
    """Graded on A-D before AA existed: no AA invented, nothing pending, same yield"""
    h = Harvest(user_id=users["hazriq"].id, batch_number="PT-2025-001", field_name="Block A-1",
                harvest_date=date(2025, 6, 1), quantity_kg=200, quality_grade="mixed", ripeness_level=7,
                harvest_status="graded", spoilage_kg=0, rejected_kg=10)
    h.grades = [HarvestGrade(grade=g, quantity_kg=q, is_marketable=True)
                for g, q in {"A": 100, "B": 60, "C": 20, "D": 10}.items()]
    db_session.add(h)
    db_session.commit()

    body = client.get(f"/api/harvest/{h.id}", headers=auth(users["admin"])).json()
    assert body["grade_quantities"] == {"A": 100.0, "B": 60.0, "C": 20.0, "D": 10.0}
    assert body["rejected_at_sorting_kg"] == 10.0  # inferred, as before
    assert body["pending_classification_kg"] == 0.0
    assert body["marketable_yield_kg"] == 190.0
    assert body["ripeness_level"] == 7  # the old measurement is kept

    grading = details(client, users["admin"], h.id)["grading"]
    assert [r["grade"] for r in grading["grades"]] == ["A", "B", "C", "D"]


def test_compute_yield_without_stored_sorting_matches_the_old_formula():
    old = compute_yield(200, 0, 10, [("A", 100, True), ("B", 60, True), ("C", 20, True), ("D", 10, True)])
    assert (old["marketable"], old["rejected_at_sorting"], old["pending"]) == (190, 10, 0)
    new = compute_yield(200, 0, 10, [("AA", 0, True), ("A", 100, True)], None, 10)
    assert (new["marketable"], new["rejected_at_sorting"], new["pending"]) == (100, 10, 90)


# ── Marketability policy gains AA once ───────────────────────────────────────

def test_existing_four_grade_policy_gains_aa_as_a_new_version(client, users, db_session):
    db_session.add(MarketabilityPolicy(marketable_grades="A,B,C", note="Older policy"))
    db_session.commit()

    policy = client.get("/api/harvest/policy/marketability", headers=auth(users["hazriq"])).json()
    assert policy["version"] == 2
    assert policy["marketable_grades"] == ["AA", "A", "B", "C"]  # D stays excluded as the admin chose

    # An admin may later exclude AA; it is not added back
    res = client.put("/api/harvest/policy/marketability", headers=auth(users["admin"]),
                     json={"marketable_grades": ["A", "B", "C", "D"]})
    assert res.json()["marketable_grades"] == ["A", "B", "C", "D"]
    again = client.get("/api/harvest/policy/marketability", headers=auth(users["admin"])).json()
    assert again["version"] == 3 and again["marketable_grades"] == ["A", "B", "C", "D"]


# ── 10: waste is never double counted ────────────────────────────────────────

def test_rejected_kg_logged_once_and_not_subtracted_twice(client, users, db_session):
    h = create(client, users["hazriq"], kg=260, grades=FIVE, non_marketable_kg=20).json()
    waste = db_session.query(Waste).filter(Waste.harvest_id == h["id"]).all()
    assert [w.quantity_kg for w in waste] == [20.0]
    q = details(client, users["admin"], h["id"])["quantities"]
    assert q["marketable_kg"] == 240.0
    assert q["waste_recorded_kg"] == 20.0 and q["unclassified_losses_kg"] == 0.0


def test_farmer_can_record_the_rejection_in_waste_management_instead(client, users, db_session):
    h = create(client, users["hazriq"], kg=260, grades=FIVE, non_marketable_kg=20,
               log_rejected_as_waste=False).json()
    assert db_session.query(Waste).filter(Waste.harvest_id == h["id"]).count() == 0
    assert details(client, users["admin"], h["id"])["quantities"]["unclassified_losses_kg"] == 20.0

    # The convenient action: the waste form, with this batch selected
    res = client.post("/api/waste", headers=auth(users["hazriq"]), json={
        "harvest_id": h["id"], "waste_type": "damaged", "quantity_kg": 20,
        "classification": "compostable", "disposal_method": "Composting",
    })
    assert res.status_code == 201, res.text
    q = details(client, users["admin"], h["id"])["quantities"]
    assert q["marketable_kg"] == 240.0  # unchanged: the waste classifies the rejection
    assert q["unclassified_losses_kg"] == 0.0


def test_waste_linked_to_a_batch_cannot_exceed_its_harvest(client, users):
    h = create(client, users["hazriq"], kg=260, grades=FIVE, non_marketable_kg=20).json()
    body = {"harvest_id": h["id"], "waste_type": "rotten", "classification": "compostable"}
    res = client.post("/api/waste", headers=auth(users["hazriq"]), json={**body, "quantity_kg": 241})
    assert res.status_code == 400
    assert "at most 240 kg more" in res.json()["detail"]
    ok = client.post("/api/waste", headers=auth(users["hazriq"]), json={**body, "quantity_kg": 10})
    assert ok.status_code == 201

    # Editing a record is checked the same way, without counting the record twice
    res = client.patch(f"/api/waste/{ok.json()['id']}", headers=auth(users["admin"]), json={"quantity_kg": 240})
    assert res.status_code == 200, res.text
    res = client.patch(f"/api/waste/{ok.json()['id']}", headers=auth(users["admin"]), json={"quantity_kg": 241})
    assert res.status_code == 400


# ── Migration of an existing database ────────────────────────────────────────

OLD_HARVEST = """CREATE TABLE harvest (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, batch_number VARCHAR(50) NOT NULL,
    field_name VARCHAR(100) NOT NULL, harvest_date DATE NOT NULL, quantity_kg FLOAT NOT NULL,
    quality_grade VARCHAR(20), ripeness_level FLOAT, harvest_status VARCHAR(20) NOT NULL,
    spoilage_kg FLOAT NOT NULL, rejected_kg FLOAT NOT NULL, notes TEXT,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)"""

OLD_GRADES = """CREATE TABLE harvest_grades (
    id INTEGER NOT NULL, harvest_id INTEGER NOT NULL, grade VARCHAR(1) NOT NULL, quantity_kg FLOAT NOT NULL,
    is_marketable BOOLEAN NOT NULL, policy_id INTEGER,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_harvest_grades_harvest_grade UNIQUE (harvest_id, grade),
    CONSTRAINT ck_harvest_grades_quantity_nonnegative CHECK (quantity_kg >= 0),
    CONSTRAINT ck_harvest_grades_grade CHECK (grade IN ('A', 'B', 'C', 'D')))"""


def test_schema_upgrade_keeps_existing_rows_and_allows_aa(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text(OLD_HARVEST))
        conn.execute(text(OLD_GRADES))
        conn.execute(text("CREATE INDEX ix_harvest_grades_harvest_id ON harvest_grades (harvest_id)"))
        conn.execute(text("INSERT INTO harvest VALUES (1, 1, 'PT-2025-001', 'Block A', '2025-06-01', 200, "
                          "'mixed', 7, 'graded', 0, 0, NULL, '2025-06-01', '2025-06-01')"))
        for i, (g, q) in enumerate({"A": 100, "B": 60, "C": 25, "D": 15}.items(), start=1):
            conn.execute(text(f"INSERT INTO harvest_grades (id, harvest_id, grade, quantity_kg, is_marketable) "
                              f"VALUES ({i}, 1, '{g}', {q}, 1)"))
        with pytest.raises(Exception):
            with conn.begin_nested():
                conn.execute(text("INSERT INTO harvest_grades (harvest_id, grade, quantity_kg, is_marketable) "
                                  "VALUES (1, 'AA', 1, 1)"))

    upgrade_schema(engine)
    upgrade_schema(engine)  # a second start changes nothing

    columns = {c["name"] for c in inspect(engine).get_columns("harvest")}
    assert {"maturity_index", "hormone_application_date", "brix", "sorted_out_kg"} <= columns
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT grade, quantity_kg FROM harvest_grades ORDER BY id")).all()
        assert rows == [("A", 100), ("B", 60), ("C", 25), ("D", 15)]
        assert conn.execute(text("SELECT ripeness_level, sorted_out_kg FROM harvest")).one() == (7, None)
        conn.execute(text("INSERT INTO harvest_grades (harvest_id, grade, quantity_kg, is_marketable) "
                          "VALUES (1, 'AA', 0, 1)"))
        with pytest.raises(Exception):
            with conn.begin_nested():
                conn.execute(text("INSERT INTO harvest_grades (harvest_id, grade, quantity_kg, is_marketable) "
                                  "VALUES (1, 'E', 1, 1)"))
    engine.dispose()
