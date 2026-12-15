"""
PineTrack Agent: the 10 diagnostic questions as regression tests, plus compare, scorecard,
grade share, average fruit weight, trend direction, facts, waste reasons, advice mode and
suggestion chips. Gemini is always mocked; every number must come from our own queries.
"""

import logging
from datetime import date, datetime

import pytest

from app.models import FruitGrading, Waste
from app.services import plot_analysis_service as pa
from app.services.gemini_service import GeminiService
from tests.test_grading_yield import auth, client, db_session, users  # noqa: F401 (fixtures)
from tests.test_plot_analysis import _counts, ask, batch, farm, no_gemini, waste  # noqa: F401 (fixtures)

TODAY = date(2026, 12, 15)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(pa, "farm_today", lambda: TODAY)


@pytest.fixture
def data(db_session, users, farm):
    """
    The base farm (see test_plot_analysis.farm) plus December batches:
    Plot 1: PT-7 90 kg (AA 30, A 40, D 20), 2 kg waste recorded as Disease / Decay
    Plot 3: PT-8 60 kg (A 40, D 20), fruit weighed 1.2, 1.8, 2.1 kg (+ one undone 9 kg)
    Plot 2: PT-9 50 kg (B 50), 1 kg waste of type rotten with no loss cause

    All time: Plot 1 240 kg, 3 batches, waste 7 kg (2.9%), AA 25%, D 8.3%, fruit avg 1.5 kg
              Plot 3 170 kg, 3 batches, waste 4 kg (2.4%), AA 0%,  D 14.3%, fruit avg 1.7 kg
              Plot 2 50 kg, 1 batch, waste 1 kg (2%); Plot 4 60 kg, 1 batch, not graded
    """
    db, admin = db_session, users["admin"]
    b7 = batch(db, admin, "PT-7", farm[1], 90, date(2026, 12, 3), {"AA": 30, "A": 40, "D": 20})
    b8 = batch(db, admin, "PT-8", farm[3], 60, date(2026, 12, 5), {"A": 40, "D": 20})
    b9 = batch(db, admin, "PT-9", farm[2], 50, date(2026, 12, 10), {"B": 50})
    db.add(Waste(user_id=admin.id, harvest_id=b7.id, waste_type="rotten", loss_cause="disease_decay",
                 quantity_kg=2, waste_date=date(2026, 12, 4), classification="compostable"))
    db.add(Waste(user_id=admin.id, harvest_id=b9.id, waste_type="rotten", quantity_kg=1,
                 waste_date=date(2026, 12, 11), classification="compostable"))
    for i, (kg, undone) in enumerate([(1.2, False), (1.8, False), (2.1, False), (9.0, True)], 1):
        db.add(FruitGrading(harvest_id=b8.id, fruit_no=i, weight_kg=kg, sunburn_percent=0, look_level=0,
                            shape_level=0, final_grade="A", undone_at=datetime(2026, 12, 6) if undone else None))
    db.commit()
    return farm


def gemini(monkeypatch, intent, text="", rec="", general="", calls=None):
    """Gemini returns `intent` to the intent prompt and the given text to any wording prompt"""
    monkeypatch.setattr(GeminiService, "is_configured", staticmethod(lambda: True))

    def answer(prompt, schema):
        if calls is not None:
            calls.append(schema)
        if schema is pa.INTENT_SCHEMA:
            return intent
        return {"text": text, "recommendation": rec, "general_suggestion": general}
    monkeypatch.setattr(GeminiService, "generate_json", staticmethod(answer))


def m(measure=None, group_by="plot", plots=None, period="all_time", grade=None, mode=None):
    out = {"unsupported": False, "measure": measure, "group_by": group_by, "plots": plots or [], "period": period}
    if grade:
        out["grade"] = grade
    if mode:
        out["mode"] = mode
    return out


# ── The 10 diagnostic questions ──────────────────────────────────────────────

