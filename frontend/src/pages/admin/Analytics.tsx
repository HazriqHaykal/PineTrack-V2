import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  BarChart, Bar, Cell, LabelList, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import { AlertTriangle, Layers } from 'lucide-react'
import AdminLayout, { AdminPageHeader } from '../../components/layout/AdminLayout'
import { apiClient, apiErrorMessage, saveBlob } from '../../services/api'
import { GRADES } from '../../components/batch/GradeBadge'
import { causeLabel } from '../../components/waste/wasteMeta'
import { AnalyticsOverview, PeriodKpis, Plot, SulurAnalytics, WasteStats } from '../../types'
import {
  CARD, Card, Empty, ExportMenu, GREEN, HBarList, KpiTile, SectionTabs, SegmentedSwitch, StatRows, TOOLTIP_STYLE,
} from '../../components/analytics/AnalyticsParts'
import { tr, trEnum } from '../../i18n'

/*
 * Analytics: one module and one section at a time. Every number comes from the
 * endpoints the page already used (plus GET /plots for per-plot totals); nothing
 * is redefined here. Each card says which period it covers.
 */

type ModuleKey = 'post_harvest' | 'sulur'
type Months = 3 | 6 | 12

const SECTIONS: Record<ModuleKey, { value: string; label: string }[]> = {
  post_harvest: [
    { value: 'harvest', label: tr("Harvest") },
    { value: 'quality', label: tr("Quality") },
    { value: 'waste', label: tr("Waste") },
    { value: 'transport', label: tr("Transport") },
  ],
  sulur: [
    { value: 'stock', label: tr("Stock") },
    { value: 'movements', label: tr("Movements") },
  ],
}

const PERIODS: { months: Months; label: string }[] = [
  { months: 3, label: tr("Last 3 months") },
  { months: 6, label: tr("Last 6 months") },
  { months: 12, label: tr("Last 12 months") },
]

const PDFS = [
  { type: 'harvest', label: tr("Harvest report") },
  { type: 'transport', label: tr("Transport report") },
  { type: 'waste', label: tr("Waste report") },
]

const AXIS = { fontSize: 11, fill: '#6b7280' }
/** Legend text stays dark grey; only the dot carries the series colour */
const legendText = (v: string) => <span style={{ color: '#374151' }}>{v}</span>
const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 })
const kg = (v: number) => tr("{0} kg", num(v))
const pcs = (v: number) => tr("{0} pcs", v.toLocaleString())
const batchCount = (n: number) => (n === 1 ? tr("1 batch") : tr("{0} batches", n))
const pretty = (s: string) => trEnum(s).replace(/^\w/, (c) => c.toUpperCase())
const sum = <T,>(rows: T[], f: (r: T) => number) => Math.round(rows.reduce((s, r) => s + (f(r) || 0), 0) * 100) / 100

/** The same change rule the old KPI table used: rounded to 0.1, coloured by which way is better */
function change(cur: number | null, prev: number | null, unit: string, higherIsBetter: boolean) {
  if (cur === null || prev === null) return null
  const diff = Math.round((cur - prev) * 10) / 10
  if (diff === 0) return { text: tr("No change"), good: true }
  return { text: `${diff > 0 ? '+' : ''}${diff}${unit}`, good: (diff > 0) === higherIsBetter }
}

