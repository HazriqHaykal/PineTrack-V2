"""
Waste vocabulary, deterministic safety restrictions, rule-based handling advice
and recovery valuation (Phase 4, Seri Nenas Farm site visit)

Nothing here calls the AI. The safety restrictions run before any handling
suggestion is shown, whether it came from Gemini or the rules, and before a
handling method is accepted on a record. The valuation uses only rates the farm
configured; without them a value is "not estimated", never guessed.
"""

import json
import re
from typing import Dict, List, Optional, Set

from sqlalchemy.orm import Session

from app.models import AppSetting

# ── Vocabulary ────────────────────────────────────────────────────────────────

WASTE_TYPES = ["rotten", "damaged", "overripe", "unused_parts", "other"]

# Why the loss happened; separate from the waste type (e.g. Damaged + Rodent Attack)
LOSS_CAUSES = {
    "rodent_attack": "Rodent Attack",
    "other_pest": "Other Pest Damage",
    "physical_damage": "Physical Damage",
    "overripening": "Overripening",
    "disease_decay": "Disease / Decay",
    "handling_damage": "Handling Damage",
    "other_unknown": "Other / Unknown",
}

# What was (or will be) done with it
HANDLING_METHODS = {
    "animal_feed": "Animal Feed",
    "composting": "Composting",
    "processing": "Processing",
    "safe_disposal": "Safe Disposal",
    "other": "Other",
}

# When the loss arose, which decides its effect on stock (see WasteService)
LOSS_STAGES = {
    "grading": "Found at grading",         # explains rejection already recorded on the batch
    "post_grading": "After grading",       # a new loss: recorded as batch spoilage
    "operational": "Operational waste",    # not additional harvested fruit; no stock effect
}

# The agent's handling routes and the handling method each corresponds to
ROUTE_METHOD = {
    "processing": "processing",
    "low_grade": "processing",
    "feed": "animal_feed",
    "compost": "composting",
    "dispose": "safe_disposal",
    "review": None,
}
ROUTE_LABELS = {
    "processing": "Processing",
    "low_grade": "Low-grade processing",
    "feed": "Animal feed",
    "compost": "Composting",
    "dispose": "Safe disposal",
    "review": "Manual review",
}
ROUTES = list(ROUTE_METHOD)

# Older free-text disposal methods mapped to the standard handling methods
LEGACY_DISPOSAL = {
    "composting": "composting", "compost": "composting",
    "animal feed": "animal_feed", "feed": "animal_feed",
    "landfill": "safe_disposal", "safe disposal": "safe_disposal", "disposal": "safe_disposal",
    "processing": "processing",
}


def handling_from_legacy(text: Optional[str]) -> Optional[str]:
    return LEGACY_DISPOSAL.get((text or "").strip().lower())


# ── Safety ────────────────────────────────────────────────────────────────────

# Unsafe for feed or food processing without validated safety criteria
FOOD_FEED = ("animal_feed", "processing")
PEST_CAUSES = ("rodent_attack", "other_pest")
CONTAMINATION_WORDS = re.compile(
    r"\b(mou?ld|mouldy|moldy|fung\w*|rot\w*|rat|rats|rodent\w*|droppings?|urine|faeces|feces|chemical\w*|"
    r"pesticide\w*|contaminat\w*|kulat|tikus|busuk|racun)\b",
    re.IGNORECASE,
)


_NEGATION = re.compile(r"\b(no|not|without|free of|tiada|tanpa|bukan)\s+(\w+\s+)?$", re.IGNORECASE)


def mentions_contamination(notes: str) -> bool:
    """
    A contamination keyword in the notes, unless directly negated ("no mould",
    "without pests"). Anything else that mentions one counts, to stay on the safe side.
    """
    for m in CONTAMINATION_WORDS.finditer(notes):
        if not _NEGATION.search(notes[max(0, m.start() - 20):m.start()]):
            return True
    return False