# (question, lang, the intent a good Gemini returns, status, mode, measure)
WITH_GEMINI = [
    ("Which plot lost the most fruit in November?", "en", m("waste_kg", period="2026-11"), "ok", "measure", "waste_kg"),
    ("Compare Plot 1 and Plot 3", "en", m(mode="compare", plots=["Plot 1", "Plot 3"]), "ok", "compare", None),
    ("Why is waste high in Plot 1?", "en", m("waste_kg", group_by="reason", plots=["Plot 1"]), "ok", "measure", "waste_kg"),
    ("How can I reduce waste?", "en", m(mode="advice"), "ok", "advice", None),
    ("How many kg did we harvest this month?", "en", m("harvest_kg", period="this_month"), "ok", "measure", "harvest_kg"),
    ("Berapa banyak sisa di Plot 2?", "ms", m("waste_kg", plots=["Plot 2"]), "ok", "measure", "waste_kg"),
    ("Which plot is best?", "en", m(mode="scorecard"), "ok", "scorecard", None),
    ("Is waste getting worse?", "en", m("waste_rate", group_by="month"), "ok", "measure", "waste_rate"),
    ("What is the average fruit weight in Plot 3?", "en", m("average_fruit_weight", plots=["Plot 3"]), "ok", "measure",
     "average_fruit_weight"),
    ("Which plot has the most Grade D?", "en", m("grade_share", grade="D"), "ok", "measure", "grade_share"),
]


@pytest.mark.parametrize("question,lang,intent,status,mode,measure", WITH_GEMINI)
def test_diagnostic_questions_with_gemini(client, users, data, monkeypatch, question, lang, intent, status, mode, measure):
    gemini(monkeypatch, intent)  # empty wording: the template is used
    body = ask(client, users["admin"], question, lang=lang)
    assert body["status"] == status
    assert body["mode"] == mode
    assert body["measure"] == measure
    assert body["text"]


# What gemini-3.5-flash-lite actually returned on 2026-12-15: a mode, but measure, grade or period left
# out. The keyword rules fill the gaps, and a question that names a measure is never a comparison.
# (question, lang, raw intent, mode, measure, extra checks on the body)
GEMINI_GAPS = [
    ("Which plot lost the most fruit in November?", "en",
     {"unsupported": False, "mode": "measure", "suggestions": [0, 4, 11]}, "measure", "waste_kg", {}),
    ("Why is waste high in Plot 1?", "en",
     {"unsupported": False, "mode": "measure", "suggestions": [0, 1, 9]}, "measure", "waste_kg",
     {"group_by": "reason", "title": "Waste by recorded reason in Plot 1 (kg)"}),
    ("Berapa banyak sisa di Plot 2?", "ms",
     {"unsupported": False, "mode": "measure", "plots": ["Plot 2"], "suggestions": []}, "measure", "waste_kg", {}),
    ("What is the average fruit weight in Plot 3?", "en",
     {"unsupported": False, "mode": "measure", "plots": ["Plot 3"], "suggestions": [7]}, "measure",
     "average_fruit_weight", {}),
    ("Which plot has the most Grade D?", "en",
     {"unsupported": False, "mode": "scorecard", "plots": []}, "measure", "grade_share", {"grade": "D"}),
    ("Compare Plot 1 and Plot 3", "en",
     {"unsupported": False, "mode": "compare", "plots": ["Plot 1", "Plot 3"], "suggestions": []}, "compare", None, {}),
    ("Which plot is best?", "en", {"unsupported": False, "mode": "scorecard"}, "scorecard", None, {}),
    ("How can I reduce waste?", "en", {"unsupported": False, "mode": "advice"}, "advice", None, {}),
]


@pytest.mark.parametrize("question,lang,raw,mode,measure,extra", GEMINI_GAPS)
def test_gaps_in_gemini_intents_are_filled_from_the_question(client, users, data, monkeypatch, question, lang, raw,
                                                             mode, measure, extra):
    gemini(monkeypatch, raw)
    body = ask(client, users["admin"], question, lang=lang)
    assert body["status"] == "ok"
    assert (body["mode"], body["measure"]) == (mode, measure)
    for k, v in extra.items():
        assert body[k] == v


