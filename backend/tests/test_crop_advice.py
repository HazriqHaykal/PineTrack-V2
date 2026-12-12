"""
AI advice from crop-health readings. Gemini is mocked; Copernicus is never
called (advice uses stored readings only).
"""

import json
from datetime import date, timedelta

import pytest

from app.models import AILog, Plot, PlotHealth
from app.services import crop_advice_service as advice
from app.services.crop_health_service import outline_key
from app.services.gemini_service import GeminiError, GeminiService

from tests.test_crop_health import SQUARE
from tests.test_grading_yield import auth, client, db_session, users  # noqa: F401 - fixtures


def square_at(dx: float) -> dict:
    return {"type": "Polygon", "coordinates": [[[x + dx, y] for x, y in SQUARE["coordinates"][0]]]}


def make_plot(client, admin, name, dx=0.0):
    res = client.post("/api/plots", headers=auth(admin), json={"name": name, "boundary": square_at(dx)})
    assert res.status_code == 201, res.text
    return res.json()


def add_readings(db, plot_id, values, cloudy_after=0, start=None):
    """Clear readings 10 days apart ending ~5 days ago, then `cloudy_after` cloudy passes"""
    plot = db.get(Plot, plot_id)
    key = outline_key(plot.boundary_geojson)
    start = start or date.today() - timedelta(days=5 + 10 * (len(values) - 1) + 5 * cloudy_after)
    d = start
    for v in values:
        db.add(PlotHealth(plot_id=plot_id, outline_key=key, observed_on=d, mean_ndvi=v, cloud_share=0.0,
                          clear_pixels=64, total_pixels=64, is_clear=True))
        d += timedelta(days=10)
    for _ in range(cloudy_after):
        d += timedelta(days=5)
        db.add(PlotHealth(plot_id=plot_id, outline_key=key, observed_on=d, mean_ndvi=None, cloud_share=1.0,
                          clear_pixels=0, total_pixels=64, is_clear=False))
    db.commit()


@pytest.fixture
def no_gemini(monkeypatch):
    monkeypatch.setattr(GeminiService, "is_configured", staticmethod(lambda: False))


@pytest.fixture
def fake_gemini(monkeypatch):
    state = {"answer": None, "error": None, "prompts": []}

    def generate(prompt, schema):
        state["prompts"].append(prompt)
        if state["error"]:
            raise GeminiError(state["error"])
        return state["answer"]

    monkeypatch.setattr(GeminiService, "is_configured", staticmethod(lambda: True))
    monkeypatch.setattr(GeminiService, "generate_json", staticmethod(generate))
    return state


def ask(client, user, plot_id, force=False):
    return client.post(f"/api/plots/{plot_id}/health/advice{'?force=true' if force else ''}", headers=auth(user))


def item(title="Check the plot", action="Walk the plot", confidence=60, priority="medium"):
    return {"priority": priority, "title": title, "description": "NDVI fell from 0.74 to 0.58.",
            "confidence": confidence, "impact": "Early warning", "action": action}


# ── Access and missing data ─────────────────────────────────────────────────

def test_needs_a_clear_reading_and_only_admins_generate(client, users, db_session, no_gemini):
    admin, worker = users["admin"], users["hazriq"]
    plot = make_plot(client, admin, "Plot 1")
    res = ask(client, admin, plot["id"])
    assert res.status_code == 422 and "No clear satellite reading" in res.json()["detail"]
    add_readings(db_session, plot["id"], [0.7, 0.72, 0.71])
    assert ask(client, worker, plot["id"]).status_code == 403
    assert client.get(f"/api/plots/{plot['id']}/health/advice", headers=auth(worker)).json() == {"advice": None}
    assert ask(client, admin, plot["id"]).status_code == 200
    seen = client.get(f"/api/plots/{plot['id']}/health/advice", headers=auth(worker)).json()["advice"]
    assert seen["items"] and seen["outdated"] is False


def test_bare_plot_is_422(client, users, no_gemini):
    bare = client.post("/api/plots", headers=auth(users["admin"]), json={"name": "Plot 2"}).json()
    assert ask(client, users["admin"], bare["id"]).status_code == 422


# ── Rules ───────────────────────────────────────────────────────────────────

def test_rules_flag_a_fall_in_greenness(client, users, db_session, no_gemini):
    plot = make_plot(client, users["admin"], "Plot 3")
    add_readings(db_session, plot["id"], [0.74, 0.73, 0.75, 0.58])
    out = ask(client, users["admin"], plot["id"]).json()["advice"]
    assert out["source"] == "rules"
    first = out["items"][0]
    assert first["priority"] == "high" and "fallen" in first["title"]
    assert "0.58" in first["description"] and "cannot tell which" in first["description"]
    assert out["based_on"]["change_from_plot_usual"] == pytest.approx(-0.16, abs=0.001)
    # Stored as an AI log, like the other recommendations
    log = db_session.query(AILog).filter(AILog.prediction_type == "crop_health_advice").one()
    assert json.loads(log.input_data)["plot_id"] == plot["id"]


def test_rules_mention_a_recent_harvest(client, users, db_session, no_gemini):
    admin = users["admin"]
    plot = make_plot(client, admin, "Plot 4")
    add_readings(db_session, plot["id"], [0.74, 0.75, 0.6])
    res = client.post("/api/harvest", headers=auth(admin), json={
        "field_name": "", "plot_id": plot["id"], "harvest_date": str(date.today() - timedelta(days=6)),
        "quantity_kg": 120, "grades": {"A": 60, "B": 40, "C": 20, "D": 0}})
    assert res.status_code in (200, 201), res.text
    text = ask(client, admin, plot["id"]).json()["advice"]["items"][0]["description"]
    assert "harvested 6 days ago" in text