def restrictions(waste_type: Optional[str], loss_cause: Optional[str], classification: Optional[str],
                 notes: Optional[str] = None) -> Dict[str, str]:
    """
    Handling methods not allowed for a record, each with the reason. Applied to
    AI and rule suggestions before display and to recorded handling methods.
    """
    blocked: Dict[str, str] = {}

    def block(methods, reason):
        for m in methods:
            blocked.setdefault(m, reason)

    if classification == "non-recyclable":
        block(("animal_feed", "processing", "composting"), "Recorded as non-recyclable; it should go to safe disposal.")
    if waste_type == "rotten":
        block(FOOD_FEED, "Rotten fruit can carry mould toxins and must not be used for feed or food processing.")
    if loss_cause in PEST_CAUSES:
        block(FOOD_FEED, "Pest or rodent damage can contaminate fruit (for example leptospirosis); not for feed or food processing.")
    if loss_cause == "disease_decay":
        block(FOOD_FEED, "Diseased or decaying fruit is not safe for feed or food processing.")
    if notes and mentions_contamination(notes):
        block(FOOD_FEED, "The notes mention mould, pests or contamination; not for feed or food processing.")
    return blocked


def restrictions_for(w) -> Dict[str, str]:
    return restrictions(w.waste_type, getattr(w, "loss_cause", None), w.classification, w.notes)


_FOOD_FEED_WORDS = re.compile(r"feed|juice|jam|puree|processing|vinegar|enzyme|food|concentrate|pulp", re.IGNORECASE)


def safe_alternatives(alternatives: List[str], blocked: Dict[str, str]) -> List[str]:
    """Drop alternative uses that would route restricted waste to feed or food"""
    if not any(m in blocked for m in FOOD_FEED):
        return alternatives
    return [a for a in alternatives if not _FOOD_FEED_WORDS.search(a)]


# ── Rule-based advice ─────────────────────────────────────────────────────────

def rule_advice(waste_type: Optional[str], loss_cause: Optional[str], classification: Optional[str],
                notes: Optional[str] = None) -> Dict:
    """
    Deterministic handling advice, used when the agent is unavailable and as
    the instant suggestion on the waste form. Always respects restrictions().
    """
    blocked = restrictions(waste_type, loss_cause, classification, notes)
    pest = loss_cause in PEST_CAUSES

    if classification == "non-recyclable":
        r = {"route": "dispose", "action": "Safe disposal",
             "explanation": "Logged as non-recyclable, so it should leave the farm through approved disposal rather than be reused.",
             "alternatives": [], "confidence": 0.9,
             "warning": "Not suitable for reuse as classified. If that is wrong, correct the classification first."}
    elif pest:
        r = {"route": "compost", "action": "Compost away from the packing area",
             "explanation": "Fruit damaged by rodents or other pests can be composted, but it must not reach animals or food processing.",
             "alternatives": ["Safe disposal", "Hot composting"], "confidence": 0.8,
             "warning": "Wear gloves when handling rodent-damaged fruit and keep it away from feed and packed fruit."}
    elif waste_type == "rotten" or loss_cause == "disease_decay":
        r = {"route": "compost", "action": "Compost",
             "explanation": "Rotting or diseased fruit breaks down quickly and returns nutrients to the field as compost.",
             "alternatives": ["Vermicompost", "Safe disposal"], "confidence": 0.85,
             "warning": "Do not use it for food processing or animal feed; mould can carry toxins."}
    elif waste_type == "overripe":
        r = {"route": "processing", "action": "Processing (juice, jam)",
             "explanation": "Overripe fruit is still edible and high in sugar, which suits juice, jam and puree.",
             "alternatives": ["Pineapple vinegar", "Compost if it starts to rot"], "confidence": 0.75,
             "warning": "Send for processing within 1-2 days; after that, treat it as rotten."}
    elif waste_type == "damaged":
        if classification == "recyclable":
            r = {"route": "low_grade", "action": "Low-grade processing",
                 "explanation": "Bruised or cut fruit marked recyclable can be trimmed for pulp or concentrate.",
                 "alternatives": ["Animal feed (fresh trimmings)", "Compost"], "confidence": 0.7,
                 "warning": "Trim away rotten or contaminated parts before processing."}
        else:
            r = {"route": "compost", "action": "Compost",
                 "explanation": "Damaged fruit marked compostable is best returned to the field as compost.",
                 "alternatives": ["Low-grade processing if still fresh"], "confidence": 0.75, "warning": ""}
    elif waste_type == "unused_parts":
        if classification == "recyclable":
            r = {"route": "feed", "action": "Animal feed",
                 "explanation": "Fresh peels, cores and crowns are fibrous and widely used as cattle and goat feed.",
                 "alternatives": ["Compost", "Crown replanting"], "confidence": 0.75,
                 "warning": "Chop before feeding and keep it fresh; spoiled parts should go to compost."}
        else:
            r = {"route": "compost", "action": "Compost",
                 "explanation": "Peels, cores and leaves add bulk and carbon to compost.",
                 "alternatives": ["Animal feed if fresh", "Crown replanting"], "confidence": 0.75, "warning": ""}
    else:
        r = {"route": "review", "action": "Manual review",
             "explanation": "This waste has no standard handling rule. Check the notes and decide case by case.",
             "alternatives": ["Compost", "Safe disposal"], "confidence": 0.5,
             "warning": "No value is estimated until the waste is reviewed."}

    # The rules above never pick a restricted route, but the check is the same one the agent goes through
    method = ROUTE_METHOD[r["route"]]
    if method in blocked:
        r = {"route": "dispose", "action": "Safe disposal", "explanation": blocked[method],
             "alternatives": [], "confidence": 0.8, "warning": blocked[method]}
    r["alternatives"] = safe_alternatives(r["alternatives"], blocked)
    r["suitable_for_reuse"] = r["route"] not in ("dispose", "review")
    return r