def test_filled_period_and_plots_come_from_the_question():
    got = pa.fill_from_keywords({"unsupported": False, "mode": "measure"},
                                "Which plot lost the most fruit in November?", TODAY)
    assert (got["measure"], got["period"], got["plots"]) == ("waste_kg", "2026-11", [])
    # Gemini's own fields are kept
    got = pa.fill_from_keywords({"unsupported": False, "measure": "waste_rate", "period": "this_month"},
                                "Waste in Plot 2 in November", TODAY)
    assert (got["measure"], got["period"], got["plots"]) == ("waste_rate", "this_month", ["Plot 2"])
    assert pa.fill_from_keywords({"unsupported": True}, "waste", TODAY) == {"unsupported": True}


# (question, lang, status, mode, measure, extra checks on the body)
WITHOUT_GEMINI = [
    ("Which plot lost the most fruit in November?", "en", "ok", "measure", "waste_kg", {}),
    ("Compare Plot 1 and Plot 3", "en", "ok", "compare", None, {}),
    ("Why is waste high in Plot 1?", "en", "unsupported", "measure", None, {}),
    ("How can I reduce waste?", "en", "unsupported", "measure", None, {}),
    ("How many kg did we harvest this month?", "en", "ok", "measure", "harvest_kg", {}),
    ("Berapa banyak sisa di Plot 2?", "ms", "ok", "measure", "waste_kg", {}),
    ("Which plot is best?", "en", "unsupported", "measure", None, {}),
    ("Is waste getting worse?", "en", "ok", "measure", "waste_rate", {"group_by": "month"}),
    ("What is the average fruit weight in Plot 3?", "en", "ok", "measure", "average_fruit_weight", {}),
    ("Which plot has the most Grade D?", "en", "ok", "measure", "grade_share", {"grade": "D"}),
]


@pytest.mark.parametrize("question,lang,status,mode,measure,extra", WITHOUT_GEMINI)
def test_diagnostic_questions_without_gemini(client, users, data, no_gemini, question, lang, status, mode, measure,
                                             extra):
    body = ask(client, users["admin"], question, lang=lang)
    assert body["status"] == status
    assert body["mode"] == mode
    assert body["measure"] == measure
    for k, v in extra.items():
        assert body[k] == v
    if status == "unsupported":
        assert 1 <= len(body["suggestions"]) <= 3


def test_fallback_never_gives_a_wrong_ok(client, users, data, no_gemini):
    # Before: waste kg by plot, and total graded kg
    worse = ask(client, users["admin"], "Is waste getting worse?")
    assert worse["group_by"] == "month" and worse["measure"] == "waste_rate"
    assert worse["trend"]["direction"] in ("rising", "falling", "flat")
    d = ask(client, users["admin"], "Which plot has the most Grade D?")
    assert d["measure"] == "grade_share" and d["grade"] == "D" and d["unit"] == "%"
    assert d["text"].startswith("Plot 3 has the highest share of grade D fruit: 14.3%")


def test_fallback_month_name_without_a_year_is_the_latest_such_month():
    assert pa._keyword_period("waste in november", TODAY) == "2026-11"
    assert pa._keyword_period("waste in december", TODAY) == "2026-12"
    assert pa._keyword_period("sisa pada disember", TODAY) == "2026-12"
    assert pa._keyword_period("waste in november", date(2027, 2, 1)) == "2026-11"
    assert pa._keyword_period("waste in nov 2025", TODAY) == "2025-11"
    assert pa._keyword_period("may i see the waste", TODAY) == "all_time"  # "may" needs a year
    assert pa._keyword_period("waste in may 2026", TODAY) == "2026-05"


