"""
Harvest & Profit Planner (FR12)

Deterministic planning estimates. This is the only place the planner formulas
live; the API routes call it and the frontend displays what it returns.
Nothing here writes farm records; historical_yield() and resolve_inputs() only
read them. No AI is involved in any figure.

Symbols (v2, Seri Nenas Farm site visit):

  H = harvested kg            M = marketable yield rate (decimal)
  P = selling price per marketable kg (or the grade-weighted price, see below)
  V = variable cost per marketable kg, EXCLUDING labour entered separately
  L = labour per marketable kg          Y = productivity, harvested kg per ha
  F = fertiliser per ha per cycle       R = land rental per ha per cycle
  C = other fixed costs per cycle       T = target profit

  Marketable kg        = H x M
  Land required (ha)   = H / Y
  Revenue              = (H x M) x P
  Per-kg expenses      = (H x M) x (V + L)
  Area-based expenses  = (H / Y) x (F + R)
  Total costs          = Per-kg expenses + Area-based expenses + C
  Profit               = Revenue - Total costs
  Profit margin %      = Profit / Revenue x 100       (undefined when revenue is 0)

  Contribution per harvested kg = M x (P - V - L) - (F + R) / Y
  Required harvest kg (target)  = (T + C) / Contribution per harvested kg
  Break-even harvest kg         = C / Contribution per harvested kg

Other cost units are mapped onto the same three drivers, so nothing is counted
twice: labour may instead be entered per hectare (joins F + R), per worker-day
(rate x worker-days, joins C) or as a lump sum per cycle (joins C); fertiliser
may be a lump sum per cycle (joins C). Each expense is entered once, in one unit.

Grade-based revenue (optional): with a price per grade and a grade mix that
sums to 100% of marketable kg, P = sum(share_g x price_g), so
Revenue = sum(marketable kg x share_g x price_g). The mix is either the
recorded FR08 grading (resolve_inputs) or proportions the admin enters.

v1 -> v2 changes: labour, fertiliser and rental added; the v1 "fixed cost" is
now C, "other fixed costs"; contribution is per harvested kg so area costs are
included; the required harvest is rounded UP to whole kg and every figure in a
target plan is recalculated from that rounded harvest (so profit is at least
the target). With no labour, fertiliser or rental entered, v2 equals v1 apart
from that whole-kg rounding.

Arithmetic uses Decimal throughout and rounds only returned figures: money to
RM 0.01 and percentages to 0.01 (half up), quantities to 0.01 kg and land to
0.001 ha. Required land and break-even quantities are rounded up.
"""

from datetime import date, timedelta
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import Harvest
from app.services.yield_calc import GRADES, farm_yield

CALCULATION_VERSION = "fr12-v2"

DISCLAIMER = (
    "Planning estimate only, based on the assumptions entered. Actual yield, prices and costs vary, "
    "so this is not a guaranteed financial result."
)

# Fewest grade-based batches needed before a historical yield or grade mix is offered
MIN_HISTORY_BATCHES = 3

HISTORY_RULES = (
    "Quantity-weighted: total marketable kg / total harvested kg over batches harvested in the period that "
    "have recorded grade quantities (FR08). Marketable kg is the FR09 figure after spoilage and rejection. "
    "Legacy single-grade batches and ungraded batches are excluded because their marketable quantity is not "
    "comparable."
)

GRADE_MIX_RULES = (
    "Share of each grade in the classified kg (AA to D) of the same batches. Kg still pending classification "
    "is left out. All five grades are marketable, so the shares sum to 100% of marketable kg."
)

LABOUR_BASES = ("per_marketable_kg", "per_hectare", "per_worker_day", "per_cycle")
FERTILISER_BASES = ("per_hectare", "per_cycle")

RM = Decimal("0.01")
KG = Decimal("0.01")
HA = Decimal("0.001")
PCT = Decimal("0.01")
WHOLE = Decimal("1")
HUNDRED = Decimal("100")
ZERO = Decimal("0")


def _q(value: Decimal, step: Decimal, up: bool = False) -> float:
    return float(value.quantize(step, rounding=ROUND_CEILING if up else ROUND_HALF_UP))


