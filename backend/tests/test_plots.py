"""
Farm map plots: admin-only writes, read-only workers, outline checks, unique
names, per-plot summary, outline import, the harvest link and the migration.
"""

import math
from datetime import date

import pytest
from sqlalchemy import create_engine, inspect, text

from app.config import Base
from app.schema_upgrade import upgrade_schema
from app.services.plot_geometry import InvalidOutline, ring_area_m2, validate_outline

from tests.test_grading_yield import auth, client, create, db_session, users  # noqa: F401 - fixtures

# About 100 m x 100 m near the equator (1 ha)
SQUARE = {"type": "Polygon", "coordinates": [[
    [101.0, 3.0], [101.0009, 3.0], [101.0009, 3.0009], [101.0, 3.0009], [101.0, 3.0],
]]}
OTHER = {"type": "Polygon", "coordinates": [[
    [101.002, 3.0], [101.003, 3.0], [101.003, 3.001], [101.002, 3.0],
]]}


def make(client, admin, name, **body):
    return client.post("/api/plots", headers=auth(admin), json={"name": name, **body})


# ── Outline checks (pure) ────────────────────────────────────────────────────

def test_square_area_and_centre():
    out = validate_outline(SQUARE)
    assert out["area_m2"] == pytest.approx(10_000, rel=0.01)
    assert out["centre_lat"] == pytest.approx(3.00045, abs=1e-6)
    assert out["centre_lng"] == pytest.approx(101.00045, abs=1e-6)


def test_feature_wrapper_altitude_and_single_part_multipolygon_are_accepted():
    with_alt = [[x, y, 12.5] for x, y in SQUARE["coordinates"][0]]
    feature = {"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [with_alt]}}
    assert validate_outline(feature)["geometry"] == SQUARE
    multi = {"type": "MultiPolygon", "coordinates": [SQUARE["coordinates"]]}
    assert validate_outline(multi)["geometry"] == SQUARE


@pytest.mark.parametrize("outline,reason", [
    ("not json", "not valid JSON"),
    ({"type": "Point", "coordinates": [101, 3]}, "must be a Polygon"),
    ({"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3], [101.001, 3.001], [101, 3.001]]]}, "not closed"),
    ({"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3], [101, 3]]]}, "at least three"),
    ({"type": "Polygon", "coordinates": [[[200, 3], [201, 3], [201, 4], [200, 3]]]}, "outside the valid"),
    ({"type": "Polygon", "coordinates": [[["a", 3], [101, 3], [101, 4], ["a", 3]]]}, "numbers"),
    # A bow tie: its edges cross
    ({"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3.001], [101.001, 3], [101, 3.001], [101, 3]]]},
     "crosses itself"),
    ({"type": "Polygon", "coordinates": [SQUARE["coordinates"][0], SQUARE["coordinates"][0]]}, "Holes"),
    ({"type": "MultiPolygon", "coordinates": [SQUARE["coordinates"], OTHER["coordinates"]]}, "one single shape"),
    ({"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3], [101.002, 3], [101, 3]]]}, "no area"),
    ({"type": "Polygon", "coordinates": [[[100, 2], [102, 2], [102, 4], [100, 2]]]}, "larger than 1,000 ha"),
])
def test_invalid_outlines_are_rejected(outline, reason):
    with pytest.raises(InvalidOutline, match=reason):
        validate_outline(outline)


def test_area_formula_matches_a_known_value():
    # A one-degree cell on a sphere: R^2 * d_lng * (sin lat2 - sin lat1)
    ring = [(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)]
    exact = 6378137.0 ** 2 * math.radians(1) * math.sin(math.radians(1))
    assert ring_area_m2(ring) == pytest.approx(exact, rel=1e-9)


# ── Permissions ──────────────────────────────────────────────────────────────

def test_admin_can_create_update_and_delete(client, users):
    admin = users["admin"]
    res = make(client, admin, "Plot 1", note="Near the gate")
    assert res.status_code == 201, res.text
    plot = res.json()
    assert (plot["name"], plot["boundary"], plot["area_m2"], plot["boundary_updated_at"]) == ("Plot 1", None, None, None)

    res = client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"boundary": SQUARE})
    assert res.status_code == 200, res.text
    drawn = res.json()
    assert drawn["area_m2"] == pytest.approx(10_000, rel=0.01)
    assert drawn["boundary_updated_at"] is not None

    # Renaming or editing the note leaves the outline's last-edited date alone
    res = client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"name": "Plot 2", "note": ""})
    assert res.status_code == 200
    assert res.json()["name"] == "Plot 2" and res.json()["note"] is None
    assert res.json()["boundary_updated_at"] == drawn["boundary_updated_at"]

    # Clearing the outline
    res = client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"boundary": None})
    assert res.json()["boundary"] is None and res.json()["area_m2"] is None

    assert client.delete(f"/api/plots/{plot['id']}", headers=auth(admin)).status_code == 204
    assert client.get("/api/plots", headers=auth(admin)).json() == []


def test_worker_can_read_but_not_write(client, users):
    admin, worker = users["admin"], users["hazriq"]
    plot = make(client, admin, "Plot 1", boundary=SQUARE).json()

    assert client.get("/api/plots", headers=auth(worker)).status_code == 200
    assert client.get(f"/api/plots/{plot['id']}/summary", headers=auth(worker)).status_code == 200
    assert client.get("/api/plots/map-view", headers=auth(worker)).status_code == 200

    for method, url, body in (
        ("post", "/api/plots", {"name": "Plot 9"}),
        ("put", f"/api/plots/{plot['id']}", {"name": "Plot 9"}),
        ("delete", f"/api/plots/{plot['id']}", None),
        ("put", "/api/plots/map-view", {"lat": 3, "lng": 101, "zoom": 16}),
        ("post", "/api/plots/import/preview", {"items": []}),
        ("post", "/api/plots/import", {"items": [], "overwrite_plot_ids": []}),
    ):
        res = getattr(client, method)(url, headers=auth(worker), **({"json": body} if body is not None else {}))
        assert res.status_code == 403, (method, url, res.text)
    assert client.get("/api/plots", headers=auth(admin)).json()[0]["name"] == "Plot 1"


def test_no_token_is_refused(client, users):
    assert client.get("/api/plots").status_code in (401, 403)


def test_worker_never_sees_deactivated_plots(client, users):
    admin, worker = users["admin"], users["hazriq"]
    plot = make(client, admin, "Plot 1").json()
    client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"is_active": False})
    assert client.get("/api/plots", headers=auth(admin)).json() == []
    assert len(client.get("/api/plots?include_inactive=true", headers=auth(admin)).json()) == 1
    assert client.get("/api/plots?include_inactive=true", headers=auth(worker)).json() == []
    assert client.get(f"/api/plots/{plot['id']}/summary", headers=auth(worker)).status_code == 404


