import { useState } from 'react'
import { FileText, Download, Calendar, Sprout, Truck, Recycle, BarChart3, CheckCircle2, Clock, AlertTriangle } from 'lucide-react'
import AdminLayout, { AdminPageHeader } from '../../components/layout/AdminLayout'
import { useSearchParams } from 'react-router-dom'
import { CARD, SegmentedSwitch } from '../../components/analytics/AnalyticsParts'
import { apiClient, apiErrorMessage, saveBlob } from '../../services/api'
import { SulurReportsSection } from '../../components/sulur/SulurModuleBridge'


import { tr, locale } from '../../i18n'
type ReportType = 'harvest' | 'transport' | 'waste' | 'analytics' | 'full'

interface GeneratedReport {
  id: number
  name: string
  type: ReportType
  period: string
  generated: string
  sizeKb: number
  filename: string
  blob: Blob
}

/** Green only, the same as Analytics */
const SELECTED = 'text-green-800 bg-green-50 border-green-700'

const REPORT_TYPES: { value: ReportType; label: string; icon: React.ReactNode; desc: string; color: string }[] = [
  { value: 'harvest',   label: tr("Harvest Report"),    icon: <Sprout   size={18} />, desc: tr("Batch list, grades, yields and losses"), color: SELECTED },
  { value: 'transport', label: tr("Transport Report"),  icon: <Truck    size={18} />, desc: tr("Delivery log and delivery rate"),        color: SELECTED },
  { value: 'waste',     label: tr("Waste Report"),      icon: <Recycle  size={18} />, desc: tr("Waste log by type and disposal"),        color: SELECTED },
  { value: 'analytics', label: tr("Analytics Report"),  icon: <BarChart3 size={18} />, desc: tr("Summary figures for all modules"),      color: SELECTED },
  { value: 'full',      label: tr("Full Operations"),   icon: <FileText  size={18} />, desc: tr("Summaries plus every record"),          color: SELECTED },
]

const PERIOD_OPTIONS = [
  { label: tr("Last 7 days"),    days: 7   },
  { label: tr("Last 30 days"),   days: 30  },
  { label: tr("Last 90 days"),   days: 90  },
  { label: tr("Last 6 months"),  days: 180 },
  { label: tr("Last 12 months"), days: 365 },
]

const TYPE_ICON: Record<ReportType, React.ReactNode> = {
  harvest:   <Sprout   size={14} className="text-green-800" />,
  transport: <Truck    size={14} className="text-green-800" />,
  waste:     <Recycle  size={14} className="text-green-800" />,
  analytics: <BarChart3 size={14} className="text-green-800" />,
  full:      <FileText  size={14} className="text-green-800" />,
}

type ModuleKey = 'post_harvest' | 'sulur'

