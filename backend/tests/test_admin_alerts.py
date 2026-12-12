"""
Admin high-priority alert pop-up: rule-based post-harvest alerts, admin only, dismissals per
admin that hold until the figures (rates at 1 decimal place) get worse or a new problem appears.
"""

from datetime import date, timedelta

import pytest

from app.config import settings
from app.models import Harvest, Transport, User
from app.services import admin_alerts_service as alerts_mod
from app.services.gemini_service import GeminiService
from app.services.sulur_insights_service import SulurInsightsService
from tests.test_grading_yield import auth, client, create, db_session, users  # noqa: F401 (fixtures)


def get_alerts(client, user):
    res = client.get("/api/ai/alerts", headers=auth(user))
    assert res.status_code == 200, res.text
    return res.json()


def keys(body):
    return [a["key"] for a in body["alerts"]]


def dismiss(client, user, key, expect=200):
    res = client.post(f"/api/ai/alerts/{key}/dismiss", headers=auth(user))
    assert res.status_code == expect, res.text
    return res.json()


def set_loss(db, batch_id, spoilage=None, rejected=None):
    h = db.get(Harvest, batch_id)
    if spoilage is not None:
        h.spoilage_kg = spoilage
    if rejected is not None:
        h.rejected_kg = rejected
    db.commit()


def overdue_delivery(db, owner, days=2, destination="KL Market"):
    t = Transport(user_id=owner.id, arrangement_type="farm_delivery", destination=destination,
                  scheduled_date=date.today() - timedelta(days=days), status="pending")
    db.add(t)
    db.commit()
    return t


def overdue_pickup(db, owner, buyer="Haykal"):
    t = Transport(user_id=owner.id, arrangement_type="buyer_pickup", destination="Farm gate", buyer_name=buyer,
                  scheduled_date=date.today() - timedelta(days=1), status="pending")
    db.add(t)
    db.commit()
    return t


@pytest.fixture
def no_gemini_no_sulur(monkeypatch):
    """The pop-up must never call Gemini or look at Sulur, even with a key configured"""
    monkeypatch.setattr(settings, "gemini_api_key", "configured-but-must-not-be-used")

    def boom(*a, **k):
        raise AssertionError("Gemini or Sulur must not be used for the alert pop-up")
    for name in ("generate_json", "generate", "generate_text"):
        if hasattr(GeminiService, name):
            monkeypatch.setattr(GeminiService, name, staticmethod(boom))
    monkeypatch.setattr(SulurInsightsService, "build_snapshot", staticmethod(boom))
    monkeypatch.setattr(SulurInsightsService, "rules", staticmethod(boom))


# ── What is shown ─────────────────────────────────────────────────────────────

def test_no_problems_means_no_alerts(client, users, no_gemini_no_sulur):
    create(client, users["hazriq"], kg=100, grades={"A": 100})
    assert get_alerts(client, users["admin"]) == {"alerts": [], "total": 0}


def test_only_high_priority_post_harvest_problems(client, users, db_session, no_gemini_no_sulur):
    h = create(client, users["hazriq"], kg=100, grades={"A": 100}).json()
    set_loss(db_session, h["id"], spoilage=8)  # 8% against the default 5% target: high
    overdue_delivery(db_session, users["admin"])
    overdue_pickup(db_session, users["admin"])
    # An overdue task is only medium priority: never in the pop-up
    from app.models import Schedule
    db_session.add(Schedule(worker_id=users["hazriq"].id, task_type="packaging",
                            assigned_date=date.today() - timedelta(days=1), status="pending"))
    db_session.commit()

    body = get_alerts(client, users["admin"])
    assert sorted(keys(body)) == ["overdue_deliveries", "overdue_pickups", "spoilage"]
    assert body["total"] == 3
    assert all(a["priority"] == "high" for a in body["alerts"])
    spoil = next(a for a in body["alerts"] if a["key"] == "spoilage")
    assert spoil["figures"] == {"rate": 8.0, "target": 5.0}
    late = next(a for a in body["alerts"] if a["key"] == "overdue_deliveries")
    assert late["figures"]["count"] == 1


