export interface User {
  id: number
  username: string
  email: string
  full_name: string
  role: 'admin' | 'worker' | 'user'
  is_active?: boolean
  created_at?: string
}

export interface SystemUser extends User {
  is_active: boolean
  created_at: string
  tasks_total: number
  tasks_completed: number
}

export interface UserStats {
  member_since: string
  harvest_count: number
  harvest_kg_total: number
  harvest_kg_this_month: number
  waste_count: number
  waste_kg_this_month: number
  transport_count: number
  deliveries_completed: number
  deliveries_on_time: number
  tasks_total: number
  tasks_completed: number
}

export interface LoginResponse {
  access_token: string
  token_type: string
  user: User
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  skip: number
  limit: number
}

export type HarvestStatus = 'pending' | 'graded' | 'processed' | 'rejected'

/** Seri Nenas Farm's five grades, best first; set by the farmer mainly on fruit size and weight */
export type GradeLetter = 'AA' | 'A' | 'B' | 'C' | 'D'

/** kg per grade as entered by the farmer; grades left out count as 0 kg */
export type GradeQuantities = Partial<Record<GradeLetter, number>>

/**
 * grade_based: a grading breakdown is recorded (FR08)
 * legacy:      one overall grade, recorded before breakdowns existed
 * ungraded:    not graded yet
 */
export type GradingBasis = 'grade_based' | 'legacy' | 'ungraded'

export interface Harvest {
  id: number
  batch_number: string
  field_name: string
  harvest_date: string
  quantity_kg: number
  /** AA-D, "mixed" for a breakdown with several grades, or "ungraded" */
  quality_grade: string
  /** Sent when creating or re-grading a batch */
  grades?: GradeQuantities
  /** Legacy 0-10 ripeness, kept on older records */
  ripeness_level?: number | null
  /** Optional quality measurements */
  maturity_index?: string | null
  hormone_application_date?: string | null
  brix?: number | null
  harvest_status: HarvestStatus
  spoilage_kg: number
  rejected_kg: number
  marketable_yield_kg: number
  marketable_yield_percent: number
  spoilage_rate_percent: number
  rejection_rate_percent: number
  grading_basis: GradingBasis
  /** Stored grades only: batches graded on A-D before AA existed have no AA key */
  grade_quantities: Partial<Record<GradeLetter, number>> | null
  marketable_grades: GradeLetter[] | null
  graded_marketable_kg: number | null
  /** Grades the marketability policy excludes */
  non_marketable_kg: number | null
  /** Non-marketable kg sorted out at harvest (part of rejected_kg, logged as waste) */
  rejected_at_sorting_kg: number | null
  rejected_after_grading_kg: number | null
  /** Not classified yet; neither marketable nor a loss */
  pending_classification_kg: number | null
  grading_yield_percent: number | null
  grading_policy_version: number | null
  /** Graded fruit by fruit: grade totals come from the fruit records and manual kg entry is closed */
  per_fruit_grading?: boolean
  /** Farm-map plot; null for batches not linked to a plot */
  plot_id?: number | null
  plot_name?: string | null
  notes?: string
  worker_id: number
  created_at: string
  updated_at: string
}

/** Quantity-weighted yield over grade-based batches; legacy and ungraded batches are counted apart */
export interface FarmYield {
  graded_batches: number
  harvested_kg: number
  marketable_kg: number
  graded_marketable_kg: number
  non_marketable_kg: number
  spoilage_kg: number
  rejected_kg: number
  pending_kg: number
  marketable_yield_percent: number | null
  grading_yield_percent: number | null
  grade_kg: Record<GradeLetter, number>
  grade_percent: Record<GradeLetter, number>
  legacy_batches: number
  legacy_kg: number
  ungraded_batches: number
  ungraded_kg: number
}

export interface MarketabilityPolicy {
  version: number
  marketable_grades: GradeLetter[]
  non_marketable_grades: GradeLetter[]
  note?: string | null
  created_at: string
  created_by?: string | null
  is_current: boolean
  explanation: string
}

export interface BatchGrading {
  basis: GradingBasis
  grades: { grade: GradeLetter; quantity_kg: number; percent: number; is_marketable: boolean }[]
  harvested_kg: number
  graded_marketable_kg: number | null
  non_marketable_kg: number | null
  rejected_at_sorting_kg: number | null
  rejected_after_grading_kg: number | null
  pending_classification_kg: number | null
  spoilage_kg: number
  rejected_kg: number
  marketable_kg: number
  marketable_yield_percent: number
  grading_yield_percent: number | null
  marketable_grades: GradeLetter[] | null
  policy_version: number | null
  current_policy_version: number | null
  legacy_grade: string | null
  policy_explanation: string
}