@pytest.mark.parametrize("question,measure", [
    ("How much fruit did we lose?", "waste_kg"),
    ("Which plot has the most loss?", "waste_kg"),
    ("Berapa kg buah dibuang di Plot 1?", "waste_kg"),
    ("Berapa banyak buah rosak?", "waste_kg"),
    ("Kadar kerosakan setiap petak", "spoilage_rate"),
    ("Adakah sisa meningkat?", "waste_kg"),
    ("Which plot has the most grade B?", "grade_share"),
    ("Which plot has the most grade AA?", "aa_share"),
])
def test_fallback_synonyms(question, measure):
    intent = pa._keyword_intent(question.lower(), TODAY, ["Plot 1", "Plot 2"])
    assert intent["unsupported"] is False and intent["measure"] == measure


@pytest.mark.parametrize("question", [
    "Why is waste high?", "How can I reduce waste?", "How do I improve the harvest?", "Which plot is worst for waste?",
    "Which plot is best?", "Kenapa sisa tinggi?", "Bagaimana nak kurangkan sisa?", "Should I harvest Plot 1 earlier?",
    "What is the average harvest?", "Compare Plot 1 and Plot 99",
])
def test_fallback_prefers_unsupported(question):
    assert pa._keyword_intent(question.lower(), TODAY, ["Plot 1", "Plot 3"]) == {"unsupported": True}


def test_trend_words_group_by_month():
    for q in ("is waste getting worse?", "harvest trend", "adakah hasil tuaian meningkat?", "sisa menurun?"):
        assert pa._keyword_intent(q, TODAY, [])["group_by"] == "month", q


# ── Compare ──────────────────────────────────────────────────────────────────

def test_compare_two_plots(client, users, data, no_gemini):
    body = ask(client, users["admin"], "Compare Plot 1 and Plot 3")
    assert body["mode"] == "compare" and body["title"] == "Plot comparison"
    cells = {r["label"]: r["cells"] for r in body["table"]["rows"]}
    assert cells == {
        "Plot 1": {"harvest_kg": 240, "batch_count": 3, "waste_rate": 2.9, "aa_share": 25.0},
        "Plot 3": {"harvest_kg": 170, "batch_count": 3, "waste_rate": 2.4, "aa_share": 0.0},
    }
    assert [c["key"] for c in body["table"]["columns"]] == ["harvest_kg", "batch_count", "waste_rate", "aa_share"]
    # The chart is waste rate by plot
    assert body["unit"] == "%" and {r["label"]: r["value"] for r in body["rows"]} == {"Plot 1": 2.9, "Plot 3": 2.4}
    assert body["text"] == ("Plot 1 harvested more (240 kg vs 170 kg); Plot 3 has the lower waste rate (2.4% vs 2.9%); "
                            "Plot 1 has the higher AA share (25% vs 0%).")
    diffs = {f["label"]: f["value"] for f in body["facts"]}
    assert diffs["Harvest: Plot 1 minus Plot 3"] == 70
    assert diffs["Waste rate: Plot 1 minus Plot 3 (percentage points)"] == 0.5


def test_gemini_plots_without_a_measure_become_a_comparison(client, users, data, monkeypatch):
    gemini(monkeypatch, {"unsupported": False, "plots": ["Plot 1", "Plot 3"]})
    assert ask(client, users["admin"], "Plot 1 vs Plot 3?")["mode"] == "compare"


def test_compare_needs_known_plots(client, users, data, monkeypatch):
    gemini(monkeypatch, m(mode="compare", plots=["Plot 99"]))
    body = ask(client, users["admin"], "Compare Plot 99")
    assert body["status"] == "no_data" and "Plot 99" in body["text"]


# ── Scorecard ────────────────────────────────────────────────────────────────

