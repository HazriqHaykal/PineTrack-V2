import React, { useCallback, useEffect, useState } from 'react'
import AdminAlertsPopup from '../../components/agent/AdminAlertsPopup'
import { useNavigate } from 'react-router-dom'
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import {
  AlertTriangle, ArrowLeftRight, CalendarClock, CalendarPlus, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck,
  Hourglass, Info, Navigation, Package, PackagePlus, Recycle, RefreshCw, ShieldCheck, Sprout, Truck, XCircle,
} from 'lucide-react'
import AdminLayout from '../../components/layout/AdminLayout'
import GradeBadge, { GRADES, GRADE_HEX, isMixed, normalizeGrade } from '../../components/batch/GradeBadge'
import { causeLabel } from '../../components/waste/wasteMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import { authService } from '../../services/auth'
import { MODULE_META, ModuleKey } from '../../components/ui/ModuleScope'
import { AnalyticsOverview, HarvestStats, SulurAnalytics, SulurMovement, TransportEfficiency, WasteStats } from '../../types'

import { tr, locale } from '../../i18n'
// PineTrack brand, matching the sidebar
const BRAND_DARK  = '#162f25'
const BRAND_GREEN = '#2d6a4f'
const BRAND_SAGE  = '#8ac5a8'
const BRAND_ORANGE = '#f5922a'

const FARM_TIMEZONE = 'Asia/Kuala_Lumpur'
const FALLBACK_FARM_NAME = 'Seri Nenas Farm'
// What the Settings API returns when no farm name has been saved
const UNCONFIGURED_FARM_NAME = 'PineTrack Farm'

const ICON = { size: 16, strokeWidth: 1.75 } as const
const AXIS_TICK = { fontSize: 11, fill: '#6b7280' }
const TOOLTIP_STYLE = { fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb', boxShadow: '0 1px 2px rgb(0 0 0 / 0.05)' }

const kg = (n: number) => `${Math.round(n).toLocaleString()} kg`
const dayFmt = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

// ── Shared building blocks ───────────────────────────────────────────────────

function Panel({ title, subtitle, action, children, className = '', flush }: {
  title: string; subtitle?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string
  /** Let the body run edge to edge (tables) */
  flush?: boolean
}) {
  return (
    <section className={`bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col min-w-0 ${className}`}>
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
          {subtitle && <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className={`flex-1 min-h-0 ${flush ? '' : 'px-5 pb-5'}`}>{children}</div>
    </section>
  )
}

function PanelLink({ to, children }: { to: string; children: React.ReactNode }) {
  const navigate = useNavigate()
  return (
    <button onClick={() => navigate(to)}
      className="inline-flex items-center gap-0.5 text-xs font-medium text-green-800 hover:text-green-900 hover:underline whitespace-nowrap">
      {children} <ChevronRight size={14} strokeWidth={1.75} />
    </button>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="flex h-full min-h-[160px] items-center justify-center text-sm text-gray-500">{text}</div>
}

// ── Welcome banner ───────────────────────────────────────────────────────────

function farmGreeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: FARM_TIMEZONE }).format(now))
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const date = now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: FARM_TIMEZONE })
  return { part, date }
}

/** Faint pineapple crown and field rows, drawn behind the banner text */
function BannerDecoration() {
  return (
    <svg
      className="absolute right-0 top-0 h-full w-72 opacity-[0.12] pointer-events-none hidden sm:block"
      viewBox="0 0 288 160" fill="none" aria-hidden
    >
      <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round">
        <path d="M214 120 C204 86 186 62 160 46" />
        <path d="M222 118 C220 80 214 46 200 18" />
        <path d="M230 118 C238 84 250 56 270 38" />
        <path d="M218 120 C200 100 178 92 150 92" />
        <path d="M234 120 C252 102 268 96 288 98" />
      </g>
      <g fill={BRAND_ORANGE}>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <circle key={i} cx={40 + i * 26} cy={146} r="3" />
        ))}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <circle key={i} cx={53 + i * 26} cy={134} r="2.5" />
        ))}
      </g>
    </svg>
  )
}

function WelcomeBanner({ name, farmName }: { name: string; farmName: string | null }) {
  const { part, date } = farmGreeting(new Date())
  return (
    <section
      className="relative overflow-hidden rounded-2xl px-6 py-5 text-white shadow-sm"
      style={{ background: `linear-gradient(120deg, ${BRAND_DARK} 0%, ${BRAND_GREEN} 100%)` }}
    >
      <BannerDecoration />
      <div className="relative">
        <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: BRAND_SAGE }}>{date}</p>
        <h1 className="text-2xl font-bold mt-1">{tr(part === 'morning' ? 'Good morning, {0}' : part === 'afternoon' ? 'Good afternoon, {0}' : 'Good evening, {0}', name)}</h1>
        <p className="text-sm mt-1" style={{ color: '#d6eadf' }}>
          {tr("Welcome to")}{' '}
          <span className="font-semibold" style={{ color: '#f7bf70' }}>{farmName ?? '…'}</span>.
          {' '}{tr("Here is what is happening at your farm today.")}
        </p>
      </div>
    </section>
  )
}

// ── Module sections ──────────────────────────────────────────────────────────

/** Module icons and accents are shared with Analytics and Reports */
const MODULE = MODULE_META

/** One module's summary: header, then its key figures in a single divided row (no nested cards) */
function ModuleSection({ module, subtitle, link, linkLabel, children, footer }: {
  module: ModuleKey; subtitle: string; link: string; linkLabel: string; children: React.ReactNode; footer?: React.ReactNode
}) {
  const m = MODULE[module]
  const Icon = m.icon
  return (
    <section aria-label={m.label} className="bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-5 pt-5 pb-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${m.tile}`}>
            <Icon {...ICON} size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-gray-900">{m.label}</h2>
            <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>
          </div>
        </div>
        <PanelLink to={link}>{linkLabel}</PanelLink>
      </div>
      <div className="flex-1 border-t border-gray-100">{children}</div>
      {footer && <div className="border-t border-gray-100 px-5 py-3">{footer}</div>}
    </section>
  )
}