export interface HarvestStats {
  total_harvests: number
  total_quantity_kg: number
  average_quantity_kg: number
  by_grade: Record<string, number>
  this_month: number
  total_spoilage_kg?: number
  total_rejected_kg?: number
  total_marketable_yield_kg?: number
  spoilage_rate_percent?: number
  rejection_rate_percent?: number
  marketable_yield_percent?: number
  grading?: FarmYield
}

export interface QualityTargets {
  id: number
  max_spoilage_rate: number
  max_rejection_rate: number
  updated_at: string
}

export type ArrangementType = 'buyer_pickup' | 'farm_delivery'

/**
 * A buyer pickup (Scheduled → Ready → Collected) or a farm delivery
 * (Scheduled → In Transit → Delivered); "pending" is Scheduled.
 */
export interface Transport {
  id: number
  /** null only for a historical record that could not be classified */
  arrangement_type?: ArrangementType | null
  harvest_id?: number | null
  batch_number?: string | null
  /** Delivery: the driving worker. Pickup: the farm staff handling the collection (optional). */
  driver_id?: number | null
  /** Pickup: the farm's collection point, filled in by the backend */
  destination: string
  status: 'pending' | 'ready' | 'in_transit' | 'collected' | 'delivered' | 'cancelled'
  scheduled_date: string
  actual_delivery?: string | null
  driver_name: string
  vehicle_number: string
  /** Planned quantity */
  cargo_weight_kg?: number | null
  notes?: string | null
  buyer_name?: string | null
  buyer_contact?: string | null
  /** Quantity actually collected (pickups) */
  actual_quantity_kg?: number | null
  /** Collected or delivered quantity once completed */
  fulfilled_kg?: number | null
  completed_at?: string | null
  confirmed_by_id?: number | null
  confirmed_by_name?: string | null
  confirmation_notes?: string | null
  user_id?: number
  created_at: string
  updated_at?: string
}

export interface TransportEfficiency {
  total_transports: number
  /** Farm deliveries only */
  delivered: number
  in_transit: number
  /** Scheduled, both arrangements */
  pending: number
  ready?: number
  collected?: number
  cancelled?: number
  /** Farm deliveries only */
  delivery_rate_percent: number
  on_time_rate_percent?: number
  avg_delivery_days?: number
  by_arrangement?: {
    buyer_pickup: {
      total: number; scheduled: number; ready: number; completed: number; cancelled: number; overdue: number
      planned_kg: number; collected_kg: number; collected_vs_planned_percent: number | null; completion_rate_percent: number
    }
    farm_delivery: {
      total: number; scheduled: number; in_transit: number; completed: number; cancelled: number; overdue: number
      delivered_kg: number; completion_rate_percent: number
    }
  }
  unclassified?: number
}

export type LossCause =
  | 'rodent_attack' | 'other_pest' | 'physical_damage' | 'overripening' | 'disease_decay' | 'handling_damage' | 'other_unknown'
export type HandlingMethod = 'animal_feed' | 'composting' | 'processing' | 'safe_disposal' | 'other'
/**
 * grading: found when the batch was graded (explains rejection already recorded)
 * post_grading: a new loss after grading (recorded once, as batch spoilage)
 * operational: not additional harvested fruit (no stock effect)
 * null: older record that explains losses already on its batch
 */
export type LossStage = 'grading' | 'post_grading' | 'operational'

export interface Waste {
  id: number
  harvest_id?: number | null
  batch_number?: string | null
  waste_type: 'rotten' | 'damaged' | 'overripe' | 'unused_parts' | 'other'
  quantity_kg: number
  classification: 'compostable' | 'recyclable' | 'non-recyclable'
  /** Free text on older records */
  disposal_method?: string | null
  notes?: string | null
  loss_cause?: LossCause | null
  /** What was actually done with it */
  handling_method?: HandlingMethod | null
  loss_stage?: LossStage | null
  recorded_by?: number
  waste_date?: string
  created_at: string
}

/** Estimated Net Benefit = revenue + savings - handling cost, from the farm's configured rates */
export interface WasteValuation {
  method: HandlingMethod | null
  estimated: boolean
  revenue: number | null
  savings: number | null
  handling_cost: number | null
  net_benefit: number | null
}