def test_scorecard_names_the_leader_on_each_measure_and_no_single_score(client, users, data, monkeypatch):
    gemini(monkeypatch, m(mode="scorecard"))
    body = ask(client, users["admin"], "Which plot is best?")
    assert body["mode"] == "scorecard" and body["rows"] == []
    assert [r["label"] for r in body["table"]["rows"]] == ["Plot 1", "Plot 2", "Plot 3", "Plot 4"]
    assert body["text"] == (
        "There is no single best plot. Plot 1 harvested the most (240 kg); Plot 2 has the lowest waste rate (2%); "
        "Plot 1 has the highest AA share (25%). Some plots have fewer than 3 batches, so treat these leads with care.")
    assert body["recommendation"] == "Record and grade more batches before drawing a conclusion."
    assert "score" not in {c["key"] for c in body["table"]["columns"]}


# ── New measures ─────────────────────────────────────────────────────────────

def test_grade_share(client, users, data, no_gemini):
    body = ask(client, users["admin"], "Which plot has the most grade D?")
    assert [(r["label"], r["value"], r["sub"]) for r in body["rows"] if r["value"] is not None] == [
        ("Plot 3", 14.3, "20 kg grade D"), ("Plot 1", 8.3, "20 kg grade D"), ("Plot 2", 0.0, "0 kg grade D")]
    assert body["title"] == "Share of grade D fruit by plot (%)"


def test_grade_share_needs_a_valid_grade():
    assert pa.validate(m("grade_share")) is None
    assert pa.validate(m("grade_share", grade="E")) is None
    assert pa.validate(m("grade_share", grade=" d "))["grade"] == "D"
    assert pa.validate(m("waste_kg", grade="D"))["grade"] is None


def test_average_fruit_weight_leaves_out_undone_fruit(client, users, data, no_gemini):
    body = ask(client, users["admin"], "What is the average fruit weight by plot?")
    vals = {r["label"]: r["value"] for r in body["rows"]}
    assert vals["Plot 3"] == 1.7   # (1.2 + 1.8 + 2.1) / 3; the undone 9 kg fruit is not counted
    assert vals["Plot 1"] == 1.5   # rejected fruit included
    assert vals["Plot 2"] is None and vals["Plot 4"] is None
    assert body["rows"][0]["sub"] == "3 fruit (all weighed fruit)"
    assert "Average of all weighed fruit, rejected fruit included." in body["notes"]
    assert body["text"].startswith("Plot 3 has the heaviest average fruit: 1.7 kg")


# ── Trend ────────────────────────────────────────────────────────────────────

def rows(*pts):
    return [{"label": label, "value": v, "batches": b, "sub": ""} for label, v, b in pts]


def test_trend_direction():
    assert pa.trend(rows(("Nov 2026", 2.1, 2), ("Dec 2026", 1.8, 3)))["direction"] == "falling"   # -14.3%
    assert pa.trend(rows(("Nov 2026", 2.0, 2), ("Dec 2026", 2.3, 3)))["direction"] == "rising"    # +15%
    assert pa.trend(rows(("Nov 2026", 2.0, 2), ("Dec 2026", 2.1, 3)))["direction"] == "flat"      # +5%
    assert pa.trend(rows(("Nov 2026", 0, 2), ("Dec 2026", 1, 3)))["direction"] == "rising"
    assert pa.trend(rows(("Nov 2026", 2.0, 2)))["direction"] == "not_enough"
    # Empty months (no batches) are not the first or last point
    t = pa.trend(rows(("Oct 2026", 0, 0), ("Nov 2026", 10, 2), ("Dec 2026", 5, 1), ("Jan 2027", None, 0)))
    assert (t["first_label"], t["last_label"], t["direction"], t["change_pct"]) == ("Nov 2026", "Dec 2026", "falling", -50.0)


def test_trend_sentence_says_it_plainly():
    r = {"measure": "waste_rate", "grade": None, "unit": "%", "dp": 1,
         "trend": pa.trend(rows(("Nov 2026", 2.1, 2), ("Dec 2026", 1.8, 3)))}
    assert pa._trend_text(r, "en") == "Waste rate is falling: from 2.1% in Nov 2026 to 1.8% in Dec 2026."
    assert pa._trend_text(r, "ms") == "Kadar sisa menurun: daripada 2.1% pada Nov 2026 kepada 1.8% pada Dec 2026."
    r["trend"] = pa.trend(rows(("Nov 2026", 2.1, 2)))
    assert pa._trend_text(r, "en") == "Not enough months yet to see a trend: there is data for Nov 2026 only."