def test_rules_steady_stale_and_farm_comparison(client, users, db_session, no_gemini):
    admin = users["admin"]
    steady = make_plot(client, admin, "Plot 5")
    add_readings(db_session, steady["id"], [0.72, 0.73, 0.72])
    titles = [i["title"] for i in ask(client, admin, steady["id"]).json()["advice"]["items"]]
    assert titles == ["Greenness on Plot 5 is steady"]

    old = make_plot(client, admin, "Plot 6", dx=0.002)
    add_readings(db_session, old["id"], [0.72, 0.71, 0.72], start=date.today() - timedelta(days=60))
    titles = [i["title"] for i in ask(client, admin, old["id"]).json()["advice"]["items"]]
    assert any(t.startswith("No clear image for") for t in titles)

    low = make_plot(client, admin, "Plot 7", dx=0.004)
    add_readings(db_session, low["id"], [0.55, 0.56, 0.55])
    out = ask(client, admin, low["id"]).json()["advice"]
    assert out["based_on"]["farm"]["plots_with_readings"] == 3
    assert any("less green than most plots" in i["title"] for i in out["items"])


def test_few_readings_say_so(client, users, db_session, no_gemini):
    plot = make_plot(client, users["admin"], "Plot 8")
    add_readings(db_session, plot["id"], [0.7])
    titles = [i["title"] for i in ask(client, users["admin"], plot["id"]).json()["advice"]["items"]]
    assert "Too few clear images for a trend" in titles


# ── Reuse ───────────────────────────────────────────────────────────────────

def test_same_readings_reuse_the_last_advice(client, users, db_session, fake_gemini):
    admin = users["admin"]
    plot = make_plot(client, admin, "Plot 9")
    add_readings(db_session, plot["id"], [0.7, 0.72, 0.71])
    fake_gemini["answer"] = [item()]
    first = ask(client, admin, plot["id"]).json()["advice"]
    again = ask(client, admin, plot["id"]).json()["advice"]
    assert first["reused"] is False and again["reused"] is True and len(fake_gemini["prompts"]) == 1
    assert ask(client, admin, plot["id"], force=True).json()["advice"]["reused"] is False
    assert len(fake_gemini["prompts"]) == 2

    # A new reading makes the saved advice outdated until it is asked for again
    add_readings(db_session, plot["id"], [0.6], start=date.today() - timedelta(days=1))
    seen = client.get(f"/api/plots/{plot['id']}/health/advice", headers=auth(admin)).json()["advice"]
    assert seen["outdated"] is True
    assert ask(client, admin, plot["id"]).json()["advice"]["reused"] is False


# ── Gemini ──────────────────────────────────────────────────────────────────

def test_gemini_answer_is_used_with_guard_rails(client, users, db_session, fake_gemini):
    admin = users["admin"]
    plot = make_plot(client, admin, "Plot 10")
    add_readings(db_session, plot["id"], [0.74, 0.73, 0.58])
    fake_gemini["answer"] = [
        item("Fruit on Plot 10 is ripe", action="Harvest now"),          # dropped: greenness is not ripeness
        item("Greenness fell on Plot 10", confidence=95, priority="high"),  # confidence capped at 80
        item("Plan a field check", action="Harvest soon"),                 # dropped
    ]
    out = ask(client, admin, plot["id"]).json()["advice"]
    assert out["source"] == "gemini"
    assert [i["title"] for i in out["items"]] == ["Greenness fell on Plot 10"]
    assert out["items"][0]["confidence"] == 80
    prompt = fake_gemini["prompts"][0]
    assert "Never say anything about fruit ripeness" in prompt and '"ndvi": 0.58' in prompt


@pytest.mark.parametrize("answer,error", [
    ([item("Ready to harvest", action="Harvest now")], None),   # nothing usable left
    (None, "Gemini returned HTTP 500"),
    ({"not": "a list"}, None),
])
def test_unusable_or_failed_gemini_falls_back_to_rules(client, users, db_session, fake_gemini, answer, error):
    plot = make_plot(client, users["admin"], "Plot 11")
    add_readings(db_session, plot["id"], [0.74, 0.73, 0.58])
    fake_gemini["answer"], fake_gemini["error"] = answer, error
    out = ask(client, users["admin"], plot["id"]).json()["advice"]
    assert out["source"] == "rules" and "fallen" in out["items"][0]["title"]


def test_advice_never_calls_copernicus(client, users, db_session, no_gemini, monkeypatch):
    from app.services import crop_health_service as ch

    def boom(*a, **k):
        raise AssertionError("Copernicus must not be called for advice")
    monkeypatch.setattr(ch, "fetch_statistics", boom)
    plot = make_plot(client, users["admin"], "Plot 12")
    add_readings(db_session, plot["id"], [0.7, 0.7, 0.7])
    assert ask(client, users["admin"], plot["id"]).status_code == 200


def test_ripeness_filter():
    assert advice._RIPENESS.search("Fruit is ripe")
    assert advice._RIPENESS.search("Ready for harvest")
    assert not advice._RIPENESS.search("Greenness fell on Plot 3")
