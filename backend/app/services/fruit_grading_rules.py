"""
Per-fruit grading rules: the grade suggested for one pineapple

Pure functions, no database, so the rules are easy to test. The worker always
confirms or changes the suggestion; nothing here sets a batch's grades.

How a grade is suggested (rules set by the admin in Settings):
  1. No suggestion at all while any rule value is missing: the screen says so
     and the worker chooses the grade.
  2. Rejected if the fruit has a severe defect (rot, mould, insect bite, rodent
     bite, soft bruise or cracks) or more sunburn than Grade D allows.
  3. Otherwise the highest grade whose checks all pass: weight at or above its
     minimum, sunburn at or below its maximum, look and shape no worse than its
     limits. Weight sets the best possible grade; defects can only lower it.
  4. If no grade passes, no suggestion: the worker chooses.

All five grades are marketable. Rejected fruit is damaged / rejected at sorting.
"""

from typing import Dict, List, Optional

GRADES = ("AA", "A", "B", "C", "D")
REJECTED = "rejected"
FINAL_GRADES = (*GRADES, REJECTED)

LOOK_LEVELS = ("Clean", "Minor scratches", "Surface scars")
SHAPE_LEVELS = ("Even", "Slightly uneven", "Bent or lopsided")

# Severe defects, each enough to reject the fruit. Order = priority when a
# rejected fruit has several, for the waste record (pests first: strictest handling).
DEFECTS = {
    "rodent_bite": "rodent bite",
    "insect_bite": "insect bite",
    "rot": "rot",
    "mould": "mould",
    "soft_bruise": "soft bruise",
    "cracks": "cracks",
}

# Waste type and loss cause recorded for a rejected fruit's main defect
DEFECT_WASTE = {
    "rodent_bite": ("damaged", "rodent_attack"),
    "insect_bite": ("damaged", "other_pest"),
    "rot": ("rotten", "disease_decay"),
    "mould": ("rotten", "disease_decay"),
    "soft_bruise": ("damaged", "physical_damage"),
    "cracks": ("damaged", "physical_damage"),
}
NO_DEFECT_WASTE = ("damaged", "other_unknown")  # rejected for sunburn, or by the worker's judgement

RULE_FIELDS = ("min_weight_kg", "max_sunburn_percent", "max_look", "max_shape")
RULE_LABELS = {
    "min_weight_kg": "minimum weight",
    "max_sunburn_percent": "maximum sunburn",
    "max_look": "look limit",
    "max_shape": "shape limit",
}

PROPOSED_NOTE = "Proposed values - not yet confirmed by the farm"

# Proposed by the project, not yet confirmed by Seri Nenas Farm; the admin edits them in Settings.
# min_weight_kg 0 means any weight.
PROPOSED_RULES: Dict[str, Dict[str, float]] = {
    "AA": {"min_weight_kg": 2.0, "max_sunburn_percent": 5, "max_look": 0, "max_shape": 0},
    "A": {"min_weight_kg": 1.5, "max_sunburn_percent": 10, "max_look": 1, "max_shape": 0},
    "B": {"min_weight_kg": 1.1, "max_sunburn_percent": 15, "max_look": 1, "max_shape": 1},
    "C": {"min_weight_kg": 0.8, "max_sunburn_percent": 25, "max_look": 2, "max_shape": 1},
    "D": {"min_weight_kg": 0, "max_sunburn_percent": 35, "max_look": 2, "max_shape": 2},
}


def _num(value: float) -> str:
    return f"{value:g}"


def missing_rules(grades: Dict[str, Dict]) -> List[str]:
    """Rule values not set, e.g. ["Grade A minimum weight"]; empty when complete"""
    missing = []
    for g in GRADES:
        rule = (grades or {}).get(g) or {}
        missing += [f"Grade {g} {RULE_LABELS[f]}" for f in RULE_FIELDS if rule.get(f) is None]
    return missing