def test_month_answers_lead_with_the_backend_trend(client, users, data, monkeypatch):
    gemini(monkeypatch, m("harvest_kg", group_by="month"), text="Harvest went up a lot.", rec="Keep it up.")
    body = ask(client, users["admin"], "How did harvest change by month?")
    # Oct 30 kg -> Dec 200 kg
    assert body["trend"]["direction"] == "rising"
    assert body["text"] == "Harvest is rising: from 30 kg in Oct 2026 to 200 kg in Dec 2026."
    assert body["recommendation"] == "Keep it up." and body["engine"] == "gemini"


# ── Totals and facts ─────────────────────────────────────────────────────────

def test_totals_are_in_facts_and_the_sentence(client, users, data, no_gemini):
    body = ask(client, users["admin"], "How many kg did we harvest this month?")
    facts = {f["label"]: (f["value"], f["unit"]) for f in body["facts"]}
    assert facts["Total"] == (200, "kg")
    assert facts["Batches counted"] == (3, "batches")
    assert facts["Gap between Plot 1 and Plot 3"] == (30, "kg")
    assert body["text"].startswith("Total across these plots: 200 kg from 3 batches. Plot 1 has the largest harvest: 90 kg.")


def test_gemini_may_use_facts_and_rejected_numbers_are_logged(client, users, data, monkeypatch, caplog):
    intent = m("harvest_kg", period="this_month")
    gemini(monkeypatch, intent, text="The farm harvested 200 kg this month; Plot 1 gave 90 kg.")
    body = ask(client, users["admin"], "How many kg did we harvest this month?")
    assert body["engine"] == "gemini" and body["text"].startswith("The farm harvested 200 kg")

    gemini(monkeypatch, intent, text="The farm harvested 210 kg this month.")
    with caplog.at_level(logging.WARNING, logger="app.services.plot_analysis_service"):
        body = ask(client, users["admin"], "How many kg did we harvest this month?")
    assert body["text"].startswith("Total across these plots: 200 kg")
    assert any("'210'" in rec.getMessage() for rec in caplog.records)


# ── Waste reasons ────────────────────────────────────────────────────────────

def test_reason_grouping_for_one_plot(client, users, data, monkeypatch):
    gemini(monkeypatch, m("waste_kg", group_by="reason", plots=["Plot 1"]),
           text="Plot 1 has waste because the fruit was rotten.")  # never used: reasons keep fixed wording
    body = ask(client, users["admin"], "Why is waste high in Plot 1?")
    assert body["group_by"] == "reason" and body["title"] == "Waste by recorded reason in Plot 1 (kg)"
    assert [(r["label"], r["value"]) for r in body["rows"]] == [("Damaged", 5.0), ("Disease / Decay", 2.0)]
    assert body["text"] == "Most of Plot 1's recorded waste is Damaged: 5 kg of 7 kg."
    assert "because" not in body["text"]
    assert "This shows what was recorded, not a confirmed cause." in body["notes"]
    assert {f["label"]: f["value"] for f in body["facts"]}["Share of recorded waste recorded as Damaged"] == 71.4


def test_reason_uses_loss_cause_then_waste_type_then_not_recorded(db_session, users, farm):
    w = Waste(user_id=users["admin"].id, waste_type="rotten", loss_cause="rodent_attack", quantity_kg=1,
              waste_date=TODAY, classification="compostable")
    assert pa._reason_key(w) == "rodent_attack"
    w.loss_cause = None
    assert pa._reason_key(w) == "rotten"
    w.waste_type = None
    assert pa._reason_key(w) == "not_recorded"
    assert pa._reason_label("rodent_attack", "en") == "Rodent Attack"
    assert pa._reason_label("not_recorded", "ms") == "Tidak direkod"