export default function AnalyticsPage() {
  // ── Module and section, kept in the URL; old ?scope= links still open the right module
  const [params, setParams] = useSearchParams()
  const rawModule = params.get('module') ?? (params.get('scope') === 'sulur' ? 'sulur' : null)
  const module: ModuleKey = rawModule === 'sulur' ? 'sulur' : 'post_harvest'
  const sections = SECTIONS[module]
  const section = sections.some((s) => s.value === params.get('section')) ? params.get('section')! : sections[0].value

  const setModule = (m: ModuleKey) => {
    const next = new URLSearchParams(params)
    next.delete('scope')
    next.set('module', m)
    next.delete('section')
    setParams(next)
  }
  const setSection = (s: string) => {
    const next = new URLSearchParams(params)
    next.delete('scope')
    next.set('module', module)
    next.set('section', s)
    setParams(next)
  }

  const [months, setMonths] = useState<Months>(6)
  const [overview, setOverview] = useState<{ months: Months; data: AnalyticsOverview } | null>(null)
  const [sulur, setSulur] = useState<{ months: Months; data: SulurAnalytics } | null>(null)
  const [wasteStats, setWasteStats] = useState<WasteStats | null>(null)
  const [plots, setPlots] = useState<Plot[] | null>(null)
  const [error, setError] = useState('')
  const [sulurError, setSulurError] = useState('')
  const [sideError, setSideError] = useState({ waste: false, plots: false })

  // Each module's data is loaded when it is shown, and again when the period changes
  useEffect(() => {
    if (module !== 'post_harvest' || overview?.months === months) return
    let live = true
    apiClient.getAnalyticsOverview(months)
      .then((data) => { if (live) { setOverview({ months, data }); setError('') } })
      .catch((err) => live && setError(apiErrorMessage(err, tr("Failed to load analytics."))))
    return () => { live = false }
  }, [module, months, overview?.months])

  useEffect(() => {
    if (module !== 'sulur' || sulur?.months === months) return
    let live = true
    apiClient.getSulurAnalytics(months)
      .then((data) => { if (live) { setSulur({ months, data }); setSulurError('') } })
      .catch((err) => live && setSulurError(apiErrorMessage(err, tr("Failed to load Sulur analytics."))))
    return () => { live = false }
  }, [module, months, sulur?.months])

  useEffect(() => {
    if (module === 'post_harvest' && section === 'waste' && !wasteStats && !sideError.waste) {
      apiClient.getWasteStats().then(setWasteStats).catch(() => setSideError((e) => ({ ...e, waste: true })))
    }
    if (module === 'post_harvest' && section === 'harvest' && !plots && !sideError.plots) {
      apiClient.listPlots(true).then(setPlots).catch(() => setSideError((e) => ({ ...e, plots: true })))
    }
  }, [module, section, wasteStats, plots, sideError])

  // PDFs are unchanged: the same three reports, last 30 days
  const handleExport = async (type: string) => {
    try {
      const blob = await apiClient.downloadReport(type)
      saveBlob(blob, `pinetrack-${type}-report.pdf`)
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err, tr("Failed to generate the report.")))
    }
  }

  const ov = overview?.data ?? null
  // The period the loaded charts cover (may lag the selector for a moment while loading)
  const ovMonths = overview?.months ?? months
  const su = sulur?.data ?? null
  const suMonths = sulur?.months ?? months

  return (
    <AdminLayout>
      <div className="mx-auto max-w-[1400px]">
        <AdminPageHeader
          title={tr("Analytics")}
          subtitle={tr("Performance insights for each module")}
          actions={
            <>
              <label className="sr-only" htmlFor="analytics-period">{tr("Period")}</label>
              <select id="analytics-period" value={months} onChange={(e) => setMonths(Number(e.target.value) as Months)}
                className="min-h-[44px] rounded-xl border border-[#dfe9e2] bg-white pl-3 pr-8 text-sm font-semibold text-gray-800 shadow-[0_1px_3px_rgba(20,83,45,.07)] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
                {PERIODS.map((p) => <option key={p.months} value={p.months}>{p.label}</option>)}
              </select>
              {module === 'post_harvest' && <ExportMenu items={PDFS} onExport={handleExport} />}
            </>
          }
        />

        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-[#dfe9e2]">
          <div className="pb-3">
            <SegmentedSwitch label={tr("Module")} value={module} onChange={setModule} options={[
              { value: 'post_harvest', label: tr("Post-Harvest") },
              { value: 'sulur', label: tr("Sulur Inventory") },
            ]} />
          </div>
          <SectionTabs label={tr("Section")} value={section} onChange={setSection} options={sections} />
        </div>

        {module === 'post_harvest' && error && <ErrorBox text={error} />}
        {module === 'sulur' && sulurError && <ErrorBox text={sulurError} />}

        {module === 'post_harvest' ? (
          <>
            <PostHarvestKpis kpis={ov?.kpis ?? null} />
            {section === 'harvest' && <HarvestSection ov={ov} months={ovMonths} plots={plots} plotsFailed={sideError.plots} />}
            {section === 'quality' && <QualitySection ov={ov} months={ovMonths} />}
            {section === 'waste' && <WasteSection ov={ov} months={ovMonths} stats={wasteStats} statsFailed={sideError.waste} />}
            {section === 'transport' && <TransportSection ov={ov} months={ovMonths} />}
          </>
        ) : (
          <>
            <SulurKpis data={su} />
            {su && !su.has_data ? <SulurEmpty /> : (
              <>
                {section === 'stock' && <StockSection data={su} />}
                {section === 'movements' && <MovementsSection data={su} months={suMonths} />}
              </>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  )
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div className="mb-5 flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-800">
      <AlertTriangle size={15} className="shrink-0 text-gray-500" /> {text}
    </div>
  )
}

function Caption({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{children}</p>
}

function TwoCards({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">{children}</div>
}

function Loading() {
  return <Empty>{tr("Loading…")}</Empty>
}

// ── Post-Harvest ─────────────────────────────────────────────────────────────

function PostHarvestKpis({ kpis }: { kpis: AnalyticsOverview['kpis'] | null }) {
  const c: PeriodKpis | undefined = kpis?.current
  const p: PeriodKpis | undefined = kpis?.previous
  // The change line appears only when the previous 30 days have data for that figure
  const prevHarvest = !!p && p.harvest_batches > 0
  // No deliveries in a period gives 0% and 0 days; any delivery makes one of them non-zero
  const prevTransport = !!p && (p.on_time_rate_percent > 0 || p.avg_delivery_delay_days > 0)

  return (
    <div className="mb-5">
      <Caption>{tr("Last 30 days")}</Caption>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label={tr("Total harvested")} value={c ? kg(c.harvest_volume_kg) : '—'}
          sub={c ? batchCount(c.harvest_batches) : undefined}
          change={c && p && prevHarvest ? change(c.harvest_volume_kg, p.harvest_volume_kg, ' kg', true) : null} />
        <KpiTile label={tr("Marketable yield")}
          value={c?.marketable_yield_percent != null ? `${c.marketable_yield_percent}%` : '—'}
          sub={c ? (c.marketable_yield_percent != null
            ? tr("{0} marketable, {1} graded", kg(c.marketable_kg), c.graded_batches)
            : tr("No graded batches")) : undefined}
          change={c && p && p.marketable_yield_percent != null ? change(c.marketable_yield_percent, p.marketable_yield_percent, ' pts', true) : null} />
        <KpiTile label={tr("Waste rate")} value={c ? `${c.waste_rate_percent}%` : '—'}
          sub={c ? tr("{0} recorded", kg(c.waste_kg)) : undefined}
          change={c && p && prevHarvest ? change(c.waste_rate_percent, p.waste_rate_percent, ' pts', false) : null} />
        <KpiTile label={tr("Transport on time")} value={c ? `${c.on_time_rate_percent}%` : '—'}
          sub={c ? tr("average delay {0} days", c.avg_delivery_delay_days) : undefined}
          change={c && p && prevTransport ? change(c.on_time_rate_percent, p.on_time_rate_percent, ' pts', true) : null} />
      </div>
    </div>
  )
}

function HarvestSection({ ov, months, plots, plotsFailed }: {
  ov: AnalyticsOverview | null; months: Months; plots: Plot[] | null; plotsFailed: boolean
}) {
  const trend = (ov?.harvest_trend ?? []).map((m, i, all) => ({
    ...m, label: i === all.length - 1 ? `${m.month}*` : m.month,
  }))
  const lastTwo = trend.slice(-2)
  const plotRows = (plots ?? []).filter((p) => p.harvested_kg > 0).map((p) => ({
    key: String(p.id), label: p.name, value: p.harvested_kg,
    detail: `${kg(p.harvested_kg)} · ${batchCount(p.batch_count)}`,
  }))

  return (
    <TwoCards>
      <Card title={tr("Harvest volume over time")}
        sub={tr("Kilograms per month, last {0} months · *current month", months)}
        footer={ov && lastTwo.length === 2 ? tr("{0}: {1} · {2}: {3} so far",
          lastTwo[0].month, batchCount(lastTwo[0].batches), lastTwo[1].month, batchCount(lastTwo[1].batches)) : undefined}>
        {!ov ? <Loading /> : (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={trend} margin={{ top: 20, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eef2ef" vertical={false} />
              <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS} tickFormatter={(v: number) => v.toLocaleString()} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: '#f0fdf4' }}
                formatter={(v: number) => [kg(v), tr("Harvested")]} />
              <Bar dataKey="kg" radius={[4, 4, 0, 0]} maxBarSize={44}>
                {trend.map((_, i) => <Cell key={i} fill={i === trend.length - 1 ? GREEN.mid : GREEN.main} />)}
                <LabelList dataKey="kg" position="top" fontSize={11} fill="#374151"
                  formatter={(v: number) => (v > 0 ? kg(v) : '')} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title={tr("Harvest by plot")} sub={tr("Total kg per plot, all batches (all time)")}
        footer={tr("Batches not linked to a plot are not included.")}>
        {plotsFailed ? <Empty>{tr("Plot totals could not be loaded.")}</Empty>
          : !plots ? <Loading />
          : plotRows.length === 0 ? <Empty>{tr("No batches are linked to a plot yet.")}</Empty>
          : <HBarList rows={plotRows} />}
      </Card>
    </TwoCards>
  )
}

function QualitySection({ ov, months }: { ov: AnalyticsOverview | null; months: Months }) {
  const g = ov?.grading
  const rows = g ? [
    ...GRADES.map((grade) => ({ key: grade, label: tr("Grade {0}", grade), value: g.grade_kg[grade] ?? 0, detail: kg(g.grade_kg[grade] ?? 0) })),
    { key: 'rejected', label: tr("Rejected"), value: g.rejected_kg, detail: kg(g.rejected_kg), muted: true },
  ] : []
  const excluded = g ? g.legacy_batches + g.ungraded_batches : 0

  return (
    <TwoCards>
      <Card title={tr("Grade distribution")} sub={tr("Graded weight in kg, last {0} months", months)}>
        {!g ? <Loading /> : rows.every((r) => r.value === 0)
          ? <Empty>{tr("No batches with recorded grade quantities in this period.")}</Empty>
          : <HBarList rows={rows} sort={false} />}
      </Card>

      <Card title={tr("Marketable yield")} sub={tr("Grade-based batches, last {0} months", months)}
        footer={g && excluded > 0 ? <>
          {tr("Not included:")} {g.legacy_batches} {tr("legacy (")}{g.legacy_kg.toLocaleString()} {tr("kg) and")}{' '}
          {g.ungraded_batches} {tr("ungraded (")}{g.ungraded_kg.toLocaleString()} {tr("kg) batch(es).")}
        </> : undefined}>
        {!g ? <Loading /> : (
          <>
            <p className="text-xs text-gray-500" title={tr("Sum of marketable kg divided by sum of harvested kg. Batches are weighted by their quantity, not averaged.")}>
              {tr("Farm yield (weighted)")}
            </p>
            <p className="mb-4 text-4xl font-bold tracking-tight text-green-900 tabular-nums">
              {g.marketable_yield_percent != null ? `${g.marketable_yield_percent}%` : '—'}
            </p>
            <StatRows rows={[
              [tr("Marketable quantity"), kg(g.marketable_kg)],
              [tr("Spoiled, rejected or excluded"), kg(Math.round((g.non_marketable_kg + g.spoilage_kg + g.rejected_kg) * 100) / 100)],
              [tr("Graded batches"), `${g.graded_batches} · ${kg(g.harvested_kg)}`],
            ]} />
          </>
        )}
      </Card>
    </TwoCards>
  )
}

function WasteSection({ ov, months, stats, statsFailed }: {
  ov: AnalyticsOverview | null; months: Months; stats: WasteStats | null; statsFailed: boolean
}) {
  const causeRows = Object.entries(stats?.by_cause ?? {}).map(([k, v]) => ({
    key: k, label: k === 'not_recorded' ? tr("Not recorded") : causeLabel(k), value: v, detail: kg(v), muted: k === 'not_recorded',
  }))
  const typeRows = (ov?.waste_by_type ?? []).map((w) => ({ key: w.type, label: pretty(w.type), value: w.kg, detail: kg(w.kg) }))
  const c = ov?.kpis.current

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title={tr("Waste by cause")} sub={tr("kg per cause, all waste records (all time)")}
        footer={stats ? tr("Total waste: {0} across {1} record(s), all time", kg(stats.total_waste_kg), stats.total_records) : undefined}>
        {statsFailed ? <Empty>{tr("Waste analysis could not be loaded.")}</Empty>
          : !stats ? <Loading />
          : causeRows.length === 0 ? <Empty>{tr("No records yet.")}</Empty>
          : <HBarList rows={causeRows} />}
      </Card>

      <Card title={tr("Waste by type")} sub={tr("kg per waste type, last {0} months", months)}
        footer={ov && c ? <>
          {tr("Total in the last {0} months: {1}", months, kg(sum(ov.waste_by_type, (w) => w.kg)))}
          <br />{tr("Waste rate, last 30 days: {0}% ({1})", c.waste_rate_percent, kg(c.waste_kg))}
        </> : undefined}>
        {!ov ? <Loading /> : typeRows.length === 0 ? <Empty>{tr("No waste recorded in this period.")}</Empty> : <HBarList rows={typeRows} />}
      </Card>
    </div>
  )
}

function TransportSection({ ov, months }: { ov: AnalyticsOverview | null; months: Months }) {
  const trend = ov?.transport_trend ?? []
  const c = ov?.kpis.current
  return (
    <TwoCards>
      <Card title={tr("Collections and deliveries")}
        sub={tr("Buyer collections and farm deliveries per month: completed vs overdue, last {0} months", months)}>
        {!ov ? <Loading /> : (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eef2ef" vertical={false} />
              <XAxis dataKey="month" tick={AXIS} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS} tickFormatter={(v: number) => v.toLocaleString()} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: '#f0fdf4' }} />
              <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} formatter={legendText} />
              {/* One stacked bar per arrangement, so collections are never counted as deliveries */}
              <Bar dataKey="collected" stackId="pickup" name={tr("Collected")} fill={GREEN.main} maxBarSize={28} />
              <Bar dataKey="collection_overdue" stackId="pickup" name={tr("Collection overdue")} fill={GREEN.grey} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="delivered" stackId="delivery" name={tr("Delivered on time")} fill={GREEN.mid} maxBarSize={28} />
              <Bar dataKey="delayed" stackId="delivery" name={tr("Delivery late or overdue")} fill={GREEN.greyDark} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title={tr("On-time performance")} sub={tr("Rate and delay: last 30 days · counts: last {0} months", months)}>
        {!ov || !c ? <Loading /> : (
          <>
            <p className="text-xs text-gray-500">{tr("Farm deliveries on time, last 30 days")}</p>
            <p className="text-4xl font-bold tracking-tight text-green-900 tabular-nums">{c.on_time_rate_percent}%</p>
            <p className="mb-4 text-xs text-gray-500">{tr("average delay {0} days", c.avg_delivery_delay_days)}</p>
            <StatRows rows={[
              [tr("Buyer pickups collected"), String(sum(trend, (t) => t.collected ?? 0))],
              [tr("Buyer pickups overdue"), String(sum(trend, (t) => t.collection_overdue ?? 0))],
              [tr("Farm deliveries on time"), String(sum(trend, (t) => t.delivered))],
              [tr("Farm deliveries late or overdue"), String(sum(trend, (t) => t.delayed))],
            ]} />
          </>
        )}
      </Card>
    </TwoCards>
  )
}

// ── Sulur Inventory (reads GET /analytics/sulur only) ────────────────────────

function SulurKpis({ data }: { data: SulurAnalytics | null }) {
  const below = data?.by_variety.filter((v) => v.below_threshold) ?? []
  return (
    <div className="mb-5">
      <Caption>{tr("Current stock")}</Caption>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label={tr("Available sulur")} value={data ? pcs(data.totals.available) : '—'}
          sub={data ? batchCount(data.batches) : undefined} />
        <KpiTile label={tr("Planted and reserved")} value={data ? pcs(data.totals.reserved) : '—'}
          sub={data ? tr("reserved · {0} planted", data.totals.planted.toLocaleString()) : undefined} />
        <KpiTile label={tr("Certified batches")} value={data ? tr("{0} of {1}", data.certified_batches, data.batches) : '—'}
          sub={data ? tr("{0} with stock awaiting", data.alerts.uncertified_batches) : undefined} />
        <KpiTile label={tr("Below minimum")}
          value={data ? (data.alerts.below_threshold === 1 ? tr("1 variety") : tr("{0} varieties", data.alerts.below_threshold)) : '—'}
          sub={data ? (below.length ? below.map((v) => v.variety).join(', ') : tr("All varieties above minimum")) : undefined} />
      </div>
    </div>
  )
}

function SulurEmpty() {
  return (
    <div className={`${CARD} px-5 py-10 text-center`}>
      <Layers size={22} strokeWidth={1.75} className="mx-auto text-gray-400" />
      <p className="mt-2 text-sm font-medium text-gray-800">{tr("No Sulur batches recorded yet")}</p>
      <p className="mt-1 text-sm text-gray-500">{tr("Analytics appear once batches and movements are recorded in Sulur Inventory.")}</p>
      <Link to="/admin/sulur/stock" className="mt-3 inline-flex min-h-[44px] items-center rounded-lg border border-gray-200 px-4 text-sm font-medium text-gray-800 hover:border-green-700 hover:bg-green-50/50">
        {tr("Open Stock & Batches")}
      </Link>
    </div>
  )
}

function StockSection({ data }: { data: SulurAnalytics | null }) {
  const rows = [...(data?.by_variety ?? [])].sort((a, b) => b.available - a.available)
  const max = Math.max(1, ...rows.map((v) => Math.max(v.available, v.min_stock_threshold)))
  return (
    <TwoCards>
      <Card title={tr("Stock by variety")} sub={tr("Current available sulur in pieces · grey tick = minimum stock")}>
        {!data ? <Loading /> : rows.length === 0 ? <Empty>{tr("No records yet.")}</Empty> : (
          <ul className="space-y-4">
            {rows.map((v) => (
              <li key={v.variety}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium text-gray-900 truncate">{v.variety}</span>
                  <span className="shrink-0 text-xs text-gray-600 tabular-nums">
                    {tr("{0} available · {1} reserved", pcs(v.available), v.reserved.toLocaleString())}
                  </span>
                </div>
                <div className="relative mt-1.5 h-2 rounded-full bg-gray-100" aria-hidden>
                  <div className="h-2 rounded-full" style={{ width: `${(v.available / max) * 100}%`, background: v.below_threshold ? GREEN.mid : GREEN.main }} />
                  {v.min_stock_threshold > 0 && (
                    <span className="absolute -top-1 h-4 w-0.5 rounded bg-gray-400" style={{ left: `calc(${(v.min_stock_threshold / max) * 100}% - 1px)` }} />
                  )}
                </div>
                {v.below_threshold && (
                  <p className="mt-1 text-xs font-medium text-red-700">{tr("Below minimum ({0})", pcs(v.min_stock_threshold))}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={tr("Treatment status")} sub={tr("Current available sulur in pieces, by treatment")}
        footer={data && data.alerts.aging_batches > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-gray-700">
            <AlertTriangle size={13} className="shrink-0 text-gray-500" />
            {data.alerts.aging_batches} {tr("batch(es) raw or curing for over 14 days.")}
          </span>
        ) : undefined}>
        {!data ? <Loading /> : data.by_treatment.length === 0 ? <Empty>{tr("No records yet.")}</Empty> : (
          <HBarList sort={false} rows={data.by_treatment.map((t) => ({
            key: t.name, label: pretty(t.name), value: t.available, detail: `${pcs(t.available)} · ${batchCount(t.batches)}`,
          }))} />
        )}
      </Card>
    </TwoCards>
  )
}

function MovementsSection({ data, months }: { data: SulurAnalytics | null; months: Months }) {
  const trend = data?.movement_trend ?? []
  const hasDamage = trend.some((m) => m.damage > 0)
  return (
    <TwoCards>
      <Card title={tr("Stock movements over time")} sub={tr("Sulur received, planted and sold per month (pieces), last {0} months", months)}>
        {!data ? <Loading /> : (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eef2ef" vertical={false} />
              <XAxis dataKey="month" tick={AXIS} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS} tickFormatter={(v: number) => v.toLocaleString()} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: '#f0fdf4' }} formatter={(v: number, n) => [pcs(v), n]} />
              <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} formatter={legendText} />
              <Bar dataKey="stock_in" name={tr("Received")} fill={GREEN.main} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar dataKey="plant" name={tr("Planted")} fill={GREEN.mid} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar dataKey="sell" name={tr("Sold")} fill={GREEN.light} radius={[4, 4, 0, 0]} maxBarSize={22} />
              {hasDamage && <Bar dataKey="damage" name={tr("Damaged")} fill={GREEN.greyDark} radius={[4, 4, 0, 0]} maxBarSize={22} />}
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title={tr("Movement totals")} sub={tr("Pieces moved in the last {0} months", months)}>
        {!data ? <Loading /> : (
          <StatRows rows={[
            [tr("Received"), pcs(sum(trend, (m) => m.stock_in))],
            [tr("Planted"), pcs(sum(trend, (m) => m.plant))],
            [tr("Sold"), pcs(sum(trend, (m) => m.sell))],
            [tr("Damaged"), pcs(sum(trend, (m) => m.damage))],
          ]} />
        )}
      </Card>
    </TwoCards>
  )
}
