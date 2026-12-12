"""
Experimental crop health: Copernicus is always mocked here. No real credentials
and no network calls; the fake client id and secret below are placeholders.
"""

import json
import logging
import math
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from shapely.geometry import shape

from app.config import settings
from app.models import AppSetting, PlotHealth
from app.services import crop_health_service as ch

from tests.test_grading_yield import auth, client, db_session, users  # noqa: F401 - fixtures

FAKE_ID = "test-client-id-not-real"
FAKE_SECRET = "test-secret-not-real-9f3c"

# About 100 m x 100 m (1 ha) near Pontian, Johor
SQUARE = {"type": "Polygon", "coordinates": [[
    [103.4, 1.5], [103.4009, 1.5], [103.4009, 1.5009], [103.4, 1.5009], [103.4, 1.5],
]]}
# About 30 m x 30 m: nothing left once 10 m is taken off each side
TINY = {"type": "Polygon", "coordinates": [[
    [103.41, 1.5], [103.41027, 1.5], [103.41027, 1.50027], [103.41, 1.50027], [103.41, 1.5],
]]}


def day(d: date, clear: float, cloud: float, ndvi: float = 0.7, pixels: int = 64, no_data: int = 0) -> dict:
    """One P1D interval as the Statistical API returns it"""
    def stats(mean):
        return {"stats": {"min": 0, "max": 1, "mean": mean, "stDev": 0.1,
                          "sampleCount": pixels, "noDataCount": no_data}}
    return {
        "interval": {"from": f"{d.isoformat()}T00:00:00Z", "to": f"{(d + timedelta(days=1)).isoformat()}T00:00:00Z"},
        "outputs": {"stats": {"bands": {"B0": stats(ndvi * clear), "B1": stats(clear), "B2": stats(cloud)}}},
    }


class FakeCopernicus:
    """Stands in for httpx.post; records each call"""

    def __init__(self):
        self.days = []
        self.token_status = 200
        self.stats_status = 200
        self.raise_error = None
        self.calls = []
        self.units = "0.28"

    def __call__(self, url, **kwargs):
        self.calls.append((url, kwargs))
        request = httpx.Request("POST", url)
        if self.raise_error:
            raise self.raise_error
        if url == ch.TOKEN_URL:
            body = {"access_token": "fake-token", "expires_in": 600} if self.token_status == 200 else {"error": "invalid_client"}
            return httpx.Response(self.token_status, json=body, request=request)
        assert url == ch.STATS_URL
        if self.stats_status != 200:
            return httpx.Response(self.stats_status, json={"error": {"message": "nope"}}, request=request)
        return httpx.Response(200, json={"status": "OK", "data": self.days},
                              headers={"x-processingunits-spent": self.units}, request=request)

    @property
    def stats_calls(self):
        return [kw for url, kw in self.calls if url == ch.STATS_URL]


@pytest.fixture
def cdse(monkeypatch):
    fake = FakeCopernicus()
    monkeypatch.setattr(settings, "cdse_client_id", FAKE_ID)
    monkeypatch.setattr(settings, "cdse_client_secret", FAKE_SECRET)
    monkeypatch.setattr(ch.httpx, "post", fake)
    monkeypatch.setitem(ch._token, "value", None)
    monkeypatch.setitem(ch._token, "expires", 0.0)
    return fake


@pytest.fixture
def plot(client, users):
    res = client.post("/api/plots", headers=auth(users["admin"]), json={"name": "Plot 3", "boundary": SQUARE})
    assert res.status_code == 201, res.text
    return res.json()


def refresh(client, user, plot_id, force=False):
    return client.post(f"/api/plots/{plot_id}/health/refresh{'?force=true' if force else ''}", headers=auth(user))


def health_of(client, user, plot_id):
    res = client.get("/api/plots/health", headers=auth(user))
    assert res.status_code == 200
    return res.json(), next(p for p in res.json()["plots"] if p["plot_id"] == plot_id)


