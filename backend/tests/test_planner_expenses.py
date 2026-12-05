"""
Tests for FR12 v2 (Phase 5): farm expenses, break-even, grade-based revenue
"""

import pytest

from app.services.planner_service import PlannerError, PlannerService
from tests.test_planner import auth, client, db_session, users, _graded  # noqa: F401 (fixtures)

BASE = {
    "selling_price_per_kg": 3.5,
    "variable_cost_per_kg": 1.5,
    "fixed_cost": 2000,
    "marketable_yield_percent": 80,
    "productivity_kg_per_ha": 40000,
}
FARM = {"labour_cost": 0.5, "fertiliser_cost": 800, "land_rental_per_ha": 1200}


def forecast(**kw):
    return {"mode": "forecast", **BASE, **FARM, "planned_harvest_kg": 10000, **kw}


def target(**kw):
    return {"mode": "target_profit", **BASE, **FARM, "target_profit": 10000, **kw}


def line(result, key):
    return next(c for c in result["cost_breakdown"] if c["key"] == key)


# ── Forecast with labour, fertiliser and rental ──────────────────────────────

def test_forecast_includes_every_expense():
    r = PlannerService.calculate(forecast())
    # 10,000 kg x 80% = 8,000 marketable kg on 10,000 / 40,000 = 0.25 ha
    assert r["marketable_kg"] == 8000.0 and r["land_ha"] == 0.25
    assert r["revenue"] == 28000.0
    assert r["variable_cost"] == 12000.0      # 8,000 x 1.50
    assert r["labour_cost"] == 4000.0         # 8,000 x 0.50 per marketable kg
    assert r["fertiliser_cost"] == 200.0      # 0.25 ha x 800
    assert r["land_rental_cost"] == 300.0     # 0.25 ha x 1,200
    assert r["area_cost"] == 500.0
    assert r["fixed_cost"] == 2000.0
    assert r["total_cost"] == 18500.0
    assert r["profit"] == 9500.0
    assert r["profit_margin_percent"] == 33.93


def test_target_profit_with_expenses_rounds_harvest_and_recalculates():
    r = PlannerService.calculate(target())
    # Contribution per harvested kg = 0.8 x (3.50 - 1.50 - 0.50) - (800 + 1,200) / 40,000 = 1.15
    assert r["contribution_per_harvested_kg"] == 1.15
    # (10,000 + 2,000) / 1.15 = 10,434.78 kg, rounded up to 10,435 kg
    assert r["required_harvest_exact_kg"] == 10434.78
    assert r["harvest_kg"] == 10435.0
    assert r["marketable_kg"] == 8348.0
    assert r["land_ha"] == 0.261              # 0.260875 ha, rounded up
    assert r["revenue"] == 29218.0
    assert r["per_kg_cost"] == 16696.0        # 8,348 x (1.50 + 0.50)
    assert r["area_cost"] == 521.75           # 0.260875 x 2,000
    assert r["total_cost"] == 19217.75
    # Recalculated from the rounded harvest, so the target is met (slightly exceeded)
    assert r["profit"] == 10000.25


def test_area_costs_scale_with_land_area_input():
    r = PlannerService.calculate(forecast(planned_harvest_kg=None, land_area_ha=2))
    assert r["harvest_kg"] == 80000.0
    assert r["fertiliser_cost"] == 1600.0 and r["land_rental_cost"] == 2400.0


# ── Alternative cost units, no double counting ───────────────────────────────

def test_labour_per_hectare_worker_day_and_per_cycle():
    per_ha = PlannerService.calculate(forecast(labour_cost=400, labour_basis="per_hectare"))
    assert per_ha["labour_cost"] == 100.0                 # 0.25 ha x 400
    assert line(per_ha, "labour")["basis"] == "per_hectare"

    days = PlannerService.calculate(forecast(labour_cost=80, labour_basis="per_worker_day", labour_worker_days=25))
    assert days["labour_cost"] == 2000.0                  # 25 worker-days x RM 80
    assert days["fixed_costs_total"] == 4000.0            # labour 2,000 + other fixed 2,000
    assert line(days, "labour")["worker_days"] == 25.0

    cycle = PlannerService.calculate(forecast(labour_cost=1500, labour_basis="per_cycle"))
    assert cycle["labour_cost"] == 1500.0