export interface WasteStats {
  total_records: number
  total_waste_kg: number
  by_type: Record<string, number>
  by_classification: Record<string, number>
  by_cause?: Record<string, number>
  by_handling_method?: Record<string, number>
  by_stage?: Record<string, number>
  top_cause?: { cause: LossCause; label: string; kg: number } | null
  rejected_produce_kg?: number
  waste_percentage?: number
  recovery_estimate?: {
    records: number; kg: number; revenue: number; savings: number; handling_cost: number; net_benefit: number
    not_estimated_records: number
  }
}

/** Instant rule-based suggestion for the waste form (no AI) */
export interface HandlingSuggestion {
  route: RecoveryRoute
  route_label: string
  method: HandlingMethod | null
  method_label: string | null
  action: string
  explanation: string
  alternatives: string[]
  warning: string
  /** Methods the safety rules do not allow for this waste, with the reason */
  restricted: Partial<Record<HandlingMethod, string>>
  source: 'rules'
}

/** Farm-configured planning rates in RM per kg; null = not configured */
export interface WasteRate {
  revenue_per_kg: number | null
  saving_per_kg: number | null
  cost_per_kg: number | null
}

/** A post-harvest task: the admin assigns it, the worker reports progress */
export interface Schedule {
  id: number
  worker_id: number
  worker_name?: string
  /** false when the assigned account has been deactivated */
  worker_active?: boolean
  task_type:
    | 'harvest' | 'inspection' | 'sorting_grading' | 'packaging' | 'pickup_preparation' | 'transport_preparation'
    | 'waste_handling' | 'other'
    // legacy, still shown on older tasks
    | 'transport' | 'maintenance'
  /** null on tasks created before titles existed */
  title?: string | null
  assigned_date: string
  scheduled_time?: string | null
  /** Optional "complete by" time on the scheduled date */
  due_time?: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  details?: string | null
  priority?: 'low' | 'medium' | 'high'
  harvest_id?: number | null
  transport_id?: number | null
  batch_number?: string | null
  transport_label?: string | null
  transport_arrangement_type?: ArrangementType | null
  created_by_id?: number | null
  created_by_name?: string | null
  /** Server timestamps; null when the step was skipped or the task predates tracking */
  started_at?: string | null
  completed_at?: string | null
  completed_by_id?: number | null
  completed_by_name?: string | null
  completion_notes?: string | null
  /** Computed by the server in Asia/Kuala_Lumpur */
  is_overdue?: boolean
  created_at: string
  updated_at?: string
}

export interface TaskProgressRow {
  assigned: number
  pending: number
  in_progress: number
  completed: number
  overdue: number
  completion_rate_percent: number | null
}

export interface TaskProgress {
  period: '7d' | '30d' | 'month'
  start_date: string
  end_date: string
  timezone: string
  definition: string
  totals: TaskProgressRow
  workers: (TaskProgressRow & { worker_id: number; name: string; active: boolean })[]
}

export interface AIHarvestPrediction {
  recommendation: string
  quality_prediction: string
  transport_priority: string
  confidence_score: number
  explanation?: string
  source?: 'gemini' | 'rules'
  model_version?: string
  reasoning: {
    ripeness_level: number
    days_since_harvest: number
    field_condition: number
    total_score: number
  }
}

export interface AIWastePrediction {
  waste_type: string
  disposal_method: string
  confidence_score: number
  explanation?: string
  source?: 'gemini' | 'rules'
  model_version?: string
  quality_grade: string
  damage_level: number
  age_days: number
}

export interface AIMetrics {
  total_predictions: number
  average_confidence: number
  by_prediction_type: Record<string, number>
  by_model_version: Record<string, number>
}

export interface AILog {
  id: number
  harvest_id?: number
  prediction_type: string
  input_data: Record<string, unknown>
  prediction_result: string
  confidence_score: number | null
  model_version: string
  created_at: string
}

export interface AIStatus {
  provider: 'gemini' | 'rules'
  model: string
  gemini_configured: boolean
}

export interface AIRecommendation {
  id: number
  type: 'harvest' | 'waste' | 'transport' | 'schedule' | 'sulur'
  priority: 'high' | 'medium' | 'low'
  title: string
  description: string
  confidence: number
  impact: string
  action: string
}

export interface AIRecommendations {
  items: AIRecommendation[]
  source: 'gemini' | 'rules'
  model_version: string
  generated_at: string
  /** Which module(s) this set analysed; older cached sets have none (post-harvest) */
  scope?: AnalysisScope
  /** The data the agent was given for this set */
  snapshot?: FarmSnapshot | SulurOnlySnapshot | null
}