def age_last_check(db_session, hours=13):
    """Pretend the last check happened `hours` ago, past the 12-hour wait"""
    row = db_session.query(AppSetting).first()
    data = json.loads(row.data)
    for status in data["crop_health"]["plots"].values():
        when = datetime.now(timezone.utc) - timedelta(hours=hours)
        status["checked_at"] = when.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    row.data = json.dumps(data)
    db_session.commit()


# ── Geometry and parsing (pure) ─────────────────────────────────────────────

def test_outline_is_shrunk_about_10_m_inward():
    inner = shape(ch.inner_outline(json.dumps(SQUARE)))
    outer = shape({"type": "Polygon", "coordinates": [[ch._to_mercator(x, y) for x, y in SQUARE["coordinates"][0]]]})
    scale = 1 / math.cos(math.radians(1.5))
    # Each side loses 10 true metres: a ~100 m square becomes ~80 m
    assert (outer.bounds[2] - outer.bounds[0]) / scale == pytest.approx(100, abs=1.5)
    assert (inner.bounds[2] - inner.bounds[0]) / scale == pytest.approx(80, abs=1.5)
    assert inner.bounds[0] - outer.bounds[0] == pytest.approx(10 * scale, rel=0.01)
    assert outer.contains(inner)


def test_tiny_plot_has_nothing_left_after_the_inset():
    assert ch.inner_outline(json.dumps(TINY)) is None


def test_parse_clear_cloudy_and_empty_days():
    clear = ch.parse_interval(day(date(2026, 11, 1), clear=1.0, cloud=0.0, ndvi=0.76))
    assert clear["is_clear"] and clear["mean_ndvi"] == pytest.approx(0.76) and clear["clear_pixels"] == 64
    cloudy = ch.parse_interval(day(date(2026, 11, 4), clear=0.0, cloud=1.0))
    assert not cloudy["is_clear"] and cloudy["mean_ndvi"] is None and cloudy["cloud_share"] == 1.0
    # 13% clear: a value is computed from the few clear pixels but the pass is not counted as clear
    partly = ch.parse_interval(day(date(2026, 11, 24), clear=0.13, cloud=0.87, ndvi=0.41))
    assert not partly["is_clear"] and partly["mean_ndvi"] == pytest.approx(0.41)
    assert ch.parse_interval(day(date(2026, 11, 5), clear=0, cloud=0, pixels=64, no_data=64)) is None
    assert ch.parse_interval({"interval": {"from": "2026-11-06T00:00:00Z"}, "error": {"type": "EXECUTION_ERROR"}}) is None


# ── Refreshing ───────────────────────────────────────────────────────────────

def test_clear_dates_are_stored_and_cloudy_ones_flagged(client, users, cdse, plot):
    cdse.days = [
        day(date(2026, 11, 1), 1.0, 0.0, 0.77),
        day(date(2026, 11, 4), 0.0, 1.0),
        day(date(2026, 11, 19), 1.0, 0.0, 0.74),
    ]
    res = refresh(client, users["admin"], plot["id"])
    assert res.status_code == 200
    body = res.json()
    assert body["result"] == "ok" and body["new_readings"] == 3 and body["processing_units"] == pytest.approx(0.28)
    view = body["plot"]
    assert view["last_clear"]["date"] == "2026-11-19" and view["last_clear"]["ndvi"] == pytest.approx(0.74)
    assert [t["date"] for t in view["trend"]] == ["2026-11-01", "2026-11-19"]  # cloudy pass left out
    assert view["cloudy_since_last_clear"] is False

    # The request went to the shrunk outline in Web Mercator, one value per day, 10 m pixels
    sent = cdse.stats_calls[0]["json"]
    assert sent["input"]["bounds"]["properties"]["crs"].endswith("3857")
    assert sent["aggregation"]["aggregationInterval"] == {"of": "P1D"}
    assert sent["input"]["data"] == [{"type": "sentinel-2-l2a"}]

    overview, _ = health_of(client, users["admin"], plot["id"])
    assert overview["usage"]["requests"] == 1 and overview["usage"]["processing_units"] == pytest.approx(0.28)
    assert overview["attribution"].startswith("Contains modified Copernicus Sentinel data")


