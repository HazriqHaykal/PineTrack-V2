"""
AI advice from a plot's stored crop-health (NDVI) readings. Experimental.

Built only from readings already saved: it never calls Copernicus. Advice is
generated only when an admin asks, and the same readings reuse the last advice
instead of asking Gemini again. Gemini is used when configured; otherwise, or
when it fails, built-in rules answer.

Greenness reflects leaf cover and vigour. Advice must never claim fruit
ripeness or harvest timing from it, nor name a pest or disease as fact: the
satellite cannot tell causes apart, so advice points to a check on foot.
"""

import hashlib
import json
import logging
import re
from datetime import date
from statistics import median
from typing import Dict, List, Optional

from sqlalchemy import desc, func
from sqlalchemy.orm import Session

from app.models import AILog, Harvest, Plot, PlotHealth
from app.schemas import AILogCreate
from app.services.ai_service import AIService, FARM_CONTEXT, RECOMMENDATION_PRIORITIES, RULES_MODEL
from app.services.crop_health_service import _plot_view, outline_key
from app.services.gemini_service import GeminiError, GeminiService

logger = logging.getLogger(__name__)

PREDICTION_TYPE = "crop_health_advice"
MAX_ITEMS = 3
DROP = 0.10           # a fall of 0.10 NDVI or more is worth a look
FARM_GAP = 0.10       # this far below the farm's middle value
STALE_DAYS = 30       # no clear image for this long
RECENT_HARVEST_DAYS = 30
MIN_FARM_PLOTS = 3    # compare with the farm only when enough plots have readings

# Advice titles or buttons that turn greenness into ripeness or harvest timing are dropped
_RIPENESS = re.compile(r"\b(ripe\w*|ready (to|for) harvest|harvest (now|soon|today|this week))\b", re.I)


class NoReading(ValueError):
    """The plot has no clear reading to advise on"""


def _r(v: Optional[float], n: int = 3) -> Optional[float]:
    return None if v is None else round(v, n)


def build_snapshot(db: Session, plot: Plot) -> Dict:
    """What the advice is based on: this plot's readings, the farm's latest values and its batches."""
    if not plot.boundary_geojson:
        raise NoReading("Draw the plot's outline and check the satellite first.")
    key = outline_key(plot.boundary_geojson)
    rows = db.query(PlotHealth).filter(PlotHealth.plot_id == plot.id, PlotHealth.outline_key == key).all()
    view = _plot_view(plot, rows, {})
    clear = view["trend"]
    if not view["last_clear"]:
        raise NoReading("No clear satellite reading for this plot yet. Check the satellite first.")

    today = date.today()
    last = view["last_clear"]
    last_date = date.fromisoformat(last["date"])
    earlier = [p["ndvi"] for p in clear[:-1]]
    baseline = median(earlier) if earlier else None
    previous = clear[-2] if len(clear) >= 2 else None

    # The latest clear value of every other drawn plot
    others = []
    for other in db.query(Plot).filter(Plot.id != plot.id, Plot.is_active.is_(True), Plot.boundary_geojson.isnot(None)):
        okey = outline_key(other.boundary_geojson)
        best = db.query(PlotHealth).filter(
            PlotHealth.plot_id == other.id, PlotHealth.outline_key == okey,
            PlotHealth.is_clear.is_(True), PlotHealth.mean_ndvi.isnot(None),
        ).order_by(PlotHealth.observed_on.desc()).first()
        if best:
            others.append(best.mean_ndvi)
    farm = None
    if len(others) + 1 >= MIN_FARM_PLOTS:
        middle = median(others + [last["ndvi"]])
        farm = {
            "plots_with_readings": len(others) + 1,
            "farm_median_latest_ndvi": _r(middle),
            "difference_from_farm_median": _r(last["ndvi"] - middle),
        }

    count, kg, last_harvest = db.query(
        func.count(Harvest.id), func.coalesce(func.sum(Harvest.quantity_kg), 0.0), func.max(Harvest.harvest_date),
    ).filter(Harvest.plot_id == plot.id).one()

    return {
        "plot": plot.name,
        "plot_id": plot.id,
        "area_ha": _r((plot.area_m2 or 0) / 10_000, 2),
        "latest_clear": {**last, "ndvi": _r(last["ndvi"])},
        "days_since_last_clear_image": (today - last_date).days,
        "later_passes_all_cloudy": view["cloudy_since_last_clear"],
        "previous_clear": previous and {"date": previous["date"], "ndvi": _r(previous["ndvi"])},
        "change_since_previous_clear": _r(last["ndvi"] - previous["ndvi"]) if previous else None,
        "plot_usual_ndvi": _r(baseline),
        "change_from_plot_usual": _r(last["ndvi"] - baseline) if baseline is not None else None,
        "clear_readings": len(clear),
        "recent_clear_readings": [{"date": p["date"], "ndvi": _r(p["ndvi"])} for p in clear[-6:]],
        "farm": farm,
        "post_harvest": {
            "batches": int(count),
            "harvested_kg": round(float(kg), 1),
            "last_harvest_date": last_harvest.isoformat() if last_harvest else None,
            "days_since_last_harvest": (today - last_harvest).days if last_harvest else None,
        },
    }


