"""
Phase 4 (Seri Nenas Farm site visit): cause of loss, handling methods, safety
restrictions, configured recovery rates, and waste/harvest reconciliation.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, text

from app.models import Waste
from app.schema_upgrade import upgrade_schema
from app.config import settings

from tests.test_grading_yield import (  # noqa: F401 - fixtures
    auth, client, create, db_session, details, users,
)
from tests.test_waste_analysis import fake_gemini

FIVE = {"AA": 50, "A": 80, "B": 60, "C": 30, "D": 20}  # 240 kg marketable


def batch(client, users, rejected=20):
    """260 kg harvested: 240 kg graded (all marketable) + 20 kg rejected at grading (auto-logged as waste)"""
    res = create(client, users["hazriq"], kg=240 + rejected, grades=FIVE, non_marketable_kg=rejected)
    assert res.status_code == 201, res.text
    return res.json()["id"]


def log(client, user, **body):
    payload = {"waste_type": "damaged", "quantity_kg": 5, "classification": "compostable", **body}
    return client.post("/api/waste", headers=auth(user), json=payload)


def q(client, users, b):
    return details(client, users["admin"], b)["quantities"]


# ── 1, 2, 3, 4: farmer records damaged fruit, rodent cause, batch, handling ──

def test_farmer_logs_rodent_damage_after_grading(client, users):
    b = batch(client, users)
    res = log(client, users["hazriq"], harvest_id=b, loss_cause="rodent_attack", loss_stage="post_grading",
              handling_method="composting", notes="Bite marks on crowns")
    assert res.status_code == 201, res.text
    w = res.json()
    assert (w["loss_cause"], w["handling_method"], w["loss_stage"]) == ("rodent_attack", "composting", "post_grading")

    # A new loss after grading is deducted once, as batch spoilage
    qq = q(client, users, b)
    assert (qq["spoilage_kg"], qq["marketable_kg"], qq["available_kg"]) == (5, 235, 235)
    assert (qq["waste_post_grading_kg"], qq["waste_at_grading_kg"], qq["unclassified_losses_kg"]) == (5, 20, 0)
    events = client.get(f"/api/harvest/{b}/events", headers=auth(users["admin"])).json()["items"]
    assert any(e["event_type"] == "spoilage_changed" for e in events)
    assert any("cause: rodent attack" in e["description"] for e in events if e["event_type"] == "waste_recorded")


def test_worker_cannot_link_another_workers_batch(client, users):
    b = batch(client, users)
    assert log(client, users["arif"], harvest_id=b, loss_stage="post_grading").status_code == 403


@pytest.mark.parametrize("body", [
    {"loss_cause": "rodent_attack", "handling_method": "animal_feed"},
    {"loss_cause": "other_pest", "handling_method": "processing"},
    {"waste_type": "rotten", "handling_method": "animal_feed"},
    {"loss_cause": "disease_decay", "handling_method": "processing"},
    {"notes": "mouldy patches on most fruit", "waste_type": "overripe", "handling_method": "processing"},
    {"classification": "non-recyclable", "handling_method": "composting"},
])
def test_unsafe_handling_is_refused(client, users, body):
    res = log(client, users["hazriq"], **body)
    assert res.status_code == 400
    assert "not allowed" in res.json()["detail"]


def test_safe_handling_is_accepted(client, users):
    assert log(client, users["hazriq"], waste_type="unused_parts", classification="recyclable",
               handling_method="animal_feed", notes="Fresh crowns, no mould").status_code == 201
    assert log(client, users["hazriq"], loss_cause="rodent_attack", handling_method="safe_disposal").status_code == 201


# ── 9, 10, 11: reconciliation ────────────────────────────────────────────────

def test_waste_found_at_grading_explains_without_deducting(client, users):
    b = batch(client, users)  # 20 kg rejected at grading, already logged as waste
    before = q(client, users, b)
    # Nothing left to explain: a second "found at grading" record would double count
    res = log(client, users["hazriq"], harvest_id=b, loss_stage="grading", quantity_kg=1)
    assert res.status_code == 400 and "not yet explained" in res.json()["detail"]
    # Rejection recorded later on the batch can then be explained
    client.patch(f"/api/harvest/{b}", headers=auth(users["admin"]), json={"rejected_kg": 30})
    assert log(client, users["hazriq"], harvest_id=b, loss_stage="grading", quantity_kg=11).status_code == 400
    assert log(client, users["hazriq"], harvest_id=b, loss_stage="grading", quantity_kg=10).status_code == 201
    after = q(client, users, b)
    assert after["marketable_kg"] == before["marketable_kg"] - 10  # only the rejection edit deducted
    assert after["unclassified_losses_kg"] == 0 and after["waste_exceeds_losses_kg"] == 0


def test_post_grading_loss_respects_transport_commitments(client, users):
    b = batch(client, users)
    res = client.post("/api/transport", headers=auth(users["admin"]), json={
        "arrangement_type": "buyer_pickup", "buyer_name": "Kedai Ah Seng", "harvest_id": b,
        "scheduled_date": str(date.today()), "cargo_weight_kg": 240})
    assert res.status_code == 201, res.text
    res = log(client, users["hazriq"], harvest_id=b, loss_stage="post_grading", quantity_kg=1)
    assert res.status_code == 400 and "committed" in res.json()["detail"]
    assert q(client, users, b)["spoilage_kg"] == 0  # nothing half-applied
    assert len([w for w in client.get("/api/waste", headers=auth(users["admin"])).json()["items"]
                if w["loss_stage"] == "post_grading"]) == 0


def test_editing_and_deleting_post_grading_loss_keeps_stock_in_step(client, users):
    b = batch(client, users)
    w = log(client, users["hazriq"], harvest_id=b, loss_stage="post_grading", quantity_kg=5).json()
    assert client.patch(f"/api/waste/{w['id']}", headers=auth(users["admin"]), json={"quantity_kg": 8}).status_code == 200
    assert q(client, users, b)["spoilage_kg"] == 8
    # Its batch and stage stay fixed
    assert client.patch(f"/api/waste/{w['id']}", headers=auth(users["admin"]), json={"loss_stage": "operational"}).status_code == 400
    assert client.patch(f"/api/waste/{w['id']}", headers=auth(users["admin"]), json={"harvest_id": None}).status_code == 400
    # The batch cannot drop below the losses Waste Management recorded
    res = client.patch(f"/api/harvest/{b}", headers=auth(users["admin"]), json={"spoilage_kg": 3})
    assert res.status_code == 400 and "post-grading losses" in res.json()["detail"]
    assert client.delete(f"/api/waste/{w['id']}", headers=auth(users["admin"])).status_code == 204
    assert q(client, users, b)["spoilage_kg"] == 0 and q(client, users, b)["marketable_kg"] == 240


def test_operational_and_legacy_waste_never_deduct(client, users):
    b = batch(client, users)
    assert log(client, users["hazriq"], harvest_id=b, loss_stage="operational", waste_type="unused_parts",
               quantity_kg=30).status_code == 201
    assert log(client, users["hazriq"], loss_stage="operational", quantity_kg=4).status_code == 201  # unlinked
    assert log(client, users["hazriq"], harvest_id=b, quantity_kg=2).status_code == 201  # older client: no stage
    qq = q(client, users, b)
    assert qq["marketable_kg"] == 240 and qq["spoilage_kg"] == 0
    assert (qq["waste_operational_kg"], qq["waste_recorded_kg"]) == (30, 22)  # operational is not a fruit loss


def test_stage_needs_a_batch(client, users):
    assert log(client, users["hazriq"], loss_stage="post_grading").status_code == 400
    assert log(client, users["hazriq"], loss_stage="grading").status_code == 400


# ── 5, 6: suggestions and AI safety ──────────────────────────────────────────

def test_rule_suggestion_for_the_form(client, users):
    s = client.get("/api/waste/handling-suggestion", headers=auth(users["hazriq"]),
                   params={"waste_type": "damaged", "loss_cause": "rodent_attack"}).json()
    assert s["method"] == "composting" and s["source"] == "rules"
    assert set(s["restricted"]) == {"animal_feed", "processing"}
    s = client.get("/api/waste/handling-suggestion", headers=auth(users["hazriq"]),
                   params={"waste_type": "overripe"}).json()
    assert s["method"] == "processing" and s["restricted"] == {}


def test_unsafe_ai_suggestion_is_withheld(client, users, monkeypatch):
    w = log(client, users["admin"], loss_cause="rodent_attack", quantity_kg=12, notes="Rat bites").json()
    calls = fake_gemini(monkeypatch, [{
        "waste_id": w["id"], "route": "feed", "action": "Give to goats", "explanation": "Still fresh.",
        "alternatives": ["Jam", "Compost"], "warning": "", "suitable_for_reuse": True, "confidence": 0.9,
    }])
    item = client.post("/api/ai/waste-analysis", headers=auth(users["admin"]), json={"waste_ids": [w["id"]]}).json()["items"][0]
    assert item["route"] == "compost" and item["source"] == "rules" and item["safety_override"] is True
    assert "withheld" in item["warning"]
    assert all("jam" not in a.lower() and "feed" not in a.lower() for a in item["alternatives"])
    assert set(item["restricted"]) == {"animal_feed", "processing"}
    # The model saw the cause and the hard limits
    prompt = calls[0]["contents"][0]["parts"][0]["text"]
    assert "Rodent Attack" in prompt and "not_allowed_handling" in prompt
    # The analysis never changes the record
    record = client.get(f"/api/waste/{w['id']}", headers=auth(users["admin"])).json()
    assert record["handling_method"] is None


def test_safe_ai_suggestion_is_kept(client, users, monkeypatch):
    w = log(client, users["admin"], waste_type="overripe", quantity_kg=10, notes="Soft, no mould").json()
    fake_gemini(monkeypatch, [{
        "waste_id": w["id"], "route": "processing", "action": "Sell to jam maker today", "explanation": "Still sweet.",
        "alternatives": ["Vinegar"], "warning": "", "suitable_for_reuse": True, "confidence": 0.8,
    }])
    item = client.post("/api/ai/waste-analysis", headers=auth(users["admin"]), json={"waste_ids": [w["id"]]}).json()["items"][0]
    assert item["source"] == "gemini" and item["method"] == "processing" and item["safety_override"] is False


# ── 7: valuation from configured rates ───────────────────────────────────────

def test_rates_are_admin_only_and_validated(client, users):
    assert client.get("/api/waste/rates", headers=auth(users["hazriq"])).status_code == 403
    res = client.put("/api/waste/rates", headers=auth(users["admin"]),
                     json={"rates": {"composting": {"saving_per_kg": -1}}})
    assert res.status_code == 422
    rates = client.get("/api/waste/rates", headers=auth(users["admin"])).json()["rates"]
    assert all(v == {"revenue_per_kg": None, "saving_per_kg": None, "cost_per_kg": None} for v in rates.values())


def test_general_settings_save_keeps_rates(client, users):
    client.put("/api/waste/rates", headers=auth(users["admin"]), json={"rates": {"composting": {"saving_per_kg": 0.2}}})
    client.put("/api/settings", headers=auth(users["admin"]), json={
        "farm_name": "Seri Nenas Farm", "timezone": "Asia/Kuala_Lumpur", "language": "English"})
    assert client.get("/api/waste/rates", headers=auth(users["admin"])).json()["rates"]["composting"]["saving_per_kg"] == 0.2


# ── 13: statistics ───────────────────────────────────────────────────────────

def test_waste_statistics(client, users):
    b = batch(client, users)  # 20 kg damaged, found at grading, no handling recorded
    log(client, users["hazriq"], harvest_id=b, loss_stage="post_grading", loss_cause="rodent_attack",
        quantity_kg=5, handling_method="composting")
    log(client, users["hazriq"], loss_stage="operational", waste_type="unused_parts", classification="recyclable",
        quantity_kg=10, handling_method="animal_feed")
    client.put("/api/waste/rates", headers=auth(users["admin"]), json={"rates": {
        "composting": {"saving_per_kg": 0.2, "cost_per_kg": 0.05}, "animal_feed": {"revenue_per_kg": 0.3}}})

    s = client.get("/api/waste/stats", headers=auth(users["admin"])).json()
    assert s["total_waste_kg"] == 35 and s["rejected_produce_kg"] == 20
    assert s["by_cause"] == {"not_recorded": 30, "rodent_attack": 5}
    assert s["by_handling_method"] == {"not_recorded": 20, "composting": 5, "animal_feed": 10}
    assert s["top_cause"] == {"cause": "rodent_attack", "label": "Rodent Attack", "kg": 5}
    est = s["recovery_estimate"]
    # 5 x (0.2 - 0.05) + 10 x 0.3 = 0.75 + 3.00
    assert (est["records"], est["net_benefit"], est["revenue"], est["savings"], est["handling_cost"]) == (2, 3.75, 3.0, 1.0, 0.25)
    assert est["not_estimated_records"] == 1


def test_pest_and_unhandled_alerts(client, users):
    log(client, users["hazriq"], loss_cause="rodent_attack", handling_method="safe_disposal")
    log(client, users["hazriq"], loss_cause="other_pest")
    alerts = [a["msg"] for a in client.get("/api/analytics/overview", headers=auth(users["admin"])).json()["alerts"]]
    assert "Pest or rodent damage was recorded 2 times in the last 30 days (10 kg)" in alerts
    assert "1 waste record(s) from the last 30 days have no handling method recorded" in alerts


# ── 8: historical records ────────────────────────────────────────────────────

OLD_WASTE = """CREATE TABLE waste (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, harvest_id INTEGER, waste_type VARCHAR(100) NOT NULL,
    quantity_kg FLOAT NOT NULL, waste_date DATE NOT NULL, classification VARCHAR(30) NOT NULL,
    disposal_method VARCHAR(100), notes TEXT,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)"""


def test_migration_keeps_history_and_maps_known_values(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text(OLD_WASTE))
        conn.execute(text(
            "INSERT INTO waste (id, user_id, harvest_id, waste_type, quantity_kg, waste_date, classification, disposal_method, notes) VALUES "
            "(1, 1, 5, 'damaged', 5, '2025-06-01', 'compostable', NULL, 'Non-marketable fruit sorted out at harvest of batch PT-2025-001.'), "
            "(2, 1, NULL, 'rotten', 7, '2025-06-02', 'compostable', 'Composting', NULL), "
            "(3, 1, NULL, 'other', 2, '2025-06-03', 'non-recyclable', 'Biogas Production', 'misc')"))
    upgrade_schema(engine)
    upgrade_schema(engine)
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT id, disposal_method, handling_method, loss_stage, loss_cause FROM waste ORDER BY id")).all()
    assert [tuple(r) for r in rows] == [
        (1, None, None, "grading", None),            # the system's own sorted-out record
        (2, "Composting", "composting", None, None),  # a standard method named in the old text
        (3, "Biogas Production", None, None, None),   # other text kept as it was, not guessed
    ]
    engine.dispose()


def test_historical_record_still_editable(client, users, db_session):
    old = Waste(user_id=users["hazriq"].id, waste_type="other", quantity_kg=3, waste_date=date.today() - timedelta(days=200),
                classification="compostable", disposal_method="Biogas Production")
    db_session.add(old)
    db_session.commit()
    res = client.patch(f"/api/waste/{old.id}", headers=auth(users["admin"]), json={"loss_cause": "other_unknown"})
    assert res.status_code == 200 and res.json()["disposal_method"] == "Biogas Production"


@pytest.fixture(autouse=True)
def _no_gemini(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