# ── Validation through the API ───────────────────────────────────────────────

def test_invalid_polygon_is_rejected_on_create_and_update(client, users):
    admin = users["admin"]
    bow_tie = {"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3.001], [101.001, 3], [101, 3.001], [101, 3]]]}
    res = make(client, admin, "Plot 1", boundary=bow_tie)
    assert res.status_code == 422 and "crosses itself" in res.json()["detail"]

    plot = make(client, admin, "Plot 1", boundary=SQUARE).json()
    res = client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"boundary": {"type": "LineString"}})
    assert res.status_code == 422
    # The saved outline is untouched
    assert client.get("/api/plots", headers=auth(admin)).json()[0]["boundary"] == SQUARE


@pytest.mark.parametrize("duplicate", ["Plot 3", "plot 3", "  PLOT   3 ", "Plot 03", "plot3"])
def test_duplicate_name_is_rejected(client, users, duplicate):
    admin = users["admin"]
    assert make(client, admin, "Plot 3").status_code == 201
    res = make(client, admin, duplicate)
    assert res.status_code == 409, res.text


def test_duplicate_name_is_rejected_on_rename(client, users):
    admin = users["admin"]
    make(client, admin, "Plot 1")
    second = make(client, admin, "Plot 2").json()
    res = client.put(f"/api/plots/{second['id']}", headers=auth(admin), json={"name": "plot 1"})
    assert res.status_code == 409
    # Renaming a plot to its own name in another case is allowed
    res = client.put(f"/api/plots/{second['id']}", headers=auth(admin), json={"name": "PLOT 2"})
    assert res.status_code == 200 and res.json()["name"] == "PLOT 2"