/** Three figures side by side, separated by hairlines; stacked on phones */
function MetricRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 h-full divide-y sm:divide-y-0 sm:divide-x divide-gray-100">{children}</div>
  )
}

/** One figure in a module summary; the period says which time window the number covers */
function Metric({ label, period, value, sub, progress, onClick }: {
  label: string; period: string; value: string; sub: string
  /** 0–100, only for completion figures: draws a thin bar under the value */
  progress?: number
  onClick: () => void
}) {
  return (
    <button onClick={onClick}
      className="group text-left px-5 py-4 flex flex-col min-w-0 transition-colors hover:bg-gray-50/80 focus:outline-none focus-visible:bg-green-50/60 last:rounded-br-xl">
      <span className="text-xs font-medium text-gray-600">{label}</span>
      <span className="text-[11px] text-gray-400">{period}</span>
      <span className="text-2xl font-bold text-gray-900 leading-tight mt-2 tabular-nums">{value}</span>
      {progress != null && (
        <span className="mt-2 block h-1.5 rounded-full bg-gray-100" aria-hidden>
          <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, progress))}%`, background: BRAND_GREEN }} />
        </span>
      )}
      <span className="text-xs text-gray-500 mt-1.5 leading-snug">{sub}</span>
    </button>
  )
}

function SectionError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <AlertTriangle {...ICON} className="shrink-0" />
      <span className="flex-1 min-w-0">{text}</span>
      <button onClick={onRetry} className="flex items-center gap-1.5 font-medium hover:underline">
        <RefreshCw {...ICON} size={14} /> {tr("Try again")}
      </button>
    </div>
  )
}

function TileSkeletons() {
  return (
    <MetricRow>
      {[0, 1, 2].map((i) => (
        <div key={i} className="px-5 py-4 space-y-2">
          <div className="h-3 w-24 animate-pulse rounded bg-gray-100" />
          <div className="h-7 w-28 animate-pulse rounded bg-gray-100" />
          <div className="h-3 w-32 animate-pulse rounded bg-gray-100" />
        </div>
      ))}
    </MetricRow>
  )
}

const Padded = ({ children }: { children: React.ReactNode }) => <div className="p-5">{children}</div>

const pcs = (n: number) => tr("{0} pcs", n.toLocaleString())

function SulurOverview({ data, error, onRetry }: { data: SulurAnalytics | null; error: string; onRetry: () => void }) {
  const navigate = useNavigate()
  const toStock = () => navigate('/admin/sulur/stock')
  let body: React.ReactNode
  if (error) body = <Padded><SectionError text={error} onRetry={onRetry} /></Padded>
  else if (!data) body = <TileSkeletons />
  else if (!data.has_data) body = <Padded><EmptyState text={tr("No Sulur batches recorded yet. Figures appear once batches are added.")} /></Padded>
  else {
    // Stock alerts (below minimum, aging, uncertified) are listed under Needs Your Attention
    const { totals, alerts } = data
    body = (
      <MetricRow>
        <Metric label={tr("Available Sulur")} period={tr("Current stock")} value={pcs(totals.available)}
          sub={tr("{0} batches · {1} varieties", data.batches, data.by_variety.length)} onClick={toStock} />
        <Metric label={tr("Planted & Reserved")} period={tr("Current stock")} value={pcs(totals.planted + totals.reserved)}
          sub={tr("{0} planted · {1} reserved", totals.planted.toLocaleString(), totals.reserved.toLocaleString())}
          onClick={() => navigate('/admin/sulur/movements')} />
        <Metric label={tr("Certified Batches")} period={tr("Current")} value={`${data.certified_batches} / ${data.batches}`}
          progress={data.batches ? (data.certified_batches / data.batches) * 100 : 0}
          sub={tr("{0} with stock awaiting certification", alerts.uncertified_batches)} onClick={toStock} />
      </MetricRow>
    )
  }
  return (
    <ModuleSection module="sulur" subtitle={tr("Planting material in the nursery · counts in sulur pieces")}
      link="/admin/sulur/stock" linkLabel={tr("Stock & Batches")}>
      {body}
    </ModuleSection>
  )
}

interface QuickAction { label: string; path: string; icon: React.ElementType }

/** Each opens the module's existing form (through its ?new=1 hook) or screen; no forms are duplicated here */
const QUICK_ACTION_GROUPS: { module: ModuleKey; actions: QuickAction[] }[] = [
  { module: 'sulur', actions: [
    { label: tr("Add Sulur Batch"), path: '/admin/sulur/stock?new=1', icon: PackagePlus },
    { label: tr("Record Movement"), path: '/admin/sulur/movements',   icon: ArrowLeftRight },
  ] },
  { module: 'post_harvest', actions: [
    { label: tr("New Harvest"),   path: '/harvest?new=1',   icon: Sprout },
    { label: tr("New Transport"), path: '/transport?new=1', icon: Truck },
    { label: tr("Assign Task"),   path: '/schedule?new=1',  icon: CalendarPlus },
    { label: tr("Log Waste"),     path: '/waste?new=1',     icon: Recycle },
  ] },
]

/** One shared set of shortcuts, grouped by module. Admin-only, like every form they open. */
function QuickActions() {
  const navigate = useNavigate()
  return (
    <Panel title={tr("Quick Actions")} subtitle={tr("Open a form or log straight from here")}>
      <div className="space-y-4">
        {QUICK_ACTION_GROUPS.map(({ module, actions }) => (
          <div key={module}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-2">{MODULE[module].label}</p>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
              {actions.map(({ label, path, icon: Icon }) => (
                <button key={label} onClick={() => navigate(path)}
                  className="inline-flex items-center gap-2 min-h-[40px] px-3 py-2 rounded-lg border border-gray-200 bg-white text-left text-sm font-medium text-gray-800 hover:border-green-700 hover:bg-green-50/50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
                  <Icon {...ICON} className="shrink-0 text-green-800" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Panel>
  )
}

function PostHarvestOverview({ hStats, tStats, wStats, overview, error, onRetry }: {
  hStats: HarvestStats | null; tStats: TransportEfficiency | null; wStats: WasteStats | null; overview: AnalyticsOverview | null
  error: string; onRetry: () => void
}) {
  const navigate = useNavigate()
  let body: React.ReactNode
  let footer: React.ReactNode = null
  if (error) body = <Padded><SectionError text={error} onRetry={onRetry} /></Padded>
  else if (!hStats || !tStats || !wStats || !overview) body = <TileSkeletons />
  else {
    const cur = overview.kpis.current
    const days = overview.kpis.period_days
    body = (
      <MetricRow>
        <Metric label={tr("Total Harvested")} period={tr("All time")} value={kg(hStats.total_quantity_kg)}
          sub={tr("{0} batches · {1} in last {2} days", hStats.total_harvests, kg(cur.harvest_volume_kg), days)}
          onClick={() => navigate('/harvest')} />
        <Metric label={tr("Marketable Yield")} period={tr("Last {0} days", days)}
          value={cur.marketable_yield_percent != null ? `${cur.marketable_yield_percent}%` : '—'}
          sub={cur.graded_batches
            ? tr("{0} marketable · {1} graded batches", kg(cur.marketable_kg), cur.graded_batches)
            : tr("No graded batches in this period")}
          onClick={() => navigate('/harvest')} />
        {(() => {
          // Collections and deliveries are counted separately; a collected pickup is never a delivery
          const pk = tStats.by_arrangement?.buyer_pickup
          const dv = tStats.by_arrangement?.farm_delivery
          const done = (pk?.completed ?? 0) + (dv?.completed ?? tStats.delivered)
          const live = (pk ? pk.total - pk.cancelled : 0) + (dv ? dv.total - dv.cancelled : tStats.total_transports)
          return (
            <Metric label={tr("Collections & Deliveries")} period={tr("All time")} value={`${done} / ${live}`}
              progress={live ? (done / live) * 100 : 0}
              sub={tr("Pickups: {0} scheduled · {1} collected. Deliveries: {2} scheduled · {3} delivered",
                pk?.scheduled ?? 0, pk?.completed ?? 0, (dv?.scheduled ?? tStats.pending) + (dv?.in_transit ?? tStats.in_transit), dv?.completed ?? tStats.delivered)}
              onClick={() => navigate('/transport')} />
          )
        })()}
      </MetricRow>
    )
    // Secondary figure: waste stays one click away without taking a primary slot
    footer = (
      <button onClick={() => navigate('/waste')}
        className="group flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 text-left text-xs focus:outline-none focus-visible:underline">
        <span className="text-gray-600">
          <Recycle {...ICON} size={14} className="inline -mt-0.5 mr-1.5 text-gray-400" />
          {tr("Waste recorded (all time):")} <span className="font-semibold text-gray-900 tabular-nums">{kg(wStats.total_waste_kg)}</span>
          {' '}· {tr("{0} records · {1} in last {2} days", wStats.total_records, kg(cur.waste_kg), days)}
          {wStats.top_cause && <> · {tr("top recorded cause: {0} ({1})", causeLabel(wStats.top_cause.cause), kg(wStats.top_cause.kg))}</>}
        </span>
        <span className="inline-flex items-center gap-0.5 font-medium text-green-800 group-hover:underline whitespace-nowrap">
          {tr("Waste Management")} <ChevronRight size={14} strokeWidth={1.75} />
        </span>
      </button>
    )
  }
  return (
    <ModuleSection module="post_harvest" subtitle={tr("Harvest and delivery · weights in kg")}
      link="/harvest" linkLabel={tr("Harvest Management")} footer={footer}>
      {body}
    </ModuleSection>
  )
}

// ── Needs your attention (both modules) ──────────────────────────────────────

type Alert = AnalyticsOverview['alerts'][number]
type Priority = 'high' | 'medium' | 'low'

interface UnifiedAlert {
  key: string
  module: ModuleKey
  priority: Priority
  msg: string
  icon: React.ElementType
  link: string | null
  linkLabel: string
  rank: number
}

const PRIORITY: Record<Priority, { label: string; badge: string; bar: string; icon: string; order: number }> = {
  high:   { label: tr("High priority"),   badge: 'bg-red-50 text-red-800 ring-red-200',       bar: 'bg-red-500',   icon: 'text-red-600',   order: 0 },
  medium: { label: tr("Medium priority"), badge: 'bg-amber-50 text-amber-800 ring-amber-200', bar: 'bg-amber-500', icon: 'text-amber-600', order: 1 },
  low:    { label: tr("Low priority"),    badge: 'bg-blue-50 text-blue-800 ring-blue-200',    bar: 'bg-blue-400',  icon: 'text-blue-600',  order: 2 },
}

/**
 * Icon, rank and destination for each alert the backend raises. The link is the
 * backend's own, narrowed to a filtered list only where the filter means exactly
 * the same thing as the alert.
 */
function describeAlert(a: Alert): { icon: React.ElementType; rank: number; link: string | null; linkLabel: string } {
  const msg = a.msg.toLowerCase()
  const module = (link: string | null) =>
    ({ '/transport': tr("Transport"), '/schedule': tr("Scheduling"), '/harvest': tr("Harvest"), '/waste': tr("Waste") } as Record<string, string>)[(link ?? '').split('?')[0]] ?? tr("Open")
  const base = { link: a.link, linkLabel: module(a.link) }
  if (a.level === 'warning') {
    if (msg.includes('past their scheduled')) return { ...base, icon: Truck, rank: 0 }
    if (msg.includes('reassignment'))         return { ...base, icon: CalendarClock, rank: 1 }
    if (msg.includes('overdue'))              return { ...base, icon: CalendarClock, rank: 1 }
    if (msg.includes('spoilage'))             return { ...base, icon: AlertTriangle, rank: 2 }
    if (msg.includes('rejection'))            return { ...base, icon: XCircle, rank: 3 }
    return { ...base, icon: AlertTriangle, rank: 4 }
  }
  if (a.level === 'info') {
    if (msg.includes('not yet confirmed')) return { ...base, icon: Hourglass, rank: 9 }
    if (msg.includes('high-priority'))     return { ...base, icon: CalendarClock, rank: 9 }
    if (msg.includes('graded'))     return { ...base, icon: ClipboardCheck, rank: 10 }
    if (msg.includes('in transit')) return { icon: Navigation, rank: 11, link: '/transport?status=in_transit', linkLabel: tr("View in transit") }
    return { ...base, icon: Info, rank: 12 }
  }
  return { ...base, icon: CheckCircle2, rank: 20 }
}

/** Post-harvest alerts as the backend raises them; "all clear" notes are left out of the combined list */
function postHarvestAlerts(alerts: Alert[]): UnifiedAlert[] {
  return alerts
    .filter((a) => a.level !== 'success')
    .map((a) => ({
      key: `ph-${a.msg}`,
      module: 'post_harvest' as const,
      priority: (a.level === 'warning' ? 'high' : 'low') as Priority,
      msg: a.msg,
      ...describeAlert(a),
    }))
}

/** Sulur alerts from /analytics/sulur, with the same priorities as the Sulur module's own alert rules */
function sulurAlerts(s: SulurAnalytics): UnifiedAlert[] {
  if (!s.has_data) return []
  const stock = { module: 'sulur' as const, link: '/admin/sulur/stock', linkLabel: tr("Stock & Batches") }
  const out: UnifiedAlert[] = s.by_variety.filter((v) => v.below_threshold).map((v) => {
    const empty = v.available === 0
    return {
      ...stock,
      key: `sulur-low-${v.variety}`,
      priority: empty ? 'high' : 'medium',
      icon: Package,
      rank: empty ? 0 : 5,
      msg: empty
        ? tr("{0} sulur stock is used up (minimum {1} pcs).", v.variety, v.min_stock_threshold.toLocaleString())
        : tr("{0} sulur stock is below minimum: {1} of {2} pcs available.", v.variety, v.available.toLocaleString(), v.min_stock_threshold.toLocaleString()),
    }
  })
  if (s.alerts.aging_batches) {
    out.push({ ...stock, key: 'sulur-aging', priority: 'medium', icon: Hourglass, rank: 6,
      msg: tr("{0} sulur batch(es) raw or curing for over 14 days.", s.alerts.aging_batches) })
  }
  if (s.alerts.uncertified_batches) {
    out.push({ ...stock, key: 'sulur-uncertified', priority: 'low', icon: ShieldCheck, rank: 10,
      msg: tr("{0} sulur batch(es) with stock awaiting quality certification.", s.alerts.uncertified_batches) })
  }
  return out
}

const badge = 'inline-flex items-center whitespace-nowrap px-1.5 py-0.5 rounded-md text-[11px] font-medium ring-1 ring-inset'
/** Alerts listed before "View all" */
const ALERTS_SHOWN = 5

function NeedsAttention({ alerts, loading, unavailable }: {
  alerts: UnifiedAlert[]
  loading: boolean
  /** Modules whose alerts could not be loaded */
  unavailable: ModuleKey[]
}) {
  const navigate = useNavigate()
  const [showAll, setShowAll] = useState(false)
  const sorted = [...alerts].sort((x, y) => PRIORITY[x.priority].order - PRIORITY[y.priority].order || x.rank - y.rank)
  const visible = showAll ? sorted : sorted.slice(0, ALERTS_SHOWN)
  const high = alerts.filter((a) => a.priority === 'high').length

  return (
    <Panel
      className="h-full"
      title={tr("Needs Your Attention")}
      subtitle={sorted.length
        ? tr("{0} alert(s) from both modules, highest priority first", sorted.length)
        : tr("Alerts from Sulur Inventory and Post-Harvest Management")}
      action={high > 0 && (
        <span className={`${badge} ${PRIORITY.high.badge}`}>{tr("{0} high priority", high)}</span>
      )}
      flush
    >
      {unavailable.length > 0 && (
        <p className="mx-5 mb-3 text-xs text-red-700">
          {tr("Alerts unavailable for: {0}. See the error above.", unavailable.map((m) => MODULE[m].label).join(', '))}
        </p>
      )}
      {sorted.length === 0 ? (
        <p className="text-sm text-gray-500 px-5 pb-5">
          {loading ? tr("Checking both modules…") : tr("No alerts right now. Both modules are on track.")}
        </p>
      ) : (
        <>
        <ul className="border-t border-gray-100 divide-y divide-gray-100">
          {visible.map(({ key, icon: Icon, link, linkLabel, module, priority, msg }) => {
            const p = PRIORITY[priority]
            const body = (
              <>
                <span className={`absolute left-0 top-2 bottom-2 w-0.5 rounded-full ${p.bar}`} aria-hidden />
                <Icon {...ICON} className={`shrink-0 ${p.icon}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-gray-900 leading-snug">{msg}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                    <span>{MODULE[module].label}</span>
                    <span className={`${badge} ${p.badge}`}>{p.label}</span>
                  </p>
                </div>
                {link && (
                  <span className="hidden sm:inline-flex items-center gap-0.5 text-xs font-medium text-gray-500 group-hover:text-green-800 whitespace-nowrap">
                    {linkLabel} <ChevronRight size={14} strokeWidth={1.75} />
                  </span>
                )}
              </>
            )
            return (
              <li key={key}>
                {link ? (
                  <button onClick={() => navigate(link)}
                    className="group relative flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-gray-50 focus:outline-none focus-visible:bg-gray-50">
                    {body}
                  </button>
                ) : (
                  <div className="relative flex items-center gap-3 px-5 py-3">{body}</div>
                )}
              </li>
            )
          })}
        </ul>
        {sorted.length > ALERTS_SHOWN && (
          <div className="border-t border-gray-100 px-5 py-2.5">
            <button type="button" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}
              className="inline-flex items-center gap-1 text-xs font-medium text-green-800 hover:underline">
              {showAll ? tr("Show top {0} only", ALERTS_SHOWN) : tr("View all {0} alerts", sorted.length)}
              <ChevronDown size={14} strokeWidth={1.75} className={`transition-transform ${showAll ? 'rotate-180' : ''}`} />
            </button>
          </div>
        )}
        </>
      )}
    </Panel>
  )
}

