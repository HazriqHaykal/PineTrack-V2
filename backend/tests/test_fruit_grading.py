"""
Semi-automatic per-fruit grading: suggestion rules, batch totals, waste on
finish / reopen, and permissions.
"""

import pytest

from app.models import Waste
from app.services import fruit_grading_rules as R

from tests.test_grading_yield import (  # noqa: F401 - fixtures
    auth, client, create, db_session, details, transport, users,
)

RULES = R.PROPOSED_RULES


def s(weight, sunburn=0, look=0, shape=0, defects=(), rules=RULES):
    return R.suggest_grade(rules, weight, sunburn, look, shape, list(defects))


# ── Suggestion rules (pure) ──────────────────────────────────────────────────

@pytest.mark.parametrize("weight,grade", [
    (2.0, "AA"), (2.5, "AA"), (1.99, "A"), (1.5, "A"), (1.49, "B"), (1.1, "B"),
    (1.09, "C"), (0.8, "C"), (0.79, "D"), (0.3, "D"),
])
def test_weight_sets_the_starting_grade(weight, grade):
    assert s(weight)["grade"] == grade


@pytest.mark.parametrize("sunburn,grade", [
    (5, "AA"), (6, "A"), (10, "A"), (11, "B"), (15, "B"), (16, "C"), (25, "C"), (26, "D"), (35, "D"), (36, "rejected"),
])
def test_sunburn_lowers_the_grade(sunburn, grade):
    assert s(2.4, sunburn=sunburn)["grade"] == grade


@pytest.mark.parametrize("look,shape,grade", [
    (0, 0, "AA"), (1, 0, "A"), (2, 0, "C"), (0, 1, "B"), (1, 1, "B"), (2, 1, "C"), (0, 2, "D"), (2, 2, "D"),
])
def test_look_and_shape_lower_the_grade(look, shape, grade):
    assert s(2.4, look=look, shape=shape)["grade"] == grade


def test_defects_never_raise_a_light_fruit():
    # Weight caps the grade: a perfect 1.2 kg fruit is still B
    assert s(1.2)["grade"] == "B"


@pytest.mark.parametrize("defect", list(R.DEFECTS))
def test_each_severe_defect_rejects(defect):
    out = s(2.4, defects=[defect])
    assert out["grade"] == "rejected"
    assert R.DEFECTS[defect] in out["reason"]


def test_reason_names_the_failed_check_of_the_grade_above():
    assert s(1.7, sunburn=12)["reason"] == "Not A: sunburn over 10%."
    assert s(2.1)["reason"] == "Passes every Grade AA check."


def test_no_suggestion_without_complete_rules():
    rules = {g: dict(v) for g, v in RULES.items()}
    rules["B"]["max_sunburn_percent"] = None
    out = s(2.4, rules=rules)
    assert out["grade"] is None and "not complete" in out["reason"]
    # Not even a rejection is suggested: the worker decides
    assert s(2.4, defects=["rot"], rules=rules)["grade"] is None


def test_no_suggestion_when_no_grade_fits():
    rules = {g: dict(v) for g, v in RULES.items()}
    rules["D"]["min_weight_kg"] = 0.5
    assert s(0.4, rules=rules)["grade"] is None


def test_insect_and_rodent_bites_have_their_own_loss_causes():
    assert R.waste_for(["rodent_bite"]) == ("damaged", "rodent_attack")
    assert R.waste_for(["insect_bite"]) == ("damaged", "other_pest")
    assert R.waste_for(["rot", "rodent_bite"]) == ("damaged", "rodent_attack")  # pests first
    assert R.waste_for([]) == ("damaged", "other_unknown")


def test_rules_must_nest():
    rules = {g: dict(v) for g, v in RULES.items()}
    rules["B"]["min_weight_kg"] = 1.6
    with pytest.raises(ValueError, match="Grade B minimum weight"):
        R.validate_rules(rules)
    rules = {g: dict(v) for g, v in RULES.items()}
    rules["C"]["max_sunburn_percent"] = 12
    with pytest.raises(ValueError, match="stricter"):
        R.validate_rules(rules)