def test_blank_name_is_rejected(client, users):
    assert make(client, users["admin"], "   ").status_code == 422


def test_plots_are_listed_in_number_order(client, users):
    for n in (10, 2, 1, 17):
        make(client, users["admin"], f"Plot {n}")
    names = [p["name"] for p in client.get("/api/plots", headers=auth(users["admin"])).json()]
    assert names == ["Plot 1", "Plot 2", "Plot 10", "Plot 17"]


# ── Harvest link and summary ─────────────────────────────────────────────────

def test_batches_link_to_a_plot_and_the_summary_adds_them_up(client, users):
    admin, hazriq, arif = users["admin"], users["hazriq"], users["arif"]
    plot = make(client, admin, "Plot 4").json()

    # No field text: the batch takes the plot's name
    res = create(client, hazriq, kg=200.0, grades=None, plot_id=plot["id"], field_name="")
    assert res.status_code == 201, res.text
    first = res.json()
    assert (first["plot_id"], first["plot_name"], first["field_name"]) == (plot["id"], "Plot 4", "Plot 4")
    res = create(client, arif, kg=100.0, grades=None, plot_id=plot["id"], field_name="Plot 4, row 12")
    assert res.json()["field_name"] == "Plot 4, row 12"
    client.patch(f"/api/harvest/{first['id']}", headers=auth(admin), json={"spoilage_kg": 5})

    # A batch with no plot still works exactly as before
    assert create(client, hazriq, kg=50.0, grades=None).json()["plot_id"] is None

    summary = client.get(f"/api/plots/{plot['id']}/summary", headers=auth(admin)).json()
    assert (summary["batch_count"], summary["harvested_kg"], summary["spoilage_kg"]) == (2, 300.0, 5.0)
    assert len(summary["recent_batches"]) == 2

    # Same totals for a worker, but only their own batches in the list
    mine = client.get(f"/api/plots/{plot['id']}/summary", headers=auth(arif)).json()
    assert mine["batch_count"] == 2
    assert [b["quantity_kg"] for b in mine["recent_batches"]] == [100.0]

    # A plot with batches is deactivated, not deleted
    assert client.delete(f"/api/plots/{plot['id']}", headers=auth(admin)).status_code == 409
    listed = client.get("/api/plots", headers=auth(admin)).json()
    assert listed[0]["batch_count"] == 2
    assert listed[0]["harvested_kg"] == 300.0


def test_rejected_kg_is_summed(client, users):
    admin = users["admin"]
    plot = make(client, admin, "Plot 5").json()
    res = create(client, admin, kg=200.0, grades={"A": 150, "B": 30}, non_marketable_kg=20, plot_id=plot["id"])
    assert res.status_code == 201, res.text
    assert client.get(f"/api/plots/{plot['id']}/summary", headers=auth(admin)).json()["rejected_kg"] == 20.0


def test_unknown_or_deactivated_plot_is_refused_for_a_new_batch(client, users):
    admin = users["admin"]
    assert create(client, admin, grades=None, plot_id=999).status_code == 400
    plot = make(client, admin, "Plot 6").json()
    client.put(f"/api/plots/{plot['id']}", headers=auth(admin), json={"is_active": False})
    res = create(client, admin, grades=None, plot_id=plot["id"])
    assert res.status_code == 400 and "deactivated" in res.json()["detail"]
    # No field text and no plot
    assert create(client, admin, grades=None, field_name=" ").status_code == 400


def test_batch_plot_can_be_set_and_cleared_with_a_timeline_event(client, users):
    admin = users["admin"]
    plot = make(client, admin, "Plot 7").json()
    batch = create(client, admin, grades=None).json()
    res = client.patch(f"/api/harvest/{batch['id']}", headers=auth(admin), json={"plot_id": plot["id"]})
    assert res.status_code == 200 and res.json()["plot_name"] == "Plot 7"
    res = client.patch(f"/api/harvest/{batch['id']}", headers=auth(admin), json={"plot_id": None})
    assert res.json()["plot_id"] is None
    # Leaving plot_id out keeps the link as it is
    client.patch(f"/api/harvest/{batch['id']}", headers=auth(admin), json={"plot_id": plot["id"]})
    assert client.patch(f"/api/harvest/{batch['id']}", headers=auth(admin), json={"notes": "x"}).json()["plot_id"] == plot["id"]
    events = client.get(f"/api/harvest/{batch['id']}/events", headers=auth(admin)).json()
    descriptions = [e["description"] for e in events["items"]]
    assert "Linked to Plot 7." in descriptions and "Unlinked from Plot 7." in descriptions