export default function Reports() {
  // Same module switch as Analytics: kept in the URL (?module=), old ?scope= links still work
  const [params, setParams] = useSearchParams()
  const rawModule = params.get('module') ?? (params.get('scope') === 'sulur' ? 'sulur' : null)
  const module: ModuleKey = rawModule === 'sulur' ? 'sulur' : 'post_harvest'
  const setModule = (m: ModuleKey) => {
    const next = new URLSearchParams(params)
    next.delete('scope')
    next.set('module', m)
    setParams(next)
  }
  const [selectedType, setSelectedType] = useState<ReportType>('harvest')
  const [selectedPeriod, setSelectedPeriod] = useState(PERIOD_OPTIONS[1])
  const [reports, setReports] = useState<GeneratedReport[]>([])
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  const handleGenerate = async () => {
    setGenerating(true)
    setError('')
    try {
      const blob = await apiClient.downloadReport(selectedType, selectedPeriod.days)
      const typeMeta = REPORT_TYPES.find(t => t.value === selectedType)!
      const now = new Date()
      const filename = `pinetrack-${selectedType}-report-${now.toISOString().split('T')[0]}.pdf`
      saveBlob(blob, filename)
      setReports(prev => [{
        id: now.getTime(),
        name: typeMeta.label,
        type: selectedType,
        period: selectedPeriod.label,
        generated: now.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
        sizeKb: Math.max(1, Math.round(blob.size / 1024)),
        filename,
        blob,
      }, ...prev])
    } catch (err) {
      setError(apiErrorMessage(err, tr("Failed to generate the report.")))
    } finally {
      setGenerating(false)
    }
  }

  return (
    <AdminLayout>
      {/* Same header and module switch as Analytics */}
      <div className="mx-auto max-w-[1400px]">
      <AdminPageHeader
        title={tr("Reports")}
        subtitle={module === 'sulur' ? tr("Sulur stock, certification and traceability reports")
          : tr("Harvest, transport and waste PDF reports from live data")}
      />
      <div className="mb-6 border-b border-[#dfe9e2] pb-3">
        <SegmentedSwitch label={tr("Module")} value={module} onChange={setModule} options={[
          { value: 'post_harvest', label: tr("Post-Harvest") },
          { value: 'sulur', label: tr("Sulur Inventory") },
        ]} />
      </div>

      {module === 'post_harvest' && (
      <section aria-label={tr("Post-Harvest Management reports")} className="mb-10">

      {/* Generate panel */}
      <div className={`${CARD} p-5 mb-6`}>
        <div className="flex items-center gap-2 mb-4">
          <FileText size={16} className="text-green-800" />
          <h3 className="text-sm font-bold text-gray-900">{tr("Generate New Report")}</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-5">
          {/* Report type */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{tr("Report Type")}</label>
            <div className="grid grid-cols-1 gap-2">
              {REPORT_TYPES.map(rt => (
                <button
                  key={rt.value}
                  onClick={() => setSelectedType(rt.value)}
                  className={`flex min-h-[44px] items-center gap-3 p-3 rounded-xl border-2 text-left transition-all ${
                    selectedType === rt.value ? rt.color : 'border-gray-100 hover:border-gray-200 bg-white'
                  }`}
                >
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    selectedType === rt.value ? '' : 'bg-gray-50'
                  }`}>
                    {rt.icon}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-gray-800">{rt.label}</p>
                    <p className="text-[11px] text-gray-500">{rt.desc}</p>
                  </div>
                  {selectedType === rt.value && (
                    <CheckCircle2 size={16} className="text-green-800 ml-auto shrink-0" />
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Period */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{tr("Time Period")}</label>
            <div className="space-y-2">
              {PERIOD_OPTIONS.map(p => (
                <button
                  key={p.days}
                  onClick={() => setSelectedPeriod(p)}
                  className={`w-full min-h-[44px] text-left px-4 py-2.5 rounded-xl border text-sm transition-all ${
                    selectedPeriod.days === p.days
                      ? 'border-green-700 bg-green-50 text-green-800 font-semibold'
                      : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Calendar size={13} />
                    {p.label}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4 text-sm">
            <AlertTriangle size={15} /> {error}
          </div>
        )}

        <button
          onClick={handleGenerate}
          disabled={generating}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 bg-green-800 hover:bg-green-900 text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
        >
          {generating ? (
            <><Clock size={15} className="animate-spin" /> {tr("Generating PDF...")}</>
          ) : (
            <><FileText size={15} /> {tr("Generate PDF Report")}</>
          )}
        </button>
      </div>

      {/* Reports generated in this session */}
      <div className={CARD}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="text-sm font-bold text-gray-900">{tr("Generated This Session")}</h3>
          <span className="text-xs text-gray-500">{reports.length} {tr("report")}{reports.length === 1 ? '' : 's'}</span>
        </div>
        {reports.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-400">
            {tr("Reports are built from live data and downloaded straight to your computer. Generate one above.")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-xs text-gray-700 uppercase tracking-wide border-b border-green-100 bg-green-50/60">
                  <th className="text-left px-5 py-3 font-semibold">{tr("Report")}</th>
                  <th className="text-left px-5 py-3 font-semibold hidden sm:table-cell">{tr("Period")}</th>
                  <th className="text-left px-5 py-3 font-semibold hidden md:table-cell">{tr("Generated")}</th>
                  <th className="text-left px-5 py-3 font-semibold hidden lg:table-cell">{tr("Size")}</th>
                  <th className="text-right px-5 py-3 font-semibold">{tr("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {reports.map(report => (
                  <tr key={report.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-gray-50 flex items-center justify-center shrink-0">
                          {TYPE_ICON[report.type]}
                        </div>
                        <p className="text-sm font-semibold text-gray-900">{report.name}</p>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <span className="text-xs text-gray-600">{report.period}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden md:table-cell">
                      <span className="text-xs text-gray-600">{report.generated}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      <span className="text-xs text-gray-600">{report.sizeKb} {tr("KB")}</span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={() => saveBlob(report.blob, report.filename)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 px-4 bg-green-800 hover:bg-green-900 text-white rounded-lg text-xs font-medium transition-colors"
                      >
                        <Download size={12} /> {tr("PDF")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </section>
      )}

      {module === 'sulur' && (
        <section aria-label={tr("Sulur Inventory reports")} className="mb-10">
          <SulurReportsSection />
        </section>
      )}
      </div>
    </AdminLayout>
  )
}