/** Shared intelligence scope: both modules, or one of them */
export type AnalysisScope = 'all' | 'post_harvest' | 'sulur'

/** Sulur Inventory data sent to the agent (backend SulurInsightsService.build_snapshot). Quantities are pieces. */
export interface SulurSnapshot {
  unit: string
  period_days: number
  date: string
  storage_days_limit: number
  batches: number
  certified_batches: number
  totals: { available: number; reserved: number; planted: number; sold: number; damaged: number }
  by_variety: {
    variety: string; batches: number; available: number; reserved: number; planted: number
    sold: number; damaged: number; min_stock_threshold: number; below_threshold: boolean
  }[]
  aging_batches: { batch_code: string; variety: string; days_stored: number; treatment_status: string; available: number }[]
  uncertified_batches: { batch_code: string; variety: string; available: number }[]
  uncertified_count: number
  movements_in_period: Record<string, number>
}

export interface SulurOnlySnapshot {
  scope: 'sulur'
  period_days: number
  date: string
  sulur: SulurSnapshot
}

/** GET /analytics/sulur. Quantities are sulur pieces, never kg. */
export interface SulurPeriodKpis { stock_in: number; planted: number; sold: number; damaged: number; movements: number }
/** One Sulur stock movement (backend SulurMovementResponse) */
export interface SulurMovement {
  id: number
  batch_id: number
  batch_code: string | null
  user_id: number
  recorded_by_name: string | null
  movement_type: string
  quantity: number
  destination_or_plot: string | null
  movement_date: string
  remarks: string | null
  created_at: string
}

export interface SulurAnalytics {
  generated_at: string
  unit: string
  has_data: boolean
  batches: number
  certified_batches: number
  totals: SulurSnapshot['totals']
  by_variety: SulurSnapshot['by_variety']
  by_grade: { name: string; batches: number; available: number }[]
  by_treatment: { name: string; batches: number; available: number }[]
  movement_trend: { month: string; stock_in: number; plant: number; sell: number; damage: number }[]
  kpis: { current: SulurPeriodKpis; previous: SulurPeriodKpis; period_days: number }
  alerts: { below_threshold: number; aging_batches: number; uncertified_batches: number }
}

/** Aggregated farm data sent to the agent (backend AIService.build_farm_snapshot) */
export interface FarmSnapshot {
  period_days: number
  date: string
  targets: { max_spoilage_rate_percent: number; max_rejection_rate_percent: number }
  harvest: {
    batches: number
    total_kg: number
    spoilage_rate_percent: number
    rejection_rate_percent: number
    grade_counts: Record<string, number>
    ungraded_pending_batches: number
    by_field: { field: string; batches: number; kg: number; loss_rate_percent: number; avg_ripeness: number | null }[]
  }
  waste: { records: number; total_kg: number; waste_rate_percent: number; by_type_kg: Record<string, number> }
  transport: {
    total: number; pending: number; in_transit: number; delivered: number; delivered_late: number
    overdue_not_delivered: { destination: string; scheduled_date: string; status: string }[]
  }
  tasks: { open: number; overdue: number; high_priority_open: number; completed: number }
  scope?: AnalysisScope
  /** Present when the scope is "all" */
  sulur?: SulurSnapshot
}

export interface PeriodKpis {
  marketable_yield_percent: number | null
  marketable_kg: number
  graded_batches: number
  harvest_volume_kg: number
  harvest_batches: number
  avg_batch_kg: number
  grade_a_percent: number
  waste_kg: number
  waste_rate_percent: number
  on_time_rate_percent: number
  avg_delivery_delay_days: number
}

export interface AnalyticsOverview {
  generated_at: string
  kpis: { current: PeriodKpis; previous: PeriodKpis; period_days: number }
  harvest_trend: { month: string; kg: number; batches: number }[]
  grade_distribution: { grade: string; count: number; percent: number }[]
  grading: FarmYield
  yield_trend: { month: string; graded_batches: number; harvested_kg: number; marketable_kg: number; marketable_yield_percent: number | null }[]
  waste_by_type: { type: string; kg: number }[]
  /** delivered/delayed: farm deliveries; collected/collection_overdue: buyer pickups */
  transport_trend: { month: string; delivered: number; delayed: number; collected?: number; collection_overdue?: number }[]
  worker_performance: { worker_id: number; name: string; tasks: number; completed: number }[]
  recent_harvests: { id: number; batch_number: string; field: string; date: string; kg: number; grade: string; worker: string }[]
  alerts: { level: 'warning' | 'info' | 'success'; msg: string; link: string | null }[]
  workers: { active: number; on_field_today: number }
  ai: { total_predictions: number; predictions_this_month: number; average_confidence: number }
}