def test_fertiliser_per_cycle_is_a_fixed_cost():
    r = PlannerService.calculate(forecast(fertiliser_cost=500, fertiliser_basis="per_cycle"))
    assert r["fertiliser_cost"] == 500.0
    assert r["area_cost"] == 300.0                        # rental only
    assert r["fixed_costs_total"] == 2500.0


def test_no_cost_is_counted_twice():
    r = PlannerService.calculate(forecast())
    keys = [c["key"] for c in r["cost_breakdown"]]
    assert keys == ["variable", "labour", "fertiliser", "land_rental", "other_fixed"]
    assert round(sum(c["amount"] for c in r["cost_breakdown"]), 2) == r["total_cost"]
    # Labour entered separately gives the same total as labour folded into the variable cost
    folded = PlannerService.calculate(forecast(variable_cost_per_kg=2.0, labour_cost=None))
    assert folded["total_cost"] == r["total_cost"]
    assert folded["labour_cost"] == 0.0 and line(folded, "labour")["entered"] is False


def test_expenses_not_entered_are_not_included():
    r = PlannerService.calculate({"mode": "forecast", **BASE, "planned_harvest_kg": 10000})
    assert r["labour_cost"] == r["fertiliser_cost"] == r["land_rental_cost"] == 0.0
    assert r["total_cost"] == 14000.0 and r["profit"] == 14000.0  # same as v1
    assert all(not c["entered"] for c in r["cost_breakdown"] if c["key"] in ("labour", "fertiliser", "land_rental"))


# ── Break-even ───────────────────────────────────────────────────────────────

def test_break_even():
    r = PlannerService.calculate(forecast())
    # 2,000 / 1.15 = 1,739.13 harvested kg; x 0.8 = 1,391.30 marketable; / 40,000 = 0.0435 ha (all rounded up)
    assert r["break_even_harvest_kg"] == 1739.14
    assert r["break_even_marketable_kg"] == 1391.31
    assert r["break_even_land_ha"] == 0.044
    at = PlannerService.calculate(forecast(planned_harvest_kg=2000 / 1.15))
    assert abs(at["profit"]) < 0.02  # revenue equals costs at break-even


def test_break_even_not_feasible_when_harvest_loses_money():
    r = PlannerService.calculate(forecast(land_rental_per_ha=70000))
    assert r["break_even_harvest_kg"] is None and r["break_even_land_ha"] is None
    assert any("per-hectare costs" in n for n in r["notes"])


# ── Unachievable and invalid inputs ──────────────────────────────────────────

def test_target_unreachable_when_area_costs_exceed_contribution():
    # 0.8 x (3.50 - 1.50) = 1.60 per harvested kg, but rental is 70,000 / 40,000 = 1.75 per kg
    with pytest.raises(PlannerError, match="area-based costs"):
        PlannerService.calculate(target(labour_cost=None, fertiliser_cost=None, land_rental_per_ha=70000))


def test_target_unreachable_when_labour_eats_margin():
    with pytest.raises(PlannerError, match="must be higher than the variable cost plus labour"):
        PlannerService.calculate(target(labour_cost=2))


def test_unreachable_target_returns_400(client, users):
    res = client.post("/api/planner/calculate", headers=auth(users["admin"]), json=target(land_rental_per_ha=70000))
    assert res.status_code == 400 and "area-based" in res.json()["detail"]