// ── Charts ───────────────────────────────────────────────────────────────────

function HarvestVolume({ trend }: { trend: AnalyticsOverview['harvest_trend'] }) {
  // One entry per month, oldest first, ending with the current month (zero months included)
  const data = trend.map((m, i) => ({ ...m, current: i === trend.length - 1 }))
  const hasData = data.some((m) => m.kg > 0)
  const total = data.reduce((s, m) => s + m.kg, 0)

  return (
    <Panel
      className="xl:col-span-2"
      title={tr("Harvest Volume")}
      subtitle={tr("Kilograms harvested per month, last {0} months · {1} in total", trend.length, kg(total))}
      action={<PanelLink to="/analytics">{tr("Analytics")}</PanelLink>}
    >
      {!hasData ? (
        <EmptyState text={tr("No harvests recorded in the last {0} months.", trend.length)} />
      ) : (
        <>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -4 }}>
              <CartesianGrid stroke="#f3f4f6" vertical={false} />
              <XAxis dataKey="month" axisLine={false} tickLine={false} tick={AXIS_TICK}
                tickFormatter={(m: string, i: number) => (data[i]?.current ? `${m}*` : m)} />
              <YAxis axisLine={false} tickLine={false} tick={AXIS_TICK} width={52}
                tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k` : String(v))} />
              <Tooltip
                cursor={{ fill: '#f9fafb' }}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(m: string) => (data.find((d) => d.month === m)?.current ? tr("{0} (month in progress)", m) : m)}
                formatter={(v: number, _n, item) => [
                  tr("{0} kg from {1} batch{2}", v.toLocaleString(), item.payload.batches, item.payload.batches === 1 ? '' : 'es'),
                  tr("Harvested"),
                ]}
              />
              <Bar dataKey="kg" radius={[4, 4, 0, 0]} maxBarSize={44}>
                {data.map((m) => <Cell key={m.month} fill={m.current ? BRAND_SAGE : BRAND_GREEN} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-600">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BRAND_GREEN }} />{tr("Full month")}</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BRAND_SAGE }} />{tr("* Current month, still in progress")}</span>
          </div>
        </>
      )}
    </Panel>
  )
}

function GradeSplit({ grades }: { grades: AnalyticsOverview['grade_distribution'] }) {
  // The API groups raw grade text; fold spelling variants ("a", "Grade A") into one slice per grade
  const counts: Record<string, number> = {}
  grades.forEach((g) => {
    const k = normalizeGrade(g.grade) ?? (isMixed(g.grade) ? 'mixed' : 'ungraded')
    counts[k] = (counts[k] ?? 0) + g.count
  })
  const total = Object.values(counts).reduce((s, n) => s + n, 0)
  const data = [...GRADES, 'mixed' as const, 'ungraded' as const]
    .filter((k) => counts[k])
    .map((k) => ({
      key: k,
      name: k === 'ungraded' ? tr("Ungraded") : k === 'mixed' ? tr("Mixed grades") : tr("Grade {0}", k),
      value: counts[k],
      percent: Math.round((counts[k] / total) * 1000) / 10,
      fill: k === 'mixed' ? '#64748b' : GRADE_HEX[k],
    }))

  return (
    <Panel title={tr("Quality Grade Split")} subtitle={tr("Batches harvested in the last 6 months, by overall grade. Grade weights are on Analytics.")}>
      {total === 0 ? (
        <EmptyState text={tr("No batches harvested in this period.")} />
      ) : (
        <div className="flex flex-col sm:flex-row xl:flex-col items-center gap-4">
          <div className="relative h-[150px] w-[150px] shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data} dataKey="value" innerRadius={48} outerRadius={70} paddingAngle={2} stroke="none">
                  {data.map((d) => <Cell key={d.key} fill={d.fill} />)}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE}
                  formatter={(v: number, _n, item) => [`${v} batch${v === 1 ? '' : 'es'} (${item.payload.percent}%)`, item.payload.name]} />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-xl font-bold text-gray-900 tabular-nums">{total}</span>
              <span className="text-[11px] text-gray-500">{tr("batches")}</span>
            </div>
          </div>
          <ul className="w-full space-y-1.5">
            {data.map((d) => (
              <li key={d.key} className="flex items-center gap-2 text-sm">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: d.fill }} />
                <span className="text-gray-700">{d.name}</span>
                <span className="ml-auto font-semibold text-gray-900 tabular-nums">{d.value}</span>
                <span className="w-12 text-right text-xs text-gray-500 tabular-nums">{d.percent}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

function RecentHarvests({ rows }: { rows: AnalyticsOverview['recent_harvests'] }) {
  const navigate = useNavigate()
  return (
    <Panel
      className="xl:col-span-2"
      title={tr("Recent Harvest Activity")}
      subtitle={tr("Latest 5 batches. Select a row to open the batch.")}
      action={<PanelLink to="/harvest">{tr("All batches")}</PanelLink>}
      flush
    >
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-10">{tr("No harvests recorded yet.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-y border-green-100 bg-green-50/60">
                {[[tr("Batch"), ''], [tr("Field"), ''], [tr("Harvest date"), ''], [tr("Quantity"), 'text-right'], [tr("Grade"), ''], [tr("Recorded by"), '']].map(([h, cls]) => (
                  <th key={h} className={`text-left px-4 py-3 text-xs text-gray-700 font-semibold uppercase tracking-wide whitespace-nowrap ${cls}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} tabIndex={0} role="link" aria-label={tr("Open batch {0}", r.batch_number)}
                  onClick={() => navigate(`/harvest/${r.id}`)}
                  onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/harvest/${r.id}`) }}
                  className="border-b border-gray-100 last:border-0 cursor-pointer hover:bg-green-50/30 focus:outline-none focus-visible:bg-green-50/60 transition-colors">
                  <td className="px-4 py-2.5 font-bold text-gray-900 whitespace-nowrap tabular-nums">{r.batch_number}</td>
                  <td className="px-4 py-2.5 text-gray-700 min-w-[140px]">{r.field}</td>
                  <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap tabular-nums">{dayFmt(r.date)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-gray-900 whitespace-nowrap tabular-nums">{kg(r.kg)}</td>
                  <td className="px-4 py-2.5"><GradeBadge grade={r.grade} /></td>
                  <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{r.worker}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function WorkerPerformance({ workers, since }: { workers: AnalyticsOverview['worker_performance']; since: string }) {
  const max = Math.max(1, ...workers.map((w) => w.tasks))
  return (
    <Panel
      title={tr("Worker Performance")}
      subtitle={tr("Tasks scheduled since {0}, excluding cancelled · top {1}", since, workers.length || 8)}
      action={<PanelLink to="/schedule">{tr("Scheduling")}</PanelLink>}
    >
      {workers.length === 0 ? (
        <EmptyState text={tr("No tasks assigned in this period.")} />
      ) : (
        <>
          <ul className="space-y-3">
            {workers.map((w) => {
              const pct = w.tasks ? Math.round((w.completed / w.tasks) * 100) : 0
              return (
                <li key={w.worker_id}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-gray-900 min-w-0 break-words">{w.name}</span>
                    <span className="text-xs text-gray-600 whitespace-nowrap tabular-nums">
                      <span className="font-semibold text-gray-900">{w.completed}</span> {tr("of")} {w.tasks} {tr("done ·")} {pct}%
                    </span>
                  </div>
                  {/* Track length = tasks assigned (relative to the busiest worker); fill = completed */}
                  <div className="mt-1.5 h-2 rounded-full bg-gray-100" title={tr("{0} completed of {1} assigned", w.completed, w.tasks)}>
                    <div className="relative h-full rounded-full bg-gray-300" style={{ width: `${(w.tasks / max) * 100}%` }}>
                      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: BRAND_GREEN }} />
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-4 text-xs text-gray-600">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-gray-300" />{tr("Assigned")}</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BRAND_GREEN }} />{tr("Completed")}</span>
          </div>
        </>
      )}
    </Panel>
  )
}

// ── Detailed post-harvest charts (collapsed by default) ──────────────────────

function PostHarvestDetails({ overview }: { overview: AnalyticsOverview }) {
  const [open, setOpen] = useState(false)
  // First month of the 6-month window, as the backend counts it
  const since = overview.harvest_trend[0]?.month ?? ''
  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="post-harvest-details"
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left rounded-xl hover:bg-gray-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-900">{tr("Post-Harvest Trends & Activity")}</h2>
          <p className="text-xs text-gray-500 mt-0.5">{tr("Harvest volume, grade split, recent batches and worker tasks · last 6 months")}</p>
        </div>
        <ChevronDown {...ICON} className={`shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {/* Charts mount only when opened, so they measure their real width */}
      {open && (
        <div id="post-harvest-details" className="border-t border-gray-100 bg-gray-50/50 p-4 space-y-4 rounded-b-xl">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <HarvestVolume trend={overview.harvest_trend} />
            <GradeSplit grades={overview.grade_distribution} />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <RecentHarvests rows={overview.recent_harvests} />
            <WorkerPerformance workers={overview.worker_performance} since={since} />
          </div>
        </div>
      )}
    </section>
  )
}