export interface AppSettings {
  farm_name: string
  /** Collection point for buyer pickups */
  farm_location?: string
  timezone: string
  language: string
  notifications: Record<string, boolean>
  security: Record<string, boolean>
}

// ── Batch lifecycle & traceability ───────────────────────────────────────────

export type LifecycleStatus =
  | 'awaiting_inspection'
  | 'ready_for_dispatch'
  | 'partially_allocated'
  | 'fully_allocated'
  | 'in_transit'
  | 'partially_delivered'
  | 'delivered'
  | 'closed'

export interface BatchLifecycle {
  code: LifecycleStatus
  label: string
  reason: string
}

/** All quantities in kg, calculated by the backend */
export interface BatchQuantities {
  unit: 'kg'
  grading_basis: GradingBasis
  marketable_yield_percent: number
  harvested_kg: number
  spoilage_kg: number
  rejected_kg: number
  /** Grades the marketability policy excludes (none by default) */
  non_marketable_kg: number
  rejected_at_sorting_kg: number
  /** Harvested kg not classified yet (grade-based batches) */
  pending_classification_kg: number
  marketable_kg: number
  pending_kg: number
  in_transit_kg: number
  reserved_kg: number
  /** Farm deliveries completed */
  delivered_kg: number
  /** Buyer pickups confirmed (actual quantity) */
  collected_kg: number
  /** delivered + collected */
  fulfilled_kg: number
  dispatched_kg: number
  available_kg: number
  withheld_kg: number
  over_allocated_kg: number
  unquantified_transports: number
  waste_recorded_kg: number
  waste_at_grading_kg?: number
  waste_post_grading_kg?: number
  waste_operational_kg?: number
  recorded_losses_kg: number
  unclassified_losses_kg: number
  waste_exceeds_losses_kg: number
  waste_policy: string
}

export interface BatchEvent {
  id: number
  batch_id: number
  event_type: string
  actor_user_id?: number | null
  actor_name: string
  related_module: 'harvest' | 'transport' | 'waste'
  related_record_id?: number | null
  description: string
  metadata: Record<string, unknown>
  created_at: string
}

export interface BatchEventList extends PaginatedResponse<BatchEvent> {
  event_types: string[]
  history_complete: boolean
  history_note?: string | null
}

export interface BatchDetails {
  batch: Harvest
  created_by?: string | null
  lifecycle: BatchLifecycle
  quantities: BatchQuantities
  grading: BatchGrading
  transports: { items: Transport[]; hidden_count: number }
  waste: { items: Waste[]; hidden_count: number }
  history_complete: boolean
  history_note?: string | null
}

export interface BatchSummary {
  harvest_id: number
  lifecycle_status: LifecycleStatus
  lifecycle_label: string
  marketable_kg: number
  reserved_kg: number
  delivered_kg: number
  collected_kg?: number
  available_kg: number
}

// ── Waste analysis (PineTrack Agent) ─────────────────────────────────────────

export type RecoveryRoute = 'processing' | 'low_grade' | 'feed' | 'compost' | 'dispose' | 'review'

/** The farm's configured rate for a handling method */
export interface RecoveryRate extends WasteRate {
  method: HandlingMethod
  label: string
}

export interface WasteAnalysis {
  waste_id: number
  route: RecoveryRoute
  route_label: string
  /** The handling method the route corresponds to; null for manual review */
  method: HandlingMethod | null
  method_label: string | null
  action: string
  explanation: string
  alternatives: string[]
  warning: string
  suitable_for_reuse: boolean
  confidence: number
  /** The suggestion was replaced because the safety rules forbid it for this waste */
  safety_override: boolean
  restricted: Partial<Record<HandlingMethod, string>>
  /** If handled as recommended, from configured rates (never from the model) */
  valuation: WasteValuation
  source: 'gemini' | 'rules'
  model_version: string
  analysed_at: string
  /** The record changed after this analysis ran */
  stale: boolean
}

export interface WasteAnalysisList {
  items: WasteAnalysis[]
  rates: RecoveryRate[]
  agent_available: boolean
}

// ── Harvest & Profit Planner (FR12) ──────────────────────────────────────────

export type PlannerMode = 'target_profit' | 'forecast'