# ── API helpers ──────────────────────────────────────────────────────────────

def batch(client, user, kg=10.0):
    res = create(client, user, kg=kg, grades=None)
    assert res.status_code == 201, res.text
    return res.json()["id"]


def fruit(client, user, b, weight, grade, **extra):
    body = {"weight_kg": weight, "final_grade": grade, **extra}
    return client.post(f"/api/fruit-grading/batches/{b}/fruit", headers=auth(user), json=body)


def ok(res, code=(200, 201)):
    assert res.status_code in code, res.text
    return res.json()


def tot(state):
    return {t["grade"]: (t["count"], t["kg"]) for t in state["totals"]}


# ── Rules in Settings ────────────────────────────────────────────────────────

def test_rules_default_to_proposed_values_labelled_unconfirmed(client, users):
    r = ok(client.get("/api/fruit-grading/rules", headers=auth(users["hazriq"])))
    assert r["grades"]["AA"] == {"min_weight_kg": 2.0, "max_sunburn_percent": 5, "max_look": 0, "max_shape": 0}
    assert r["confirmed"] is False and r["note"] == "Proposed values - not yet confirmed by the farm"


def test_only_admin_changes_rules(client, users):
    body = {"grades": RULES, "confirmed": True}
    assert client.put("/api/fruit-grading/rules", headers=auth(users["hazriq"]), json=body).status_code == 403
    r = ok(client.put("/api/fruit-grading/rules", headers=auth(users["admin"]), json=body))
    assert r["confirmed"] is True and r["note"] is None


def test_cleared_rule_stops_suggestions(client, users):
    grades = {g: dict(v) for g, v in RULES.items()}
    grades["A"]["min_weight_kg"] = None
    ok(client.put("/api/fruit-grading/rules", headers=auth(users["admin"]), json={"grades": grades}))
    out = ok(client.post("/api/fruit-grading/suggest", headers=auth(users["hazriq"]), json={"weight_kg": 2.2}))
    assert out["grade"] is None
    b = batch(client, users["hazriq"])
    st = ok(fruit(client, users["hazriq"], b, 2.2, "AA"))
    assert st["fruit"][0]["suggested_grade"] is None and st["fruit"][0]["final_grade"] == "AA"


# ── Totals feed the existing batch figures ───────────────────────────────────

def test_fruit_add_up_into_batch_grades_once(client, users):
    w = users["hazriq"]
    b = batch(client, w, kg=10)
    ok(fruit(client, w, b, 2.1, "AA"))
    ok(fruit(client, w, b, 1.6, "A", sunburn_percent=12))  # suggested B, worker chose A
    ok(fruit(client, w, b, 1.2, "B"))
    st = ok(fruit(client, w, b, 1.4, "rejected", defects=["rodent_bite"]))

    assert tot(st)["AA"] == (1, 2.1) and tot(st)["A"] == (1, 1.6) and tot(st)["rejected"] == (1, 1.4)
    assert (st["graded_kg"], st["remaining_kg"]) == (6.3, 3.7)
    changed = [f for f in st["fruit"] if f["fruit_no"] == 2][0]
    assert (changed["suggested_grade"], changed["final_grade"], changed["changed"]) == ("B", "A", True)

    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert h["per_fruit_grading"] is True
    assert h["grade_quantities"] == {"AA": 2.1, "A": 1.6, "B": 1.2, "C": 0.0, "D": 0.0}
    assert h["rejected_at_sorting_kg"] == 1.4 and h["rejected_kg"] == 1.4  # counted once
    assert h["pending_classification_kg"] == 3.7
    assert h["marketable_yield_kg"] == 4.9


