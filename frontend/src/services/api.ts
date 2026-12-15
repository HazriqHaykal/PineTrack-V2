import axios, { AxiosInstance } from 'axios'
import { authService } from './auth'
import {
  LoginResponse,
  Harvest,
  HarvestStats,
  QualityTargets,
  Transport,
  TransportEfficiency,
  Waste,
  WasteStats,
  WasteAnalysis,
  WasteAnalysisList,
  HandlingSuggestion,
  HandlingMethod,
  WasteRate,
  Schedule,
  TaskProgress,
  AIHarvestPrediction,
  AIWastePrediction,
  AIMetrics,
  AILog,
  PaginatedResponse,
  User,
  SystemUser,
  UserStats,
  AIStatus,
  PlotAnalysisAnswer,
  AgentDataScope,
  AIRecommendations,
  AdminAlertKey,
  AdminAlerts,
  PlotAlerts,
  AnalysisScope,
  SulurAnalytics,
  SulurMovement,
  AnalyticsOverview,
  AppSettings,
  BatchDetails,
  BatchEventList,
  BatchSummary,
  GradeQuantities,
  GradeLetter,
  FinalGrade,
  FruitGradeRule,
  FruitGradingRules,
  FruitGradingState,
  FruitMeasurements,
  FruitSuggestion,
  MarketabilityPolicy,
  HistoricalYield,
  PlannerInput,
  PlannerResult,
  PlannerScenarioResult,
  WhatIfResult,
  FarmMapView,
  Plot,
  PlotImportResult,
  CropHealthOverview,
  CropHealthRefresh,
  CropAdvice,
  PlotImportRow,
  PlotPolygon,
  PlotSummary,
} from '../types'

/** What a client sends to create a batch; everything else is set by the backend */
export interface HarvestCreateInput {
  field_name: string
  harvest_date: string
  quantity_kg: number
  /** Grading breakdown in kg; leave out for a batch not graded yet */
  grades?: GradeQuantities
  /** Damaged / rejected kg sorted out at harvest; part of quantity_kg */
  non_marketable_kg?: number
  non_marketable_reason?: string
  /** Create the Waste Management record for the rejected kg (default true) */
  log_rejected_as_waste?: boolean
  ripeness_level?: number
  maturity_index?: string | null
  hormone_application_date?: string | null
  brix?: number | null
  notes?: string
  /** Optional farm-map plot; with it, a blank field_name takes the plot's name */
  plot_id?: number | null
}

export interface HarvestUpdateInput {
  grades?: GradeQuantities
  /** Sent with grades: grades + this + pending = harvested */
  non_marketable_kg?: number
  non_marketable_reason?: string
  log_rejected_as_waste?: boolean
  ripeness_level?: number
  /** null clears a measurement; leaving it out keeps it */
  maturity_index?: string | null
  hormone_application_date?: string | null
  brix?: number | null
  harvest_status?: Harvest['harvest_status']
  spoilage_kg?: number
  /** Total rejection: non-marketable at sorting plus anything rejected after grading */
  rejected_kg?: number
  notes?: string
  /** null unlinks the plot; leaving it out keeps it */
  plot_id?: number | null
}

// The backend serves every route under /api. Accept VITE_API_URL with or without
// the /api suffix and trailing slash, so "https://host", "https://host/" and
// "https://host/api" all resolve to "https://host/api".
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:8000')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '')
const API_BASE_URL = `${API_ORIGIN}/api`

class APIClient {
  private client: AxiosInstance

  constructor() {
    this.client = axios.create({ baseURL: API_BASE_URL })

    this.client.interceptors.request.use((config) => {
      const token = authService.getToken()
      if (token) config.headers.Authorization = `Bearer ${token}`
      return config
    })

    this.client.interceptors.response.use(
      (response) => response,
      (error) => {
        // A rejected token means the session is over; a failed login attempt is not that
        const isLoginAttempt = error.config?.url?.includes('/auth/login')
        if (error.response?.status === 401 && !isLoginAttempt) {
          authService.logout()
          window.location.href = '/login'
        }
        return Promise.reject(error)
      }
    )
  }

