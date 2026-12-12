import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Check, ChevronDown, Crosshair, Eye, EyeOff, FileUp, ListPlus, Loader2, MapPin, MoreHorizontal, Pencil, PenLine, Plus, Power,
  RefreshCw,
  Satellite, Trash2, Undo2, X,
} from 'lucide-react'

import AdminLayout from '../components/layout/AdminLayout'
import Menu from '../components/ui/Menu'
import { Dialog, btnDanger, btnPrimary, btnSecondary } from '../components/ui/Dialog'
import { MapMode, PreviewShape, finishDrawing, undoLastCorner } from '../components/map/PlotMap'
import MapFrame from '../components/map/MapFrame'
import ImportPanel from '../components/map/ImportPanel'
import MapSearch from '../components/map/MapSearch'
import PlotSummaryBlock from '../components/map/PlotSummaryBlock'
import { usePlotMap } from '../components/map/usePlotMap'
import CropHealthBlock from '../components/map/CropHealthBlock'
import { CropHealthState, useCropHealth } from '../components/map/useCropHealth'
import { MAX_ZOOM, SATELLITE_AVAILABLE } from '../components/map/baseLayers'
import { formatArea } from '../components/map/geo'
import { apiClient, apiErrorMessage } from '../services/api'
import type { Plot, PlotPolygon, PlotSummary } from '../types'
import { locale, tr } from '../i18n'

/** The farm has 20 plots, named Plot 1 to Plot 20 */
const FARM_PLOT_COUNT = 20

const card = 'bg-white rounded-2xl border border-gray-200 shadow-sm'
const toolBtn = 'inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 '
  + 'text-sm font-medium text-gray-700 hover:bg-gray-50 min-h-[44px] disabled:opacity-60'
const chip = 'inline-flex min-h-[32px] items-center gap-2 rounded-full border border-gray-200 bg-white px-3 shadow-sm'
/** Scrolling body of the side panel */
const panelBody = 'flex-1 min-h-0 overflow-y-auto p-5'
const greenBtn = 'inline-flex items-center justify-center gap-2 rounded-lg bg-green-700 px-3.5 py-2.5 text-sm font-semibold '
  + 'text-white hover:bg-green-800 min-h-[44px] disabled:opacity-60'

interface Confirm {
  title: string
  body: string
  label: string
  danger?: boolean
  action: () => Promise<void>
}

/**
 * Farm Map (admin only): where plots are set up. Draw, edit, import, rename,
 * deactivate and delete outlines, and set the map's start view. Plots are shared
 * with Sulur. Workers and the Harvest page see the same map read-only, in the
 * Harvest "Map" view.
 */