def test_undo_recalculates_and_last_undo_returns_to_ungraded(client, users):
    w = users["hazriq"]
    b = batch(client, w)
    first = ok(fruit(client, w, b, 2.0, "AA"))["fruit"][0]["id"]
    second = ok(fruit(client, w, b, 1.0, "rejected", defects=["cracks"]))["fruit"][0]["id"]

    st = ok(client.post(f"/api/fruit-grading/batches/{b}/fruit/{second}/undo", headers=auth(w)))
    assert tot(st)["rejected"] == (0, 0.0)
    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert h["rejected_kg"] == 0 and h["grade_quantities"]["AA"] == 2.0

    # Undoing twice is refused
    assert client.post(f"/api/fruit-grading/batches/{b}/fruit/{second}/undo", headers=auth(w)).status_code == 400

    ok(client.post(f"/api/fruit-grading/batches/{b}/fruit/{first}/undo", headers=auth(w)))
    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert h["grading_basis"] == "ungraded" and h["marketable_yield_kg"] == 10


def test_fruit_over_the_harvested_weight_shows_the_remaining_kg(client, users):
    w = users["hazriq"]
    b = batch(client, w, kg=3)
    ok(fruit(client, w, b, 2.0, "AA"))
    res = fruit(client, w, b, 1.5, "A")
    assert res.status_code == 400
    detail = res.json()["detail"]
    assert "1 kg left to grade" in detail and "harvested weight was recorded wrongly" in detail


def test_undo_cannot_take_away_stock_promised_to_a_buyer(client, users):
    w, admin = users["hazriq"], users["admin"]
    b = batch(client, w)
    ok(fruit(client, w, b, 2.0, "AA"))
    fid = ok(fruit(client, w, b, 1.2, "B"))["fruit"][0]["id"]
    transport(client, admin, b, 3.0)  # graded stock is 3.2 kg; pending kg cannot be allocated
    res = client.post(f"/api/fruit-grading/batches/{b}/fruit/{fid}/undo", headers=auth(w))
    assert res.status_code == 400 and "committed" in res.json()["detail"]


def test_one_method_per_batch(client, users):
    w = users["hazriq"]
    manual = create(client, w, kg=200).json()["id"]  # graded by kg per grade
    res = fruit(client, w, manual, 2.0, "AA")
    assert res.status_code == 400 and "kg per grade" in res.json()["detail"]

    b = batch(client, w)
    ok(fruit(client, w, b, 2.0, "AA"))
    res = client.patch(f"/api/harvest/{b}", headers=auth(w), json={"grades": {"AA": 5}, "non_marketable_kg": 0})
    assert res.status_code == 400 and "fruit by fruit" in res.json()["detail"]


# ── Finish and reopen: waste logged once ─────────────────────────────────────

def batch_waste(db_session, b):
    db_session.expire_all()
    return db_session.query(Waste).filter(Waste.harvest_id == b).all()


def test_finish_logs_rejected_fruit_once_and_reopen_never_duplicates(client, users, db_session):
    w, admin = users["hazriq"], users["admin"]
    b = batch(client, w)
    ok(fruit(client, w, b, 2.0, "AA"))
    ok(fruit(client, w, b, 1.0, "rejected", defects=["rodent_bite"]))
    ok(fruit(client, w, b, 0.5, "rejected", defects=["insect_bite"]))
    ok(fruit(client, w, b, 0.7, "rejected", defects=["rodent_bite", "soft_bruise"]))

    st = ok(client.post(f"/api/fruit-grading/batches/{b}/finish", headers=auth(w)))
    assert st["status"] == "finished"
    rows = {(x.waste_type, x.loss_cause): (x.quantity_kg, x.loss_stage) for x in batch_waste(db_session, b)}
    assert rows == {("damaged", "rodent_attack"): (1.7, "grading"), ("damaged", "other_pest"): (0.5, "grading")}
    q = details(client, admin, b)["quantities"]
    assert q["unclassified_losses_kg"] == 0 and q["waste_at_grading_kg"] == 2.2

    # Finished: no more fruit or undo, and only an admin reopens
    assert fruit(client, w, b, 1.0, "B").status_code == 400
    assert client.post(f"/api/fruit-grading/batches/{b}/reopen", headers=auth(w)).status_code == 403
    ok(client.post(f"/api/fruit-grading/batches/{b}/reopen", headers=auth(admin)))
    assert batch_waste(db_session, b) == []

    ok(fruit(client, w, b, 0.6, "rejected", defects=["rot"]))
    ok(client.post(f"/api/fruit-grading/batches/{b}/finish", headers=auth(w)))
    rows = sorted((x.loss_cause, x.quantity_kg) for x in batch_waste(db_session, b))
    assert rows == [("disease_decay", 0.6), ("other_pest", 0.5), ("rodent_attack", 1.7)]
    assert sum(x for _, x in rows) == ok(client.get(f"/api/harvest/{b}", headers=auth(w)))["rejected_kg"]