  // ── Auth ──────────────────────────────────────────────────────────────
  async login(username: string, password: string): Promise<LoginResponse> {
    const res = await this.client.post('/auth/login', { username, password })
    return res.data
  }

  async register(
    username: string,
    email: string,
    password: string,
    full_name: string
  ): Promise<LoginResponse> {
    const res = await this.client.post('/auth/register', { username, email, password, full_name })
    return res.data
  }

  // ── Harvest ───────────────────────────────────────────────────────────
  async listHarvests(skip = 0, limit = 100): Promise<PaginatedResponse<Harvest>> {
    const res = await this.client.get('/harvest', { params: { skip, limit } })
    return res.data
  }

  async createHarvest(data: HarvestCreateInput): Promise<Harvest> {
    const res = await this.client.post('/harvest', data)
    return res.data
  }

  async getHarvest(id: number): Promise<Harvest> {
    const res = await this.client.get(`/harvest/${id}`)
    return res.data
  }

  async updateHarvest(id: number, data: HarvestUpdateInput): Promise<Harvest> {
    const res = await this.client.patch(`/harvest/${id}`, data)
    return res.data
  }

  async deleteHarvest(id: number): Promise<void> {
    await this.client.delete(`/harvest/${id}`)
  }

  async getHarvestStats(): Promise<HarvestStats> {
    const res = await this.client.get('/harvest/statistics/summary')
    return res.data
  }

  // ── Marketability policy ──────────────────────────────────────────────
  async getMarketabilityPolicy(): Promise<MarketabilityPolicy> {
    const res = await this.client.get('/harvest/policy/marketability')
    return res.data
  }

  async listMarketabilityPolicies(): Promise<MarketabilityPolicy[]> {
    const res = await this.client.get('/harvest/policy/marketability/history')
    return res.data
  }

  async updateMarketabilityPolicy(data: { marketable_grades: string[]; note?: string }): Promise<MarketabilityPolicy> {
    const res = await this.client.put('/harvest/policy/marketability', data)
    return res.data
  }

  // ── Harvest & Profit Planner (admin) ──────────────────────────────────
  async calculatePlan(data: PlannerInput, signal?: AbortSignal): Promise<PlannerResult> {
    const res = await this.client.post('/planner/calculate', data, { signal })
    return res.data
  }

  async comparePlans(scenarios: { label: string; inputs: PlannerInput }[]): Promise<PlannerScenarioResult[]> {
    const res = await this.client.post('/planner/compare', { scenarios })
    return res.data.items
  }

  async getWhatIf(data: PlannerInput, signal?: AbortSignal): Promise<WhatIfResult> {
    const res = await this.client.post('/planner/what-if', data, { signal })
    return res.data
  }

  async getHistoricalYield(months = 12): Promise<HistoricalYield> {
    const res = await this.client.get('/planner/historical-yield', { params: { months } })
    return res.data
  }

  // ── Batch lifecycle & traceability ────────────────────────────────────
  async getBatchDetails(id: number): Promise<BatchDetails> {
    const res = await this.client.get(`/harvest/${id}/details`)
    return res.data
  }

  async getBatchEvents(id: number, eventType?: string): Promise<BatchEventList> {
    const res = await this.client.get(`/harvest/${id}/events`, { params: { event_type: eventType || undefined } })
    return res.data
  }

  async getBatchOverview(): Promise<BatchSummary[]> {
    const res = await this.client.get('/harvest/lifecycle/overview')
    return res.data.items
  }

  async getQualityTargets(): Promise<QualityTargets> {
    const res = await this.client.get('/harvest/targets/quality')
    return res.data
  }

  async updateQualityTargets(data: { max_spoilage_rate: number; max_rejection_rate: number }): Promise<QualityTargets> {
    const res = await this.client.put('/harvest/targets/quality', data)
    return res.data
  }

  // ── Transport ─────────────────────────────────────────────────────────
  async listTransports(skip = 0, limit = 100): Promise<PaginatedResponse<Transport>> {
    const res = await this.client.get('/transport', { params: { skip, limit } })
    return res.data
  }