def test_works_without_a_gemini_key(client, users, db_session, monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    overdue_delivery(db_session, users["admin"])
    assert keys(get_alerts(client, users["admin"])) == ["overdue_deliveries"]


# ── Permissions ───────────────────────────────────────────────────────────────

def test_workers_never_get_alerts(client, users, db_session):
    overdue_delivery(db_session, users["admin"])
    assert client.get("/api/ai/alerts", headers=auth(users["hazriq"])).status_code == 403
    assert client.post("/api/ai/alerts/overdue_deliveries/dismiss", headers=auth(users["hazriq"])).status_code == 403
    assert client.get("/api/ai/alerts").status_code in (401, 403)


# ── Dismissing ────────────────────────────────────────────────────────────────

def test_dismissed_alert_stays_hidden_while_unchanged(client, users, db_session, no_gemini_no_sulur):
    h = create(client, users["hazriq"], kg=100, grades={"A": 100}).json()
    set_loss(db_session, h["id"], spoilage=8)
    overdue_delivery(db_session, users["admin"])

    body = dismiss(client, users["admin"], "spoilage")
    assert keys(body) == ["overdue_deliveries"]
    assert keys(get_alerts(client, users["admin"])) == ["overdue_deliveries"]


def test_dismissals_are_per_admin(client, users, db_session, no_gemini_no_sulur):
    second = User(username="admin2", email="admin2@test.com", password_hash="x", role="admin")
    db_session.add(second)
    db_session.commit()
    overdue_delivery(db_session, users["admin"])

    dismiss(client, users["admin"], "overdue_deliveries")
    assert keys(get_alerts(client, users["admin"])) == []
    assert keys(get_alerts(client, second)) == ["overdue_deliveries"]


def test_rate_comes_back_only_when_worse_at_one_decimal(client, users, db_session, no_gemini_no_sulur):
    h = create(client, users["hazriq"], kg=1000, grades={"A": 1000}).json()
    set_loss(db_session, h["id"], spoilage=72)  # 7.2%
    dismiss(client, users["admin"], "spoilage")

    set_loss(db_session, h["id"], spoilage=72.4)  # 7.24% shows as 7.2%: still hidden
    assert keys(get_alerts(client, users["admin"])) == []
    set_loss(db_session, h["id"], spoilage=70)  # better: still hidden
    assert keys(get_alerts(client, users["admin"])) == []
    set_loss(db_session, h["id"], spoilage=73)  # 7.3%: worse, shown again
    body = get_alerts(client, users["admin"])
    assert keys(body) == ["spoilage"] and body["alerts"][0]["figures"]["rate"] == 7.3


def test_rejection_rate_dismissal(client, users, db_session, no_gemini_no_sulur):
    h = create(client, users["hazriq"], kg=100, grades={"A": 100}).json()
    set_loss(db_session, h["id"], rejected=10)
    assert keys(get_alerts(client, users["admin"])) == ["rejection"]
    dismiss(client, users["admin"], "rejection")
    assert keys(get_alerts(client, users["admin"])) == []
    set_loss(db_session, h["id"], rejected=12)
    assert keys(get_alerts(client, users["admin"])) == ["rejection"]


def test_new_overdue_record_brings_the_alert_back(client, users, db_session, no_gemini_no_sulur):
    first = overdue_delivery(db_session, users["admin"], destination="KL Market")
    dismiss(client, users["admin"], "overdue_deliveries")
    assert keys(get_alerts(client, users["admin"])) == []

    # The first one delivered and a different one overdue: a new problem
    first.status = "delivered"
    first.actual_delivery = date.today()
    db_session.commit()
    overdue_delivery(db_session, users["admin"], destination="Penang")
    body = get_alerts(client, users["admin"])
    assert keys(body) == ["overdue_deliveries"] and body["alerts"][0]["figures"]["count"] == 1


def test_fewer_overdue_records_stays_hidden(client, users, db_session, no_gemini_no_sulur):
    a = overdue_pickup(db_session, users["admin"], buyer="Haykal")
    overdue_pickup(db_session, users["admin"], buyer="Hazriq")
    dismiss(client, users["admin"], "overdue_pickups")
    a.status = "collected"
    db_session.commit()
    assert keys(get_alerts(client, users["admin"])) == []


def test_problem_that_clears_and_returns_is_new(client, users, db_session, no_gemini_no_sulur):
    h = create(client, users["hazriq"], kg=100, grades={"A": 100}).json()
    set_loss(db_session, h["id"], spoilage=8)
    dismiss(client, users["admin"], "spoilage")

    set_loss(db_session, h["id"], spoilage=2)  # back within target: dismissal forgotten
    assert keys(get_alerts(client, users["admin"])) == []
    set_loss(db_session, h["id"], spoilage=6)  # above target again, lower than before: new problem
    assert keys(get_alerts(client, users["admin"])) == ["spoilage"]


def test_cannot_dismiss_unknown_or_inactive_alert(client, users, no_gemini_no_sulur):
    dismiss(client, users["admin"], "spoilage", expect=404)
    dismiss(client, users["admin"], "not_a_key", expect=404)


def test_dismissals_keep_other_settings(client, users, db_session, no_gemini_no_sulur):
    """The settings row is shared with other modules; saving dismissals must not wipe them"""
    res = client.put("/api/harvest/policy/marketability", headers=auth(users["admin"]),
                     json={"marketable_grades": ["AA", "A", "B"]})
    assert res.status_code == 200, res.text
    overdue_delivery(db_session, users["admin"])
    dismiss(client, users["admin"], "overdue_deliveries")
    res = client.get("/api/harvest/policy/marketability", headers=auth(users["admin"]))
    assert res.json()["marketable_grades"] == ["AA", "A", "B"]
    assert alerts_mod.SETTINGS_KEY


# ── Alerts by plot (Harvest map and list; read-only) ──────────────────────────

def by_plot(client, user):
    res = client.get("/api/ai/alerts/by-plot", headers=auth(user))
    assert res.status_code == 200, res.text
    return res.json()


def plot_batch(client, db, user, plot_name):
    """A graded batch linked to a new plot"""
    from app.models import Plot
    plot = Plot(name=plot_name, is_active=True)
    db.add(plot)
    db.commit()
    body = create(client, user, kg=100, grades={"A": 100}, plot_id=plot.id)
    assert body.status_code in (200, 201), body.text
    return plot, body.json()


def link(db, transport, batch_id):
    transport.harvest_id = batch_id
    db.commit()
    return transport


def settings_rows(db):
    from app.models import AppSetting
    db.expire_all()
    return [(r.id, r.data) for r in db.query(AppSetting).order_by(AppSetting.id).all()]


def test_by_plot_places_transport_alerts_on_their_batch_plot(client, users, db_session, no_gemini_no_sulur):
    p1, b1 = plot_batch(client, db_session, users["hazriq"], "Plot 1")
    p3, b3 = plot_batch(client, db_session, users["hazriq"], "Plot 3")
    d1 = link(db_session, overdue_delivery(db_session, users["admin"], destination="KL"), b1["id"])
    d3 = link(db_session, overdue_delivery(db_session, users["admin"], destination="JB"), b3["id"])
    pk = link(db_session, overdue_pickup(db_session, users["admin"]), b1["id"])

    body = by_plot(client, users["admin"])
    assert [p["plot_name"] for p in body["plots"]] == ["Plot 1", "Plot 3"]
    plot1, plot3 = body["plots"]
    assert plot1["plot_id"] == p1.id
    deliveries = next(a for a in plot1["alerts"] if a["key"] == "overdue_deliveries")
    # Each plot counts only its own transports
    assert deliveries["figures"] == {"count": 1, "ids": [d1.id]}
    assert deliveries["transport_ids"] == [d1.id] and deliveries["batch_ids"] == [b1["id"]]
    pickups = next(a for a in plot1["alerts"] if a["key"] == "overdue_pickups")
    assert pickups["transport_ids"] == [pk.id] and pickups["priority"] == "high"
    assert plot3["alerts"] == [{"key": "overdue_deliveries", "priority": "high",
                                "figures": {"count": 1, "ids": [d3.id]},
                                "batch_ids": [b3["id"]], "transport_ids": [d3.id],
                                "transports": [{"id": d3.id, "batch_id": b3["id"], "batch_number": b3["batch_number"],
                                                "arrangement_type": "farm_delivery", "party": "JB",
                                                "scheduled_date": str(d3.scheduled_date), "status": "pending"}]}]
    # Each line names the batch, so the admin can see which batch the alert is about
    assert pickups["transports"][0]["batch_number"] == b1["batch_number"]
    assert pickups["transports"][0]["party"] == "Haykal"
    assert body["farm_wide"] == []
    # The pop-up keeps the farm-wide count
    popup = next(a for a in get_alerts(client, users["admin"])["alerts"] if a["key"] == "overdue_deliveries")
    assert popup["figures"]["count"] == 2


def test_by_plot_unplaceable_alerts_are_farm_wide(client, users, db_session, no_gemini_no_sulur):
    # No batch at all
    loose = overdue_delivery(db_session, users["admin"])
    # A batch without a plot
    plain = create(client, users["hazriq"], kg=100, grades={"A": 100}).json()
    unplotted = link(db_session, overdue_pickup(db_session, users["admin"]), plain["id"])
    # Farm rates are never placed on a plot
    set_loss(db_session, plain["id"], spoilage=8, rejected=8)

    body = by_plot(client, users["admin"])
    assert body["plots"] == []
    wide = {a["key"]: a for a in body["farm_wide"]}
    assert set(wide) == {"spoilage", "rejection", "overdue_deliveries", "overdue_pickups"}
    assert wide["overdue_deliveries"]["transport_ids"] == [loose.id]
    assert wide["overdue_deliveries"]["batch_ids"] == []
    assert wide["overdue_deliveries"]["transports"][0]["batch_number"] is None
    assert wide["overdue_pickups"]["transport_ids"] == [unplotted.id]
    assert wide["overdue_pickups"]["batch_ids"] == [plain["id"]]
    assert wide["spoilage"]["batch_ids"] == [] and wide["spoilage"]["figures"]["target"] == 5.0


def test_by_plot_is_admin_only(client, users, db_session):
    overdue_delivery(db_session, users["admin"])
    assert client.get("/api/ai/alerts/by-plot", headers=auth(users["hazriq"])).status_code == 403
    assert client.get("/api/ai/alerts/by-plot").status_code in (401, 403)


def test_by_plot_writes_nothing_and_ignores_dismissals(client, users, db_session, no_gemini_no_sulur):
    p1, b1 = plot_batch(client, db_session, users["hazriq"], "Plot 1")
    late = link(db_session, overdue_delivery(db_session, users["admin"]), b1["id"])
    dismiss(client, users["admin"], "overdue_deliveries")
    # The problem clears: GET /ai/alerts would now forget the dismissal (a write); by-plot must not
    late.status = "delivered"
    db_session.commit()
    before = settings_rows(db_session)
    assert before, "the dismissal should be stored"

    assert by_plot(client, users["admin"]) == {"plots": [], "farm_wide": []}
    assert settings_rows(db_session) == before

    # A dismissed alert that still exists keeps its plot marked
    late.status = "pending"
    db_session.commit()
    before = settings_rows(db_session)
    body = by_plot(client, users["admin"])
    assert [p["plot_name"] for p in body["plots"]] == ["Plot 1"]
    assert settings_rows(db_session) == before