# ── Permissions ──────────────────────────────────────────────────────────────

def test_worker_cannot_grade_another_workers_batch(client, users):
    b = batch(client, users["hazriq"])
    assert fruit(client, users["arif"], b, 2.0, "AA").status_code == 403
    assert client.get(f"/api/fruit-grading/batches/{b}", headers=auth(users["arif"])).status_code == 403
    assert client.post(f"/api/fruit-grading/batches/{b}/finish", headers=auth(users["arif"])).status_code == 403
    # An admin may grade any batch
    assert fruit(client, users["admin"], b, 2.0, "AA").status_code == 201


def test_invalid_measurements_are_refused(client, users):
    b = batch(client, users["hazriq"])
    for body in ({"weight_kg": 0, "final_grade": "A"}, {"weight_kg": 1, "final_grade": "E"},
                 {"weight_kg": 1, "final_grade": "A", "look_level": 3},
                 {"weight_kg": 1, "final_grade": "A", "defects": ["sunburn"]}):
        res = client.post(f"/api/fruit-grading/batches/{b}/fruit", headers=auth(users["hazriq"]), json=body)
        assert res.status_code == 422


# ── Batches started on the grading screen: harvested weight = sum of fruit ──

def new_batch(client, user, weight=2.1, grade="AA", **fruit_extra):
    body = {"field_name": "Block A-3", "harvest_date": "2026-12-01",
            "first_fruit": {"weight_kg": weight, "final_grade": grade, **fruit_extra}}
    return client.post("/api/fruit-grading/batches", headers=auth(user), json=body)


def test_new_batch_weight_is_the_sum_of_its_fruit(client, users):
    w = users["hazriq"]
    st = ok(new_batch(client, w, 2.1, "AA"))
    b = st["batch_id"]
    assert st["weight_from_fruit"] is True and st["harvested_kg"] == 2.1 and st["remaining_kg"] == 0
    ok(fruit(client, w, b, 1.6, "A"))
    st = ok(fruit(client, w, b, 0.9, "rejected", defects=["rodent_bite"]))
    assert (st["harvested_kg"], st["graded_kg"]) == (4.6, 4.6)

    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert h["quantity_kg"] == 4.6 and h["user_id"] == w.id
    assert h["pending_classification_kg"] == 0 and h["rejected_kg"] == 0.9
    assert h["marketable_yield_kg"] == 3.7 and h["harvest_status"] == "graded"
    events = client.get(f"/api/harvest/{b}/events", headers=auth(w)).json()["items"]
    assert any("sum of the graded fruit" in e["description"] for e in events)


def test_new_batch_has_no_weight_limit_and_undo_lowers_the_weight(client, users):
    w = users["hazriq"]
    b = ok(new_batch(client, w, 2.0))["batch_id"]
    fid = ok(fruit(client, w, b, 3.5, "AA"))["fruit"][0]["id"]  # no typed total to exceed
    st = ok(client.post(f"/api/fruit-grading/batches/{b}/fruit/{fid}/undo", headers=auth(w)))
    assert st["harvested_kg"] == 2.0
    assert ok(client.get(f"/api/harvest/{b}", headers=auth(w)))["quantity_kg"] == 2.0