  async getTransport(id: number): Promise<Transport> {
    const res = await this.client.get(`/transport/${id}`)
    return res.data
  }

  async createTransport(data: Partial<Transport>): Promise<Transport> {
    const res = await this.client.post('/transport', data)
    return res.data
  }

  async updateTransport(id: number, data: Partial<Transport>): Promise<Transport> {
    const res = await this.client.put(`/transport/${id}`, data)
    return res.data
  }

  async deleteTransport(id: number): Promise<void> {
    await this.client.delete(`/transport/${id}`)
  }

  async getTransportEfficiency(): Promise<TransportEfficiency> {
    const res = await this.client.get('/transport/efficiency')
    return res.data
  }

  // ── Waste ─────────────────────────────────────────────────────────────
  async listWaste(skip = 0, limit = 100): Promise<PaginatedResponse<Waste>> {
    const res = await this.client.get('/waste', { params: { skip, limit } })
    return res.data
  }

  async createWaste(data: Partial<Waste>): Promise<Waste> {
    const res = await this.client.post('/waste', data)
    return res.data
  }

  async updateWaste(id: number, data: Partial<Waste>): Promise<Waste> {
    const res = await this.client.put(`/waste/${id}`, data)
    return res.data
  }

  async deleteWaste(id: number): Promise<void> {
    await this.client.delete(`/waste/${id}`)
  }

  /** Rule-based handling suggestion and safety restrictions for the waste form (no AI call) */
  async getHandlingSuggestion(params: { waste_type: string; loss_cause?: string; classification?: string; notes?: string }): Promise<HandlingSuggestion> {
    const res = await this.client.get('/waste/handling-suggestion', { params })
    return res.data
  }

  async getWasteRates(): Promise<{ rates: Record<HandlingMethod, WasteRate>; labels: Record<HandlingMethod, string> }> {
    const res = await this.client.get('/waste/rates')
    return res.data
  }

  async updateWasteRates(rates: Partial<Record<HandlingMethod, WasteRate>>): Promise<{ rates: Record<HandlingMethod, WasteRate> }> {
    const res = await this.client.put('/waste/rates', { rates })
    return res.data
  }

  async getWasteAnalyses(): Promise<WasteAnalysisList> {
    const res = await this.client.get('/ai/waste-analysis')
    return res.data
  }

  /** PineTrack Agent analysis for up to 25 records per call */
  async analyseWaste(wasteIds: number[]): Promise<WasteAnalysis[]> {
    const res = await this.client.post('/ai/waste-analysis', { waste_ids: wasteIds })
    return res.data.items
  }

  async getWasteStats(): Promise<WasteStats> {
    const res = await this.client.get('/waste/stats')
    return res.data
  }

  // ── Schedule ──────────────────────────────────────────────────────────
  async listSchedules(skip = 0, limit = 100): Promise<PaginatedResponse<Schedule>> {
    const res = await this.client.get('/schedule', { params: { skip, limit } })
    return res.data
  }

  async createSchedule(data: Partial<Schedule>): Promise<Schedule> {
    const res = await this.client.post('/schedule', data)
    return res.data
  }

  async updateSchedule(id: number, data: Partial<Schedule>): Promise<Schedule> {
    const res = await this.client.put(`/schedule/${id}`, data)
    return res.data
  }

  async deleteSchedule(id: number): Promise<void> {
    await this.client.delete(`/schedule/${id}`)
  }

  async getMySchedule(): Promise<{ schedules: Schedule[]; count: number }> {
    const res = await this.client.get('/schedule/worker/my-schedule')
    return res.data
  }

  async updateScheduleStatus(id: number, status: Schedule['status']): Promise<Schedule> {
    const res = await this.client.patch(`/schedule/${id}/status`, null, { params: { new_status: status } })
    return res.data
  }

  /** Worker progress; the server records the time */
  async startTask(id: number): Promise<Schedule> {
    const res = await this.client.post(`/schedule/${id}/start`)
    return res.data
  }

  async completeTask(id: number, notes?: string): Promise<Schedule> {
    const res = await this.client.post(`/schedule/${id}/complete`, { notes: notes || null })
    return res.data
  }