export type PlannerGrade = 'AA' | 'A' | 'B' | 'C' | 'D'
export type LabourBasis = 'per_marketable_kg' | 'per_hectare' | 'per_worker_day' | 'per_cycle'
export type FertiliserBasis = 'per_hectare' | 'per_cycle'

export interface GradePricing {
  prices: Partial<Record<PlannerGrade, number>>
  /** historical: the recorded grade mix, resolved on the server; manual: mix_percent */
  mix_source: 'historical' | 'manual'
  mix_percent?: Partial<Record<PlannerGrade, number>>
}

/**
 * Money in RM, quantities in kg, land in ha. Variable cost is per marketable kg,
 * excluding labour entered separately. Each expense is entered once, in one unit.
 */
export interface PlannerInput {
  mode: PlannerMode
  selling_price_per_kg?: number
  variable_cost_per_kg: number
  marketable_yield_percent: number
  productivity_kg_per_ha: number
  target_profit?: number
  planned_harvest_kg?: number
  land_area_ha?: number
  labour_cost?: number
  labour_basis?: LabourBasis
  labour_worker_days?: number
  fertiliser_cost?: number
  fertiliser_basis?: FertiliserBasis
  land_rental_per_ha?: number
  /** Other fixed operational costs per planning cycle */
  fixed_cost?: number
  grade_pricing?: GradePricing
}

export type PlannerCostKey = 'variable' | 'labour' | 'fertiliser' | 'land_rental' | 'other_fixed'

export interface PlannerCostLine {
  key: PlannerCostKey
  basis: string
  entered: boolean
  rate: number | null
  worker_days: number | null
  amount: number
}

export interface PlannerResult {
  mode: PlannerMode
  calculation_version: string
  harvest_kg: number
  required_harvest_exact_kg: number | null
  marketable_kg: number
  land_ha: number
  revenue: number
  variable_cost: number
  labour_cost: number
  fertiliser_cost: number
  land_rental_cost: number
  fixed_cost: number
  per_kg_cost: number
  area_cost: number
  fixed_costs_total: number
  total_cost: number
  profit: number
  profit_margin_percent: number | null
  contribution_per_kg: number
  contribution_per_harvested_kg: number | null
  break_even_harvest_kg: number | null
  break_even_marketable_kg: number | null
  break_even_land_ha: number | null
  harvest_source: 'required' | 'planned_harvest' | 'land_area'
  price_basis: 'average' | 'grade'
  effective_price_per_kg: number | null
  grade_mix_source: 'historical' | 'manual' | null
  grade_mix_history: { period_start: string; period_end: string; included_batches: number } | null
  grade_revenue: { grade: PlannerGrade; share_percent: number; marketable_kg: number; price_per_kg: number; revenue: number }[] | null
  cost_breakdown: PlannerCostLine[]
  assumptions: Record<string, number | string | null>
  notes: string[]
  disclaimer: string
  steps: { label: string; formula: string; working: string }[]
}

export interface PlannerScenarioResult {
  label: string
  result: PlannerResult | null
  error: string | null
}

export interface WhatIfResult {
  scenarios: { label: string; inputs: Record<string, number | null>; result: PlannerResult | null; error: string | null }[]
  rules: { field: string; label: string; unit: string; conservative: string; optimistic: string }[]
  note: string
}

export interface HistoricalYield {
  available: boolean
  marketable_yield_percent: number | null
  period_start: string
  period_end: string
  months: number
  included_batches: number
  harvested_kg: number
  marketable_kg: number
  excluded_legacy_batches: number
  excluded_ungraded_batches: number
  min_batches: number
  rules: string
  message: string | null
  grade_mix_available: boolean
  grade_mix_percent: Record<PlannerGrade, number> | null
  grade_kg: Record<PlannerGrade, number>
  pending_kg: number
  grade_mix_rules: string
}

// ── Per-fruit (semi-automatic) grading ──────────────────────────────────────
export type FinalGrade = GradeLetter | 'rejected'
export type FruitDefect = 'rodent_bite' | 'insect_bite' | 'rot' | 'mould' | 'soft_bruise' | 'cracks'

/** null = not set; min_weight_kg 0 = any weight. Look and shape are level indexes (0 best). */
export interface FruitGradeRule {
  min_weight_kg: number | null
  max_sunburn_percent: number | null
  max_look: number | null
  max_shape: number | null
}