def test_only_cloud_keeps_the_last_clear_value(client, users, cdse, plot, db_session):
    cdse.days = [day(date(2026, 11, 1), 1.0, 0.0, 0.77)]
    refresh(client, users["admin"], plot["id"])
    age_last_check(db_session)
    cdse.days = [day(date(2026, 11, 9), 0.0, 1.0), day(date(2026, 11, 14), 0.1, 0.9, 0.4)]
    body = refresh(client, users["admin"], plot["id"]).json()
    assert body["result"] == "cloud_only" and body["new_readings"] == 2
    view = body["plot"]
    assert view["last_clear"]["date"] == "2026-11-01" and view["latest_pass"] == "2026-11-14"
    assert view["cloudy_since_last_clear"] is True


def test_second_refresh_asks_only_for_new_dates_and_waits_12_hours(client, users, cdse, plot, db_session):
    cdse.days = [day(date(2026, 11, 19), 1.0, 0.0)]
    refresh(client, users["admin"], plot["id"])
    first = cdse.stats_calls[0]["json"]["aggregation"]["timeRange"]
    assert datetime.now(timezone.utc) - datetime.fromisoformat(first["from"].replace("Z", "+00:00")) > timedelta(days=170)

    # Within 12 hours: Copernicus is not called at all
    again = refresh(client, users["admin"], plot["id"]).json()
    assert again["result"] == "recently_checked" and len(cdse.stats_calls) == 1

    age_last_check(db_session)
    cdse.days = [day(date(2026, 11, 19), 1.0, 0.0)]  # same pass again: nothing new
    later = refresh(client, users["admin"], plot["id"]).json()
    assert later["result"] == "no_new_data" and len(cdse.stats_calls) == 2
    assert cdse.stats_calls[1]["json"]["aggregation"]["timeRange"]["from"] == "2026-11-20T00:00:00Z"
    assert db_session.query(PlotHealth).count() == 1


def test_force_skips_the_wait(client, users, cdse, plot):
    cdse.days = [day(date(2026, 11, 19), 1.0, 0.0)]
    refresh(client, users["admin"], plot["id"])
    assert refresh(client, users["admin"], plot["id"], force=True).json()["result"] in ("no_new_data", "ok")
    assert len(cdse.stats_calls) == 2


@pytest.mark.parametrize("setup,expect", [
    (lambda f: setattr(f, "raise_error", httpx.ConnectError("down")), "Could not reach Copernicus"),
    (lambda f: setattr(f, "raise_error", httpx.ReadTimeout("slow")), "did not answer in time"),
    (lambda f: setattr(f, "stats_status", 500), "HTTP 500"),
    (lambda f: setattr(f, "stats_status", 429), "usage limit"),
    (lambda f: setattr(f, "stats_status", 403), "may not use the Statistical API"),
    (lambda f: setattr(f, "token_status", 401), "refused the login"),
])
def test_api_failure_saves_nothing_and_the_map_still_works(client, users, cdse, plot, db_session, setup, expect,
                                                          caplog):
    cdse.days = [day(date(2026, 11, 1), 1.0, 0.0)]
    setup(cdse)
    caplog.set_level(logging.DEBUG)
    res = refresh(client, users["admin"], plot["id"])
    assert res.status_code == 200
    body = res.json()
    assert body["result"] == "failed" and expect in body["message"]
    assert db_session.query(PlotHealth).count() == 0
    # The secret is never echoed: not in the answer, the stored status or the log
    assert FAKE_SECRET not in res.text and FAKE_ID not in res.text
    assert FAKE_SECRET not in caplog.text
    assert all(FAKE_SECRET not in (row.data or "") for row in db_session.query(AppSetting).all())
    # Plots, summaries and the crop-health overview keep working
    assert client.get("/api/plots", headers=auth(users["hazriq"])).status_code == 200
    assert client.get(f"/api/plots/{plot['id']}/summary", headers=auth(users["hazriq"])).status_code == 200
    _, view = health_of(client, users["hazriq"], plot["id"])
    assert view["last_clear"] is None and view["result"] == "failed"
    # A failure does not start the 12-hour wait
    cdse.raise_error, cdse.stats_status, cdse.token_status = None, 200, 200
    assert refresh(client, users["admin"], plot["id"]).json()["result"] == "ok"