  async reassignTask(id: number, workerId: number): Promise<Schedule> {
    const res = await this.client.post(`/schedule/${id}/assign`, null, { params: { worker_id: workerId } })
    return res.data
  }

  async getTaskProgress(period: TaskProgress['period']): Promise<TaskProgress> {
    const res = await this.client.get('/schedule/stats/progress', { params: { period } })
    return res.data
  }

  async updateTransportStatus(id: number, status: Transport['status']): Promise<Transport> {
    const res = await this.client.patch(`/transport/${id}/status`, null, { params: { new_status: status } })
    return res.data
  }

  /** Record a buyer collection: actual quantity, when it happened and optional notes */
  async confirmCollection(id: number, data: { actual_quantity_kg: number; collected_at?: string; notes?: string }): Promise<Transport> {
    const res = await this.client.post(`/transport/${id}/confirm-collection`, data)
    return res.data
  }

  // ── Users ─────────────────────────────────────────────────────────────
  async listUsers(role?: string): Promise<PaginatedResponse<SystemUser>> {
    const res = await this.client.get('/users', { params: { role, limit: 500 } })
    return res.data
  }

  async createUser(data: {
    username: string
    email: string
    password: string
    full_name: string
    role: string
  }): Promise<User> {
    const res = await this.client.post('/users', data)
    return res.data
  }

  async updateUser(
    id: number,
    data: { role?: string; is_active?: boolean; full_name?: string; email?: string; password?: string }
  ): Promise<User> {
    const res = await this.client.patch(`/users/${id}`, data)
    return res.data
  }

  async getMe(): Promise<User> {
    const res = await this.client.get('/auth/me')
    return res.data
  }

  async updateMe(data: { full_name?: string; email?: string; password?: string }): Promise<User> {
    const res = await this.client.patch('/users/me', data)
    return res.data
  }

  async getMyStats(): Promise<UserStats> {
    const res = await this.client.get('/users/me/stats')
    return res.data
  }

  // ── Analytics & settings ──────────────────────────────────────────────
  async getSulurAnalytics(months = 6): Promise<SulurAnalytics> {
    const res = await this.client.get('/analytics/sulur', { params: { months } })
    return res.data
  }

  /** Latest Sulur stock movements, newest first */
  async listSulurMovements(limit = 5): Promise<SulurMovement[]> {
    const res = await this.client.get('/sulur/movements', { params: { limit } })
    return res.data
  }

  async getAnalyticsOverview(months = 6): Promise<AnalyticsOverview> {
    const res = await this.client.get('/analytics/overview', { params: { months } })
    return res.data
  }

  // ── Per-fruit grading ─────────────────────────────────────────────────
  async getFruitGradingRules(): Promise<FruitGradingRules> {
    const res = await this.client.get('/fruit-grading/rules')
    return res.data
  }

  async updateFruitGradingRules(data: { grades: Record<GradeLetter, FruitGradeRule>; confirmed: boolean }): Promise<FruitGradingRules> {
    const res = await this.client.put('/fruit-grading/rules', data)
    return res.data
  }

  async suggestFruitGrade(data: FruitMeasurements): Promise<FruitSuggestion> {
    const res = await this.client.post('/fruit-grading/suggest', data)
    return res.data
  }

  async getFruitGrading(batchId: number): Promise<FruitGradingState> {
    const res = await this.client.get(`/fruit-grading/batches/${batchId}`)
    return res.data
  }

  async addFruit(batchId: number, data: FruitMeasurements & { final_grade: FinalGrade }): Promise<FruitGradingState> {
    const res = await this.client.post(`/fruit-grading/batches/${batchId}/fruit`, data)
    return res.data
  }

  /** Start a batch on the grading screen with its first fruit; no total weight is typed */
  async createFruitBatch(data: {
    field_name: string; plot_id?: number | null; harvest_date: string; maturity_index?: string | null; hormone_application_date?: string | null
    brix?: number | null; notes?: string; first_fruit: FruitMeasurements & { final_grade: FinalGrade }
  }): Promise<FruitGradingState> {
    const res = await this.client.post('/fruit-grading/batches', data)
    return res.data
  }