def validate_rules(grades: Dict[str, Dict]) -> None:
    """
    Values in range, and a lower grade never stricter than a higher one, so the
    ranges nest. Missing values are allowed (then no grade is suggested).

    Raises:
        ValueError: with a message suitable for the user
    """
    unknown = [g for g in (grades or {}) if g not in GRADES]
    if unknown:
        raise ValueError(f"Unknown grade(s): {', '.join(unknown)}")
    limits = {"min_weight_kg": (0, 20), "max_sunburn_percent": (0, 100), "max_look": (0, 2), "max_shape": (0, 2)}
    for g in GRADES:
        rule = grades.get(g) or {}
        for f, (lo, hi) in limits.items():
            v = rule.get(f)
            if v is not None and not lo <= v <= hi:
                raise ValueError(f"Grade {g} {RULE_LABELS[f]} must be between {lo} and {hi}")

    for upper, lower in zip(GRADES, GRADES[1:]):
        u, l = grades.get(upper) or {}, grades.get(lower) or {}
        if None not in (u.get("min_weight_kg"), l.get("min_weight_kg")) and l["min_weight_kg"] > u["min_weight_kg"]:
            raise ValueError(f"Grade {lower} minimum weight cannot be higher than Grade {upper}'s")
        for f in ("max_sunburn_percent", "max_look", "max_shape"):
            if None not in (u.get(f), l.get(f)) and l[f] < u[f]:
                raise ValueError(f"Grade {lower} {RULE_LABELS[f]} cannot be stricter than Grade {upper}'s")


def _failures(rule: Dict, weight: float, sunburn: float, look: int, shape: int) -> List[Dict]:
    """Checks a fruit fails for one grade, as {"check", "limit"}"""
    fails = []
    if weight < rule["min_weight_kg"]:
        fails.append({"check": "weight", "limit": rule["min_weight_kg"]})
    if sunburn > rule["max_sunburn_percent"]:
        fails.append({"check": "sunburn", "limit": rule["max_sunburn_percent"]})
    if look > rule["max_look"]:
        fails.append({"check": "look", "limit": int(rule["max_look"])})
    if shape > rule["max_shape"]:
        fails.append({"check": "shape", "limit": int(rule["max_shape"])})
    return fails


def _failure_text(f: Dict) -> str:
    if f["check"] == "weight":
        return f"under {_num(f['limit'])} kg"
    if f["check"] == "sunburn":
        return f"sunburn over {_num(f['limit'])}%"
    if f["check"] == "look":
        return f"look worse than {LOOK_LEVELS[f['limit']].lower()}"
    return f"shape worse than {SHAPE_LEVELS[f['limit']].lower()}"


def suggest_grade(
    grades: Dict[str, Dict], weight: float, sunburn: float, look: int, shape: int, defects: List[str],
) -> Dict:
    """
    {"grade": AA..D, "rejected" or None, "reason": English text, "why": the same reason as data}

    why.kind: rules_incomplete, defects (why.defects), sunburn (why.limit),
    passes (top grade), lowered (why.grade = the grade above, why.failures) or no_fit.
    The screen builds its translated sentence from "why".
    """
    if missing_rules(grades):
        return {"grade": None, "why": {"kind": "rules_incomplete"},
                "reason": "The grading rules are not complete in Settings, so no grade is suggested. "
                          "Choose the grade yourself."}

    found = [d for d in DEFECTS if d in (defects or [])]
    if found:
        return {"grade": REJECTED, "why": {"kind": "defects", "defects": found},
                "reason": f"Rejected: {', '.join(DEFECTS[d] for d in found)}."}
    d_max = grades["D"]["max_sunburn_percent"]
    if sunburn > d_max:
        return {"grade": REJECTED, "why": {"kind": "sunburn", "limit": d_max},
                "reason": f"Rejected: sunburn over {_num(d_max)}%."}

    previous = None
    for g in GRADES:
        if not _failures(grades[g], weight, sunburn, look, shape):
            if previous is None:
                return {"grade": g, "why": {"kind": "passes", "grade": g}, "reason": f"Passes every Grade {g} check."}
            fails = _failures(grades[previous], weight, sunburn, look, shape)
            return {"grade": g, "why": {"kind": "lowered", "grade": previous, "failures": fails},
                    "reason": f"Not {previous}: {', '.join(_failure_text(f) for f in fails)}."}
        previous = g
    return {"grade": None, "why": {"kind": "no_fit"},
            "reason": "No grade fits these measurements under the current rules. Choose the grade yourself."}


def waste_for(defects: List[str]) -> tuple:
    """(waste type, loss cause) for a rejected fruit, from its main defect"""
    for d in DEFECTS:
        if d in (defects or []):
            return DEFECT_WASTE[d]
    return NO_DEFECT_WASTE