def test_per_fruit_batch_takes_the_plot(client, users):
    admin = users["admin"]
    plot = make(client, admin, "Plot 8").json()
    body = {"field_name": "", "plot_id": plot["id"], "harvest_date": str(date.today()),
            "first_fruit": {"weight_kg": 1.8, "final_grade": "A"}}
    res = client.post("/api/fruit-grading/batches", headers=auth(admin), json=body)
    assert res.status_code == 201, res.text
    batch = client.get("/api/harvest", headers=auth(admin)).json()["items"][0]
    assert (batch["plot_id"], batch["field_name"]) == (plot["id"], "Plot 8")


# ── Map starting view ────────────────────────────────────────────────────────

def test_map_view_starts_unset_and_keeps_other_settings(client, users):
    admin = users["admin"]
    assert client.get("/api/plots/map-view", headers=auth(admin)).json()["is_set"] is False
    client.put("/api/settings", headers=auth(admin), json={
        "farm_name": "Seri Nenas Farm", "farm_location": "", "timezone": "Asia/Kuala_Lumpur", "language": "English"})
    res = client.put("/api/plots/map-view", headers=auth(admin), json={"lat": 2.1, "lng": 102.5, "zoom": 17})
    assert res.status_code == 200
    assert client.get("/api/plots/map-view", headers=auth(users["hazriq"])).json() == {
        "lat": 2.1, "lng": 102.5, "zoom": 17, "is_set": True}
    assert client.get("/api/settings", headers=auth(admin)).json()["farm_name"] == "Seri Nenas Farm"
    assert client.put("/api/plots/map-view", headers=auth(admin),
                      json={"lat": 95, "lng": 102.5, "zoom": 17}).status_code == 422


# ── Import ───────────────────────────────────────────────────────────────────

def test_import_preview_matches_by_name_and_saves_only_what_was_agreed(client, users):
    admin = users["admin"]
    p1 = make(client, admin, "Plot 1").json()
    p2 = make(client, admin, "Plot 2", boundary=OTHER).json()
    p3 = make(client, admin, "Plot 3", boundary=OTHER).json()
    make(client, admin, "Plot 4")
    items = [
        {"name": "plot 01", "geometry": SQUARE},  # new
        {"name": "Plot 2", "geometry": SQUARE},   # would overwrite
        {"name": "Plot 3", "geometry": SQUARE},   # would overwrite, not agreed
        {"name": "Plot 99", "geometry": SQUARE},  # no plot
        {"name": "Plot 4", "geometry": {"type": "Polygon", "coordinates": [[[101, 3], [101.001, 3]]]}},  # invalid
    ]
    res = client.post("/api/plots/import/preview", headers=auth(admin), json={"items": items})
    assert res.status_code == 200, res.text
    statuses = [(r["plot_name"], r["status"]) for r in res.json()["items"]]
    assert statuses == [("Plot 1", "new"), ("Plot 2", "overwrite"), ("Plot 3", "overwrite"),
                        (None, "no_match"), ("Plot 4", "invalid")]
    # The preview saved nothing
    assert client.get("/api/plots", headers=auth(admin)).json()[0]["boundary"] is None

    res = client.post("/api/plots/import", headers=auth(admin), json={"items": items, "overwrite_plot_ids": [p2["id"]]})
    assert res.status_code == 200, res.text
    assert sorted(res.json()["saved"]) == ["Plot 1", "Plot 2"]
    plots = {p["name"]: p for p in client.get("/api/plots", headers=auth(admin)).json()}
    assert plots["Plot 1"]["boundary"] == SQUARE and plots["Plot 1"]["boundary_updated_at"]
    assert plots["Plot 2"]["boundary"] == SQUARE
    assert plots["Plot 3"]["boundary"] == validate_outline(OTHER)["geometry"]  # kept
    assert plots["Plot 4"]["boundary"] is None
    assert p1["id"] and p3["id"]

    # Importing the same file again changes nothing
    again = client.post("/api/plots/import/preview", headers=auth(admin), json={"items": items[:2]}).json()
    assert [r["status"] for r in again["items"]] == ["unchanged", "unchanged"]