  /** status "deleted": the batch's only fruit was undone, so the new batch was removed */
  async undoFruit(batchId: number, fruitId: number): Promise<FruitGradingState | { status: 'deleted' }> {
    const res = await this.client.post(`/fruit-grading/batches/${batchId}/fruit/${fruitId}/undo`)
    return res.data
  }

  async finishFruitGrading(batchId: number): Promise<FruitGradingState> {
    const res = await this.client.post(`/fruit-grading/batches/${batchId}/finish`)
    return res.data
  }

  async reopenFruitGrading(batchId: number): Promise<FruitGradingState> {
    const res = await this.client.post(`/fruit-grading/batches/${batchId}/reopen`)
    return res.data
  }

  async getSettings(): Promise<AppSettings> {
    const res = await this.client.get('/settings')
    return res.data
  }

  async updateSettings(data: AppSettings): Promise<AppSettings> {
    const res = await this.client.put('/settings', data)
    return res.data
  }

  async exportAllData(): Promise<Blob> {
    const res = await this.client.get('/export', { responseType: 'blob' })
    return res.data
  }

  // ── AI ────────────────────────────────────────────────────────────────
  async predictHarvestTiming(params: {
    harvest_id: number
    ripeness_level: number
    days_since_last_harvest: number
    field_condition_score: number
  }): Promise<AIHarvestPrediction> {
    const res = await this.client.post('/ai/predict/harvest-timing', null, { params })
    return res.data
  }

  async predictWasteClassification(params: {
    quality_grade: string
    damage_level: number
    age_days: number
  }): Promise<AIWastePrediction> {
    const res = await this.client.post('/ai/predict/waste-classification', null, { params })
    return res.data
  }

  /** Plot analysis question (admin only). Read-only on the server; Gemini can take a while */
  async askPlotAnalysis(question: string, lang: 'en' | 'ms'): Promise<PlotAnalysisAnswer> {
    const res = await this.client.post('/ai/analysis/ask', { question, lang }, { timeout: 60000 })
    return res.data
  }

  /** What the PineTrack Agent answers from: batches linked to a plot, plot range, latest harvest (admin only) */
  async getAnalysisScope(): Promise<AgentDataScope> {
    const res = await this.client.get('/ai/analysis/scope')
    return res.data
  }

  async getAILogs(skip = 0, limit = 50): Promise<PaginatedResponse<AILog>> {
    const res = await this.client.get('/ai/logs', { params: { skip, limit } })
    return res.data
  }

  async getAIMetrics(): Promise<AIMetrics> {
    const res = await this.client.get('/ai/metrics')
    return res.data
  }

  async getAIStatus(): Promise<AIStatus> {
    const res = await this.client.get('/ai/status')
    return res.data
  }

  /** Cached recommendations for a scope; the backend generates and caches each scope separately */
  async getAIRecommendations(scope: AnalysisScope = 'post_harvest'): Promise<AIRecommendations> {
    const res = await this.client.get('/ai/recommendations', { params: { scope } })
    return res.data
  }

  async refreshAIRecommendations(scope: AnalysisScope = 'post_harvest'): Promise<AIRecommendations> {
    // Gemini can take a while to answer
    const res = await this.client.post('/ai/recommendations/refresh', null, { params: { scope }, timeout: 60000 })
    return res.data
  }

  /** High-priority post-harvest alerts for the admin pop-up: rule-based, never calls Gemini */
  async getAdminAlerts(): Promise<AdminAlerts> {
    const res = await this.client.get('/ai/alerts')
    return res.data
  }

  /** Current alerts grouped by plot, for the Harvest map and list (admin only, read-only, ignores dismissals) */
  async getPlotAlerts(): Promise<PlotAlerts> {
    const res = await this.client.get('/ai/alerts/by-plot')
    return res.data
  }

  /** Hide an alert for this admin until its figures get worse or a new problem appears */
  async dismissAdminAlert(key: AdminAlertKey): Promise<AdminAlerts> {
    const res = await this.client.post(`/ai/alerts/${key}/dismiss`)
    return res.data
  }