def test_failure_keeps_earlier_readings(client, users, cdse, plot):
    cdse.days = [day(date(2026, 11, 1), 1.0, 0.0, 0.7)]
    refresh(client, users["admin"], plot["id"])
    cdse.stats_status = 503
    body = refresh(client, users["admin"], plot["id"], force=True).json()
    assert body["result"] == "failed" and body["plot"]["last_clear"]["date"] == "2026-11-01"


def test_no_outline_tiny_plot_and_not_configured(client, users, cdse, monkeypatch):
    admin = users["admin"]
    bare = client.post("/api/plots", headers=auth(admin), json={"name": "Plot 9"}).json()
    tiny = client.post("/api/plots", headers=auth(admin), json={"name": "Plot 10", "boundary": TINY}).json()
    assert refresh(client, admin, bare["id"]).json()["result"] == "no_outline"
    assert refresh(client, admin, tiny["id"]).json()["result"] == "too_small"
    assert cdse.calls == []  # neither reached Copernicus

    monkeypatch.setattr(settings, "cdse_client_secret", "")
    assert refresh(client, admin, tiny["id"]).json()["result"] == "not_configured"
    assert client.get("/api/plots/health", headers=auth(admin)).json()["configured"] is False


def test_changed_outline_hides_and_then_clears_old_readings(client, users, cdse, plot, db_session):
    admin = users["admin"]
    cdse.days = [day(date(2026, 11, 1), 1.0, 0.0)]
    refresh(client, admin, plot["id"])
    bigger = {"type": "Polygon", "coordinates": [[
        [103.4, 1.5], [103.4012, 1.5], [103.4012, 1.5012], [103.4, 1.5012], [103.4, 1.5],
    ]]}
    client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"boundary": bigger})
    _, view = health_of(client, admin, plot["id"])
    assert view["last_clear"] is None and view["result"] is None  # old outline's reading not shown

    cdse.days = [day(date(2026, 11, 19), 1.0, 0.0)]
    body = refresh(client, admin, plot["id"]).json()  # new outline: no 12-hour wait
    assert body["result"] == "ok" and body["plot"]["last_clear"]["date"] == "2026-11-19"
    assert db_session.query(PlotHealth).count() == 1  # the old outline's reading was removed


def test_budget_guard_stops_calls_near_the_monthly_limit(client, users, cdse, plot, db_session):
    row = db_session.query(AppSetting).first()
    data = json.loads(row.data) if row else {}
    data["crop_health"] = {"plots": {}, "usage": {
        "month": datetime.now(timezone.utc).strftime("%Y-%m"), "processing_units": 9_500.0, "requests": 10}}
    if row:
        row.data = json.dumps(data)
    else:
        db_session.add(AppSetting(data=json.dumps(data)))
    db_session.commit()
    assert refresh(client, users["admin"], plot["id"]).json()["result"] == "budget"
    assert cdse.calls == []


def test_worker_can_read_but_not_refresh(client, users, cdse, plot):
    worker = users["hazriq"]
    assert refresh(client, worker, plot["id"]).status_code == 403
    assert cdse.calls == []
    res = client.get("/api/plots/health", headers=auth(worker))
    assert res.status_code == 200 and "usage" not in res.json()


def test_deleting_a_plot_removes_its_readings(client, users, cdse, plot, db_session):
    cdse.days = [day(date(2026, 11, 1), 1.0, 0.0)]
    refresh(client, users["admin"], plot["id"])
    assert client.delete(f"/api/plots/{plot['id']}", headers=auth(users["admin"])).status_code == 204
    assert db_session.query(PlotHealth).count() == 0


def test_unknown_plot_is_404(client, users, cdse):
    assert refresh(client, users["admin"], 9999).status_code == 404
