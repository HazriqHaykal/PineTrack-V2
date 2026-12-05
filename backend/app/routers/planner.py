"""
Harvest & Profit Planner API (FR12), admin only

Calculations are deterministic (services/planner_service.py) and nothing is
stored: planning scenarios never touch harvest, grading, transport or waste records.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.config import get_db
from app.middleware.rbac import require_admin
from app.schemas import (
    HistoricalYieldResponse, PlannerCompareRequest, PlannerCompareResponse, PlannerInput, PlannerResult,
    WhatIfResponse,
)
from app.services.planner_service import PlannerError, PlannerService

router = APIRouter()


def _inputs(data: PlannerInput, db: Session) -> dict:
    """Validated inputs with any recorded grade mix filled from the database"""
    inputs = data.model_dump()
    if inputs.get("grade_pricing"):
        inputs["grade_pricing"]["history"] = None  # only the server may describe recorded history
    return PlannerService.resolve_inputs(db, inputs)


@router.post("/calculate", response_model=PlannerResult)
def calculate_plan(
    data: PlannerInput,
    current_user: dict = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """
    Estimate harvest quantity, land, revenue, costs and profit

    - **mode**: `target_profit` (needs target_profit) or `forecast`
      (needs planned_harvest_kg or land_area_ha)
    - Variable cost is per marketable kg, excluding labour entered separately
    - Optional expenses: labour (per kg, per ha, per worker-day or per cycle),
      fertiliser (per ha or per cycle), land rental per ha, other fixed costs
    - Optional grade_pricing: a price per grade with the recorded or an entered grade mix
    """
    try:
        return PlannerService.calculate(_inputs(data, db))
    except PlannerError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/compare", response_model=PlannerCompareResponse)
def compare_plans(
    data: PlannerCompareRequest,
    current_user: dict = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Calculate several labelled scenarios (e.g. Conservative, Expected, Optimistic) side by side"""
    items = []
    for scenario in data.scenarios:
        try:
            items.append({"label": scenario.label, "result": PlannerService.calculate(_inputs(scenario.inputs, db))})
        except PlannerError as e:
            items.append({"label": scenario.label, "error": str(e)})
    return {"items": items}


@router.post("/what-if", response_model=WhatIfResponse)
def what_if_scenarios(
    data: PlannerInput,
    current_user: dict = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """
    Conservative, Expected and Optimistic versions of the given plan

    Expected uses the inputs exactly. The others apply fixed, documented
    adjustments to price, costs, yield and productivity (returned in `rules`);
    the target profit, planned harvest or land area stays the same.
    """
    try:
        return PlannerService.what_if(_inputs(data, db))
    except PlannerError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/historical-yield", response_model=HistoricalYieldResponse)
def get_historical_yield(
    months: int = Query(12, ge=1, le=60),
    current_user: dict = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Quantity-weighted marketable yield and grade mix from recorded grading, offered as planning defaults"""
    return PlannerService.historical_yield(db, months)