def test_undoing_the_only_fruit_removes_the_new_batch(client, users):
    w = users["hazriq"]
    st = ok(new_batch(client, w))
    b, fid = st["batch_id"], st["fruit"][0]["id"]
    out = ok(client.post(f"/api/fruit-grading/batches/{b}/fruit/{fid}/undo", headers=auth(w)))
    assert out["status"] == "deleted"
    assert client.get(f"/api/harvest/{b}", headers=auth(w)).status_code == 404


def test_new_batch_needs_a_valid_first_fruit_and_leaves_nothing_behind(client, users):
    w = users["hazriq"]
    assert new_batch(client, w, weight=0).status_code == 422
    assert ok(client.get("/api/harvest", headers=auth(w)))["total"] == 0


def test_typed_total_is_still_required_for_kg_per_grade_entry(client, users):
    res = client.post("/api/harvest", headers=auth(users["hazriq"]),
                      json={"field_name": "Block A-1", "harvest_date": "2026-12-01", "grades": {"A": 5}})
    assert res.status_code == 422


# ── One-by-one grading only on screen; old kg-graded batches stay correct ────

def test_harvested_kg_of_a_per_fruit_batch_cannot_be_edited(client, users):
    w, admin = users["hazriq"], users["admin"]
    b = ok(new_batch(client, w, 2.1))["batch_id"]
    ok(fruit(client, w, b, 1.4, "rejected", defects=["rodent_bite"]))
    res = client.patch(f"/api/harvest/{b}", headers=auth(admin), json={"quantity_kg": 50})
    assert res.status_code == 400 and "sum of its graded fruit" in res.json()["detail"]
    # Sending the same weight (as an edit form does) and other fields is fine
    ok(client.patch(f"/api/harvest/{b}", headers=auth(admin), json={"quantity_kg": 3.5, "notes": "checked"}))
    h = ok(client.get(f"/api/harvest/{b}", headers=auth(admin)))
    assert (h["quantity_kg"], h["notes"]) == (3.5, "checked")


def test_new_batch_from_field_date_and_optional_details_only(client, users):
    w = users["hazriq"]
    body = {"field_name": "Block C-2", "harvest_date": "2026-12-01", "maturity_index": "MI-3", "brix": 13.5,
            "notes": "Morning pick", "first_fruit": {"weight_kg": 1.2, "final_grade": "B", "sunburn_percent": 4}}
    b = ok(client.post("/api/fruit-grading/batches", headers=auth(w), json=body))["batch_id"]
    st = ok(fruit(client, w, b, 0.8, "rejected", defects=["mould"]))
    assert st["harvested_kg"] == 2.0  # rejected fruit is part of the harvest
    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert (h["maturity_index"], h["brix"], h["notes"]) == ("MI-3", 13.5, "Morning pick")
    assert (h["quantity_kg"], h["rejected_kg"], h["marketable_yield_kg"]) == (2.0, 0.8, 1.2)


def test_old_kg_graded_batch_reads_back_unchanged(client, users):
    w = users["hazriq"]
    b = create(client, w, kg=200, non_marketable_kg=0).json()["id"]  # A 100, B 60, C 25, D 15
    h = ok(client.get(f"/api/harvest/{b}", headers=auth(w)))
    assert h["per_fruit_grading"] is False and h["grading_basis"] == "grade_based"
    assert h["grade_quantities"] == {"A": 100.0, "B": 60.0, "C": 25.0, "D": 15.0, "AA": 0.0}
    assert h["marketable_yield_kg"] == 200
    st = ok(client.get(f"/api/fruit-grading/batches/{b}", headers=auth(w)))
    assert st["status"] == "not_started" and "kg per grade" in st["start_blocker"]