def _input_key(s: Dict) -> str:
    """Same readings and batches -> same key, so the last advice is reused"""
    basis = [s["latest_clear"], s["recent_clear_readings"], s["later_passes_all_cloudy"], s["farm"],
             s["post_harvest"]["batches"], s["post_harvest"]["last_harvest_date"]]
    return hashlib.sha1(json.dumps(basis, sort_keys=True, default=str).encode()).hexdigest()[:16]


# ── Rules (no Gemini, or Gemini failed) ─────────────────────────────────────

def rules(s: Dict) -> List[Dict]:
    name = s["plot"]
    last = s["latest_clear"]
    recs: List[Dict] = []
    days_harvest = s["post_harvest"]["days_since_last_harvest"]
    after_harvest = days_harvest is not None and days_harvest <= RECENT_HARVEST_DAYS

    fall = min(v for v in (s["change_from_plot_usual"], s["change_since_previous_clear"], 0.0) if v is not None)
    if fall <= -DROP:
        usual = s["plot_usual_ndvi"] if s["plot_usual_ndvi"] is not None else s["previous_clear"]["ndvi"]
        cause = ("It was harvested {0} days ago, which can explain some of the fall. ".format(days_harvest)
                 if after_harvest else "")
        recs.append({
            "priority": "high",
            "title": f"Greenness has fallen on {name}",
            "description": (f"NDVI was {last['ndvi']:.2f} on {last['date']}, against about {usual:.2f} before. {cause}"
                            "Possible causes include water stress, pests or disease, weeds cleared or plants "
                            "removed; the satellite cannot tell which."),
            "confidence": 60,
            "impact": "Catch a problem early",
            "action": "Walk the plot and check",
        })

    farm = s["farm"]
    if farm and farm["difference_from_farm_median"] <= -FARM_GAP:
        recs.append({
            "priority": "medium",
            "title": f"{name} is less green than most plots",
            "description": (f"Its latest NDVI is {last['ndvi']:.2f}, while the middle value over "
                            f"{farm['plots_with_readings']} plots is {farm['farm_median_latest_ndvi']:.2f}. "
                            "Plant age, spacing or bare ground between rows can also lower the value."),
            "confidence": 55,
            "impact": "Find plots that need attention",
            "action": "Compare with a greener plot",
        })

    if s["days_since_last_clear_image"] > STALE_DAYS:
        recs.append({
            "priority": "low",
            "title": f"No clear image for {s['days_since_last_clear_image']} days",
            "description": (f"Cloud has hidden {name} since {last['date']}, so the value may be out of date. "
                            "A field check is more reliable until a clear image arrives."),
            "confidence": 70,
            "impact": "Avoid acting on old data",
            "action": "Check on foot",
        })

    if s["clear_readings"] < 3:
        recs.append({
            "priority": "low",
            "title": "Too few clear images for a trend",
            "description": (f"Only {s['clear_readings']} clear reading(s) so far. Check the satellite again in a few "
                            "weeks before reading anything into a change."),
            "confidence": 70,
            "impact": "More reliable comparisons",
            "action": "Check again later",
        })

    if not recs:
        change = s["change_from_plot_usual"]
        recs.append({
            "priority": "low",
            "title": f"Greenness on {name} is steady",
            "description": (f"NDVI {last['ndvi']:.2f} on {last['date']}"
                            + (f", within {abs(change):.2f} of its usual value." if change is not None else ".")
                            + " No sign of a problem from the satellite; keep the usual field rounds."),
            "confidence": 65,
            "impact": "No action needed",
            "action": "Keep monitoring",
        })
    return recs[:MAX_ITEMS]


# ── Gemini ──────────────────────────────────────────────────────────────────

def _prompt(s: Dict) -> str:
    return (
        f"{FARM_CONTEXT}\n\n"
        "This is an experimental satellite reading for one pineapple plot. NDVI (0 to 1) measures how green and "
        "leafy the plot looks from Sentinel-2, averaged over 10 m pixels inside the plot outline. Rules you must "
        "follow:\n"
        "- NDVI shows leaf greenness only. Never say anything about fruit ripeness, sweetness, size or readiness to "
        "harvest, and never suggest when to harvest.\n"
        "- The satellite cannot tell causes apart. Do not name a pest, disease or deficiency as fact; give possible "
        "causes and recommend a check on foot.\n"
        "- A recent harvest, ratoon cutting, replanting, weeding or bare soil between rows can lower NDVI.\n"
        "- Small changes (under 0.05) are within normal noise. Few clear readings means low confidence.\n"
        "- Malaysia is often cloudy; an old reading may be out of date.\n"
        "- Use only the numbers below. Do not invent data.\n\n"
        f"Plot data:\n{json.dumps(s, indent=2, default=str)}\n\n"
        f"Give 1 to {MAX_ITEMS} recommendations for the farm manager, most important first. For each give: "
        "priority (high, medium or low), a short title, a description of two sentences at most that quotes the "
        "relevant numbers, your confidence from 0 to 100 (keep it modest: this is satellite data), the expected "
        "impact in a few words, and a short action label for a button."
    )