export default function FarmMap() {
  const [params] = useSearchParams()
  const [showInactive, setShowInactive] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(Number(params.get('plot')) || null)
  const { plots, view, setView, loadError, reload, map, setMap, focus, centre, zoom, ready } =
    usePlotMap({ includeInactive: showInactive, focusId: selectedId })
  const [summary, setSummary] = useState<PlotSummary | null>(null)
  const [mode, setMode] = useState<MapMode>({ kind: 'view' })
  const [liveArea, setLiveArea] = useState<number | null>(null)
  const [editShape, setEditShape] = useState<PlotPolygon | null>(null)
  const [panel, setPanel] = useState<'plots' | 'import'>('plots')
  const [preview, setPreview] = useState<PreviewShape[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const crop = useCropHealth()
  const [cropProgress, setCropProgress] = useState('')

  const selected = plots?.find((p) => p.id === selectedId) ?? null

  const loadSummary = useCallback(async (id: number) => {
    try {
      setSummary(await apiClient.getPlotSummary(id))
    } catch {
      setSummary(null)
    }
  }, [])

  useEffect(() => {
    setSummary(null)
    if (selectedId != null) loadSummary(selectedId)
  }, [selectedId, loadSummary])

  const flash = (text: string) => {
    setNotice(text)
    setError('')
    window.setTimeout(() => setNotice((n) => (n === text ? '' : n)), 4000)
  }

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(apiErrorMessage(err, fallback))
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    await reload()
    if (selectedId != null) await loadSummary(selectedId)
  }

  const select = (id: number) => {
    setSelectedId(id)
    setPanel('plots')
    focus(plots?.find((p) => p.id === id))
  }

  // ── Drawing and editing ────────────────────────────────────────────────

  const startDraw = (plot: Plot) => {
    setSelectedId(plot.id)
    setError('')
    setMode({ kind: 'draw', plotId: plot.id })
  }

  const startEdit = (plot: Plot) => {
    setError('')
    setEditShape(plot.boundary)
    setMode({ kind: 'edit', plotId: plot.id })
  }

  const stopMode = () => {
    setMode({ kind: 'view' })
    setEditShape(null)
    setLiveArea(null)
  }

  const onDrawn = useCallback((polygon: PlotPolygon) => {
    if (mode.kind !== 'draw') return
    const plotId = mode.plotId
    stopMode()
    run(async () => {
      await apiClient.updatePlot(plotId, { boundary: polygon })
      await refresh()
      flash(tr("Outline saved."))
    }, tr("Could not save the outline."))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  const saveEdit = () => {
    if (mode.kind !== 'edit' || !editShape) return
    const plotId = mode.plotId
    run(async () => {
      await apiClient.updatePlot(plotId, { boundary: editShape })
      stopMode()
      await refresh()
      flash(tr("Outline saved."))
    }, tr("Could not save the outline."))
  }

  const saveStartView = () => {
    if (!map) return
    const c = map.getCenter()
    const z = Math.min(MAX_ZOOM, Math.max(1, Math.round(map.getZoom())))
    run(async () => {
      setView(await apiClient.saveFarmMapView({ lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6), zoom: z }))
      flash(tr("The map will now open at this view."))
    }, tr("Could not save the farm location."))
  }

  const handlePreview = useCallback((shapes: PreviewShape[]) => setPreview(shapes), [])

  // Plot 1 to Plot 20 that do not exist yet (the backend makes the final check)
  const missingNumbered = (() => {
    const key = (name: string) => name.toLowerCase().replace(/\s+/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').replace(/\b0+(\d)/g, '$1').trim()
    const taken = new Set((plots ?? []).map((p) => key(p.name)))
    return Array.from({ length: FARM_PLOT_COUNT }, (_, i) => `Plot ${i + 1}`).filter((n) => !taken.has(key(n)))
  })()

  const addNumbered = () => setConfirm({
    title: tr("Add Plot 1 to Plot {0}?", FARM_PLOT_COUNT),
    body: tr("{0} new plot(s), names only: {1}. Plots that already exist are left as they are.",
      missingNumbered.length, missingNumbered.join(', ')),
    label: tr("Add plots"),
    action: async () => {
      const done = await apiClient.createNumberedPlots(FARM_PLOT_COUNT)
      await reload()
      flash(tr("{0} plot(s) added. Draw their outlines next.", done.created.length))
    },
  })

  // Crop health for every drawn plot: the only bulk use of the Copernicus allowance, so it asks first
  const cropTargets = (plots ?? []).filter((p) => p.is_active && p.boundary)
  const refreshAllCrop = () => setConfirm({
    title: tr("Check the satellite for {0} plot(s)?", cropTargets.length),
    body: tr("This uses the free Copernicus allowance: about one request per plot, well under 1% of the monthly limit. Plots checked in the last 12 hours are skipped."),
    label: tr("Check now"),
    action: async () => {
      const results = await crop.refreshAll(cropTargets, (done, total, name) =>
        setCropProgress(done < total ? tr("Checking {0} ({1} of {2})…", name, done + 1, total) : ''))
      const failed = results.find((r) => ['failed', 'not_configured', 'budget'].includes(r.result))
      if (failed) setError(tr(failed.message))
      else flash(tr("{0} plot(s) checked, {1} with new clear readings.", results.length,
        results.filter((r) => r.result === 'ok').length))
    },
  })

  // On wide screens the map and panel fill the rest of the screen below the top bar and notices
  const fillRef = useRef<HTMLDivElement>(null)
  const fillHeight = useFillHeight(fillRef)
  useEffect(() => { map?.invalidateSize() }, [map, fillHeight])

  const drawingPlot = mode.kind !== 'view' ? plots?.find((p) => p.id === mode.plotId) : undefined

  // Header figures, from the saved plots only (active plots)
  const activePlots = (plots ?? []).filter((p) => p.is_active)
  const outlined = activePlots.filter((p) => p.boundary)
  const outlinedHa = outlined.reduce((sum, p) => sum + (p.area_m2 ?? 0), 0) / 10000
  const outlinedShare = activePlots.length ? outlined.length / activePlots.length : 0

  return (
    <AdminLayout>
      <div className="space-y-5">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{tr("Farm Map")}</h1>
            <p className="mt-1 text-sm sm:text-base text-gray-500">{tr("Set up the farm's plots: outlines, names and the map's start view")}</p>
            {plots && (
              <ul className="mt-3 flex flex-wrap gap-2 text-sm text-gray-700">
                <li className={chip}>
                  <MapPin size={14} className={view?.is_set ? 'text-green-700' : 'text-gray-400'} />
                  {view?.is_set ? tr("Farm location set") : tr("Farm location not set")}
                </li>
                <li className={chip}>{tr("{0} plots", activePlots.length)}</li>
                <li className={chip}>
                  {tr("{0} outlined", outlined.length)}
                  <span className="h-1.5 w-14 overflow-hidden rounded-full bg-gray-200" aria-hidden>
                    <span className="block h-full rounded-full bg-green-600" style={{ width: `${Math.round(outlinedShare * 100)}%` }} />
                  </span>
                </li>
                {outlined.length > 0 && (
                  <li className={`${chip} tabular-nums`}>
                    {tr("Outlined area {0} ha", outlinedHa.toLocaleString(locale, { maximumFractionDigits: outlinedHa < 10 ? 2 : 1 }))}
                  </li>
                )}
              </ul>
            )}
          </div>
          <div className="shrink-0 self-start">
            <Menu label={tr("Map options")} buttonClassName={`${toolBtn.replace('rounded-lg', 'rounded-xl')} shadow-sm`}
              trigger={<><span>{tr("Map options")}</span><ChevronDown size={16} /></>}
              items={[
                { label: tr("Import file"), hint: tr("KML or GeoJSON outlines"), icon: <FileUp size={16} />,
                  disabled: mode.kind !== 'view', onSelect: () => { setPanel('import'); setSelectedId(null) } },
                { label: tr("Use this view as farm start"), icon: <Crosshair size={16} />,
                  disabled: !map || busy || mode.kind !== 'view', onSelect: saveStartView },
              ]} />
          </div>
        </header>

        {view && !view.is_set && (
          <div className="flex gap-3 rounded-xl border border-green-200 bg-white px-4 py-3">
            <MapPin size={18} className="text-green-700 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-gray-900">{tr("Set the farm location")}</p>
              <p className="text-gray-600 mt-0.5">
                {tr("Move and zoom the map to the farm, then choose Map options > \"Use this view as farm start\". You can also type the coordinates in Settings.")}
              </p>
            </div>
          </div>
        )}
        {!SATELLITE_AVAILABLE && (
          <p className="text-xs text-gray-500">
            {tr("Satellite view needs an ArcGIS API key in VITE_ARCGIS_API_KEY (frontend/.env). The street map works without it.")}
          </p>
        )}

        {/* Drawing / editing instructions */}
        {mode.kind !== 'view' && (
          <div className="sticky top-0 z-10 rounded-xl border-2 border-green-700 bg-white px-4 py-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm min-w-0">
                <p className="font-semibold text-gray-900">
                  {mode.kind === 'draw' ? tr("Drawing the outline of {0}", drawingPlot?.name) : tr("Editing the outline of {0}", drawingPlot?.name)}
                </p>
                <p className="text-gray-600 mt-0.5">
                  {mode.kind === 'draw'
                    ? tr("Tap each corner of the plot in order. Tap the first corner, or Finish, to close the outline.")
                    : tr("Drag the corners to move them. Drag a small middle point to add a corner. Long-press a corner to remove it.")}
                </p>
                <p className="mt-1 font-medium text-green-800 tabular-nums">
                  {tr("Area")}: {liveArea ? formatArea(liveArea) : '—'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {mode.kind === 'draw' ? (
                  <>
                    <button type="button" className={toolBtn} onClick={() => map && undoLastCorner(map)}>
                      <Undo2 size={16} /> {tr("Undo corner")}
                    </button>
                    <button type="button" className={greenBtn} onClick={() => map && finishDrawing(map)}>
                      <Check size={16} /> {tr("Finish")}
                    </button>
                  </>
                ) : (
                  <button type="button" className={greenBtn} disabled={busy || !editShape} onClick={saveEdit}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} {tr("Save outline")}
                  </button>
                )}
                <button type="button" className={toolBtn} onClick={stopMode}><X size={16} /> {tr("Cancel")}</button>
              </div>
            </div>
          </div>
        )}

        {notice && <p className="rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-900">{notice}</p>}
        {error && <p className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div ref={fillRef} style={fillHeight ? { height: fillHeight } : undefined}
          className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-h-0 flex-col gap-3">
          <MapSearch map={map} />
          {ready ? (
            <MapFrame className="h-[62vh] min-h-[420px] lg:h-auto lg:flex-1" center={centre} zoom={zoom} onReady={setMap} plots={plots!}
              selectedId={selectedId} onSelect={(id) => mode.kind === 'view' && panel === 'plots' && setSelectedId(id)}
              mode={mode} onArea={setLiveArea} onEditShape={setEditShape} onDrawn={onDrawn} preview={preview}
              labelSub={crop.on ? crop.label : undefined} shade={crop.on ? crop.shade : undefined}
              layersKey={crop.layersKey} cropHealth={{ on: crop.on, onToggle: crop.toggle }} />
          ) : (
            <div className={`${card} flex h-[62vh] min-h-[420px] lg:h-auto lg:flex-1 items-center justify-center text-sm text-gray-500`}>
              {loadError || <Loader2 size={20} className="animate-spin text-green-700" />}
            </div>
          )}
          </div>

          <aside className={`${card} flex flex-col overflow-hidden lg:h-full lg:min-h-0`}>
            {panel === 'import' ? (
              <div className={panelBody}>
                <ImportPanel onPreview={handlePreview} onSaved={() => { reload(); flash(tr("Import finished.")) }}
                  onClose={() => setPanel('plots')} />
              </div>
            ) : selected ? (
              <PlotDetails plot={selected} summary={summary} busy={busy} editing={mode.kind !== 'view'} crop={crop}
                onBack={() => setSelectedId(null)}
                onDraw={() => startDraw(selected)}
                onEdit={() => startEdit(selected)}
                onRename={(name, note) => run(async () => {
                  await apiClient.updatePlot(selected.id, { name, note })
                  await refresh()
                  flash(tr("Plot details saved."))
                }, tr("Could not save the plot."))}
                onClear={() => setConfirm({
                  title: tr("Remove the outline of {0}?", selected.name),
                  body: tr("The plot and its batches stay; only the shape on the map is removed."),
                  label: tr("Remove outline"), danger: true,
                  action: async () => { await apiClient.updatePlot(selected.id, { boundary: null }); await refresh(); flash(tr("Outline removed.")) },
                })}
                onToggleActive={() => setConfirm(selected.is_active ? {
                  title: tr("Deactivate {0}?", selected.name),
                  body: tr("It disappears from the map for workers and can no longer be chosen for new batches. Its batches keep their link. You can reactivate it later."),
                  label: tr("Deactivate"),
                  action: async () => {
                    await apiClient.updatePlot(selected.id, { is_active: false })
                    if (!showInactive) setSelectedId(null)
                    await reload()
                    flash(tr("Plot deactivated."))
                  },
                } : {
                  title: tr("Reactivate {0}?", selected.name),
                  body: tr("It shows on the map again and can be chosen for new batches."),
                  label: tr("Reactivate"),
                  action: async () => { await apiClient.updatePlot(selected.id, { is_active: true }); await refresh(); flash(tr("Plot reactivated.")) },
                })}
                onDelete={() => setConfirm({
                  title: tr("Delete {0}?", selected.name),
                  body: tr("The plot and its outline are deleted. This cannot be undone."),
                  label: tr("Delete"), danger: true,
                  action: async () => { await apiClient.deletePlot(selected.id); setSelectedId(null); await reload(); flash(tr("Plot deleted.")) },
                })}
              />
            ) : (
              <div className={panelBody}>
              <PlotList plots={plots ?? []} busy={busy} showInactive={showInactive} missingNumbered={missingNumbered.length}
                crop={crop} cropProgress={cropProgress} cropTargets={cropTargets.length} onRefreshCrop={refreshAllCrop}
                onToggleInactive={() => setShowInactive((v) => !v)} onSelect={select} onAddNumbered={addNumbered}
                onCreate={(name) => run(async () => {
                  const plot = await apiClient.createPlot({ name })
                  await reload()
                  setSelectedId(plot.id)
                  flash(tr("{0} added. Draw its outline next.", plot.name))
                }, tr("Could not add the plot."))} />
              </div>
            )}
          </aside>
        </div>

        <Dialog open={!!confirm} size="sm" title={confirm?.title ?? ''} onClose={() => setConfirm(null)}
          footer={<>
            <button type="button" className={btnSecondary} onClick={() => setConfirm(null)}>{tr("Cancel")}</button>
            <button type="button" className={confirm?.danger ? btnDanger : btnPrimary} disabled={busy}
              onClick={() => { const c = confirm!; setConfirm(null); run(c.action, tr("The change could not be saved.")) }}>
              {confirm?.label}
            </button>
          </>}>
          <p className="text-sm text-gray-700">{confirm?.body}</p>
        </Dialog>
      </div>
    </AdminLayout>
  )
}

// ── Side panel: plot list ────────────────────────────────────────────────────

function PlotList({ plots, busy, showInactive, missingNumbered, onToggleInactive, onSelect, onCreate, onAddNumbered,
  crop, cropProgress, cropTargets, onRefreshCrop }: {
  plots: Plot[]
  crop: CropHealthState
  cropProgress: string
  cropTargets: number
  onRefreshCrop: () => void
  busy: boolean
  showInactive: boolean
  /** How many of Plot 1 to Plot 20 do not exist yet */
  missingNumbered: number
  onToggleInactive: () => void
  onSelect: (id: number) => void
  onCreate: (name: string) => void
  onAddNumbered: () => void
}) {
  const [name, setName] = useState('')
  const drawn = plots.filter((p) => p.boundary).length

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-gray-900">{tr("Plots")}</h2>
          <p className="text-sm text-gray-500 mt-0.5">{tr("{0} of {1} outlined", drawn, plots.length)}</p>
        </div>
        <button type="button" onClick={onToggleInactive} aria-pressed={showInactive}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-gray-600 hover:bg-gray-100 min-h-[40px]">
          {showInactive ? <EyeOff size={14} /> : <Eye size={14} />}
          {showInactive ? tr("Hide deactivated") : tr("Show deactivated")}
        </button>
      </div>

      {missingNumbered > 0 && (
        <button type="button" className={`${greenBtn} w-full`} disabled={busy} onClick={onAddNumbered}>
          <ListPlus size={16} /> {tr("Add Plot 1 to Plot {0}", FARM_PLOT_COUNT)}
          <span className="font-normal opacity-90">({tr("{0} missing", missingNumbered)})</span>
        </button>
      )}

      {crop.on && <CropHealthAdmin crop={crop} busy={busy} progress={cropProgress} targets={cropTargets} onRefresh={onRefreshCrop} />}

      {plots.length === 0 ? (
        <p className="text-sm text-gray-500">{tr("No plots yet. Add the first one below.")}</p>
      ) : (
        <ul className="divide-y divide-gray-100 -mx-1">
          {plots.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onSelect(p.id)}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left hover:bg-green-50 min-h-[52px]">
                <span className="min-w-0">
                  <span className="block font-medium text-gray-900 truncate">
                    {p.name}{!p.is_active && <span className="ml-2 text-xs font-normal text-gray-500">{tr("Deactivated")}</span>}
                  </span>
                  <span className="block text-xs text-gray-500">{p.area_m2 != null ? formatArea(p.area_m2) : tr("Not drawn yet")}</span>
                </span>
                <span className="shrink-0 text-xs text-gray-500 tabular-nums">{tr("{0} batch(es)", p.batch_count)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="flex gap-2 pt-2 border-t border-gray-100"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(name.trim()); setName('') } }}>
        <label htmlFor="new-plot" className="sr-only">{tr("New plot name")}</label>
        <input id="new-plot" value={name} onChange={(e) => setName(e.target.value)} maxLength={50}
          placeholder={tr("New plot name, e.g. Plot 21")}
          className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-600" />
        <button type="submit" className={greenBtn} disabled={busy || !name.trim()}><Plus size={16} /> {tr("Add")}</button>
      </form>
    </div>
  )
}

// ── Side panel: one plot ─────────────────────────────────────────────────────

function PlotDetails({ plot, summary, busy, editing, crop, onBack, onDraw, onEdit, onRename, onClear, onToggleActive, onDelete }: {
  plot: Plot
  summary: PlotSummary | null
  busy: boolean
  editing: boolean
  crop: CropHealthState
  onBack: () => void
  onDraw: () => void
  onEdit: () => void
  onRename: (name: string, note: string | null) => void
  onClear: () => void
  onToggleActive: () => void
  onDelete: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(plot.name)
  const [note, setNote] = useState(plot.note ?? '')
  useEffect(() => { setRenaming(false); setName(plot.name); setNote(plot.note ?? '') }, [plot])

  return (
    <>
      <div className={`${panelBody} space-y-4`}>
        <button type="button" onClick={onBack} disabled={editing}
          className="-ml-1 inline-flex items-center gap-1.5 rounded-md px-1 text-sm font-medium text-green-800 hover:text-green-900 min-h-[36px] disabled:opacity-50">
          <ArrowLeft size={15} /> {tr("All plots")}
        </button>

        <PlotSummaryBlock plot={plot} summary={summary} isAdmin showLosses>
          {crop.on && <CropHealthBlock plot={plot} crop={crop} isAdmin />}
        </PlotSummaryBlock>
      </div>

      <div className="border-t border-gray-100 bg-white p-4">
        {renaming ? (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onRename(name.trim(), note.trim() || null) }}>
            <label className="block text-xs font-semibold text-gray-700" htmlFor="plot-name">{tr("Name")}</label>
            <input id="plot-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={50}
              className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-600" />
            <label className="block text-xs font-semibold text-gray-700" htmlFor="plot-note">{tr("Note")}</label>
            <textarea id="plot-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000}
              className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-green-600" />
            <div className="flex gap-2">
              <button type="submit" className={`${greenBtn} flex-1`} disabled={busy || !name.trim()}>{tr("Save")}</button>
              <button type="button" className={`${toolBtn} flex-1`} onClick={() => setRenaming(false)}>{tr("Cancel")}</button>
            </div>
          </form>
        ) : (
          <div className="flex gap-2">
            {plot.is_active && (
              <button type="button" className={`${greenBtn.replace('rounded-lg', 'rounded-xl')} flex-1`} disabled={busy || editing}
                onClick={plot.boundary ? onEdit : onDraw}>
                <PenLine size={16} /> {plot.boundary ? tr("Edit outline") : tr("Draw outline")}
              </button>
            )}
            <div className={plot.is_active ? '' : 'flex-1'}>
              <Menu label={tr("More actions for {0}", plot.name)} disabled={busy || editing}
                buttonClassName={`${toolBtn.replace('rounded-lg', 'rounded-xl')} ${plot.is_active ? 'w-[48px] px-0' : 'w-full'}`}
                trigger={plot.is_active ? <MoreHorizontal size={18} /> : <><MoreHorizontal size={18} /> {tr("Plot actions")}</>}
                items={[
                  { label: tr("Rename / note"), icon: <Pencil size={15} />, onSelect: () => setRenaming(true) },
                  { label: plot.is_active ? tr("Deactivate") : tr("Reactivate"), icon: <Power size={15} />, onSelect: onToggleActive },
                  ...(plot.boundary ? [{ label: tr("Remove outline"), icon: <X size={15} />, onSelect: onClear }] : []),
                  { label: tr("Delete"), icon: <Trash2 size={15} />, danger: true, onSelect: onDelete,
                    disabled: plot.batch_count > 0,
                    hint: plot.batch_count > 0 ? tr("Has batches: deactivate instead") : undefined },
                ]} />
            </div>
          </div>
        )}
      </div>
    </>
  )
}

// ── Side panel: crop health for all plots (admin) ────────────────────────────

function CropHealthAdmin({ crop, busy, progress, targets, onRefresh }: {
  crop: CropHealthState
  busy: boolean
  progress: string
  targets: number
  onRefresh: () => void
}) {
  const usage = crop.data?.usage
  const num = (v: number) => v.toLocaleString(locale, { maximumFractionDigits: 1 })
  return (
    <section className="space-y-2 rounded-xl border border-green-200 p-3" aria-label={tr("Crop health")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Satellite size={15} className="text-green-700" /> {tr("Crop health")}
        </h3>
        <span className="text-[11px] font-medium text-green-900">{tr("Experimental")}</span>
      </div>
      {crop.data && !crop.data.configured ? (
        <p className="text-xs text-gray-600">{tr("Not set up yet: add CDSE_CLIENT_ID and CDSE_CLIENT_SECRET to backend/.env.")}</p>
      ) : (
        <>
          <p className="text-xs text-gray-600">
            {tr("Nothing is fetched automatically. Readings update only when you press a check button.")}
          </p>
          <button type="button" className={`${toolBtn} w-full`} disabled={busy || !!progress || targets === 0 || !crop.data}
            onClick={onRefresh}>
            {progress ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {progress || tr("Check satellite for all plots ({0})", targets)}
          </button>
          {usage && (
            <p className="text-[11px] text-gray-500 tabular-nums">
              {tr("This month: {0} of {1} processing units, {2} request(s).", num(usage.processing_units),
                num(usage.processing_unit_limit), usage.requests)}
            </p>
          )}
        </>
      )}
    </section>
  )
}

/**
 * Height that fills the screen from the element's top down, on wide screens
 * (side-by-side layout) only; undefined on narrow screens, where the panel
 * flows under the map.
 */
function useFillHeight(ref: React.RefObject<HTMLElement>, min = 420, bottomGap = 32): number | undefined {
  const [height, setHeight] = useState<number>()
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    const measure = () => {
      const el = ref.current
      if (!el || !wide.matches) { setHeight(undefined); return }
      setHeight(Math.max(min, Math.round(window.innerHeight - el.getBoundingClientRect().top - bottomGap)))
    }
    measure()
    // Notices above the map come and go, so watch the page's size as well as the window
    const observer = new ResizeObserver(measure)
    if (ref.current?.parentElement) observer.observe(ref.current.parentElement)
    window.addEventListener('resize', measure)
    wide.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      wide.removeEventListener('change', measure)
    }
  }, [ref, min, bottomGap])
  return height
}