export interface FruitGradingRules {
  grades: Record<GradeLetter, FruitGradeRule>
  confirmed: boolean
  /** "Proposed values - not yet confirmed by the farm" until confirmed */
  note: string | null
  complete: boolean
  missing: string[]
  updated_at: string | null
  updated_by: string | null
}

export interface FruitMeasurements {
  weight_kg: number
  sunburn_percent: number
  look_level: number
  shape_level: number
  defects: FruitDefect[]
}

export type FruitFailure = { check: 'weight' | 'sunburn' | 'look' | 'shape'; limit: number }

export interface FruitSuggestion {
  grade: FinalGrade | null
  /** English sentence; the screen builds its translated text from `why` */
  reason: string
  why:
    | { kind: 'rules_incomplete' | 'no_fit' }
    | { kind: 'defects'; defects: FruitDefect[] }
    | { kind: 'sunburn'; limit: number }
    | { kind: 'passes'; grade: GradeLetter }
    | { kind: 'lowered'; grade: GradeLetter; failures: FruitFailure[] }
}

export interface FruitRecord extends FruitMeasurements {
  id: number
  fruit_no: number
  suggested_grade: FinalGrade | null
  final_grade: FinalGrade
  changed: boolean
  created_at: string
}

export interface FruitGradingState {
  batch_id: number
  batch_number: string
  field_name: string
  harvest_date: string
  worker_name: string | null
  status: 'not_started' | 'open' | 'finished'
  start_blocker: string | null
  /** No typed total: the harvested weight is the sum of the batch's fruit */
  weight_from_fruit: boolean
  harvested_kg: number
  graded_kg: number
  remaining_kg: number
  next_fruit_no: number
  totals: { grade: FinalGrade; count: number; kg: number }[]
  fruit: FruitRecord[]
  finished_at: string | null
}

// ── Admin high-priority alert pop-up (rule-based, post-harvest only) ──────
export type AdminAlertKey = 'spoilage' | 'rejection' | 'overdue_deliveries' | 'overdue_pickups'
export type AdminAlert =
  | { key: 'spoilage' | 'rejection'; priority: 'high'; figures: { rate: number; target: number } }
  | { key: 'overdue_deliveries' | 'overdue_pickups'; priority: 'high'; figures: { count: number; ids: number[] } }
export interface AdminAlerts { alerts: AdminAlert[]; total: number }

/** One overdue transport behind an alert, with the batch it takes stock from */
export interface AlertTransport {
  id: number
  batch_id: number | null
  batch_number: string | null
  arrangement_type: ArrangementType | null
  /** Buyer collecting (pickup) or destination (delivery) */
  party: string | null
  scheduled_date: string | null
  status: string
}
/** An alert placed on the farm map: transport alerts count only that plot's transports */
export type PlacedAlert = AdminAlert & { batch_ids: number[]; transport_ids: number[]; transports: AlertTransport[] }
export interface PlotAlerts {
  plots: { plot_id: number; plot_name: string; alerts: PlacedAlert[] }[]
  /** Not tied to one plot: farm rates, and transports with no batch or no plot */
  farm_wide: PlacedAlert[]
}

// ── Farm map plots ───────────────────────────────────────────────────────────

/** GeoJSON Polygon: one outer ring of [longitude, latitude] positions, first = last */
export interface PlotPolygon {
  type: 'Polygon'
  coordinates: number[][][]
}

export interface Plot {
  id: number
  name: string
  /** null until an admin draws or imports the outline */
  boundary: PlotPolygon | null
  /** Last change to the outline itself (not to the name or note) */
  boundary_updated_at: string | null
  area_m2: number | null
  centre_lat: number | null
  centre_lng: number | null
  note: string | null
  is_active: boolean
  /** Every batch linked to the plot (all workers) */
  batch_count: number
  harvested_kg: number
  created_at: string
  updated_at: string
}

export interface PlotSummary {
  plot: Plot
  batch_count: number
  harvested_kg: number
  spoilage_kg: number
  rejected_kg: number
  /** A worker sees only their own batches here; the totals cover every batch */
  recent_batches: { id: number; batch_number: string; harvest_date: string; quantity_kg: number; harvest_status: HarvestStatus }[]
}

export interface FarmMapView {
  lat: number | null
  lng: number | null
  zoom: number | null
  /** false until an admin sets the farm location */
  is_set: boolean
}

export type PlotImportStatus = 'new' | 'overwrite' | 'unchanged' | 'no_match' | 'duplicate' | 'invalid'