def gemini(s: Dict) -> List[Dict]:
    schema = {
        "type": "ARRAY",
        "items": {
            "type": "OBJECT",
            "properties": {
                "priority": {"type": "STRING", "enum": RECOMMENDATION_PRIORITIES},
                "title": {"type": "STRING"},
                "description": {"type": "STRING"},
                "confidence": {"type": "INTEGER"},
                "impact": {"type": "STRING"},
                "action": {"type": "STRING"},
            },
            "required": ["priority", "title", "description", "confidence", "impact", "action"],
        },
    }
    answer = GeminiService.generate_json(_prompt(s), schema)
    if not isinstance(answer, list):
        raise GeminiError("Expected a list of recommendations")
    recs = []
    for item in answer[:MAX_ITEMS]:
        if not isinstance(item, dict) or not item.get("title") or not item.get("description"):
            continue
        title, action = str(item["title"]), str(item.get("action") or "Review")
        if _RIPENESS.search(title) or _RIPENESS.search(action):
            logger.warning("Dropped a crop-health suggestion that read greenness as ripeness")
            continue
        try:
            confidence = int(max(0, min(80, float(item.get("confidence", 50)))))  # satellite advice: at most 80
        except (TypeError, ValueError):
            confidence = 50
        recs.append({
            "priority": item.get("priority") if item.get("priority") in RECOMMENDATION_PRIORITIES else "medium",
            "title": title,
            "description": str(item["description"]),
            "confidence": confidence,
            "impact": str(item.get("impact") or ""),
            "action": action,
        })
    if not recs:
        raise GeminiError("Gemini returned no usable crop-health advice")
    return recs


# ── Stored advice ───────────────────────────────────────────────────────────

def _latest_log(db: Session, plot_id: int) -> Optional[AILog]:
    logs = db.query(AILog).filter(AILog.prediction_type == PREDICTION_TYPE) \
        .order_by(desc(AILog.created_at), desc(AILog.id)).limit(500)
    for log in logs:
        try:
            if json.loads(log.input_data).get("plot_id") == plot_id:
                return log
        except ValueError:
            continue
    return None


def _out(log: AILog, reused: bool, current_key: Optional[str] = None) -> Dict:
    data = json.loads(log.input_data)
    return {
        "plot_id": data.get("plot_id"),
        "items": data.get("items", []),
        "source": data.get("source", "rules"),
        "model_version": log.model_version,
        "generated_at": log.created_at,
        "based_on": data.get("snapshot"),
        "reused": reused,
        # Readings or batches changed since this advice was made
        "outdated": current_key is not None and data.get("input_key") != current_key,
    }


class CropAdviceService:

    @staticmethod
    def latest(db: Session, plot: Plot) -> Optional[Dict]:
        log = _latest_log(db, plot.id)
        if log is None:
            return None
        try:
            key = _input_key(build_snapshot(db, plot))
        except NoReading:
            key = ""
        return _out(log, reused=True, current_key=key)

    @staticmethod
    def generate(db: Session, plot: Plot, user_id: int, force: bool = False) -> Dict:
        snapshot = build_snapshot(db, plot)  # raises NoReading
        key = _input_key(snapshot)
        last = _latest_log(db, plot.id)
        if last and not force and json.loads(last.input_data).get("input_key") == key:
            return _out(last, reused=True, current_key=key)

        items, source, model = None, "rules", RULES_MODEL
        if GeminiService.is_configured():
            try:
                items = gemini(snapshot)
                source, model = "gemini", GeminiService.model_label()
            except GeminiError as e:
                logger.warning(f"Gemini crop-health advice failed, using rules: {e}")
        if items is None:
            items = rules(snapshot)
        for index, item in enumerate(items, start=1):
            item["id"] = index

        log = AIService.create_ai_log(db, AILogCreate(
            harvest_id=None,
            prediction_type=PREDICTION_TYPE,
            input_data={"plot_id": plot.id, "input_key": key, "source": source, "items": items, "snapshot": snapshot},
            prediction_result=f"{len(items)} crop-health suggestion{'' if len(items) == 1 else 's'} for {plot.name}",
            confidence_score=round(sum(i["confidence"] for i in items) / len(items) / 100, 3),
            model_version=model,
        ), user_id)
        return _out(log, reused=False, current_key=key)