def test_import_flags_two_shapes_for_one_plot(client, users):
    admin = users["admin"]
    make(client, admin, "Plot 1")
    items = [{"name": "Plot 1", "geometry": SQUARE}, {"name": "PLOT 1", "geometry": OTHER}]
    res = client.post("/api/plots/import", headers=auth(admin), json={"items": items, "overwrite_plot_ids": []})
    assert res.json()["saved"] == []
    assert client.get("/api/plots", headers=auth(admin)).json()[0]["boundary"] is None


# ── Migration of an existing database ────────────────────────────────────────

OLD_HARVEST = """CREATE TABLE harvest (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, batch_number VARCHAR(50) NOT NULL,
    field_name VARCHAR(100) NOT NULL, harvest_date DATE NOT NULL, quantity_kg FLOAT NOT NULL,
    quality_grade VARCHAR(20), ripeness_level FLOAT, harvest_status VARCHAR(20) NOT NULL,
    spoilage_kg FLOAT NOT NULL, rejected_kg FLOAT NOT NULL, notes TEXT,
    created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL)"""


def test_upgrade_adds_plot_link_and_keeps_old_batches(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text(OLD_HARVEST))
        conn.execute(text("INSERT INTO harvest VALUES (1, 1, 'PT-2025-001', 'Block A', '2025-06-01', 200, "
                          "'mixed', 7, 'graded', 3, 4, 'old', '2025-06-01', '2025-06-01')"))

    upgrade_schema(engine)
    upgrade_schema(engine)  # a second start changes nothing

    assert "plots" in inspect(engine).get_table_names()
    assert "plot_id" in {c["name"] for c in inspect(engine).get_columns("harvest")}
    with engine.begin() as conn:
        row = conn.execute(text("SELECT batch_number, field_name, quantity_kg, spoilage_kg, rejected_kg, notes, plot_id "
                                "FROM harvest")).one()
        assert tuple(row) == ("PT-2025-001", "Block A", 200, 3, 4, "old", None)
        assert conn.execute(text("SELECT COUNT(*) FROM plots")).scalar() == 0  # no plot invented
    engine.dispose()


def test_fresh_database_creates_plots_table():
    assert "plots" in Base.metadata.tables
    assert "plot_id" in Base.metadata.tables["harvest"].columns


# ── Plot 1 to Plot N in one step ─────────────────────────────────────────────

def test_numbered_plots_are_created_and_existing_ones_skipped(client, users):
    admin = users["admin"]
    make(client, admin, "Plot 3", boundary=SQUARE)
    old = make(client, admin, "plot 04").json()  # same plot as "Plot 4"
    client.put(f"/api/plots/{old['id']}", headers=auth(admin), json={"is_active": False})

    res = client.post("/api/plots/numbered", headers=auth(admin), json={"up_to": 20})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["skipped"] == ["Plot 3", "Plot 4"]
    assert len(body["created"]) == 18 and body["created"][0] == "Plot 1" and body["created"][-1] == "Plot 20"

    plots = client.get("/api/plots?include_inactive=true", headers=auth(admin)).json()
    assert len(plots) == 20
    # Existing plots keep their outline and state; new ones are names only
    by_name = {p["name"]: p for p in plots}
    assert by_name["Plot 3"]["boundary"] == SQUARE
    assert by_name["plot 04"]["is_active"] is False
    assert by_name["Plot 20"]["boundary"] is None

    again = client.post("/api/plots/numbered", headers=auth(admin), json={"up_to": 20}).json()
    assert again["created"] == [] and len(again["skipped"]) == 20


def test_numbered_plots_are_admin_only_and_bounded(client, users):
    assert client.post("/api/plots/numbered", headers=auth(users["hazriq"]), json={"up_to": 20}).status_code == 403
    for bad in (0, 101):
        assert client.post("/api/plots/numbered", headers=auth(users["admin"]), json={"up_to": bad}).status_code == 422