  // ── Farm map plots ────────────────────────────────────────────────────
  /** Workers get active plots only; includeInactive is honoured for admins */
  async listPlots(includeInactive = false): Promise<Plot[]> {
    const res = await this.client.get('/plots', { params: { include_inactive: includeInactive } })
    return res.data
  }

  async getPlotSummary(plotId: number): Promise<PlotSummary> {
    const res = await this.client.get(`/plots/${plotId}/summary`)
    return res.data
  }

  async createPlot(data: { name: string; boundary?: PlotPolygon | null; note?: string | null }): Promise<Plot> {
    const res = await this.client.post('/plots', data)
    return res.data
  }

  /** Only the fields sent change; boundary null clears the outline */
  async updatePlot(plotId: number, data: {
    name?: string; boundary?: PlotPolygon | null; note?: string | null; is_active?: boolean
  }): Promise<Plot> {
    const res = await this.client.put(`/plots/${plotId}`, data)
    return res.data
  }

  /** Create "Plot 1" to "Plot <upTo>", skipping names that already exist */
  async createNumberedPlots(upTo: number): Promise<{ created: string[]; skipped: string[] }> {
    const res = await this.client.post('/plots/numbered', { up_to: upTo })
    return res.data
  }

  async deletePlot(plotId: number): Promise<void> {
    await this.client.delete(`/plots/${plotId}`)
  }

  async getFarmMapView(): Promise<FarmMapView> {
    const res = await this.client.get('/plots/map-view')
    return res.data
  }

  async saveFarmMapView(view: { lat: number; lng: number; zoom: number }): Promise<FarmMapView> {
    const res = await this.client.put('/plots/map-view', view)
    return res.data
  }

  /** Match shapes from a file to plots by name and check them; nothing is saved */
  async previewPlotImport(items: { name: string; geometry: unknown }[]): Promise<PlotImportRow[]> {
    const res = await this.client.post('/plots/import/preview', { items })
    return res.data.items
  }

  /** Stored crop-health readings only; never calls Copernicus */
  async getCropHealth(): Promise<CropHealthOverview> {
    const res = await this.client.get('/plots/health')
    return res.data
  }

  /** Admin only: the one call that uses the Copernicus quota */
  async refreshCropHealth(plotId: number, force = false): Promise<CropHealthRefresh> {
    const res = await this.client.post(`/plots/${plotId}/health/refresh`, null, { params: force ? { force: true } : {} })
    return res.data
  }

  /** The last saved AI advice for a plot's crop health; never generates */
  async getCropAdvice(plotId: number): Promise<CropAdvice | null> {
    const res = await this.client.get(`/plots/${plotId}/health/advice`)
    return res.data.advice
  }

  /** Admin only: AI advice from stored readings (reused when the readings have not changed) */
  async generateCropAdvice(plotId: number, force = false): Promise<CropAdvice> {
    const res = await this.client.post(`/plots/${plotId}/health/advice`, null, { params: force ? { force: true } : {} })
    return res.data.advice
  }

  async importPlotOutlines(items: { name: string; geometry: unknown }[], overwritePlotIds: number[]): Promise<PlotImportResult> {
    const res = await this.client.post('/plots/import', { items, overwrite_plot_ids: overwritePlotIds })
    return res.data
  }

  // ── Reports ───────────────────────────────────────────────────────────
  async downloadReport(type: string, days = 30): Promise<Blob> {
    const res = await this.client.get(`/reports/${type}`, { params: { days }, responseType: 'blob' })
    return res.data
  }
}

export const apiClient = new APIClient()

/** Best human-readable message from a failed API call */
export function apiErrorMessage(error: unknown, fallback: string): string {
  const err = error as { response?: { data?: { detail?: unknown } }; message?: string }
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg)
  if (!err?.response) return 'Cannot reach the server. Check that the backend is running.'
  return fallback
}

/** Save a downloaded file (e.g. a PDF report) to the user's computer */
export function saveBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  window.URL.revokeObjectURL(url)
}
