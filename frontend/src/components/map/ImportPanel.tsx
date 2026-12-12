import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileUp, Loader2, X } from 'lucide-react'

import { apiClient, apiErrorMessage } from '../../services/api'
import type { PlotImportResult, PlotImportRow, PlotImportStatus } from '../../types'
import { tr } from '../../i18n'
import { Dialog, btnPrimary, btnSecondary } from '../ui/Dialog'
import { formatArea, readOutlineFile } from './geo'
import type { PreviewShape } from './PlotMap'

const STATUS_TEXT: Record<PlotImportStatus, string> = {
  new: tr("New outline"),
  overwrite: tr("Already has an outline"),
  unchanged: tr("Same as saved"),
  no_match: tr("No matching plot"),
  duplicate: tr("Duplicate in file"),
  invalid: tr("Not a valid outline"),
}

/**
 * Import plot outlines from a KML or GeoJSON file (admin only). Shapes are
 * matched to plots by name and checked by the backend with the same rules as
 * drawing. Nothing is saved until the admin confirms, and an existing outline
 * is replaced only when its box is ticked and the replacement is confirmed.
 */
export default function ImportPanel({ onPreview, onSaved, onClose }: {
  onPreview: (shapes: PreviewShape[]) => void
  onSaved: () => void
  onClose: () => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [items, setItems] = useState<{ name: string; geometry: unknown }[]>([])
  const [ignored, setIgnored] = useState(0)
  const [rows, setRows] = useState<PlotImportRow[]>([])
  const [overwrite, setOverwrite] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PlotImportResult | null>(null)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => () => onPreview([]), [onPreview])

  const choose = async (file: File | undefined) => {
    if (!file) return
    setError('')
    setResult(null)
    setRows([])
    setOverwrite(new Set())
    onPreview([])
    setFileName(file.name)
    setBusy(true)
    try {
      const parsed = await readOutlineFile(file)
      const sent = parsed.shapes.map((s) => ({ name: s.name.slice(0, 200), geometry: s.geometry }))
      const preview = await apiClient.previewPlotImport(sent)
      setItems(sent)
      setIgnored(parsed.ignored)
      setRows(preview)
      onPreview(preview
        .filter((r) => r.geometry && r.plot_name && r.status !== 'duplicate')
        .map((r, i) => ({ key: `${i}`, label: r.plot_name!, polygon: r.geometry! })))
    } catch (err) {
      setError(err instanceof Error && !('response' in err) ? err.message : apiErrorMessage(err, tr("Could not read the file.")))
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const toSave = useMemo(
    () => rows.filter((r) => r.status === 'new' || (r.status === 'overwrite' && overwrite.has(r.plot_id!))),
    [rows, overwrite],
  )
  const replacing = rows.filter((r) => r.status === 'overwrite' && overwrite.has(r.plot_id!))

  const toggle = (plotId: number) => setOverwrite((prev) => {
    const next = new Set(prev)
    if (next.has(plotId)) next.delete(plotId)
    else next.add(plotId)
    return next
  })

  const save = async () => {
    setConfirming(false)
    setBusy(true)
    setError('')
    try {
      const done = await apiClient.importPlotOutlines(items, [...overwrite])
      setResult(done)
      setRows([])
      onPreview([])
      onSaved()
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the outlines.")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-gray-900">{tr("Import outlines")}</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {tr("KML or GeoJSON. Each shape is matched to a plot by its name, for example \"Plot 3\".")}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label={tr("Close")}
          className="p-2 -mr-2 rounded-lg text-gray-500 hover:bg-gray-100"><X size={18} /></button>
      </div>

      <input ref={fileInput} type="file" accept=".kml,.geojson,.json,application/vnd.google-earth.kml+xml,application/geo+json"
        className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
      <button type="button" onClick={() => fileInput.current?.click()} disabled={busy}
        className={`${btnSecondary} w-full flex items-center justify-center gap-2 py-3`}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />}
        {fileName ? tr("Choose another file") : tr("Choose a file")}
      </button>
      {fileName && <p className="text-xs text-gray-500 truncate">{fileName}</p>}

      {error && (
        <p className="flex gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" /> {error}
        </p>
      )}

      {rows.length > 0 && (
        <>
          <p className="text-sm text-gray-600">
            {tr("Preview: dashed shapes on the map. Nothing is saved yet.")}
            {ignored > 0 && ` ${tr("{0} item(s) without a polygon were ignored.", ignored)}`}
          </p>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {rows.map((r, i) => (
              <li key={i} className="px-3 py-2.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium text-gray-900 truncate">{r.plot_name ?? (r.name || tr("(no name)"))}</span>
                  <span className={`shrink-0 text-xs font-medium ${
                    r.status === 'new' ? 'text-green-700' : r.status === 'overwrite' || r.status === 'unchanged' ? 'text-gray-600' : 'text-red-700'
                  }`}>{STATUS_TEXT[r.status]}</span>
                </div>
                {r.plot_name && r.name !== r.plot_name && (
                  <p className="text-xs text-gray-500">{tr("In file: {0}", r.name)}</p>
                )}
                {r.area_m2 != null && r.status !== 'invalid' && <p className="text-xs text-gray-500">{formatArea(r.area_m2)}</p>}
                {r.error && r.status !== 'overwrite' && <p className="text-xs text-red-700 mt-0.5">{tr(r.error)}</p>}
                {r.status === 'overwrite' && r.plot_id != null && (
                  <label className="mt-1.5 flex items-center gap-2.5 text-sm text-gray-700 min-h-[40px] cursor-pointer">
                    <input type="checkbox" className="h-5 w-5 accent-green-700" checked={overwrite.has(r.plot_id)}
                      onChange={() => toggle(r.plot_id!)} />
                    {tr("Replace the existing outline")}
                  </label>
                )}
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy || toSave.length === 0} className={`${btnPrimary} w-full py-3`}
            onClick={() => (replacing.length ? setConfirming(true) : save())}>
            {toSave.length ? tr("Save {0} outline(s)", toSave.length) : tr("Nothing to save")}
          </button>
        </>
      )}

      {result && (
        <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-sm text-green-900 space-y-1">
          <p className="flex items-center gap-2 font-medium">
            <CheckCircle2 size={16} /> {tr("{0} outline(s) saved.", result.saved.length)}
          </p>
          {result.saved.length > 0 && <p className="text-green-800">{result.saved.join(', ')}</p>}
          {result.skipped.length > 0 && (
            <ul className="text-gray-700 text-xs space-y-0.5 pt-1">
              {result.skipped.map((s, i) => <li key={i}>{s.name}: {tr(s.reason)}</li>)}
            </ul>
          )}
        </div>
      )}

      <Dialog open={confirming} size="sm" title={tr("Replace existing outlines?")} onClose={() => setConfirming(false)}
        footer={<>
          <button type="button" className={btnSecondary} onClick={() => setConfirming(false)}>{tr("Cancel")}</button>
          <button type="button" className={btnPrimary} onClick={save}>{tr("Replace and save")}</button>
        </>}>
        <p className="text-sm text-gray-700">
          {tr("These plots already have an outline. It will be replaced by the one from the file:")}
        </p>
        <p className="mt-2 text-sm font-medium text-gray-900">{replacing.map((r) => r.plot_name).join(', ')}</p>
      </Dialog>
    </div>
  )
}