// ── Sulur trends & activity (collapsed by default) ───────────────────────────

/** Movement series in fixed categorical order (palette validated for colour-blind separation) */
const MOVEMENT_SERIES = [
  { key: 'stock_in', label: tr("Stock in"), color: '#2a78d6' },
  { key: 'plant',    label: tr("Planted"),  color: '#eb6834' },
  { key: 'sell',     label: tr("Sold"),     color: '#1baf7a' },
  { key: 'damage',   label: tr("Damaged"),  color: '#eda100' },
] as const

const MOVEMENT_LABEL: Record<string, string> = {
  stock_in: tr("Stock in"), stock_out: tr("Stock out"), plant: tr("Planted"), sell: tr("Sold"), damage: tr("Damaged"),
  reserve: tr("Reserved"), release_reserve: tr("Reservation released"), transfer: tr("Transferred"),
}
const MOVEMENT_DOT: Record<string, string> = {
  stock_in: '#2a78d6', plant: '#eb6834', sell: '#1baf7a', stock_out: '#1baf7a', damage: '#eda100',
}

/** Nursery stages in the order a batch moves through them */
const TREATMENT_STAGES: { key: string; label: string }[] = [
  { key: 'raw',               label: tr("Raw") },
  { key: 'curing',            label: tr("Curing") },
  { key: 'fungicide_treated', label: tr("Fungicide Treated") },
  { key: 'ready_to_plant',    label: tr("Ready to Plant") },
]

