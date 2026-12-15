import React, { useCallback, useEffect, useState } from 'react'
import AdminAlertsPopup from '../../components/agent/AdminAlertsPopup'
import { useNavigate } from 'react-router-dom'
import { BarChart, Bar, Cell, LabelList, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import AdminLayout from '../../components/layout/AdminLayout'
import { STAGE_OF } from '../../components/batch/LifecycleBadge'
import { apiClient, apiErrorMessage } from '../../services/api'
import { authService } from '../../services/auth'
import { ModuleKey } from '../../components/ui/ModuleScope'
import { AnalyticsOverview, HarvestStats, SulurAnalytics, TransportEfficiency } from '../../types'

import { tr, locale } from '../../i18n'

// Green and white: dark green for figures and bars, light green for the month in progress
const DEEP  = '#14532d'
const GREEN = '#166534'
const LIGHT = '#86efac'

const FARM_TIMEZONE = 'Asia/Kuala_Lumpur'
const FALLBACK_FARM_NAME = 'Seri Nenas Farm'
// What the Settings API returns when no farm name has been saved
const UNCONFIGURED_FARM_NAME = 'PineTrack Farm'

const AXIS_TICK = { fontSize: 11, fill: '#6b7280' }
const TOOLTIP_STYLE = { fontSize: 12, borderRadius: 8, border: '1px solid #dfe9e2', boxShadow: '0 1px 3px rgba(20,83,45,.07)' }

const kg = (n: number) => `${Math.round(n).toLocaleString()} kg`
const pcs = (n: number) => tr("{0} pcs", n.toLocaleString())

/** Every dashboard card: white, faint green-tinted border, soft green shadow */
const CARD = 'rounded-2xl border border-[#dfe9e2] bg-white shadow-[0_1px_3px_rgba(20,83,45,.07)] min-w-0'

// ── Shared building blocks ───────────────────────────────────────────────────

function CardLink({ to, children }: { to: string; children: React.ReactNode }) {
  const navigate = useNavigate()
  return (
    <button onClick={() => navigate(to)}
      className="inline-flex items-center gap-0.5 whitespace-nowrap rounded text-xs font-medium text-green-800 hover:text-green-900 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
      {children} <ChevronRight size={14} strokeWidth={1.75} />
    </button>
  )
}

function Card({ title, subtitle, action, children, className = '' }: {
  title: string; subtitle?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string
}) {
  return (
    <section className={`${CARD} flex flex-col p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-gray-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="mt-4 flex-1 min-h-0">{children}</div>
    </section>
  )
}

function SectionError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <AlertTriangle size={16} strokeWidth={1.75} className="shrink-0" />
      <span className="flex-1 min-w-0">{text}</span>
      <button onClick={onRetry} className="flex items-center gap-1.5 font-medium hover:underline">
        <RefreshCw size={14} strokeWidth={1.75} /> {tr("Try again")}
      </button>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="flex h-full min-h-[140px] items-center justify-center text-center text-sm text-gray-500">{text}</div>
}

// ── 1. Welcome banner ────────────────────────────────────────────────────────

function farmGreeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: FARM_TIMEZONE }).format(now))
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const date = now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: FARM_TIMEZONE })
  return { part, date }
}

/** Faint pineapple plant (fan of leaves from the base) and field rows, behind the banner text */
function BannerPlant() {
  return (
    <svg className="pointer-events-none absolute bottom-0 right-6 hidden h-full w-64 sm:block" style={{ opacity: 0.28 }}
      viewBox="0 0 256 120" fill="none" aria-hidden>
      <g stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round">
        <path d="M196 120 C190 92 176 70 150 52" />
        <path d="M200 120 C198 88 192 58 180 26" />
        <path d="M204 120 C206 86 212 52 226 14" />
        <path d="M208 120 C216 94 232 74 254 62" />
        <path d="M194 120 C178 104 158 98 132 98" />
        <path d="M210 120 C226 106 242 102 256 104" />
        <path d="M202 120 C202 90 202 60 203 4" />
      </g>
      <g fill="#ffffff">
        {[0, 1, 2, 3, 4, 5].map((i) => <circle key={`a${i}`} cx={10 + i * 22} cy={112} r="1.6" />)}
        {[0, 1, 2, 3, 4].map((i) => <circle key={`b${i}`} cx={21 + i * 22} cy={101} r="1.3" />)}
      </g>
    </svg>
  )
}

/** Glass chip in the banner; never wraps */
function BannerChip({ dot, children }: { dot: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-white/[0.18] bg-white/[0.12] px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />
      {children}
    </span>
  )
}

function WelcomeBanner({ name, farmName, highCount, toGrade }: {
  name: string; farmName: string | null
  /** Same count as the Needs your attention header; null while loading */
  highCount: number | null
  /** Batches still at "Needs grading" (Harvest page rule); null while loading or unavailable */
  toGrade: number | null
}) {
  const { part, date } = farmGreeting(new Date())
  return (
    <section className="relative overflow-hidden rounded-2xl text-white shadow-[0_8px_24px_-12px_rgba(20,83,45,.55)]"
      style={{ background: `linear-gradient(120deg, ${DEEP} 0%, ${GREEN} 55%, #2f7d4f 100%)`, padding: '20px 28px' }}>
      <BannerPlant />
      <div className="relative flex items-center justify-between gap-6">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-green-100/80">{date}</p>
          <h1 className="mt-1 text-[28px] font-bold leading-tight">
            {tr(part === 'morning' ? 'Good morning, {0}' : part === 'afternoon' ? 'Good afternoon, {0}' : 'Good evening, {0}', name)}
          </h1>
          <p className="mt-1 text-sm text-green-50/90">
            {tr("Welcome to")}{' '}
            <span className="font-semibold" style={{ color: '#d9f99d' }}>{farmName ?? '…'}</span>.
            {' '}{tr("Here is what is happening at your farm today.")}
          </p>
        </div>
        <div className="hidden shrink-0 flex-col items-end gap-2 md:flex lg:flex-row lg:items-center">
          {highCount !== null && (
            <BannerChip dot="#fca5a5">
              {highCount === 0 ? tr("No high-priority alerts")
                : highCount === 1 ? tr("1 high-priority alert") : tr("{0} high-priority alerts", highCount)}
            </BannerChip>
          )}
          {!!toGrade && (
            <BannerChip dot="#d9f99d">
              {toGrade === 1 ? tr("1 batch needs grading") : tr("{0} batches need grading", toGrade)}
            </BannerChip>
          )}
        </div>
      </div>
    </section>
  )
}

// ── 2. Module cards ──────────────────────────────────────────────────────────

/** One figure: grey label, big dark-green value that never wraps, grey sub-line */
function Figure({ label, value, sub, onClick }: { label: string; value: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className="-m-2 min-w-0 rounded-lg p-2 text-left transition-colors hover:bg-green-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
      <span className="block text-xs text-gray-500">{label}</span>
      <span className="mt-1 block whitespace-nowrap text-2xl font-bold leading-tight tabular-nums" style={{ color: DEEP }}>{value}</span>
      <span className="mt-0.5 block text-xs text-gray-500">{sub}</span>
    </button>
  )
}

function FigureRow({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-3">{children}</div>
}

function FigureSkeletons() {
  return (
    <FigureRow>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2">
          <div className="h-3 w-20 animate-pulse rounded bg-gray-100" />
          <div className="h-7 w-28 animate-pulse rounded bg-gray-100" />
          <div className="h-3 w-16 animate-pulse rounded bg-gray-100" />
        </div>
      ))}
    </FigureRow>
  )
}

function SulurCard({ data, error, onRetry }: { data: SulurAnalytics | null; error: string; onRetry: () => void }) {
  const navigate = useNavigate()
  const toStock = () => navigate('/admin/sulur/stock')
  let body: React.ReactNode
  if (error) body = <SectionError text={error} onRetry={onRetry} />
  else if (!data) body = <FigureSkeletons />
  else if (!data.has_data) body = <EmptyState text={tr("No Sulur batches recorded yet. Figures appear once batches are added.")} />
  else {
    const { totals } = data
    body = (
      <FigureRow>
        <Figure label={tr("Available sulur")} value={pcs(totals.available)}
          sub={data.batches === 1 ? tr("1 batch") : tr("{0} batches", data.batches)} onClick={toStock} />
        <Figure label={tr("Planted and reserved")} value={pcs(totals.planted + totals.reserved)}
          sub={tr("{0} planted", totals.planted.toLocaleString())} onClick={() => navigate('/admin/sulur/movements')} />
        <Figure label={tr("Certified batches")} value={tr("{0} of {1}", data.certified_batches, data.batches)}
          sub={tr("{0} awaiting", data.alerts.uncertified_batches)} onClick={toStock} />
      </FigureRow>
    )
  }
  return (
    <Card title={tr("Sulur Inventory")} action={<CardLink to="/admin/sulur/stock">{tr("Stock and batches")}</CardLink>}>
      {body}
    </Card>
  )
}

function PostHarvestCard({ hStats, tStats, overview, error, onRetry }: {
  hStats: HarvestStats | null; tStats: TransportEfficiency | null; overview: AnalyticsOverview | null
  error: string; onRetry: () => void
}) {
  const navigate = useNavigate()
  let body: React.ReactNode
  if (error) body = <SectionError text={error} onRetry={onRetry} />
  else if (!hStats || !tStats || !overview) body = <FigureSkeletons />
  else {
    const cur = overview.kpis.current
    // Collections and deliveries are counted separately; a collected pickup is never a delivery
    const pk = tStats.by_arrangement?.buyer_pickup
    const dv = tStats.by_arrangement?.farm_delivery
    const done = (pk?.completed ?? 0) + (dv?.completed ?? tStats.delivered)
    const live = (pk ? pk.total - pk.cancelled : 0) + (dv ? dv.total - dv.cancelled : tStats.total_transports)
    body = (
      <FigureRow>
        <Figure label={tr("Total harvested")} value={kg(hStats.total_quantity_kg)}
          sub={hStats.total_harvests === 1 ? tr("1 batch") : tr("{0} batches", hStats.total_harvests)} onClick={() => navigate('/harvest')} />
        <Figure label={tr("Marketable")}
          value={cur.marketable_yield_percent != null ? `${cur.marketable_yield_percent}%` : '—'}
          sub={cur.graded_batches ? tr("last {0} days", overview.kpis.period_days) : tr("No graded batches in this period")}
          onClick={() => navigate('/harvest')} />
        <Figure label={tr("Pickups and deliveries")} value={tr("{0} of {1}", done, live)} sub={tr("done")}
          onClick={() => navigate('/transport')} />
      </FigureRow>
    )
  }
  return (
    <Card title={tr("Post-Harvest")} action={<CardLink to="/harvest">{tr("Harvest management")}</CardLink>}>
      {body}
    </Card>
  )
}

// ── 3. Needs your attention ──────────────────────────────────────────────────

type Alert = AnalyticsOverview['alerts'][number]
type Priority = 'high' | 'medium' | 'low'

interface UnifiedAlert {
  key: string
  module: ModuleKey
  priority: Priority
  msg: string
  link: string | null
  linkLabel: string
  rank: number
}

const PRIORITY_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 }
const PRIORITY_LABEL: Record<Priority, string> = {
  high: tr("High priority"), medium: tr("Medium priority"), low: tr("Low priority"),
}
const MODULE_TAG: Record<ModuleKey, string> = { sulur: tr("Sulur"), post_harvest: tr("Post-harvest") }

