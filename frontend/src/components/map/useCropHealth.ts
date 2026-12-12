import { useCallback, useEffect, useMemo, useState } from 'react'

import { apiClient, apiErrorMessage } from '../../services/api'
import type { CropHealthOverview, CropHealthRefresh, Plot, PlotHealth } from '../../types'
import { locale, tr } from '../../i18n'

const STORAGE_KEY = 'pinetrack_crop_health_on'

// Greenness shading: white (low) to dark green (high). Only green and white.
const LOW = 0.2
const HIGH = 0.85
const WHITE = [255, 255, 255]
const DEEP = [22, 101, 52] // #166534

/** Fill colour for an NDVI value; outlines and labels stay dark so a very light fill never hides them */
export function greennessColour(ndvi: number): string {
  const t = Math.min(1, Math.max(0, (ndvi - LOW) / (HIGH - LOW)))
  const [r, g, b] = WHITE.map((w, i) => Math.round(w + (DEEP[i] - w) * t))
  return `rgb(${r}, ${g}, ${b})`
}

export const ndviText = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Experimental crop health for the map pages. Viewing only reads stored values;
 * Copernicus is called only by refreshPlot / refreshAll, which admins trigger
 * by pressing a button. The switch is remembered on this device.
 */
export function useCropHealth() {
  const [on, setOn] = useState(() => localStorage.getItem(STORAGE_KEY) === '1')
  const [data, setData] = useState<CropHealthOverview | null>(null)
  const [loadError, setLoadError] = useState('')

  const toggle = useCallback(() => {
    setOn((v) => {
      localStorage.setItem(STORAGE_KEY, v ? '0' : '1')
      return !v
    })
  }, [])

  const reload = useCallback(async () => {
    try {
      setData(await apiClient.getCropHealth())
      setLoadError('')
    } catch (err) {
      setLoadError(apiErrorMessage(err, tr("Could not load crop health.")))
    }
  }, [])

  // Stored values are loaded only once the switch is on
  useEffect(() => { if (on && !data) reload() }, [on, data, reload])

  const byPlot = useMemo(() => new Map((data?.plots ?? []).map((p) => [p.plot_id, p])), [data])

  const apply = (r: CropHealthRefresh) => setData((d) => d && {
    ...d, plots: [...d.plots.filter((p) => p.plot_id !== r.plot_id), r.plot],
  })

  /** One plot (admin). Copernicus problems come back as result "failed", not as an error. */
  const refreshPlot = useCallback(async (plotId: number, force = false) => {
    const r = await apiClient.refreshCropHealth(plotId, force)
    apply(r)
    reload() // this month's usage, as the server counted it
    return r
  }, [reload])

  /** Every drawn, active plot in turn, so no single request runs long (admin) */
  const refreshAll = useCallback(async (plots: Plot[], onProgress: (done: number, total: number, name: string) => void) => {
    const targets = plots.filter((p) => p.is_active && p.boundary)
    const results: CropHealthRefresh[] = []
    for (let i = 0; i < targets.length; i++) {
      onProgress(i, targets.length, targets[i].name)
      const r = await apiClient.refreshCropHealth(targets[i].id)
      apply(r)
      results.push(r)
      // Stop early when Copernicus is failing, rather than repeat the same error 20 times
      if (r.result === 'failed' || r.result === 'not_configured' || r.result === 'budget') break
    }
    onProgress(targets.length, targets.length, '')
    await reload() // exact usage figures from the server
    return results
  }, [reload])

  /** Map shading and label for a plot while the switch is on */
  const shade = useCallback((plot: Plot): string | undefined => {
    const v = byPlot.get(plot.id)?.last_clear?.ndvi
    return v == null ? undefined : greennessColour(v)
  }, [byPlot])

  const label = useCallback((plot: Plot): string | undefined => {
    if (!plot.boundary) return undefined
    const v = byPlot.get(plot.id)?.last_clear?.ndvi
    return v == null ? tr("No reading") : `NDVI ${ndviText(v)}`
  }, [byPlot])

  /** Changes whenever the shading or labels would change, so the map redraws them */
  const layersKey = useMemo(() => on
    ? `crop:${(data?.plots ?? []).map((p) => `${p.plot_id}=${p.last_clear?.ndvi ?? ''}`).join(',')}`
    : 'off', [on, data])

  return { on, toggle, data, loadError, reload, layersKey, health: (id: number): PlotHealth | undefined => byPlot.get(id),
    refreshPlot, refreshAll, shade, label }
}

export type CropHealthState = ReturnType<typeof useCropHealth>