# ── Valuation ─────────────────────────────────────────────────────────────────

RATE_FIELDS = ("revenue_per_kg", "saving_per_kg", "cost_per_kg")
SETTINGS_KEY = "waste_rates"


def load_rates(db: Session) -> Dict[str, Dict[str, Optional[float]]]:
    """Rates the farm configured, per handling method (RM per kg). Missing = not configured."""
    row = db.query(AppSetting).first()
    try:
        data = json.loads(row.data or "{}") if row else {}
    except ValueError:
        data = {}
    stored = data.get(SETTINGS_KEY) or {}
    rates = {}
    for method in HANDLING_METHODS:
        r = stored.get(method) or {}
        rates[method] = {f: (float(r[f]) if isinstance(r.get(f), (int, float)) else None) for f in RATE_FIELDS}
    return rates


def save_rates(db: Session, rates: Dict[str, Dict[str, Optional[float]]]) -> None:
    row = db.query(AppSetting).first()
    if row is None:
        row = AppSetting(data="{}")
        db.add(row)
    try:
        data = json.loads(row.data or "{}")
    except ValueError:
        data = {}
    data[SETTINGS_KEY] = {
        m: {f: rates.get(m, {}).get(f) for f in RATE_FIELDS}
        for m in HANDLING_METHODS
    }
    row.data = json.dumps(data)
    db.commit()


def valuation(quantity_kg: float, method: Optional[str], rates: Dict[str, Dict[str, Optional[float]]]) -> Dict:
    """
    Estimated Net Benefit = Potential Revenue + Cost Savings - Handling Costs,
    each = quantity x the farm's configured RM/kg rate. A component without a
    rate is left out (None); with no rate at all the value is not estimated.
    An estimate, never recorded income.
    """
    base = {"method": method, "estimated": False, "revenue": None, "savings": None,
            "handling_cost": None, "net_benefit": None}
    r = rates.get(method) if method else None
    if not r or all(r[f] is None for f in RATE_FIELDS):
        return base
    revenue = round(quantity_kg * r["revenue_per_kg"], 2) if r["revenue_per_kg"] is not None else None
    savings = round(quantity_kg * r["saving_per_kg"], 2) if r["saving_per_kg"] is not None else None
    cost = round(quantity_kg * r["cost_per_kg"], 2) if r["cost_per_kg"] is not None else None
    net = round((revenue or 0) + (savings or 0) - (cost or 0), 2)
    return {**base, "estimated": True, "revenue": revenue, "savings": savings, "handling_cost": cost, "net_benefit": net}
