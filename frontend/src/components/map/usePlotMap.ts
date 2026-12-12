import { useCallback, useEffect, useState } from 'react'
import type L from 'leaflet'

import { apiClient, apiErrorMessage } from '../../services/api'
import type { FarmMapView, Plot } from '../../types'
import { tr } from '../../i18n'
import { DEFAULT_VIEW } from './baseLayers'
import { fitTo } from './PlotMap'

/**
 * Plots, the saved start view and the map instance, shared by the Farm Map and
 * the Harvest map view. The first view is the saved farm location, else the
 * drawn plots, else a neutral view of Malaysia; a plot given in focusId is
 * zoomed to instead.
 */
export function usePlotMap({ includeInactive = false, focusId = null }: { includeInactive?: boolean; focusId?: number | null } = {}) {
  const [plots, setPlots] = useState<Plot[] | null>(null)
  const [view, setView] = useState<FarmMapView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [map, setMap] = useState<L.Map | null>(null)
  const [fitted, setFitted] = useState(false)

  const reload = useCallback(async () => {
    try {
      setPlots(await apiClient.listPlots(includeInactive))
      setLoadError('')
    } catch (err) {
      setLoadError(apiErrorMessage(err, tr("Could not load the plots.")))
    }
  }, [includeInactive])

  useEffect(() => { reload() }, [reload])
  useEffect(() => {
    apiClient.getFarmMapView().then(setView).catch(() => setView({ lat: null, lng: null, zoom: null, is_set: false }))
  }, [])

  useEffect(() => {
    if (!map || !plots || !view || fitted) return
    setFitted(true)
    const focus = plots.find((p) => p.id === focusId)?.boundary
    if (focus) fitTo(map, [focus])
    else if (!view.is_set) fitTo(map, plots.flatMap((p) => (p.boundary ? [p.boundary] : [])))
  }, [map, plots, view, fitted, focusId])

  /** Zoom to a plot's outline, if it has one */
  const focus = useCallback((plot: Plot | undefined | null) => {
    if (map && plot?.boundary) fitTo(map, [plot.boundary])
  }, [map])

  const centre: [number, number] = view?.is_set ? [view.lat!, view.lng!] : [DEFAULT_VIEW.lat, DEFAULT_VIEW.lng]
  const zoom = view?.is_set ? view.zoom! : DEFAULT_VIEW.zoom

  return { plots, view, setView, loadError, reload, map, setMap, focus, centre, zoom, ready: !!(plots && view) }
}