@pytest.mark.parametrize("body", [
    forecast(labour_cost=-1),
    forecast(fertiliser_cost=-5),
    forecast(land_rental_per_ha=-0.01),
    forecast(labour_basis="per_month"),
    forecast(fertiliser_basis="per_kg"),
    forecast(labour_cost=80, labour_basis="per_worker_day"),  # worker-days missing
    forecast(labour_cost=80, labour_basis="per_worker_day", labour_worker_days=0),
    {k: v for k, v in forecast().items() if k != "selling_price_per_kg"},  # no price at all
    forecast(grade_pricing={"prices": {"A": 4}, "mix_source": "manual", "mix_percent": {"A": 90}}),
    forecast(grade_pricing={"prices": {"A": 4}, "mix_source": "manual"}),
    forecast(grade_pricing={"prices": {"A": -1}, "mix_source": "manual", "mix_percent": {"A": 100}}),
    forecast(grade_pricing={"prices": {"E": 4}, "mix_source": "manual", "mix_percent": {"E": 100}}),
])
def test_invalid_expense_inputs_are_rejected(client, users, body):
    res = client.post("/api/planner/calculate", headers=auth(users["admin"]), json=body)
    assert res.status_code == 422, res.text


def test_zero_value_expenses_are_allowed():
    r = PlannerService.calculate(forecast(labour_cost=0, fertiliser_cost=0, land_rental_per_ha=0, fixed_cost=0))
    assert r["total_cost"] == 12000.0
    assert line(r, "labour")["entered"] is True and r["labour_cost"] == 0.0
    assert r["break_even_harvest_kg"] == 0.0  # no fixed costs: any harvest covers its costs


# ── Grade-based revenue ──────────────────────────────────────────────────────

GRADE_PRICES = {"AA": 5, "A": 4, "B": 3.5, "C": 3, "D": 2}
MIX = {"AA": 10, "A": 30, "B": 30, "C": 20, "D": 10}


def test_grade_based_revenue_reconciles():
    r = PlannerService.calculate(forecast(selling_price_per_kg=None, grade_pricing={
        "prices": GRADE_PRICES, "mix_source": "manual", "mix_percent": MIX}))
    assert r["price_basis"] == "grade"
    assert r["effective_price_per_kg"] == 3.55   # 0.1x5 + 0.3x4 + 0.3x3.5 + 0.2x3 + 0.1x2
    lines = {g["grade"]: g for g in r["grade_revenue"]}
    assert [lines[g]["marketable_kg"] for g in ("AA", "A", "B", "C", "D")] == [800, 2400, 2400, 1600, 800]
    assert sum(g["marketable_kg"] for g in r["grade_revenue"]) == r["marketable_kg"] == 8000.0
    assert r["revenue"] == 28400.0 == sum(g["revenue"] for g in r["grade_revenue"])
    # Grade D is marketable revenue, not a loss
    assert lines["D"]["revenue"] == 1600.0


def test_grade_pricing_only_needs_prices_for_grades_in_the_mix():
    r = PlannerService.calculate(target(selling_price_per_kg=None, grade_pricing={
        "prices": {"A": 4, "B": 3}, "mix_source": "manual", "mix_percent": {"A": 50, "B": 50, "C": 0}}))
    assert r["effective_price_per_kg"] == 3.5
    assert [g["grade"] for g in r["grade_revenue"]] == ["A", "B"]
    with pytest.raises(PlannerError, match="grade C"):
        PlannerService.calculate(target(grade_pricing={
            "prices": {"A": 4}, "mix_source": "manual", "mix_percent": {"A": 50, "C": 50}}))


def test_grade_pricing_overrides_average_price_in_target_mode():
    avg = PlannerService.calculate(target())
    graded = PlannerService.calculate(target(grade_pricing={
        "prices": GRADE_PRICES, "mix_source": "manual", "mix_percent": MIX}))
    assert graded["harvest_kg"] < avg["harvest_kg"]   # 3.55 > 3.50 per kg
    assert graded["profit"] >= 10000


