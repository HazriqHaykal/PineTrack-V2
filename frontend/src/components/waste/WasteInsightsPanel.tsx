import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { causeLabel, methodLabel, money } from './wasteMeta'
import { apiClient } from '../../services/api'
import { WasteStats } from '../../types'

import { tr } from '../../i18n'

const kgFmt = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg`
const causeName = (c: string) => (c === 'not_recorded' ? tr("Not recorded") : causeLabel(c))
const handlingName = (h: string) =>
  h === 'not_recorded' ? tr("Not recorded") : h === 'legacy_text' ? tr("Other (older free-text note)") : methodLabel(h) ?? h

/** kg per category, largest first; each row opens the Waste page filtered to it */
function Breakdown({ title, data, label, param }: {
  title: string; data: Record<string, number>; label: (k: string) => string; param: 'cause' | 'handling'
}) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1])
  const max = rows[0]?.[1] || 1
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 min-w-0">
      <h3 className="font-semibold text-gray-900">{title}</h3>
      <p className="text-xs text-gray-400 mt-0.5 mb-4">{tr("All waste records · select a row to see its records")}</p>
      {rows.length === 0 ? <p className="text-sm text-gray-400">{tr("No records yet.")}</p> : (
        <ul className="space-y-2.5">
          {rows.slice(0, 8).map(([k, v]) => (
            <li key={k}>
              <Link to={`/waste?${param}=${encodeURIComponent(k)}`} className="block rounded-md px-1.5 py-1 -mx-1.5 hover:bg-gray-50">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className={k === 'not_recorded' ? 'text-gray-500' : 'text-gray-800'}>{label(k)}</span>
                  <span className="font-semibold text-gray-900 tabular-nums">{kgFmt(v)}</span>
                </span>
                <span className="mt-1 block h-1.5 rounded-full bg-gray-100">
                  <span className={`block h-1.5 rounded-full ${k === 'not_recorded' ? 'bg-gray-300' : 'bg-green-700'}`} style={{ width: `${(v / max) * 100}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Waste causes, handling methods and the estimated recovery value, moved here from the Waste page */
export default function WasteInsightsPanel() {
  const [stats, setStats] = useState<WasteStats | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    apiClient.getWasteStats().then(setStats).catch(() => setFailed(true))
  }, [])

  if (failed) return <p className="mb-6 text-sm text-gray-500">{tr("Waste analysis could not be loaded.")}</p>
  if (!stats) return <div className="mb-6 h-48 animate-pulse rounded-2xl bg-white border border-gray-100" />

  const est = stats.recovery_estimate
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
      <Breakdown title={tr("Waste by Cause")} data={stats.by_cause ?? {}} label={causeName} param="cause" />
      <Breakdown title={tr("Waste by Handling Method")} data={stats.by_handling_method ?? {}} label={handlingName} param="handling" />
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
        <h3 className="font-semibold text-gray-900">{tr("Estimated Net Benefit")}</h3>
        <p className="text-xs text-gray-400 mt-0.5 mb-4">{tr("From recorded handling and the farm's planning rates")}</p>
        <p className="text-3xl font-bold tracking-tight text-gray-900 tabular-nums">
          {est?.records ? money(est.net_benefit) : tr("Not estimated")}
        </p>
        {est?.records ? (
          <dl className="mt-3 space-y-1 text-sm">
            {([
              [tr("Potential sales revenue"), `+ ${money(est.revenue)}`],
              [tr("Potential cost savings"), `+ ${money(est.savings)}`],
              [tr("Handling or processing cost"), `− ${money(est.handling_cost)}`],
            ] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2">
                <dt className="text-gray-600">{k}</dt><dd className="tabular-nums text-gray-900">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className="mt-3 text-xs text-gray-500">
          {est?.records
            ? tr("Estimate, not income · {0} record(s) not estimated", est.not_estimated_records)
            : tr("Set planning rates to estimate")}
          {' · '}
          <Link to="/admin/settings#waste-planning-rates" className="font-medium text-green-800 hover:underline">{tr("Planning rates")}</Link>
        </p>
      </div>
    </div>
  )
}