def test_reason_sentence_says_most_only_above_half():
    def r(*pts):
        return [{"label": label, "key": key, "value": v, "batches": 1, "sub": ""} for label, key, v in pts]
    text, _ = pa._reason_sentence(r(("Damaged", "damaged", 6), ("Rotten", "rotten", 4)), "Plot 1", "en")
    assert text == "Most of Plot 1's recorded waste is Damaged: 6 kg of 10 kg."
    text, _ = pa._reason_sentence(r(("Damaged", "damaged", 5), ("Rotten", "rotten", 5)), "Plot 1", "en")
    assert text == "The biggest recorded reason in Plot 1 is Damaged (50%)."
    text, _ = pa._reason_sentence(r(("Damaged", "damaged", 4), ("Rotten", "rotten", 3), ("Other", "other", 3)), None, "en")
    assert text == "The biggest recorded reason is Damaged (40%)."
    text, rec = pa._reason_sentence(r(("Not recorded", "not_recorded", 7), ("Rotten", "rotten", 3)), "Plot 2", "en")
    assert text == "No reason was recorded for most of Plot 2's waste: 7 kg of 10 kg."
    assert rec.startswith("Record a loss cause")


# ── Advice mode ──────────────────────────────────────────────────────────────

def test_advice_when_the_cause_is_not_in_the_data(client, users, db_session, data, monkeypatch):
    # 20 kg more on Plot 3 with only "other" recorded: most waste has no known cause
    db_session.add(Waste(user_id=users["admin"].id, harvest_id=3, waste_type="other", quantity_kg=20,
                         waste_date=date(2026, 11, 12), classification="compostable"))
    db_session.commit()
    gemini(monkeypatch, m(mode="advice"),
           text="Plot 3 has the highest waste rate, 14.1%, mostly recorded as Other.",
           rec="Check the Other records for Plot 3.",
           general="Keep fruit in the shade.")
    body = ask(client, users["admin"], "How can I reduce waste?")
    assert body["mode"] == "advice" and body["status"] == "ok" and body["engine"] == "gemini"
    assert body["cause_note"].startswith("I can't tell the cause from the data.")
    assert "Plot 3" in body["cause_note"]
    assert body["general_suggestion"] == "Keep fruit in the shade."
    snap = {r["label"]: r["cells"] for r in body["table"]["rows"]}
    assert snap["Plot 3"]["waste_kg"] == 24.0 and snap["Plot 3"]["waste_rate"] == 14.1  # 24 / 170 kg
    assert snap["Plot 3"]["top_reasons"] == "Other 20 kg, Damaged 4 kg"


def test_advice_numbers_must_come_from_the_snapshot(client, users, data, monkeypatch, caplog):
    # The general suggestion may not bring in numbers either
    gemini(monkeypatch, m(mode="advice"), text="Plot 1 has the most waste, 7 kg.", rec="Check Plot 1.",
           general="Cool fruit to 13 degrees within 6 hours.")
    with caplog.at_level(logging.WARNING, logger="app.services.plot_analysis_service"):
        body = ask(client, users["admin"], "How can I reduce waste?")
    assert body["engine"] == "gemini"  # the intent came from Gemini; the wording fell back to the template
    assert body["text"] == ("Plot 1 has the highest waste rate: 2.9% (7 kg of waste). "
                            "Most of Plot 1's recorded waste is Damaged: 5 kg of 7 kg.")
    assert body["general_suggestion"] == pa.TEXT["en"]["advice_general"]
    assert body["cause_note"] == ""  # Damaged and Disease / Decay are recorded reasons
    assert any("general_suggestion" in r.getMessage() and "'13'" in r.getMessage() for r in caplog.records)


def test_advice_without_gemini_is_unsupported_with_chips(client, users, data, no_gemini):
    body = ask(client, users["admin"], "How can I reduce waste?")
    assert body["status"] == "unsupported"
    assert "What are the recorded waste reasons?" in body["suggestions"]