/**
 * Rank and destination for each alert the backend raises. The link is the backend's own,
 * narrowed to a filtered list only where the filter means exactly the same thing as the alert.
 */
function describeAlert(a: Alert): { rank: number; link: string | null; linkLabel: string } {
  const msg = a.msg.toLowerCase()
  const module = (link: string | null) =>
    ({ '/transport': tr("Transport"), '/schedule': tr("Scheduling"), '/harvest': tr("Harvest"), '/waste': tr("Waste") } as Record<string, string>)[(link ?? '').split('?')[0]] ?? tr("Open")
  const base = { link: a.link, linkLabel: module(a.link) }
  if (a.level === 'warning') {
    if (msg.includes('past their scheduled')) return { ...base, rank: 0 }
    if (msg.includes('reassignment'))         return { ...base, rank: 1 }
    if (msg.includes('overdue'))              return { ...base, rank: 1 }
    if (msg.includes('spoilage'))             return { ...base, rank: 2 }
    if (msg.includes('rejection'))            return { ...base, rank: 3 }
    return { ...base, rank: 4 }
  }
  if (a.level === 'info') {
    if (msg.includes('not yet confirmed')) return { ...base, rank: 9 }
    if (msg.includes('high-priority'))     return { ...base, rank: 9 }
    if (msg.includes('graded'))     return { ...base, rank: 10 }
    if (msg.includes('in transit')) return { rank: 11, link: '/transport?status=in_transit', linkLabel: tr("Transport") }
    return { ...base, rank: 12 }
  }
  return { ...base, rank: 20 }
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
  const stock = { module: 'sulur' as const, link: '/admin/sulur/stock', linkLabel: tr("Stock") }
  const out: UnifiedAlert[] = s.by_variety.filter((v) => v.below_threshold).map((v) => {
    const empty = v.available === 0
    return {
      ...stock,
      key: `sulur-low-${v.variety}`,
      priority: empty ? 'high' : 'medium',
      rank: empty ? 0 : 5,
      msg: empty
        ? tr("{0} sulur stock is used up (minimum {1} pcs).", v.variety, v.min_stock_threshold.toLocaleString())
        : tr("{0} sulur stock is below minimum: {1} of {2} pcs available.", v.variety, v.available.toLocaleString(), v.min_stock_threshold.toLocaleString()),
    }
  })
  if (s.alerts.aging_batches) {
    out.push({ ...stock, key: 'sulur-aging', priority: 'medium', rank: 6,
      msg: tr("{0} sulur batch(es) raw or curing for over 14 days.", s.alerts.aging_batches) })
  }
  if (s.alerts.uncertified_batches) {
    out.push({ ...stock, key: 'sulur-uncertified', priority: 'low', rank: 10,
      msg: tr("{0} sulur batch(es) with stock awaiting quality certification.", s.alerts.uncertified_batches) })
  }
  return out
}