def _d(value) -> Decimal:
    return Decimal(str(value))


def _opt(value) -> Optional[Decimal]:
    return None if value is None else _d(value)


def _fmt(value: Decimal, step: Decimal) -> str:
    return f"{value.quantize(step, rounding=ROUND_HALF_UP):,}"


def _rm(x: Decimal) -> str:
    return f"{'-' if x < 0 else ''}RM {_fmt(abs(x), RM)}"


def _kg(x: Decimal) -> str:
    return f"{_fmt(x, KG)} kg"


# What-if scenarios: fixed, hypothetical adjustments to the planner's own inputs.
# They show sensitivity to the assumptions; they are not forecasts or predictions.
# Prices, costs and productivity change by a percentage of the entered value;
# marketable yield changes by percentage points (kept within 1-100%).
# The target profit, planned harvest or land area is never changed, and a cost
# that was not entered stays not entered.
WHAT_IF_ADJUSTMENTS = {
    "Conservative": {
        "selling_price_per_kg": Decimal("-10"),
        "variable_cost_per_kg": Decimal("10"),
        "labour_cost": Decimal("10"),
        "fertiliser_cost": Decimal("10"),
        "land_rental_per_ha": Decimal("10"),
        "fixed_cost": Decimal("10"),
        "marketable_yield_percent": Decimal("-5"),
        "productivity_kg_per_ha": Decimal("-10"),
    },
    "Expected": {},
    "Optimistic": {
        "selling_price_per_kg": Decimal("10"),
        "variable_cost_per_kg": Decimal("-10"),
        "labour_cost": Decimal("-10"),
        "fertiliser_cost": Decimal("-10"),
        "land_rental_per_ha": Decimal("-10"),
        "fixed_cost": Decimal("-10"),
        "marketable_yield_percent": Decimal("5"),
        "productivity_kg_per_ha": Decimal("10"),
    },
}

WHAT_IF_FIELDS = {
    "selling_price_per_kg": ("Selling price", "RM/kg", "percent"),
    "variable_cost_per_kg": ("Variable cost per marketable kg", "RM/kg", "percent"),
    "labour_cost": ("Labour cost", "as entered", "percent"),
    "fertiliser_cost": ("Fertiliser cost", "as entered", "percent"),
    "land_rental_per_ha": ("Land rental", "RM/ha", "percent"),
    "fixed_cost": ("Other fixed costs", "RM", "percent"),
    "marketable_yield_percent": ("Marketable yield", "%", "points"),
    "productivity_kg_per_ha": ("Productivity", "kg/ha", "percent"),
}
# Always present; the others appear only when the admin entered them
CORE_WHAT_IF_FIELDS = ("selling_price_per_kg", "variable_cost_per_kg", "fixed_cost",
                       "marketable_yield_percent", "productivity_kg_per_ha")
PER_KG_PRECISION = {"selling_price_per_kg", "variable_cost_per_kg"}

WHAT_IF_NOTE = (
    "Hypothetical adjustments to your inputs, for comparison only. They are fixed rules, not predictions by "
    "PineTrack Agent or anyone else, and none of the results is guaranteed."
)


class PlannerError(ValueError):
    """The inputs describe a plan the model cannot produce"""


