import { useEffect, useState } from 'react'
import { ChevronDown, Scale } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import QualityFields, { EMPTY_QUALITY, QualityInputs, qualityError, qualityPayload } from './QualityFields'
import { ErrorNote, inputCls, labelCls, pillPrimary, primaryBtn, roundCard } from '../worker/ui'
import { apiClient } from '../../services/api'
import AppSelect from '../ui/AppSelect'
import type { Plot } from '../../types'
import type { NewFruitBatch } from '../../pages/GradeFruit'
import { tr } from '../../i18n'

const today = () => new Date().toISOString().split('T')[0]

/**
 * New Harvest, shared by the worker and admin pages. Asks only where and when;
 * optional measurements sit under "More details". "Start grading" opens the
 * per-fruit grading screen, which creates the batch with its first fruit. No
 * total kg is asked: the harvested weight is the sum of the graded fruit.
 */
/** worker: the rounded green-header style of the worker pages; the admin page keeps the admin look */
export default function NewHarvestForm({ worker = false }: { worker?: boolean }) {
  const navigate = useNavigate()
  const [field, setField] = useState('')
  const [date, setDate] = useState(today())
  const [more, setMore] = useState(false)
  const [quality, setQuality] = useState<QualityInputs>({ ...EMPTY_QUALITY })
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [maturityValues, setMaturityValues] = useState<string[]>([])
  // Optional farm-map plot; with one chosen, the field text may be left blank
  const [plots, setPlots] = useState<Plot[]>([])
  const [plotId, setPlotId] = useState('')
  const plot = plots.find((p) => String(p.id) === plotId)

  // "New harvest in Plot N" from the Harvest map view opens the form with ?plot=<id>
  const [params] = useSearchParams()
  const presetPlot = params.get('plot')
  useEffect(() => {
    apiClient.listPlots()
      .then((list) => {
        setPlots(list)
        if (presetPlot && list.some((p) => String(p.id) === presetPlot)) setPlotId(presetPlot)
      })
      .catch(() => setPlots([]))
  }, [presetPlot])

  // Maturity-index values already used on earlier batches, offered as suggestions
  useEffect(() => {
    apiClient.listHarvests(0, 100)
      .then((d) => setMaturityValues([...new Set(d.items.map((h) => h.maturity_index).filter((v): v is string => !!v))]))
      .catch(() => setMaturityValues([]))
  }, [])

  const start = (e: React.FormEvent) => {
    e.preventDefault()
    if (!field.trim() && !plot) return setError(tr("Choose a plot or enter the field or block."))
    const problem = qualityError(quality, date)
    if (problem) {
      setMore(true)
      return setError(problem)
    }
    setError('')
    const draft: NewFruitBatch = {
      field_name: field.trim() || plot!.name,
      plot_id: plot?.id ?? null,
      harvest_date: date,
      ...qualityPayload(quality, 'create'),
      notes: notes.trim() || undefined,
    }
    navigate('/grade-fruit/new', { state: draft })
  }

  return (
    <form onSubmit={start} noValidate className={`${worker ? roundCard : 'rounded-xl border border-gray-200 bg-white shadow-sm'} p-5 space-y-4`}>
      {plots.length > 0 && (
        <div>
          <label htmlFor="new-plot" className={labelCls}>{tr("Plot")} <span className="font-normal text-gray-500">({tr("optional")})</span></label>
          <AppSelect id="new-plot" value={plotId} onChange={setPlotId}
            options={[{ value: '', label: tr("No plot") }, ...plots.map((p) => ({ value: String(p.id), label: p.name }))]} />
        </div>
      )}
      <div>
        <label htmlFor="new-field" className={labelCls}>
          {tr("Field / Block")} {plot ? <span className="font-normal text-gray-500">({tr("optional")})</span> : <span className="text-red-600">*</span>}
        </label>
        <input id="new-field" type="text" autoFocus={plots.length === 0}
          placeholder={plot ? tr("Leave blank to use {0}, or add a row", plot.name) : tr("e.g. Block A-3, Row 12")} value={field}
          onChange={(e) => setField(e.target.value)} className={inputCls} />
      </div>
      <div>
        <label htmlFor="new-date" className={labelCls}>{tr("Harvest date")}</label>
        <input id="new-date" type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
      </div>

      <div className="border-t border-gray-100 pt-3">
        <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more}
          className="flex w-full items-center justify-between text-sm font-medium text-gray-700 hover:text-gray-900">
          {tr("More details")}
          <ChevronDown size={16} className={`transition-transform ${more ? 'rotate-180' : ''}`} />
        </button>
        {more && (
          <div className="mt-3 space-y-4">
            <QualityFields values={quality} onChange={setQuality} harvestDate={date} suggestions={maturityValues}
              idPrefix="new-quality" inputCls={inputCls} labelCls={labelCls} />
            <div>
              <label htmlFor="new-notes" className={labelCls}>{tr("Notes")}</label>
              <textarea id="new-notes" rows={2} placeholder={tr("Observations, issues or remarks")} value={notes}
                onChange={(e) => setNotes(e.target.value)} className={`${inputCls} resize-none`} />
            </div>
          </div>
        )}
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      <button type="submit" className={`${worker ? pillPrimary : primaryBtn} w-full`}>
        <Scale size={17} /> {tr("Start grading")}
      </button>
      <p className="text-xs text-gray-500 text-center">
        {tr("No total weight needed: it is added up from the fruit you grade.")}
      </p>
    </form>
  )
}