/** Alerts listed before "View all" */
const ALERTS_SHOWN = 4

const sortAlerts = (alerts: UnifiedAlert[]) =>
  [...alerts].sort((x, y) => PRIORITY_ORDER[x.priority] - PRIORITY_ORDER[y.priority] || x.rank - y.rank)

/**
 * The top alerts by priority, with at least one from each module that has any: a module left
 * out takes the place of the lowest alert from a module that has more than one in the list.
 */
function topAlerts(sorted: UnifiedAlert[], n: number): UnifiedAlert[] {
  const picked = sorted.slice(0, n)
  for (const module of ['post_harvest', 'sulur'] as const) {
    if (picked.some((a) => a.module === module)) continue
    const best = sorted.find((a) => a.module === module)
    if (!best) continue
    for (let i = picked.length - 1; i >= 0; i--) {
      if (picked.filter((a) => a.module === picked[i].module).length > 1) { picked[i] = best; break }
    }
  }
  return sortAlerts(picked)
}

const highCountOf = (alerts: UnifiedAlert[]) => alerts.filter((a) => a.priority === 'high').length

function NeedsAttention({ alerts, loading, unavailable }: {
  alerts: UnifiedAlert[]
  loading: boolean
  /** Modules whose alerts could not be loaded */
  unavailable: ModuleKey[]
}) {
  const navigate = useNavigate()
  const [showAll, setShowAll] = useState(false)
  const sorted = sortAlerts(alerts)
  const visible = showAll ? sorted : topAlerts(sorted, ALERTS_SHOWN)
  const high = highCountOf(alerts)

  return (
    <section className={`${CARD} flex flex-col`}>
      <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-5">
        <h2 className="text-[15px] font-semibold text-gray-900">{tr("Needs your attention")}</h2>
        {high > 0 && (
          <span className="whitespace-nowrap rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200">
            {tr("{0} high priority", high)}
          </span>
        )}
      </div>
      {unavailable.length > 0 && (
        <p className="mx-5 mb-3 text-xs text-red-700">
          {tr("Alerts unavailable for: {0}. See the error above.", unavailable.map((m) => MODULE_TAG[m]).join(', '))}
        </p>
      )}
      {sorted.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-gray-500">
          {loading ? tr("Checking both modules…") : tr("No alerts right now. Both modules are on track.")}
        </p>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-gray-100 border-t border-gray-100">
            {visible.map(({ key, link, linkLabel, module, priority, msg }) => {
              const body = (
                <>
                  <span className={`h-2 w-2 shrink-0 rounded-full ${priority === 'high' ? 'bg-red-500' : 'bg-gray-400'}`} aria-hidden />
                  <span className="sr-only">{PRIORITY_LABEL[priority]}:</span>
                  <span className="min-w-0 flex-1 text-sm leading-snug text-gray-900">{msg}</span>
                  <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 sm:inline">
                    {MODULE_TAG[module]}
                  </span>
                  {link && (
                    <span className="inline-flex w-[5.5rem] shrink-0 items-center justify-end gap-0.5 whitespace-nowrap text-xs font-medium text-gray-700 group-hover:text-green-800">
                      {linkLabel} <ChevronRight size={14} strokeWidth={1.75} />
                    </span>
                  )}
                </>
              )
              return (
                <li key={key}>
                  {link ? (
                    <button onClick={() => navigate(link)}
                      className="group flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-green-50/40 focus:outline-none focus-visible:bg-green-50/60">
                      {body}
                    </button>
                  ) : (
                    <div className="flex items-center gap-3 px-5 py-3">{body}</div>
                  )}
                </li>
              )
            })}
          </ul>
          {sorted.length > ALERTS_SHOWN && (
            <div className="border-t border-gray-100 px-5 py-3">
              <button type="button" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}
                className="inline-flex items-center gap-1 rounded text-xs font-medium text-green-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
                {showAll ? tr("Show top {0} only", ALERTS_SHOWN) : tr("View all {0} alerts", sorted.length)}
                <ChevronDown size={14} strokeWidth={1.75} className={`transition-transform motion-reduce:transition-none ${showAll ? 'rotate-180' : ''}`} />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

// ── Quick actions ────────────────────────────────────────────────────────────

/** Each opens the module's existing form (through its ?new=1 hook) or screen; no forms are duplicated here */
const QUICK_ACTION_GROUPS: { label: string; actions: { label: string; path: string }[] }[] = [
  { label: tr("Sulur"), actions: [
    { label: tr("Add sulur batch"), path: '/admin/sulur/stock?new=1' },
    { label: tr("Record movement"), path: '/admin/sulur/movements' },
  ] },
  { label: tr("Post-harvest"), actions: [
    { label: tr("New harvest"),   path: '/harvest?new=1' },
    { label: tr("New transport"), path: '/transport?new=1' },
    { label: tr("Assign task"),   path: '/schedule?new=1' },
    { label: tr("Log waste"),     path: '/waste?new=1' },
  ] },
]

function QuickActions() {
  const navigate = useNavigate()
  return (
    <Card title={tr("Quick actions")}>
      <div className="space-y-4">
        {QUICK_ACTION_GROUPS.map((g) => (
          <div key={g.label}>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">{g.label}</p>
            <div className="grid grid-cols-2 gap-2">
              {g.actions.map((a) => (
                <button key={a.label} onClick={() => navigate(a.path)}
                  className="min-h-[40px] rounded-lg border border-[#dfe9e2] bg-white px-3 py-2 text-left text-sm font-medium text-gray-800 transition-colors hover:border-green-700/60 hover:bg-green-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 motion-reduce:transition-none">
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

// ── 4. Charts ────────────────────────────────────────────────────────────────

function SulurStockByVariety({ data }: { data: SulurAnalytics | null }) {
  const varieties = data?.has_data ? data.by_variety : []
  const max = Math.max(1, ...varieties.map((v) => Math.max(v.available, v.min_stock_threshold)))
  return (
    <Card title={tr("Sulur stock by variety")} subtitle={tr("Available pcs. The grey tick marks the minimum stock.")}
      action={<CardLink to="/admin/sulur/stock">{tr("Stock")}</CardLink>}>
      {!data ? (
        <div className="space-y-4">{[0, 1, 2].map((i) => <div key={i} className="h-7 animate-pulse rounded bg-gray-100" />)}</div>
      ) : varieties.length === 0 ? (
        <EmptyState text={tr("No Sulur batches recorded yet.")} />
      ) : (
        <ul className="space-y-3">
          {varieties.map((v) => (
            <li key={v.variety}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 font-medium text-gray-900">
                  {v.variety}
                  {v.below_threshold && <span className="ml-2 text-xs font-medium text-red-600">{tr("Below minimum")}</span>}
                </span>
                <span className="whitespace-nowrap text-xs tabular-nums text-gray-700">{pcs(v.available)}</span>
              </div>
              <div className="relative mt-1.5 h-2 rounded-full bg-gray-100"
                title={tr("{0} available · minimum {1}", v.available.toLocaleString(), v.min_stock_threshold.toLocaleString())}>
                <div className="h-full rounded-full" style={{ width: `${(v.available / max) * 100}%`, background: GREEN }} />
                <span className="absolute -bottom-1 -top-1 w-0.5 rounded bg-gray-500"
                  style={{ left: `${(v.min_stock_threshold / max) * 100}%` }} aria-hidden />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function HarvestVolume({ overview }: { overview: AnalyticsOverview | null }) {
  // One entry per month, oldest first, ending with the current month (zero months included)
  const trend = overview?.harvest_trend ?? []
  const data = trend.map((m, i) => ({ ...m, current: i === trend.length - 1 }))
  const hasData = data.some((m) => m.kg > 0)
  return (
    <Card title={tr("Harvest volume")}
      subtitle={tr("Kilograms per month, last {0} months. *Current month", trend.length || 6)}
      action={<CardLink to="/analytics">{tr("Analytics")}</CardLink>}>
      {!overview ? (
        <div className="h-48 animate-pulse rounded bg-gray-100" />
      ) : !hasData ? (
        <EmptyState text={tr("No harvests recorded in the last {0} months.", trend.length)} />
      ) : (
        <div className="h-48" role="img" aria-label={tr("Harvest volume")}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 18, right: 4, bottom: 0, left: 4 }}>
              <XAxis dataKey="month" axisLine={{ stroke: '#e5e7eb' }} tickLine={false} tick={AXIS_TICK}
                tickFormatter={(m: string, i: number) => (data[i]?.current ? `${m}*` : m)} />
              {/* Hidden axis, kept so bars always start at zero */}
              <YAxis hide domain={[0, 'auto']} />
              <Tooltip
                cursor={{ fill: '#f0fdf4' }}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(m: string) => (data.find((d) => d.month === m)?.current ? tr("{0} (month in progress)", m) : m)}
                formatter={(v: number, _n, item) => [
                  tr("{0} kg from {1} batch{2}", v.toLocaleString(), item.payload.batches, item.payload.batches === 1 ? '' : 'es'),
                  tr("Harvested"),
                ]}
              />
              <Bar dataKey="kg" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false}>
                {data.map((m) => <Cell key={m.month} fill={m.current ? LIGHT : GREEN} />)}
                <LabelList dataKey="kg" position="top" style={{ fontSize: 10, fill: '#4b5563' }}
                  formatter={(v: number) => (v > 0 ? `${Math.round(v).toLocaleString()} kg` : '')} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const user = authService.getUser()

  const [hStats, setHStats]     = useState<HarvestStats | null>(null)
  const [tStats, setTStats]     = useState<TransportEfficiency | null>(null)
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [phLoading, setPhLoading] = useState(true)
  const [phError, setPhError]   = useState('')

  const [sulur, setSulur]       = useState<SulurAnalytics | null>(null)
  const [sulurLoading, setSulurLoading] = useState(true)
  const [sulurError, setSulurError] = useState('')

  const [toGrade, setToGrade]   = useState<number | null>(null)
  const [farmName, setFarmName] = useState<string | null>(null)

  // The two modules load independently, so one failing never hides the other
  const loadPostHarvest = useCallback(() => {
    setPhLoading(true)
    setPhError('')
    Promise.all([
      apiClient.getHarvestStats(),
      apiClient.getTransportEfficiency(),
      apiClient.getAnalyticsOverview(6),
    ])
      .then(([h, t, o]) => { setHStats(h); setTStats(t); setOverview(o) })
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
    // Same rule as the Harvest page's "Needs grading" filter; the chip is simply hidden if this fails
    apiClient.getBatchOverview()
      .then((items) => setToGrade(items.filter((b) => STAGE_OF[b.lifecycle_status] === 'recorded').length))
      .catch(() => setToGrade(null))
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
  const alertsLoading = sulurLoading || phLoading

  return (
    <AdminLayout>
      {/* High-priority post-harvest alerts, on login and each Dashboard visit (admin only) */}
      <AdminAlertsPopup />
      <div className="mx-auto max-w-[1400px] space-y-4">
          <WelcomeBanner name={user?.full_name || user?.username || 'there'} farmName={farmName}
            highCount={alertsLoading ? null : highCountOf(alerts)} toGrade={toGrade} />

          {/* Side by side only where each card keeps room for three figures on one line */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <SulurCard data={sulurError ? null : sulur} error={sulurError} onRetry={loadSulur} />
            <PostHarvestCard hStats={hStats} tStats={tStats} overview={overview} error={phError} onRetry={loadPostHarvest} />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
            <NeedsAttention alerts={alerts} loading={alertsLoading} unavailable={unavailable} />
            <QuickActions />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SulurStockByVariety data={sulurError ? null : sulur} />
            <HarvestVolume overview={phError ? null : overview} />
          </div>
      </div>
    </AdminLayout>
  )
}