# ── Suggestion chips ─────────────────────────────────────────────────────────

ALL_SUGGESTIONS = [(s[0], "en") for s in pa.SUGGESTIONS] + [(s[1], "ms") for s in pa.SUGGESTIONS]


@pytest.mark.parametrize("question,lang", ALL_SUGGESTIONS)
def test_every_suggestion_can_be_answered(client, users, data, no_gemini, question, lang):
    assert ask(client, users["admin"], question, lang=lang)["status"] == "ok"


@pytest.mark.parametrize("question,lang", ALL_SUGGESTIONS)
def test_every_suggestion_can_be_answered_with_gemini_on(client, users, data, monkeypatch, question, lang):
    calls = []
    gemini(monkeypatch, {"unsupported": True}, calls=calls)
    assert ask(client, users["admin"], question, lang=lang)["status"] == "ok"
    assert pa.INTENT_SCHEMA not in calls  # a chip's own intent is used, Gemini is not asked to read it


def test_gemini_may_only_pick_from_the_list(client, users, data, monkeypatch):
    gemini(monkeypatch, {"unsupported": True, "suggestions": [99, 4, 4, -1, True, "2", 6, 0, 1]})
    body = ask(client, users["admin"], "What will the weather be tomorrow?")
    assert body["suggestions"] == [pa.SUGGESTIONS[4][0], pa.SUGGESTIONS[6][0], pa.SUGGESTIONS[0][0]]


def test_chips_without_gemini_come_from_the_list(client, users, data, no_gemini):
    listed = {s[0] for s in pa.SUGGESTIONS}
    for q in ("Which plot is best?", "Why is waste high in Plot 1?", "What will the weather be tomorrow?"):
        body = ask(client, users["admin"], q)
        assert body["status"] == "unsupported" and len(body["suggestions"]) == 3
        assert set(body["suggestions"]) <= listed
    assert "Show the plot scorecard" in ask(client, users["admin"], "Which plot is best?")["suggestions"]
    ms = ask(client, users["admin"], "Petak mana terbaik?", lang="ms")["suggestions"]
    assert set(ms) <= {s[1] for s in pa.SUGGESTIONS}


# ── Still read-only ──────────────────────────────────────────────────────────

def test_new_modes_write_nothing(client, users, db_session, data, monkeypatch):
    before = _counts(db_session)
    for intent, q in ((m(mode="compare", plots=["Plot 1", "Plot 3"]), "Compare Plot 1 and Plot 3"),
                      (m(mode="scorecard"), "Which plot is best?"),
                      (m(mode="advice"), "How can I reduce waste?"),
                      (m("waste_kg", group_by="reason"), "What are the waste reasons?"),
                      (m("average_fruit_weight"), "Average fruit weight?"),
                      ({"unsupported": True, "suggestions": [1]}, "Weather?")):
        gemini(monkeypatch, intent)
        ask(client, users["admin"], q)
    assert _counts(db_session) == before


# ── Data the agent uses (page header pill) ───────────────────────────────────

def test_scope_counts_the_batches_the_agent_uses(client, users, db_session, data):
    before = _counts(db_session)
    res = client.get("/api/ai/analysis/scope", headers=auth(users["admin"]))
    assert res.status_code == 200
    # 8 batches have a plot (PT-5 has none and is left out); Plots 1 to 4; latest PT-9 on 10 Dec
    assert res.json() == {"batches": 8, "plots": 4, "first_plot": "Plot 1", "last_plot": "Plot 4",
                          "latest_date": "2026-12-10"}
    assert _counts(db_session) == before


def test_scope_with_no_batches(client, users):
    res = client.get("/api/ai/analysis/scope", headers=auth(users["admin"]))
    assert res.json() == {"batches": 0, "plots": 0, "first_plot": None, "last_plot": None, "latest_date": None}


def test_scope_is_admin_only(client, users):
    assert client.get("/api/ai/analysis/scope", headers=auth(users["hazriq"])).status_code == 403