def test_recorded_grade_mix_is_used(client, users):
    admin = users["admin"]
    _graded(client, admin, 400, {"AA": 100, "A": 300})
    _graded(client, admin, 200, {"B": 200})
    _graded(client, admin, 400, {"C": 300, "D": 100})
    hist = client.get("/api/planner/historical-yield", headers=auth(admin)).json()
    assert hist["grade_mix_available"] is True
    assert hist["grade_mix_percent"] == {"AA": 10.0, "A": 30.0, "B": 20.0, "C": 30.0, "D": 10.0}

    res = client.post("/api/planner/calculate", headers=auth(admin), json=forecast(grade_pricing={
        "prices": GRADE_PRICES, "mix_source": "historical",
        "history": {"included_batches": 999}}))       # a client cannot claim its own history
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["grade_mix_source"] == "historical"
    assert body["grade_mix_history"]["included_batches"] == 3
    assert {g["grade"]: g["share_percent"] for g in body["grade_revenue"]} == hist["grade_mix_percent"]


def test_recorded_grade_mix_requires_enough_batches(client, users):
    admin = users["admin"]
    _graded(client, admin, 100, {"A": 100})
    hist = client.get("/api/planner/historical-yield", headers=auth(admin)).json()
    assert hist["grade_mix_available"] is False and hist["grade_mix_percent"] is None
    res = client.post("/api/planner/calculate", headers=auth(admin), json=forecast(grade_pricing={
        "prices": GRADE_PRICES, "mix_source": "historical"}))
    assert res.status_code == 400 and "not enough graded batches" in res.json()["detail"]


def test_manual_yield_overrides_history(client, users):
    admin = users["admin"]
    for _ in range(3):
        _graded(client, admin, 100, {"A": 100}, rejected=20)
    hist = client.get("/api/planner/historical-yield", headers=auth(admin)).json()
    assert hist["marketable_yield_percent"] == 80.0
    manual = client.post("/api/planner/calculate", headers=auth(admin), json=forecast(marketable_yield_percent=65)).json()
    assert manual["marketable_kg"] == 6500.0 and manual["assumptions"]["marketable_yield_percent"] == 65.0


# ── Precision ────────────────────────────────────────────────────────────────

def test_area_cost_precision():
    r = PlannerService.calculate({"mode": "forecast", "selling_price_per_kg": 1, "variable_cost_per_kg": 0,
                                  "marketable_yield_percent": 100, "productivity_kg_per_ha": 3,
                                  "planned_harvest_kg": 1, "land_rental_per_ha": 0.1})
    # 1 / 3 ha x RM 0.10 = RM 0.0333..., rounded only at the end
    assert r["land_rental_cost"] == 0.03 and r["profit"] == 0.97


# ── What-if, permissions, nothing stored ─────────────────────────────────────

def test_what_if_adjusts_entered_expenses_only():
    body = PlannerService.what_if(forecast(fertiliser_cost=None))
    fields = [r["field"] for r in body["rules"]]
    assert "labour_cost" in fields and "land_rental_per_ha" in fields and "fertiliser_cost" not in fields
    by = {s["label"]: s for s in body["scenarios"]}
    assert by["Conservative"]["inputs"]["labour_cost"] == 0.55
    assert by["Conservative"]["inputs"]["land_rental_per_ha"] == 1320.0
    assert by["Optimistic"]["inputs"]["land_rental_per_ha"] == 1080.0
    assert all(s["result"]["harvest_kg"] == 10000.0 for s in body["scenarios"])


def test_what_if_scales_grade_prices():
    body = PlannerService.what_if(forecast(selling_price_per_kg=None, grade_pricing={
        "prices": GRADE_PRICES, "mix_source": "manual", "mix_percent": MIX}))
    prices = [s["inputs"]["selling_price_per_kg"] for s in body["scenarios"]]
    assert prices == [3.195, 3.55, 3.905]


def test_workers_cannot_send_financial_assumptions(client, users):
    for path in ("/api/planner/calculate", "/api/planner/what-if"):
        assert client.post(path, headers=auth(users["hazriq"]), json=forecast()).status_code == 403


def test_v1_payload_still_works(client, users):
    res = client.post("/api/planner/calculate", headers=auth(users["admin"]),
                      json={"mode": "forecast", **BASE, "planned_harvest_kg": 10000})
    assert res.status_code == 200
    assert res.json()["profit"] == 14000.0 and res.json()["price_basis"] == "average"