export interface PlotImportRow {
  /** The name as written in the file */
  name: string
  plot_id: number | null
  plot_name: string | null
  status: PlotImportStatus
  error: string | null
  geometry: PlotPolygon | null
  area_m2: number | null
}

export interface PlotImportResult {
  saved: string[]
  skipped: { name: string; reason: string }[]
}

// ── Experimental crop health (Sentinel-2 greenness, not ripeness) ──────────

export type CropHealthResult =
  | 'ok' | 'cloud_only' | 'no_new_data' | 'recently_checked'
  | 'too_small' | 'no_outline' | 'not_configured' | 'failed' | 'budget'

export interface PlotHealth {
  plot_id: number
  last_clear: { date: string; ndvi: number; clear_pixels: number; total_pixels: number } | null
  trend: { date: string; ndvi: number }[]
  latest_pass: string | null
  /** Every pass after the last clear one was cloudy */
  cloudy_since_last_clear: boolean
  checked_at: string | null
  result: CropHealthResult | null
  message: string | null
}

export interface CropHealthOverview {
  configured: boolean
  attribution: string
  plots: PlotHealth[]
  /** Admins only: this app's Copernicus use this month */
  usage?: { month: string; processing_units: number; requests: number; processing_unit_limit: number; request_limit: number }
}

export interface CropAdviceItem {
  id: number
  priority: 'high' | 'medium' | 'low'
  title: string
  description: string
  confidence: number
  impact: string
  action: string
}

/** AI advice from a plot's stored greenness readings (never ripeness) */
export interface CropAdvice {
  plot_id: number
  items: CropAdviceItem[]
  source: 'gemini' | 'rules'
  model_version: string | null
  generated_at: string
  based_on: { latest_clear: { date: string; ndvi: number }; clear_readings: number } | null
  /** Returned without asking the AI again (same readings) */
  reused: boolean
  /** Readings or batches changed since this advice was made */
  outdated: boolean
}

export interface CropHealthRefresh {
  plot_id: number
  result: CropHealthResult
  message: string
  new_readings: number
  processing_units: number
  plot: PlotHealth
}

// ── PineTrack Agent plot analysis (POST /ai/analysis/ask) ──

export interface PlotAnalysisRow {
  label: string
  /** null when the plot or month has nothing to show */
  value: number | null
  sub: string
  batches: number
  empty?: 'no_data' | 'not_graded'
}

/** GET /ai/analysis/scope: the data the agent answers from (batches linked to a plot) */
export interface AgentDataScope {
  batches: number
  plots: number
  first_plot: string | null
  last_plot: string | null
  /** ISO date of the latest harvest */
  latest_date: string | null
}

export type PlotAnalysisUnit = '' | 'kg' | '%' | 'batches'

/** A server-computed figure (total, gap, trend change). Gemini may quote these, never invent them. */
export interface PlotAnalysisFact {
  label: string
  value: number
  unit: PlotAnalysisUnit
}

export interface PlotAnalysisTrend {
  direction: 'rising' | 'falling' | 'flat' | 'not_enough'
  first: number | null
  last: number | null
  first_label: string | null
  last_label: string | null
  change_pct: number | null
}

/** Compare, scorecard and advice answers: one row per plot, one column per measure */
export interface PlotAnalysisTable {
  columns: { key: string; label: string; unit: PlotAnalysisUnit | 'text' }[]
  rows: { label: string; batches: number; cells: Record<string, number | string | null> }[]
}

export interface PlotAnalysisAnswer {
  status: 'ok' | 'unsupported' | 'no_data'
  mode?: 'measure' | 'compare' | 'scorecard' | 'advice'
  measure?: string | null
  grade?: string | null
  title: string
  unit: PlotAnalysisUnit
  group_by: 'plot' | 'month' | 'reason'
  rows: PlotAnalysisRow[]
  text: string
  recommendation: string
  source: { batches: number; from: string | null; to: string | null }
  notes: string[]
  /** unsupported only: what the agent can answer */
  supported?: string[]
  /** unsupported only: up to 3 questions from the server's list that it can answer */
  suggestions?: string[]
  single_grade_view?: boolean
  facts?: PlotAnalysisFact[]
  trend?: PlotAnalysisTrend | null
  table?: PlotAnalysisTable | null
  /** compare only: caption of the waste-rate chart drawn from `rows` */
  chart_title?: string
  /** advice only: set by the server when the records do not show the cause */
  cause_note?: string
  /** advice only: a general tip, shown labelled as not from the farm's data */
  general_suggestion?: string
  engine?: 'gemini' | 'rules'
}