class PlannerService:
    """FR12 planning calculations"""

    # ── Inputs ──────────────────────────────────────────────────────────────

    @staticmethod
    def _grade_pricing(gp: Optional[Dict]) -> Optional[Dict]:
        """
        Normalised grade pricing: exact shares (summing to 1) and prices for the
        grades with a share, plus the weighted price per marketable kg.
        """
        if not gp:
            return None
        mix = {g: _d(v) for g, v in (gp.get("mix_percent") or {}).items() if v is not None}
        total = sum(mix.values(), ZERO)
        if total <= 0:
            raise PlannerError("The grade mix is empty. Enter the share of each grade or use the recorded grading.")
        prices = {g: _d(v) for g, v in (gp.get("prices") or {}).items() if v is not None}
        missing = [g for g in GRADES if mix.get(g, ZERO) > 0 and g not in prices]
        if missing:
            raise PlannerError(f"Enter a selling price for grade {', '.join(missing)}, which has a share of the mix.")
        shares = {g: mix.get(g, ZERO) / total for g in GRADES}
        price = sum((shares[g] * prices[g] for g in GRADES if shares[g] > 0), ZERO)
        if price <= 0:
            raise PlannerError("The grade prices give an average selling price of RM 0. Enter at least one price above 0.")
        return {"shares": shares, "prices": prices, "price": price, "source": gp.get("mix_source", "manual"),
                "history": gp.get("history")}

    @staticmethod
    def _cost_components(inputs: Dict) -> List[Dict]:
        """
        Each expense once, in the unit it was entered, mapped to a driver:
        per_kg (x marketable kg), per_ha (x land) or fixed (per cycle).
        """
        out = [{"key": "variable", "basis": "per_marketable_kg", "driver": "per_kg",
                "rate": _d(inputs["variable_cost_per_kg"]), "entered": True}]

        labour = _opt(inputs.get("labour_cost"))
        basis = inputs.get("labour_basis") or "per_marketable_kg"
        item = {"key": "labour", "basis": basis, "rate": labour, "entered": labour is not None}
        if basis == "per_marketable_kg":
            item["driver"] = "per_kg"
        elif basis == "per_hectare":
            item["driver"] = "per_ha"
        else:
            item["driver"] = "fixed"
            if basis == "per_worker_day" and labour is not None:
                item["days"] = _d(inputs["labour_worker_days"])
        out.append(item)

        fert = _opt(inputs.get("fertiliser_cost"))
        fbasis = inputs.get("fertiliser_basis") or "per_hectare"
        out.append({"key": "fertiliser", "basis": fbasis, "driver": "per_ha" if fbasis == "per_hectare" else "fixed",
                    "rate": fert, "entered": fert is not None})

        rental = _opt(inputs.get("land_rental_per_ha"))
        out.append({"key": "land_rental", "basis": "per_hectare", "driver": "per_ha", "rate": rental,
                    "entered": rental is not None})

        other = _opt(inputs.get("fixed_cost"))
        out.append({"key": "other_fixed", "basis": "per_cycle", "driver": "fixed", "rate": other,
                    "entered": other is not None})

        for c in out:
            rate = c["rate"] or ZERO
            # The per-cycle amount for fixed items; per_kg / per_ha items are rates
            c["cycle_amount"] = rate * c["days"] if "days" in c else rate
        return out

    # ── Main calculation ────────────────────────────────────────────────────

    @staticmethod
    def calculate(inputs: Dict) -> Dict:
        """
        inputs: validated PlannerInput as a dict (see schemas.PlannerInput); a
        grade mix from history must already be resolved by resolve_inputs().

        Raises:
            PlannerError: the target cannot be reached under the model
        """
        mode = inputs["mode"]
        grade = PlannerService._grade_pricing(inputs.get("grade_pricing"))
        if grade is None and inputs.get("selling_price_per_kg") is None:
            raise PlannerError("Enter an average selling price, or a price for each grade.")
        price = grade["price"] if grade else _d(inputs["selling_price_per_kg"])
        yield_pct = _d(inputs["marketable_yield_percent"])
        productivity = _d(inputs["productivity_kg_per_ha"])
        rate = yield_pct / HUNDRED

        components = PlannerService._cost_components(inputs)
        kg_rate = sum((c["rate"] or ZERO for c in components if c["driver"] == "per_kg"), ZERO)
        ha_rate = sum((c["rate"] or ZERO for c in components if c["driver"] == "per_ha"), ZERO)
        fixed = sum((c["cycle_amount"] for c in components if c["driver"] == "fixed"), ZERO)
        per_marketable = price - kg_rate
        per_harvested = rate * per_marketable - ha_rate / productivity

        notes: List[str] = []
        exact_harvest = None
        if mode == "target_profit":
            target = _d(inputs["target_profit"])
            if per_marketable <= 0:
                raise PlannerError(
                    f"The selling price (RM {_fmt(price, RM)}/kg) must be higher than the variable cost plus labour per "
                    f"marketable kg (RM {_fmt(kg_rate, RM)}/kg). Otherwise every extra kilogram loses money "
                    "and no harvest quantity reaches the target profit."
                )
            if per_harvested <= 0:
                raise PlannerError(
                    f"Each harvested kg earns RM {_fmt(rate * per_marketable, Decimal('0.0001'))} after per-kg costs, but "
                    f"the area-based costs (RM {_fmt(ha_rate, RM)}/ha at {_fmt(productivity, KG)} kg/ha) take "
                    f"RM {_fmt(ha_rate / productivity, Decimal('0.0001'))} of it. A larger harvest only adds to the loss, "
                    "so no harvest quantity reaches the target profit. Check the price, productivity or per-hectare costs."
                )
            exact_harvest = (target + fixed) / per_harvested
            # Whole kg, rounded up: every figure below uses this rounded harvest
            harvest = exact_harvest.quantize(WHOLE, rounding=ROUND_CEILING)
            harvest_source = "required"
            land = harvest / productivity
        else:
            if inputs.get("planned_harvest_kg") is not None:
                harvest = _d(inputs["planned_harvest_kg"])
                harvest_source = "planned_harvest"
                land = harvest / productivity
            else:
                land = _d(inputs["land_area_ha"])
                harvest = land * productivity
                harvest_source = "land_area"
            if per_marketable <= 0:
                notes.append("The variable cost and labour per kg are at or above the selling price, "
                             "so a larger harvest only adds to the loss.")
            elif per_harvested <= 0:
                notes.append("After the per-hectare costs, each extra harvested kg loses money, "
                             "so a larger harvest only adds to the loss.")

        marketable = harvest * rate
        revenue = marketable * price
        for c in components:
            r = c["rate"] or ZERO
            c["amount"] = marketable * r if c["driver"] == "per_kg" else land * r if c["driver"] == "per_ha" else c["cycle_amount"]
        amounts = {c["key"]: c["amount"] for c in components}
        per_kg_total = sum((c["amount"] for c in components if c["driver"] == "per_kg"), ZERO)
        area_total = sum((c["amount"] for c in components if c["driver"] == "per_ha"), ZERO)
        total_cost = per_kg_total + area_total + fixed
        profit = revenue - total_cost
        margin = profit / revenue * HUNDRED if revenue > 0 else None

        if per_harvested > 0:
            be_harvest = fixed / per_harvested
            be = {"harvest": be_harvest, "marketable": be_harvest * rate, "land": be_harvest / productivity}
        else:
            be = None

        if profit < 0:
            notes.append("This plan is expected to make a loss.")
        if margin is None:
            notes.append("Profit margin is not defined because the expected revenue is RM 0.")

        target_mode = mode == "target_profit"
        grade_revenue = None
        if grade:
            grade_revenue = [
                {"grade": g, "share_percent": _q(grade["shares"][g] * HUNDRED, PCT),
                 "marketable_kg": _q(marketable * grade["shares"][g], KG),
                 "price_per_kg": float(grade["prices"][g]),
                 "revenue": _q(marketable * grade["shares"][g] * grade["prices"][g], RM)}
                for g in GRADES if grade["shares"][g] > 0
            ]

        breakdown = [
            {"key": c["key"], "basis": c["basis"], "entered": c["entered"],
             "rate": float(c["rate"]) if c["rate"] is not None else None,
             "worker_days": float(c["days"]) if "days" in c else None,
             "amount": _q(c["amount"], RM)}
            for c in components
        ]

        result = {
            "mode": mode,
            "calculation_version": CALCULATION_VERSION,
            "harvest_kg": _q(harvest, KG),
            "required_harvest_exact_kg": _q(exact_harvest, KG) if exact_harvest is not None else None,
            "marketable_kg": _q(marketable, KG),
            "land_ha": _q(land, HA, target_mode),
            "revenue": _q(revenue, RM),
            "variable_cost": _q(amounts["variable"], RM),
            "labour_cost": _q(amounts["labour"], RM),
            "fertiliser_cost": _q(amounts["fertiliser"], RM),
            "land_rental_cost": _q(amounts["land_rental"], RM),
            "fixed_cost": _q(amounts["other_fixed"], RM),
            "per_kg_cost": _q(per_kg_total, RM),
            "area_cost": _q(area_total, RM),
            "fixed_costs_total": _q(fixed, RM),
            "total_cost": _q(total_cost, RM),
            "profit": _q(profit, RM),
            "profit_margin_percent": _q(margin, PCT) if margin is not None else None,
            "contribution_per_kg": _q(per_marketable, RM),
            "contribution_per_harvested_kg": float(per_harvested.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
            "break_even_harvest_kg": _q(be["harvest"], KG, True) if be else None,
            "break_even_marketable_kg": _q(be["marketable"], KG, True) if be else None,
            "break_even_land_ha": _q(be["land"], HA, True) if be else None,
            "harvest_source": harvest_source,
            "price_basis": "grade" if grade else "average",
            "effective_price_per_kg": float(price.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
            "grade_mix_source": grade["source"] if grade else None,
            "grade_mix_history": grade["history"] if grade else None,
            "grade_revenue": grade_revenue,
            "cost_breakdown": breakdown,
            "assumptions": {
                "selling_price_per_kg": float(price),
                "variable_cost_per_kg": float(_d(inputs["variable_cost_per_kg"])),
                "labour_cost": float(_d(inputs["labour_cost"])) if inputs.get("labour_cost") is not None else None,
                "labour_basis": inputs.get("labour_basis") or "per_marketable_kg",
                "labour_worker_days": float(_d(inputs["labour_worker_days"])) if inputs.get("labour_worker_days") is not None else None,
                "fertiliser_cost": float(_d(inputs["fertiliser_cost"])) if inputs.get("fertiliser_cost") is not None else None,
                "fertiliser_basis": inputs.get("fertiliser_basis") or "per_hectare",
                "land_rental_per_ha": float(_d(inputs["land_rental_per_ha"])) if inputs.get("land_rental_per_ha") is not None else None,
                "fixed_cost": float(_d(inputs["fixed_cost"])) if inputs.get("fixed_cost") is not None else None,
                "marketable_yield_percent": float(yield_pct),
                "productivity_kg_per_ha": float(productivity),
                "target_profit": float(_d(inputs["target_profit"])) if target_mode else None,
                "planned_harvest_kg": float(_d(inputs["planned_harvest_kg"])) if harvest_source == "planned_harvest" else None,
                "land_area_ha": float(_d(inputs["land_area_ha"])) if harvest_source == "land_area" else None,
                "variable_cost_basis": "per marketable kg, excluding labour entered separately",
            },
            "notes": notes,
            "disclaimer": DISCLAIMER,
        }
        result["steps"] = PlannerService._steps(mode, harvest_source, inputs, components, grade, {
            "price": price, "yield_pct": yield_pct, "rate": rate, "productivity": productivity,
            "kg_rate": kg_rate, "ha_rate": ha_rate, "fixed": fixed, "per_marketable": per_marketable,
            "per_harvested": per_harvested, "exact_harvest": exact_harvest,
            "harvest": harvest, "marketable": marketable, "land": land, "revenue": revenue,
            "per_kg_total": per_kg_total, "area_total": area_total, "total_cost": total_cost,
            "profit": profit, "margin": margin, "be": be,
        })
        return result

    # ── "How was this calculated?" ──────────────────────────────────────────

    STEP_NAMES = {"variable": "Variable cost", "labour": "Labour", "fertiliser": "Fertiliser",
                  "land_rental": "Land rental", "other_fixed": "Other fixed costs"}

    @staticmethod
    def _steps(mode: str, source: str, inputs: Dict, components: List[Dict], grade: Optional[Dict], v: Dict) -> List[Dict[str, str]]:
        """Each formula with the figures actually used"""
        names = PlannerService.STEP_NAMES
        pct = f"{_fmt(v['yield_pct'], PCT)}%"
        per_kg = [c for c in components if c["driver"] == "per_kg" and c["entered"]]
        per_ha = [c for c in components if c["driver"] == "per_ha" and c["entered"]]
        fixed = [c for c in components if c["driver"] == "fixed" and c["entered"]]
        kg_names = " + ".join(names[c["key"]] for c in per_kg)
        ha_names = " + ".join(names[c["key"]] for c in per_ha)
        steps = []

        if mode == "target_profit":
            target = _d(inputs["target_profit"])
            area = f" - ({ha_names}) per ha / Productivity" if per_ha else ""
            area_w = f" - {_rm(v['ha_rate'])} / {_fmt(v['productivity'], KG)} kg/ha" if per_ha else ""
            steps += [
                {"label": "Contribution per harvested kg",
                 "formula": f"Marketable yield x (Selling price - {kg_names} per kg){area}",
                 "working": f"{pct} x ({_rm(v['price'])} - {_rm(v['kg_rate'])}){area_w} = "
                            f"RM {_fmt(v['per_harvested'], Decimal('0.0001'))}"},
                {"label": "Required harvest quantity",
                 "formula": "(Target profit + Fixed costs) / Contribution per harvested kg, rounded up to whole kg",
                 "working": f"({_rm(target)} + {_rm(v['fixed'])}) / RM {_fmt(v['per_harvested'], Decimal('0.0001'))} = "
                            f"{_kg(v['exact_harvest'])} -> {_kg(v['harvest'])}"},
                {"label": "Required marketable quantity", "formula": "Required harvest kg x Marketable yield rate",
                 "working": f"{_kg(v['harvest'])} x {pct} = {_kg(v['marketable'])}"},
            ]
        else:
            if source == "land_area":
                steps.append({"label": "Harvest quantity", "formula": "Land area x Productivity",
                              "working": f"{_fmt(v['land'], HA)} ha x {_fmt(v['productivity'], KG)} kg/ha = {_kg(v['harvest'])}"})
            steps.append({"label": "Marketable quantity", "formula": "Harvest kg x Marketable yield rate",
                          "working": f"{_kg(v['harvest'])} x {pct} = {_kg(v['marketable'])}"})
        if source != "land_area":
            steps.append({"label": "Land required", "formula": "Harvest kg / Productivity (kg/ha)",
                          "working": f"{_kg(v['harvest'])} / {_fmt(v['productivity'], KG)} kg/ha = {_fmt(v['land'], HA)} ha"})

        if grade:
            parts = [g for g in GRADES if grade["shares"][g] > 0]
            steps.append({
                "label": "Revenue",
                "formula": "Sum over grades of (Marketable kg x Grade share x Grade price)",
                "working": " + ".join(
                    f"{_kg(v['marketable'] * grade['shares'][g])} {g} x {_rm(grade['prices'][g])}" for g in parts
                ) + f" = {_rm(v['revenue'])}",
            })
        else:
            steps.append({"label": "Revenue", "formula": "Marketable kg x Selling price per kg",
                          "working": f"{_kg(v['marketable'])} x {_rm(v['price'])} = {_rm(v['revenue'])}"})

        steps.append({"label": "Per-kg costs", "formula": f"Marketable kg x ({kg_names} per kg)",
                      "working": f"{_kg(v['marketable'])} x {_rm(v['kg_rate'])} = {_rm(v['per_kg_total'])}"})
        if per_ha:
            steps.append({"label": "Area-based costs", "formula": f"Land (ha) x ({ha_names} per ha)",
                          "working": f"{_fmt(v['land'], Decimal('0.00001'))} ha x {_rm(v['ha_rate'])} = {_rm(v['area_total'])}"})
        if fixed:
            def fixed_text(c):
                if "days" in c:
                    return f"{_fmt(c['days'], KG)} worker-days x {_rm(c['rate'])}"
                return _rm(c["cycle_amount"])
            steps.append({"label": "Fixed costs", "formula": " + ".join(names[c["key"]] for c in fixed) + " (per cycle)",
                          "working": " + ".join(fixed_text(c) for c in fixed) + f" = {_rm(v['fixed'])}"})
        cost_parts = ["Per-kg costs"] + (["Area-based costs"] if per_ha else []) + (["Fixed costs"] if fixed else [])
        cost_values = [v["per_kg_total"]] + ([v["area_total"]] if per_ha else []) + ([v["fixed"]] if fixed else [])
        steps += [
            {"label": "Total costs", "formula": " + ".join(cost_parts),
             "working": " + ".join(_rm(x) for x in cost_values) + f" = {_rm(v['total_cost'])}"},
            {"label": "Expected profit", "formula": "Revenue - Total costs",
             "working": f"{_rm(v['revenue'])} - {_rm(v['total_cost'])} = {_rm(v['profit'])}"},
        ]
        if v["margin"] is not None:
            steps.append({"label": "Profit margin", "formula": "Profit / Revenue x 100",
                          "working": f"{_rm(v['profit'])} / {_rm(v['revenue'])} x 100 = {_fmt(v['margin'], PCT)}%"})
        if v["be"]:
            steps.append({"label": "Break-even harvest",
                          "formula": "Fixed costs / Contribution per harvested kg",
                          "working": f"{_rm(v['fixed'])} / RM {_fmt(v['per_harvested'], Decimal('0.0001'))} = "
                                     f"{_kg(v['be']['harvest'])} ({_kg(v['be']['marketable'])} marketable, "
                                     f"{_fmt(v['be']['land'], HA)} ha)"})
        return steps

    # ── What-if ─────────────────────────────────────────────────────────────

    @staticmethod
    def what_if(inputs: Dict) -> Dict:
        """
        Conservative / Expected / Optimistic versions of one plan. Expected is the
        inputs unchanged; the others apply WHAT_IF_ADJUSTMENTS. Each is calculated
        with calculate(), so the formulas are the same as the main result.
        """
        fields = [k for k in WHAT_IF_FIELDS if k in CORE_WHAT_IF_FIELDS or inputs.get(k) is not None]
        rules = [
            {
                "field": key,
                "label": WHAT_IF_FIELDS[key][0],
                "unit": WHAT_IF_FIELDS[key][1],
                "conservative": PlannerService._describe(WHAT_IF_ADJUSTMENTS["Conservative"][key], WHAT_IF_FIELDS[key][2]),
                "optimistic": PlannerService._describe(WHAT_IF_ADJUSTMENTS["Optimistic"][key], WHAT_IF_FIELDS[key][2]),
            }
            for key in fields
        ]
        scenarios = []
        for name, changes in WHAT_IF_ADJUSTMENTS.items():
            adjusted = dict(inputs)
            for key, change in changes.items():
                if key == "selling_price_per_kg" and inputs.get("grade_pricing"):
                    gp = dict(inputs["grade_pricing"])
                    gp["prices"] = {g: PlannerService._adjust(key, _d(p), change)
                                    for g, p in (gp.get("prices") or {}).items() if p is not None}
                    adjusted["grade_pricing"] = gp
                elif inputs.get(key) is not None:
                    adjusted[key] = PlannerService._adjust(key, _d(inputs[key]), change)
            used = {}
            for key in fields:
                if key == "selling_price_per_kg" and adjusted.get("grade_pricing"):
                    try:
                        used[key] = float(PlannerService._grade_pricing(adjusted["grade_pricing"])["price"]
                                          .quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))
                    except PlannerError:
                        used[key] = None
                else:
                    used[key] = float(_d(adjusted[key])) if adjusted.get(key) is not None else None
            try:
                scenarios.append({"label": name, "inputs": used, "result": PlannerService.calculate(adjusted), "error": None})
            except PlannerError as e:
                scenarios.append({"label": name, "inputs": used, "result": None, "error": str(e)})
        return {"scenarios": scenarios, "rules": rules, "note": WHAT_IF_NOTE}

    @staticmethod
    def _adjust(key: str, value: Decimal, change: Decimal) -> Decimal:
        if WHAT_IF_FIELDS[key][2] == "points":
            return min(max(value + change, Decimal("1")), HUNDRED)
        per_kg = key in PER_KG_PRECISION or key == "labour_cost"
        step = Decimal("0.0001") if per_kg else RM
        return (value * (HUNDRED + change) / HUNDRED).quantize(step, rounding=ROUND_HALF_UP)

    @staticmethod
    def _describe(change: Decimal, kind: str) -> str:
        sign = "+" if change > 0 else "−"
        return f"{sign}{abs(change):g} percentage points" if kind == "points" else f"{sign}{abs(change):g}%"

    # ── Recorded history (read only) ────────────────────────────────────────

    @staticmethod
    def _history_summary(db: Session, months: int, today: Optional[date]) -> Dict:
        end = today or date.today()
        start = end - timedelta(days=round(months * 30.44))
        harvests = db.query(Harvest).filter(Harvest.harvest_date >= start, Harvest.harvest_date <= end).all()
        return {"start": start, "end": end, "summary": farm_yield([h.yield_breakdown for h in harvests])}

    @staticmethod
    def historical_yield(db: Session, months: int = 12, today: Optional[date] = None) -> Dict:
        """Quantity-weighted marketable yield and grade mix from recorded grading (FR08/FR09). Read only."""
        h = PlannerService._history_summary(db, months, today)
        summary = h["summary"]
        batches = summary["graded_batches"]
        sufficient = batches >= MIN_HISTORY_BATCHES and summary["harvested_kg"] > 0
        if sufficient:
            message = None
        elif batches == 0:
            message = "No batches with recorded grade quantities in this period. Enter the marketable yield manually."
        else:
            message = (f"Only {batches} graded batch(es) in this period; at least {MIN_HISTORY_BATCHES} are needed "
                       "for a reliable average. Enter the marketable yield manually.")

        grade_kg = {g: _d(summary["grade_kg"].get(g, 0)) for g in GRADES}
        classified = sum(grade_kg.values(), ZERO)
        mix_available = sufficient and classified > 0
        return {
            "available": sufficient,
            "marketable_yield_percent": summary["marketable_yield_percent"] if sufficient else None,
            "period_start": h["start"],
            "period_end": h["end"],
            "months": months,
            "included_batches": batches,
            "harvested_kg": summary["harvested_kg"],
            "marketable_kg": summary["marketable_kg"],
            "excluded_legacy_batches": summary["legacy_batches"],
            "excluded_ungraded_batches": summary["ungraded_batches"],
            "min_batches": MIN_HISTORY_BATCHES,
            "rules": HISTORY_RULES,
            "message": message,
            "grade_mix_available": mix_available,
            "grade_mix_percent": {g: _q(grade_kg[g] / classified * HUNDRED, PCT) for g in GRADES} if mix_available else None,
            "grade_kg": {g: float(grade_kg[g]) for g in GRADES},
            "pending_kg": summary["pending_kg"],
            "grade_mix_rules": GRADE_MIX_RULES,
        }

    @staticmethod
    def resolve_inputs(db: Session, inputs: Dict, months: int = 12) -> Dict:
        """
        Fill a grade mix that should come from recorded grading. The shares used
        are the exact recorded kg per grade; nothing is invented when the
        records are insufficient.

        Raises:
            PlannerError: history was requested but is not sufficient
        """
        gp = inputs.get("grade_pricing")
        if not gp or gp.get("mix_source") != "historical":
            return inputs
        h = PlannerService._history_summary(db, months, None)
        summary = h["summary"]
        grade_kg = {g: _d(summary["grade_kg"].get(g, 0)) for g in GRADES}
        if summary["graded_batches"] < MIN_HISTORY_BATCHES or sum(grade_kg.values(), ZERO) <= 0:
            raise PlannerError(
                f"There are not enough graded batches in the last {months} months (at least {MIN_HISTORY_BATCHES} "
                "are needed) to use the recorded grade mix. Enter the share of each grade instead."
            )
        resolved = dict(inputs)
        resolved["grade_pricing"] = {
            **gp,
            "mix_percent": grade_kg,
            "history": {"period_start": h["start"].isoformat(), "period_end": h["end"].isoformat(),
                        "included_batches": summary["graded_batches"]},
        }
        return resolved