const compact = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k` : String(v))

function SulurMovementTrend({ trend }: { trend: SulurAnalytics['movement_trend'] }) {
  const total = (k: typeof MOVEMENT_SERIES[number]['key']) => trend.reduce((s, m) => s + m[k], 0)
  const hasData = trend.some((m) => MOVEMENT_SERIES.some((s) => m[s.key] > 0))
  return (
    <Panel
      className="xl:col-span-2"
      title={tr("Sulur Stock Movement")}
      subtitle={tr("Sulur pieces moved per month, last {0} months", trend.length)}
      action={<PanelLink to="/admin/sulur/movements">{tr("Movements")}</PanelLink>}
    >
      {!hasData ? (
        <EmptyState text={tr("No Sulur movements recorded in the last {0} months.", trend.length)} />
      ) : (
        <>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={trend} margin={{ top: 8, right: 4, bottom: 0, left: -4 }} barGap={2} barCategoryGap="22%">
              <CartesianGrid stroke="#f3f4f6" vertical={false} />
              <XAxis dataKey="month" axisLine={false} tickLine={false} tick={AXIS_TICK} />
              <YAxis axisLine={false} tickLine={false} tick={AXIS_TICK} width={52} tickFormatter={compact} />
              <Tooltip cursor={{ fill: '#f9fafb' }} contentStyle={TOOLTIP_STYLE}
                formatter={(v: number, name: string) => [pcs(v), name]} />
              {MOVEMENT_SERIES.map((s) => (
                <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={16} />
              ))}
            </BarChart>
          </ResponsiveContainer>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-600">
            {MOVEMENT_SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
                {s.label} <span className="font-semibold text-gray-900 tabular-nums">{total(s.key).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  )
}

function SulurStockByVariety({ varieties }: { varieties: SulurAnalytics['by_variety'] }) {
  const max = Math.max(1, ...varieties.map((v) => Math.max(v.available, v.min_stock_threshold)))
  return (
    <Panel title={tr("Stock by Variety")} subtitle={tr("Available sulur against each variety's minimum stock")}
      action={<PanelLink to="/admin/sulur/stock">{tr("Stock")}</PanelLink>}>
      {varieties.length === 0 ? (
        <EmptyState text={tr("No Sulur batches recorded yet.")} />
      ) : (
        <>
          <ul className="space-y-3.5">
            {varieties.map((v) => (
              <li key={v.variety}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-gray-900">{v.variety}</span>
                  <span className="text-xs text-gray-600 whitespace-nowrap tabular-nums">
                    <span className="font-semibold text-gray-900">{v.available.toLocaleString()}</span> {tr("pcs")}
                    {v.reserved > 0 && <> · {tr("{0} reserved", v.reserved.toLocaleString())}</>}
                  </span>
                </div>
                <div className="relative mt-1.5 h-2 rounded-full bg-gray-100"
                  title={tr("{0} available · minimum {1}", v.available.toLocaleString(), v.min_stock_threshold.toLocaleString())}>
                  <div className="h-full rounded-full" style={{ width: `${(v.available / max) * 100}%`, background: v.below_threshold ? '#d97706' : BRAND_GREEN }} />
                  <span className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-gray-700" style={{ left: `${(v.min_stock_threshold / max) * 100}%` }} aria-hidden />
                </div>
                {v.below_threshold && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-amber-800">
                    <AlertTriangle size={12} strokeWidth={2} /> {tr("Below minimum of {0} pcs", v.min_stock_threshold.toLocaleString())}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-4 text-xs text-gray-600">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BRAND_GREEN }} />{tr("Available")}</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-0.5 rounded bg-gray-700" />{tr("Minimum stock")}</span>
          </div>
        </>
      )}
    </Panel>
  )
}

function RecentSulurActivity({ rows, error, onRetry }: { rows: SulurMovement[] | null; error: string; onRetry: () => void }) {
  const navigate = useNavigate()
  const open = () => navigate('/admin/sulur/movements')
  return (
    <Panel
      className="xl:col-span-2"
      title={tr("Recent Sulur Activity")}
      subtitle={tr("Latest 5 stock movements. Select a row to open the movement log.")}
      action={<PanelLink to="/admin/sulur/movements">{tr("All movements")}</PanelLink>}
      flush
    >
      {error ? (
        <div className="px-5 pb-5"><SectionError text={error} onRetry={onRetry} /></div>
      ) : !rows ? (
        <div className="px-5 pb-5 space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-gray-100" />)}</div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-10">{tr("No Sulur movements recorded yet.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-y border-green-100 bg-green-50/60">
                {[[tr("Date"), ''], [tr("Batch"), ''], [tr("Movement"), ''], [tr("Quantity"), 'text-right'], [tr("Destination / plot"), ''], [tr("Recorded by"), '']].map(([h, cls]) => (
                  <th key={h} className={`text-left px-4 py-3 text-xs text-gray-700 font-semibold uppercase tracking-wide whitespace-nowrap ${cls}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} tabIndex={0} role="link" aria-label={tr("Open movement log for {0}", r.batch_code ?? r.batch_id)}
                  onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }}
                  className="border-b border-gray-100 last:border-0 cursor-pointer hover:bg-green-50/30 focus:outline-none focus-visible:bg-green-50/60 transition-colors">
                  <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap tabular-nums">{dayFmt(r.movement_date)}</td>
                  <td className="px-4 py-2.5 font-bold text-gray-900 whitespace-nowrap tabular-nums">{r.batch_code ?? `#${r.batch_id}`}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 text-gray-800">
                      <span className="h-2 w-2 rounded-full shrink-0" style={{ background: MOVEMENT_DOT[r.movement_type] ?? '#9ca3af' }} aria-hidden />
                      {MOVEMENT_LABEL[r.movement_type] ?? r.movement_type}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-gray-900 whitespace-nowrap tabular-nums">{pcs(r.quantity)}</td>
                  <td className="px-4 py-2.5 text-gray-700 min-w-[180px]">{r.destination_or_plot || '—'}</td>
                  <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{r.recorded_by_name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function NurseryReadiness({ stages }: { stages: SulurAnalytics['by_treatment'] }) {
  const byKey = Object.fromEntries(stages.map((s) => [s.name, s]))
  const rows = [
    ...TREATMENT_STAGES.map((t) => ({ ...t, batches: byKey[t.key]?.batches ?? 0, available: byKey[t.key]?.available ?? 0 })),
    // Any stage the form does not know yet still shows, under its raw name
    ...stages.filter((s) => !TREATMENT_STAGES.some((t) => t.key === s.name))
      .map((s) => ({ key: s.name, label: s.name.replace(/_/g, ' '), batches: s.batches, available: s.available })),
  ]
  const total = rows.reduce((s, r) => s + r.available, 0)
  return (
    <Panel title={tr("Nursery Readiness")} subtitle={tr("Available sulur by treatment stage")}>
      {total === 0 ? (
        <EmptyState text={tr("No available sulur in the nursery.")} />
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const pct = Math.round((r.available / total) * 100)
            return (
              <li key={r.key}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-gray-900">{r.label}</span>
                  <span className="text-xs text-gray-600 whitespace-nowrap tabular-nums">
                    <span className="font-semibold text-gray-900">{r.available.toLocaleString()}</span> {tr("pcs")} · {tr("{0} batch(es)", r.batches)}
                  </span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-gray-100" title={`${pct}%`}>
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: r.key === 'ready_to_plant' ? BRAND_GREEN : BRAND_SAGE }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

function SulurDetails({ data }: { data: SulurAnalytics }) {
  const [open, setOpen] = useState(false)
  const [movements, setMovements] = useState<SulurMovement[] | null>(null)
  const [error, setError] = useState('')

  const loadMovements = useCallback(() => {
    setError('')
    setMovements(null)
    apiClient.listSulurMovements(5)
      .then(setMovements)
      .catch((err) => setError(apiErrorMessage(err, tr("Failed to load recent Sulur movements."))))
  }, [])

  // Recent activity is fetched the first time the section is opened
  useEffect(() => { if (open && movements === null && !error) loadMovements() }, [open, movements, error, loadMovements])

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="sulur-details"
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left rounded-xl hover:bg-gray-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-900">{tr("Sulur Trends & Activity")}</h2>
          <p className="text-xs text-gray-500 mt-0.5">{tr("Stock movement, stock by variety, recent movements and nursery readiness · last 6 months")}</p>
        </div>
        <ChevronDown {...ICON} className={`shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id="sulur-details" className="border-t border-gray-100 bg-gray-50/50 p-4 space-y-4 rounded-b-xl">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <SulurMovementTrend trend={data.movement_trend} />
            <SulurStockByVariety varieties={data.by_variety} />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <RecentSulurActivity rows={movements} error={error} onRetry={loadMovements} />
            <NurseryReadiness stages={data.by_treatment} />
          </div>
        </div>
      )}
    </section>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const user = authService.getUser()
  // The dashboard is admin-only; quick actions open admin forms, so they follow the same rule
  const isAdmin = authService.isAdmin()

  const [hStats, setHStats]     = useState<HarvestStats | null>(null)
  const [tStats, setTStats]     = useState<TransportEfficiency | null>(null)
  const [wStats, setWStats]     = useState<WasteStats | null>(null)
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [phLoading, setPhLoading] = useState(true)
  const [phError, setPhError]   = useState('')

  const [sulur, setSulur]       = useState<SulurAnalytics | null>(null)
  const [sulurLoading, setSulurLoading] = useState(true)
  const [sulurError, setSulurError] = useState('')

  const [farmName, setFarmName] = useState<string | null>(null)

  // The two modules load independently, so one failing never hides the other
  const loadPostHarvest = useCallback(() => {
    setPhLoading(true)
    setPhError('')
    Promise.all([
      apiClient.getHarvestStats(),
      apiClient.getTransportEfficiency(),
      apiClient.getWasteStats(),
      apiClient.getAnalyticsOverview(6),
    ])
      .then(([h, t, w, o]) => { setHStats(h); setTStats(t); setWStats(w); setOverview(o) })
      .catch((err) => setPhError(apiErrorMessage(err, tr("Failed to load post-harvest data."))))
      .finally(() => setPhLoading(false))
  }, [])

  const loadSulur = useCallback(() => {
    setSulurLoading(true)
    setSulurError('')
    apiClient.getSulurAnalytics(6)
      .then(setSulur)
      .catch((err) => setSulurError(apiErrorMessage(err, tr("Failed to load Sulur Inventory data."))))
      .finally(() => setSulurLoading(false))
  }, [])

  useEffect(() => { loadPostHarvest(); loadSulur() }, [loadPostHarvest, loadSulur])

  useEffect(() => {
    // The greeting should not block or fail the dashboard
    apiClient.getSettings()
      .then((s) => {
        const name = s.farm_name?.trim()
        setFarmName(name && name !== UNCONFIGURED_FARM_NAME ? name : FALLBACK_FARM_NAME)
      })
      .catch(() => setFarmName(FALLBACK_FARM_NAME))
  }, [])

  const alerts: UnifiedAlert[] = [
    ...(sulur && !sulurError ? sulurAlerts(sulur) : []),
    ...(overview && !phError ? postHarvestAlerts(overview.alerts) : []),
  ]
  const unavailable: ModuleKey[] = [
    ...(sulurError ? ['sulur' as const] : []),
    ...(phError ? ['post_harvest' as const] : []),
  ]

  return (
    <AdminLayout>
      {/* High-priority post-harvest alerts, on login and each Dashboard visit (admin only) */}
      <AdminAlertsPopup />
      <div className="space-y-4 max-w-[1400px]">
        <WelcomeBanner name={user?.full_name || user?.username || 'there'} farmName={farmName} />

        {/* Module summaries side by side only where each keeps room for three readable figures */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
          <SulurOverview data={sulurError ? null : sulur} error={sulurError} onRetry={loadSulur} />
          <PostHarvestOverview hStats={hStats} tStats={tStats} wStats={wStats} overview={overview}
            error={phError} onRetry={loadPostHarvest} />
        </div>

        <div className={`grid grid-cols-1 gap-4 items-start ${isAdmin ? 'lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]' : ''}`}>
          <NeedsAttention alerts={alerts} loading={sulurLoading || phLoading} unavailable={unavailable} />
          {isAdmin && <QuickActions />}
        </div>

        {sulur && !sulurError && sulur.has_data && <SulurDetails data={sulur} />}
        {overview && !phError && <PostHarvestDetails overview={overview} />}
      </div>
    </AdminLayout>
  )
}
