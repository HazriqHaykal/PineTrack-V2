"""
Pydantic schemas for request/response validation
"""

import json
from decimal import Decimal
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from datetime import datetime, date, time
from typing import Any, Dict, Literal, Optional, List

# Auth Schemas
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=3)
    password: str = Field(..., min_length=6)

# User Schemas
class UserBase(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    email: EmailStr
    full_name: Optional[str] = None
    role: str = "worker"

class UserCreate(UserBase):
    password: str = Field(..., min_length=6)

class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[EmailStr] = None
    password: Optional[str] = Field(None, min_length=6)

class UserAdminUpdate(UserUpdate):
    role: Optional[str] = None
    is_active: Optional[bool] = None

class UserResponse(UserBase):
    id: int
    is_active: bool
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: Optional[UserResponse] = None

# Harvest Schemas

def _clean_maturity_index(value):
    """Blank means not measured; a number typed as such is kept as the farm wrote it"""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = format(value, "g")
    if isinstance(value, str):
        return value.strip() or None
    return value


def _round_brix(value):
    return round(value, 2) if value is not None else None


class HarvestBase(BaseModel):
    field_name: str = Field(..., max_length=100)
    harvest_date: date
    quantity_kg: float
    quality_grade: Optional[str] = None
    ripeness_level: Optional[float] = Field(None, ge=0, le=10)  # legacy 0-10 scale
    # Optional quality measurements. maturity_index is the farm's own index value
    # as recorded; its scale is not hardcoded until confirmed from the farm.
    maturity_index: Optional[str] = Field(None, max_length=20)
    hormone_application_date: Optional[date] = None
    # Degrees Brix. 40 is well above any pineapple juice and only catches typing errors.
    brix: Optional[float] = Field(None, ge=0, le=40)
    notes: Optional[str] = None
    # Optional farm-map plot. With a plot chosen, a blank field_name takes the plot's name.
    plot_id: Optional[int] = None

    @field_validator("maturity_index", mode="before")
    @classmethod
    def clean_maturity_index(cls, value):
        return _clean_maturity_index(value)

    @field_validator("brix")
    @classmethod
    def round_brix(cls, value):
        return _round_brix(value)

# Kilograms per grade, e.g. {"AA": 40, "A": 60, "B": 60, "C": 25, "D": 15}. Grades
# left out count as 0 kg. Leave the whole field out for a batch not graded yet.
GradeQuantities = Dict[str, Optional[float]]

class HarvestCreate(HarvestBase):
    quantity_kg: float = Field(..., gt=0)
    grades: Optional[GradeQuantities] = None
    # Damaged / rejected fruit sorted out at harvest; part of quantity_kg
    non_marketable_kg: Optional[float] = Field(None, ge=0)
    non_marketable_reason: Optional[str] = None  # waste type: damaged, rotten, overripe, other
    # Also create the Waste Management record for it (once). False when the farmer
    # will record it there themselves; it is never subtracted twice either way.
    log_rejected_as_waste: bool = True

class HarvestUpdate(BaseModel):
    # Harvested weight. Never changed through this endpoint: a per-fruit batch's
    # weight is the sum of its graded fruit, so sending a different value is refused.
    quantity_kg: Optional[float] = Field(None, gt=0)
    grades: Optional[GradeQuantities] = None
    # With grades: the damaged / rejected kg sorted out (grades + this + pending = harvested). Defaults to 0.
    non_marketable_kg: Optional[float] = Field(None, ge=0)
    non_marketable_reason: Optional[str] = None
    log_rejected_as_waste: bool = True
    quality_grade: Optional[str] = None
    ripeness_level: Optional[float] = Field(None, ge=0, le=10)
    maturity_index: Optional[str] = Field(None, max_length=20)
    hormone_application_date: Optional[date] = None
    brix: Optional[float] = Field(None, ge=0, le=40)
    harvest_status: Optional[str] = None
    spoilage_kg: Optional[float] = Field(None, ge=0)
    rejected_kg: Optional[float] = Field(None, ge=0)
    notes: Optional[str] = None
    # Farm-map plot: sending null clears the link, leaving it out keeps it
    plot_id: Optional[int] = None

    @field_validator("maturity_index", mode="before")
    @classmethod
    def clean_maturity_index(cls, value):
        return _clean_maturity_index(value)

    @field_validator("brix")
    @classmethod
    def round_brix(cls, value):
        return _round_brix(value)

class HarvestResponse(HarvestBase):
    id: int
    user_id: int
    worker_id: int
    batch_number: str
    harvest_status: str
    spoilage_kg: float
    rejected_kg: float
    marketable_yield_kg: float
    marketable_yield_percent: float
    spoilage_rate_percent: float
    rejection_rate_percent: float
    grading_basis: str  # grade_based, legacy or ungraded
    grade_quantities: Optional[Dict[str, float]] = None
    marketable_grades: Optional[List[str]] = None
    graded_marketable_kg: Optional[float] = None
    non_marketable_kg: Optional[float] = None  # grades the policy excludes
    rejected_at_sorting_kg: Optional[float] = None  # damaged / rejected kg sorted out at harvest
    rejected_after_grading_kg: Optional[float] = None
    pending_classification_kg: Optional[float] = None  # not classified yet (grade-based batches)
    grading_yield_percent: Optional[float] = None
    grading_policy_version: Optional[int] = None
    per_fruit_grading: bool = False  # grade totals come from per-fruit records; manual kg entry closed
    plot_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# Per-fruit (semi-automatic) grading
FruitDefect = Literal["rodent_bite", "insect_bite", "rot", "mould", "soft_bruise", "cracks"]
FinalGrade = Literal["AA", "A", "B", "C", "D", "rejected"]

class FruitMeasurements(BaseModel):
    weight_kg: float = Field(..., gt=0, le=20)
    sunburn_percent: float = Field(0, ge=0, le=100)
    look_level: int = Field(0, ge=0, le=2)   # 0 clean, 1 minor scratches, 2 surface scars
    shape_level: int = Field(0, ge=0, le=2)  # 0 even, 1 slightly uneven, 2 bent or lopsided
    defects: List[FruitDefect] = []

class FruitGradeInput(FruitMeasurements):
    final_grade: FinalGrade

class FruitBatchCreate(BaseModel):
    """
    A batch started on the per-fruit grading screen, saved together with its first
    fruit. No total is typed: the harvested weight is the sum of the graded fruit.
    """
    # May be blank when a plot is chosen: the batch then takes the plot's name
    field_name: str = Field("", max_length=100)
    plot_id: Optional[int] = None
    harvest_date: date
    maturity_index: Optional[str] = Field(None, max_length=20)
    hormone_application_date: Optional[date] = None
    brix: Optional[float] = Field(None, ge=0, le=40)
    notes: Optional[str] = None
    first_fruit: FruitGradeInput

class FruitGradeRule(BaseModel):
    """null = not set; min_weight_kg 0 = any weight"""
    min_weight_kg: Optional[float] = Field(None, ge=0, le=20)
    max_sunburn_percent: Optional[float] = Field(None, ge=0, le=100)
    max_look: Optional[int] = Field(None, ge=0, le=2)
    max_shape: Optional[int] = Field(None, ge=0, le=2)

class FruitGradingRulesUpdate(BaseModel):
    grades: Dict[Literal["AA", "A", "B", "C", "D"], FruitGradeRule]
    confirmed: bool = False

# Marketability policy (which grades count as marketable)
class MarketabilityPolicyUpdate(BaseModel):
    marketable_grades: List[str]
    note: Optional[str] = Field(None, max_length=500)

class MarketabilityPolicyResponse(BaseModel):
    version: int
    marketable_grades: List[str]
    non_marketable_grades: List[str]
    note: Optional[str] = None
    created_at: datetime
    created_by: Optional[str] = None
    is_current: bool
    explanation: str

class GradeRow(BaseModel):
    grade: str
    quantity_kg: float
    percent: float
    is_marketable: bool

class BatchGrading(BaseModel):
    basis: str
    grades: List[GradeRow]
    harvested_kg: float
    graded_marketable_kg: Optional[float] = None
    non_marketable_kg: Optional[float] = None
    rejected_at_sorting_kg: Optional[float] = None
    rejected_after_grading_kg: Optional[float] = None
    pending_classification_kg: Optional[float] = None
    spoilage_kg: float
    rejected_kg: float
    marketable_kg: float
    marketable_yield_percent: float
    grading_yield_percent: Optional[float] = None
    marketable_grades: Optional[List[str]] = None
    policy_version: Optional[int] = None
    current_policy_version: Optional[int] = None
    legacy_grade: Optional[str] = None
    policy_explanation: str

# Quality Target Schemas (management-defined spoilage/rejection thresholds)
class QualityTargetUpdate(BaseModel):
    max_spoilage_rate: float = Field(..., ge=0, le=100)
    max_rejection_rate: float = Field(..., ge=0, le=100)

class QualityTargetResponse(QualityTargetUpdate):
    id: int
    updated_at: datetime

    class Config:
        from_attributes = True

# Transport Schemas
ArrangementType = Literal["buyer_pickup", "farm_delivery"]

class TransportBase(BaseModel):
    # Buyer pickups get the farm's collection point as destination automatically
    destination: str = Field("", max_length=200)
    driver_name: str = Field("", max_length=100)
    vehicle_number: str = Field("", max_length=50)
    scheduled_date: date
    # Planned quantity: reserved on the linked batch until collected, delivered or cancelled
    cargo_weight_kg: Optional[float] = Field(None, gt=0)
    status: str = "pending"
    notes: Optional[str] = None
    buyer_name: Optional[str] = Field(None, max_length=120)
    buyer_contact: Optional[str] = Field(None, max_length=60)

class TransportCreate(TransportBase):
    # Left out by older clients, which only knew deliveries: treated as farm_delivery.
    # The web form sends buyer_pickup by default.
    arrangement_type: Optional[ArrangementType] = None
    harvest_id: Optional[int] = None
    driver_id: Optional[int] = None

class CollectionConfirm(BaseModel):
    """Recorded by the farm user who saw the buyer collect; buyers have no accounts"""
    actual_quantity_kg: float = Field(..., gt=0)
    collected_at: Optional[datetime] = None  # defaults to now
    notes: Optional[str] = Field(None, max_length=1000)

class TransportUpdate(BaseModel):
    arrangement_type: Optional[ArrangementType] = None
    buyer_name: Optional[str] = Field(None, max_length=120)
    buyer_contact: Optional[str] = Field(None, max_length=60)
    destination: Optional[str] = Field(None, min_length=1, max_length=200)
    driver_name: Optional[str] = Field(None, max_length=100)
    vehicle_number: Optional[str] = Field(None, max_length=50)
    scheduled_date: Optional[date] = None
    actual_delivery: Optional[date] = None
    cargo_weight_kg: Optional[float] = Field(None, gt=0)
    status: Optional[str] = None
    notes: Optional[str] = None
    harvest_id: Optional[int] = None
    driver_id: Optional[int] = None

class TransportResponse(TransportBase):
    id: int
    arrangement_type: Optional[str] = None  # null: historical record that could not be classified
    harvest_id: Optional[int] = None
    driver_id: Optional[int] = None
    batch_number: Optional[str] = None
    user_id: int
    actual_delivery: Optional[date] = None
    actual_quantity_kg: Optional[float] = None
    fulfilled_kg: Optional[float] = None
    completed_at: Optional[datetime] = None
    confirmed_by_id: Optional[int] = None
    confirmed_by_name: Optional[str] = None
    confirmation_notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# Schedule Schemas
class ScheduleBase(BaseModel):
    task_type: str = Field(..., max_length=50)
    title: Optional[str] = Field(None, max_length=150)
    assigned_date: date
    scheduled_time: Optional[time] = None
    due_time: Optional[time] = None  # "complete by" on the scheduled date
    priority: str = "medium"
    details: Optional[str] = None
    # Optional references; completing the task never changes these records
    harvest_id: Optional[int] = None
    transport_id: Optional[int] = None

class ScheduleCreate(ScheduleBase):
    worker_id: Optional[int] = None  # defaults to the creating admin
    status: str = "pending"  # new tasks always start pending; progress is reported afterwards

class ScheduleUpdate(BaseModel):
    task_type: Optional[str] = Field(None, max_length=50)
    title: Optional[str] = Field(None, max_length=150)
    assigned_date: Optional[date] = None
    scheduled_time: Optional[time] = None
    due_time: Optional[time] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    details: Optional[str] = None
    worker_id: Optional[int] = None
    harvest_id: Optional[int] = None
    transport_id: Optional[int] = None

class TaskCompletion(BaseModel):
    notes: Optional[str] = Field(None, max_length=1000)

class ScheduleResponse(ScheduleBase):
    id: int
    worker_id: int
    worker_name: Optional[str] = None
    worker_active: bool = True
    status: str
    batch_number: Optional[str] = None
    transport_label: Optional[str] = None
    transport_arrangement_type: Optional[str] = None
    created_by_id: Optional[int] = None
    created_by_name: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    completed_by_id: Optional[int] = None
    completed_by_name: Optional[str] = None
    completion_notes: Optional[str] = None
    # Computed by the server in the farm timezone (Asia/Kuala_Lumpur)
    is_overdue: bool = False
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# Waste Schemas
WasteLossCause = Literal["rodent_attack", "other_pest", "physical_damage", "overripening",
                         "disease_decay", "handling_damage", "other_unknown"]
WasteHandling = Literal["animal_feed", "composting", "processing", "safe_disposal", "other"]
# grading: explains rejection already on the batch; post_grading: a new loss after
# grading (recorded as batch spoilage); operational: no stock effect.
# Left out by older clients: the record classifies losses already recorded, as before.
WasteLossStage = Literal["grading", "post_grading", "operational"]

class WasteBase(BaseModel):
    waste_type: str = Field(..., max_length=100)
    quantity_kg: float = Field(..., gt=0)
    classification: str = "compostable"
    disposal_method: Optional[str] = Field(None, max_length=100)  # free text, kept for older records
    notes: Optional[str] = None
    loss_cause: Optional[WasteLossCause] = None
    handling_method: Optional[WasteHandling] = None
    loss_stage: Optional[WasteLossStage] = None

class WasteCreate(WasteBase):
    waste_date: Optional[date] = None  # defaults to today
    harvest_id: Optional[int] = None

class WasteUpdate(BaseModel):
    waste_type: Optional[str] = Field(None, max_length=100)
    quantity_kg: Optional[float] = Field(None, gt=0)
    waste_date: Optional[date] = None
    classification: Optional[str] = None
    disposal_method: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = None
    harvest_id: Optional[int] = None
    loss_cause: Optional[WasteLossCause] = None
    handling_method: Optional[WasteHandling] = None
    loss_stage: Optional[WasteLossStage] = None

class WasteRate(BaseModel):
    """Farm-configured planning rates in RM per kg; null = not configured"""
    revenue_per_kg: Optional[float] = Field(None, ge=0, le=1000)
    saving_per_kg: Optional[float] = Field(None, ge=0, le=1000)
    cost_per_kg: Optional[float] = Field(None, ge=0, le=1000)

class WasteRatesUpdate(BaseModel):
    rates: Dict[WasteHandling, WasteRate]

class WasteResponse(WasteBase):
    id: int
    user_id: int
    recorded_by: int
    harvest_id: Optional[int] = None
    batch_number: Optional[str] = None
    waste_date: date
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# AILog Schemas
class AILogBase(BaseModel):
    prediction_type: str
    prediction_result: str
    confidence_score: Optional[float] = None
    model_version: Optional[str] = None

class AILogCreate(AILogBase):
    harvest_id: Optional[int] = None
    input_data: dict

class AILogResponse(AILogBase):
    id: int
    user_id: int
    harvest_id: Optional[int] = None
    input_data: dict
    created_at: datetime

    @field_validator("input_data", mode="before")
    @classmethod
    def parse_input_data(cls, value):
        # Stored as a JSON string in the database
        return json.loads(value) if isinstance(value, str) else value
    
    class Config:
        from_attributes = True

# Batch Response Schemas
class HarvestListResponse(BaseModel):
    total: int
    items: List[HarvestResponse]
    skip: int = 0
    limit: int = 100

class TransportListResponse(BaseModel):
    total: int
    items: List[TransportResponse]
    skip: int = 0
    limit: int = 100

class ScheduleListResponse(BaseModel):
    total: int
    items: List[ScheduleResponse]
    skip: int = 0
    limit: int = 100

class WasteListResponse(BaseModel):
    total: int
    items: List[WasteResponse]
    skip: int = 0
    limit: int = 100

class UserWithStatsResponse(UserResponse):
    tasks_total: int = 0
    tasks_completed: int = 0

class UserListResponse(BaseModel):
    total: int
    items: List[UserWithStatsResponse]
    skip: int = 0
    limit: int = 100

class AILogListResponse(BaseModel):
    total: int
    items: List[AILogResponse]
    skip: int = 0
    limit: int = 100

# Batch traceability schemas
class BatchLifecycle(BaseModel):
    code: str
    label: str
    reason: str

class BatchReconciliation(BaseModel):
    unit: str = "kg"
    grading_basis: str
    marketable_yield_percent: float
    harvested_kg: float
    spoilage_kg: float
    rejected_kg: float
    non_marketable_kg: float = 0
    rejected_at_sorting_kg: float = 0
    pending_classification_kg: float = 0
    marketable_kg: float
    pending_kg: float
    in_transit_kg: float
    reserved_kg: float
    delivered_kg: float  # farm deliveries completed
    collected_kg: float = 0  # buyer pickups confirmed (actual quantity)
    fulfilled_kg: float = 0  # delivered + collected
    dispatched_kg: float
    available_kg: float
    withheld_kg: float
    over_allocated_kg: float
    unquantified_transports: int
    waste_recorded_kg: float
    waste_at_grading_kg: float = 0
    waste_post_grading_kg: float = 0
    waste_operational_kg: float = 0
    recorded_losses_kg: float
    unclassified_losses_kg: float
    waste_exceeds_losses_kg: float
    waste_policy: str

class BatchEventResponse(BaseModel):
    id: int
    batch_id: int
    event_type: str
    actor_user_id: Optional[int] = None
    actor_name: str
    related_module: str
    related_record_id: Optional[int] = None
    description: str
    metadata: dict
    created_at: datetime

class BatchEventListResponse(BaseModel):
    total: int
    items: List[BatchEventResponse]
    skip: int = 0
    limit: int = 200
    event_types: List[str]
    history_complete: bool
    history_note: Optional[str] = None

class BatchTransportsResponse(BaseModel):
    items: List[TransportResponse]
    hidden_count: int = 0  # linked records this user is not allowed to open

class BatchWasteResponse(BaseModel):
    items: List[WasteResponse]
    hidden_count: int = 0

class BatchDetailsResponse(BaseModel):
    batch: HarvestResponse
    created_by: Optional[str] = None
    lifecycle: BatchLifecycle
    quantities: BatchReconciliation
    grading: BatchGrading
    transports: BatchTransportsResponse
    waste: BatchWasteResponse
    history_complete: bool
    history_note: Optional[str] = None

class BatchSummary(BaseModel):
    harvest_id: int
    lifecycle_status: str
    lifecycle_label: str
    marketable_kg: float
    reserved_kg: float
    delivered_kg: float
    collected_kg: float = 0
    available_kg: float

class BatchSummaryListResponse(BaseModel):
    items: List[BatchSummary]

# Harvest & Profit Planner (FR12)
# Upper bound on planner inputs, to keep requests sane
LIMIT = Decimal("1000000000")

PlannerGrade = Literal["AA", "A", "B", "C", "D"]

class GradePricing(BaseModel):
    """Optional grade-based revenue: a price per grade and the expected share of each grade"""
    prices: Dict[PlannerGrade, Decimal] = Field(..., description="RM per marketable kg for each grade sold")
    # historical: the recorded FR08 grade mix (resolved on the server); manual: mix_percent below
    mix_source: Literal["historical", "manual"] = "manual"
    mix_percent: Optional[Dict[PlannerGrade, Decimal]] = None
    history: Optional[dict] = None  # set by the server when the recorded mix is used

    @model_validator(mode="after")
    def check_pricing(self):
        for g, p in self.prices.items():
            if p < 0 or p > LIMIT:
                raise ValueError(f"The price for grade {g} must be between 0 and {LIMIT}")
        if self.mix_source == "manual":
            if not self.mix_percent:
                raise ValueError("Enter the expected share of each grade, or use the recorded grade mix")
            for g, v in self.mix_percent.items():
                if v < 0 or v > 100:
                    raise ValueError(f"The share of grade {g} must be between 0% and 100%")
            total = sum(self.mix_percent.values(), Decimal("0"))
            # The shares must reconcile to the whole marketable quantity
            if abs(total - Decimal("100")) > Decimal("0.01"):
                raise ValueError(f"The grade shares add up to {total}%; they must add up to 100%")
        return self

class PlannerInput(BaseModel):
    """
    Planning assumptions. Money in RM, quantities in kg, land in hectares.
    Every expense is entered once, in one unit (see planner_service).
    """
    mode: Literal["target_profit", "forecast"]
    # Average price per marketable kg; optional only when grade_pricing is given
    selling_price_per_kg: Optional[Decimal] = Field(None, gt=0, le=LIMIT)
    variable_cost_per_kg: Decimal = Field(..., ge=0, le=LIMIT)  # per MARKETABLE kg, excluding labour entered below
    marketable_yield_percent: Decimal = Field(..., gt=0, le=100)
    productivity_kg_per_ha: Decimal = Field(..., gt=0, le=LIMIT)
    target_profit: Optional[Decimal] = Field(None, ge=0, le=LIMIT)
    planned_harvest_kg: Optional[Decimal] = Field(None, gt=0, le=LIMIT)
    land_area_ha: Optional[Decimal] = Field(None, gt=0, le=LIMIT)

    # Additional farm expenses (all optional; not entered = not included)
    labour_cost: Optional[Decimal] = Field(None, ge=0, le=LIMIT)
    labour_basis: Literal["per_marketable_kg", "per_hectare", "per_worker_day", "per_cycle"] = "per_marketable_kg"
    labour_worker_days: Optional[Decimal] = Field(None, gt=0, le=LIMIT)  # with labour_basis per_worker_day
    fertiliser_cost: Optional[Decimal] = Field(None, ge=0, le=LIMIT)
    fertiliser_basis: Literal["per_hectare", "per_cycle"] = "per_hectare"
    land_rental_per_ha: Optional[Decimal] = Field(None, ge=0, le=LIMIT)  # RM per ha per planning cycle
    fixed_cost: Optional[Decimal] = Field(None, ge=0, le=LIMIT)  # other fixed operational costs, RM per cycle

    grade_pricing: Optional[GradePricing] = None

    @model_validator(mode="after")
    def check_mode_inputs(self):
        if self.mode == "target_profit":
            if self.target_profit is None:
                raise ValueError("target_profit is required for target-profit planning")
        else:
            given = [v for v in (self.planned_harvest_kg, self.land_area_ha) if v is not None]
            if len(given) != 1:
                raise ValueError("Enter either planned_harvest_kg or land_area_ha (exactly one) for a harvest forecast")
        if self.selling_price_per_kg is None and self.grade_pricing is None:
            raise ValueError("Enter an average selling price, or a price for each grade")
        if self.labour_cost is not None and self.labour_basis == "per_worker_day" and self.labour_worker_days is None:
            raise ValueError("Enter the number of worker-days per cycle for labour paid per worker-day")
        return self

class PlannerStep(BaseModel):
    label: str
    formula: str
    working: str

class PlannerCostLine(BaseModel):
    key: Literal["variable", "labour", "fertiliser", "land_rental", "other_fixed"]
    basis: str
    entered: bool
    rate: Optional[float] = None
    worker_days: Optional[float] = None
    amount: float

class PlannerGradeRevenue(BaseModel):
    grade: str
    share_percent: float
    marketable_kg: float
    price_per_kg: float
    revenue: float

class PlannerResult(BaseModel):
    mode: str
    calculation_version: str
    harvest_kg: float
    required_harvest_exact_kg: Optional[float] = None
    marketable_kg: float
    land_ha: float
    revenue: float
    variable_cost: float
    labour_cost: float = 0
    fertiliser_cost: float = 0
    land_rental_cost: float = 0
    fixed_cost: float  # other fixed operational costs
    per_kg_cost: float = 0
    area_cost: float = 0
    fixed_costs_total: float = 0
    total_cost: float
    profit: float
    profit_margin_percent: Optional[float] = None
    contribution_per_kg: float  # per marketable kg, after variable cost and per-kg labour
    contribution_per_harvested_kg: Optional[float] = None
    break_even_harvest_kg: Optional[float] = None
    break_even_marketable_kg: Optional[float] = None
    break_even_land_ha: Optional[float] = None
    harvest_source: str
    price_basis: Literal["average", "grade"] = "average"
    effective_price_per_kg: Optional[float] = None
    grade_mix_source: Optional[str] = None
    grade_mix_history: Optional[dict] = None
    grade_revenue: Optional[List[PlannerGradeRevenue]] = None
    cost_breakdown: List[PlannerCostLine] = []
    assumptions: dict
    notes: List[str]
    disclaimer: str
    steps: List[PlannerStep]

class PlannerScenario(BaseModel):
    label: str = Field(..., min_length=1, max_length=40)
    inputs: PlannerInput

class PlannerCompareRequest(BaseModel):
    scenarios: List[PlannerScenario] = Field(..., min_length=1, max_length=5)

class PlannerScenarioResult(BaseModel):
    label: str
    result: Optional[PlannerResult] = None
    error: Optional[str] = None  # the scenario cannot reach its target under the model

class PlannerCompareResponse(BaseModel):
    items: List[PlannerScenarioResult]

class WhatIfScenario(BaseModel):
    label: str
    inputs: Dict[str, Optional[float]]  # the assumptions this scenario used
    result: Optional[PlannerResult] = None
    error: Optional[str] = None

class WhatIfRule(BaseModel):
    field: str
    label: str
    unit: str
    conservative: str
    optimistic: str

class WhatIfResponse(BaseModel):
    scenarios: List[WhatIfScenario]
    rules: List[WhatIfRule]
    note: str

class HistoricalYieldResponse(BaseModel):
    available: bool
    marketable_yield_percent: Optional[float] = None
    period_start: date
    period_end: date
    months: int
    included_batches: int
    harvested_kg: float
    marketable_kg: float
    excluded_legacy_batches: int
    excluded_ungraded_batches: int
    min_batches: int
    rules: str
    message: Optional[str] = None
    grade_mix_available: bool = False
    grade_mix_percent: Optional[Dict[str, float]] = None  # share of classified kg per grade
    grade_kg: Dict[str, float] = {}
    pending_kg: float = 0
    grade_mix_rules: str = ""


# ==============================================================================
# SULUR INVENTORY & TRACKING SCHEMAS (MUHAMMAD ARIF OMAR BIN AKASHAH)
# ==============================================================================

class SulurBatchBase(BaseModel):
    variety: str = Field(..., max_length=50)
    sulur_type: str = Field("sucker", max_length=30)
    size_grade: str = Field("Grade A", max_length=20)
    initial_quantity: int = Field(..., gt=0)
    source_plot: str = Field(..., max_length=100)
    storage_location: str = Field("Nursery Shed 1", max_length=100)
    date_received: date
    treatment_status: str = Field("raw", max_length=30)
    quality_remarks: Optional[str] = None

class SulurBatchCreate(SulurBatchBase):
    batch_code: Optional[str] = None
    is_certified: bool = False
    certified_by: Optional[str] = None

class SulurBatchUpdate(BaseModel):
    variety: Optional[str] = None
    sulur_type: Optional[str] = None
    size_grade: Optional[str] = None
    storage_location: Optional[str] = None
    treatment_status: Optional[str] = None
    stock_status: Optional[str] = None
    is_certified: Optional[bool] = None
    certified_by: Optional[str] = None
    quality_remarks: Optional[str] = None

class SulurMovementCreate(BaseModel):
    batch_id: int
    movement_type: str = Field(..., description="stock_in, reserve, release_reserve, plant, sell, transfer, damage")
    quantity: int = Field(..., gt=0)
    destination_or_plot: Optional[str] = None
    movement_date: Optional[date] = None
    remarks: Optional[str] = None

class SulurMovementResponse(BaseModel):
    id: int
    batch_id: int
    batch_code: Optional[str] = None
    user_id: int
    recorded_by_name: Optional[str] = None
    movement_type: str
    quantity: int
    destination_or_plot: Optional[str] = None
    movement_date: date
    remarks: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True

class SulurBatchResponse(SulurBatchBase):
    id: int
    user_id: int
    batch_code: str
    available_quantity: int
    reserved_quantity: int
    planted_quantity: int
    sold_quantity: int
    damaged_quantity: int
    stock_status: str
    is_certified: bool
    certificate_number: Optional[str] = None
    certified_by: Optional[str] = None
    certified_date: Optional[date] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

class SulurBatchListResponse(BaseModel):
    total: int
    items: List[SulurBatchResponse]
    skip: int = 0
    limit: int = 100

class SulurReferenceConfigBase(BaseModel):
    variety: str
    default_planting_density_ha: int = 43500
    npk_fertilizer_kg_per_1000: float = 42.0
    foliar_fertilizer_l_per_1000: float = 3.5
    sulur_unit_cost_rm: float = 0.80
    sulur_selling_price_rm: float = 1.50
    fruit_selling_price_rm_kg: float = 3.50
    avg_fruit_weight_kg: float = 1.6
    nutrient_cost_per_1000_rm: float = 360.0
    operational_cost_per_ha_rm: float = 5000.0
    min_stock_threshold: int = 5000

class SulurReferenceConfigResponse(SulurReferenceConfigBase):
    id: int
    updated_at: datetime

    class Config:
        from_attributes = True

class SulurPlanCreate(BaseModel):
    plan_title: str = Field(..., min_length=2, max_length=120)
    variety: str
    plan_mode: str = Field("cultivation", description="cultivation or sulur_sales")
    land_area_ha: float = Field(..., gt=0)
    planting_density_ha: Optional[int] = Field(None, gt=0)
    mortality_buffer_percent: float = Field(5.0, ge=0, le=50)
    custom_selling_price_rm: Optional[float] = Field(None, gt=0)
    custom_sulur_cost_rm: Optional[float] = Field(None, ge=0)
    custom_nutrient_cost_rm: Optional[float] = Field(None, ge=0)
    custom_operational_cost_rm: Optional[float] = Field(None, ge=0)

class SulurRecommendationItem(BaseModel):
    rule_code: str
    severity: str  # critical, warning, info, optimal
    category: str  # stock, profit, nutrient, quality
    message: str
    action_suggested: str

class SulurPlanResponse(BaseModel):
    id: int
    user_id: int
    plan_title: str
    variety: str
    plan_mode: str
    land_area_ha: float
    planting_density_ha: int
    mortality_buffer_percent: float
    required_sulur: int
    available_sulur_at_plan: int
    stock_shortfall: int
    estimated_npk_kg: float
    estimated_foliar_liters: float
    sulur_cost_rm: float
    nutrient_cost_rm: float
    operational_cost_rm: float
    total_cost_rm: float
    estimated_revenue_rm: float
    projected_profit_rm: float
    roi_percent: float
    recommendations: List[SulurRecommendationItem] = []
    created_at: datetime

    class Config:
        from_attributes = True


# ── Farm map plots ───────────────────────────────────────────────────────────

class PlotCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=50)
    # GeoJSON Polygon (or a Feature holding one); null or left out = name only, not drawn yet
    boundary: Optional[Any] = None
    note: Optional[str] = Field(None, max_length=1000)


class PlotUpdate(BaseModel):
    """Only the fields sent change; boundary null clears the outline"""
    name: Optional[str] = Field(None, min_length=1, max_length=50)
    boundary: Optional[Any] = None
    note: Optional[str] = Field(None, max_length=1000)
    is_active: Optional[bool] = None


class PlotImportItem(BaseModel):
    name: str = Field(..., max_length=200)  # the name in the file, matched to a plot
    geometry: Any = None


class PlotImportPreviewRequest(BaseModel):
    items: List[PlotImportItem] = Field(..., max_length=200)


class PlotImportRequest(PlotImportPreviewRequest):
    # Plots whose existing outline the admin agreed to replace; any other existing outline is kept
    overwrite_plot_ids: List[int] = []


class PlotNumberedCreate(BaseModel):
    """Create "Plot 1" to "Plot <up_to>", skipping names that already exist"""
    up_to: int = Field(..., ge=1, le=100)


class FarmMapView(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    zoom: int = Field(..., ge=1, le=20)
