import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { AttributionControl, MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet'
import '@geoman-io/leaflet-geoman-free'
import 'leaflet/dist/leaflet.css'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'
import './map.css'

import type { Plot, PlotPolygon } from '../../types'
import { BASE_LAYERS, BaseLayerId, MAX_ZOOM } from './baseLayers'
import { ringAreaM2, toPolygon } from './geo'

/** What the map is doing: showing plots, drawing a new outline, or editing one */
export type MapMode =
  | { kind: 'view' }
  | { kind: 'draw'; plotId: number }
  | { kind: 'edit'; plotId: number }

export interface PreviewShape {
  key: string
  label: string
  polygon: PlotPolygon
}

// Minimal green and white; no grade colours
const GREEN = '#15803d'
const DARK_GREEN = '#14532d'
const STYLE = { color: GREEN, weight: 2, fillColor: '#ffffff', fillOpacity: 0.18 }
const SELECTED = { color: DARK_GREEN, weight: 4, fillColor: '#86efac', fillOpacity: 0.55 }
const INACTIVE = { color: '#6b7280', weight: 2, dashArray: '4 6', fillColor: '#ffffff', fillOpacity: 0.1 }
const PREVIEW = { color: '#ffffff', weight: 3, dashArray: '8 6', fillColor: GREEN, fillOpacity: 0.2 }
const DRAW_PATH = { color: DARK_GREEN, weight: 3, fillColor: '#ffffff', fillOpacity: 0.25 }
// Red is used only for high-priority alerts (admin Harvest map), never for grades
const ALERT = { color: '#dc2626', weight: 2.5, fillColor: '#ef4444', fillOpacity: 0.35 }
const ALERT_SELECTED = { color: '#7f1d1d', weight: 4.5, fillColor: '#b91c1c', fillOpacity: 0.5 }

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Small warning triangle drawn as SVG (no emoji, no icon font) */
function warningIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '12')
  svg.setAttribute('height', '12')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'plot-label-icon')
  for (const d of ['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z', 'M12 9v4', 'M12 17h.01']) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('stroke-width', '2.4')
    path.setAttribute('stroke-linecap', 'round')
    path.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(path)
  }
  return svg
}

/** Labels only once plots are large enough on screen to read them */
const LABEL_ZOOM = 15

export const latLngsOf = (polygon: PlotPolygon) =>
  polygon.coordinates[0].slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng))

/** Fit the map to some outlines (no-op when there are none) */
export function fitTo(map: L.Map, polygons: PlotPolygon[], maxZoom = 18) {
  const points = polygons.flatMap(latLngsOf)
  if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom })
}

// Geoman's own toolbar buttons call these; they are not in its public typings
type DrawShape = { _finishShape?: () => void; _removeLastVertex?: () => void; _layer?: L.Polyline }
const drawShape = (map: L.Map) => (map.pm.Draw as unknown as { Polygon: DrawShape }).Polygon

/** Close the outline being drawn (same as tapping its first corner) */
export function finishDrawing(map: L.Map) {
  const shape = drawShape(map)
  const corners = (shape._layer?.getLatLngs() as L.LatLng[] | undefined)?.length ?? 0
  if (corners >= 3) shape._finishShape?.()
}

export function undoLastCorner(map: L.Map) {
  drawShape(map)._removeLastVertex?.()
}

/** Label as an element, so a plot name is always shown as text, never read as HTML */
function label(title: string, sub?: string, alert = false): HTMLElement {
  const el = document.createElement('div')
  const name = document.createElement('div')
  if (alert) {
    name.className = 'plot-label-name'
    name.appendChild(warningIcon())
    name.appendChild(document.createTextNode(title))
  } else {
    name.textContent = title
  }
  el.appendChild(name)
  if (sub) {
    const line = document.createElement('div')
    line.className = 'plot-label-sub'
    line.textContent = sub
    el.appendChild(line)
  }
  return el
}

interface Labelled {
  poly: L.Polygon
  /** The selected plot is placed first */
  first: boolean
  /** Then plots with an alert, so their label is the last to be hidden */
  alert: boolean
  area: number
}

const SUB_HIDDEN = 'plot-label-sub-hidden'
const LABEL_HIDDEN = 'plot-label-hidden'
const GAP = 2 // px between labels

function overlaps(a: DOMRect, b: DOMRect) {
  return a.left < b.right + GAP && b.left < a.right + GAP && a.top < b.bottom + GAP && b.top < a.bottom + GAP
}

/**
 * Place labels one by one, selected plot first, then larger plots. A label that
 * would overlap one already placed loses its second line; if it still overlaps
 * it is hidden until the map is zoomed in. The panel always shows the full value.
 */
function declutter(labelled: Labelled[]) {
  const placed: DOMRect[] = []
  const order = [...labelled].sort((a, b) =>
    Number(b.first) - Number(a.first) || Number(b.alert) - Number(a.alert) || b.area - a.area)
  for (const { poly } of order) {
    const el = poly.getTooltip()?.getElement()
    if (!el) continue
    el.classList.remove(SUB_HIDDEN, LABEL_HIDDEN)
    let box = el.getBoundingClientRect()
    if (!box.width) continue // labels hidden at this zoom
    if (placed.some((p) => overlaps(box, p))) {
      el.classList.add(SUB_HIDDEN)
      box = el.getBoundingClientRect()
      if (placed.some((p) => overlaps(box, p))) {
        el.classList.add(LABEL_HIDDEN)
        continue
      }
    }
    placed.push(box)
  }
}

function areaOf(latlngs: L.LatLng[]) {
  return ringAreaM2(latlngs.map((p) => [p.lng, p.lat]))
}

interface LayerProps {
  plots: Plot[]
  selectedId: number | null
  onSelect: (id: number | null) => void
  /** Leave out for a read-only map */
  mode?: MapMode
  /** Live area (m²) while drawing or editing; null when not */
  onArea?: (m2: number | null) => void
  /** The outline being edited, after each change */
  onEditShape?: (polygon: PlotPolygon) => void
  /** A new outline was closed */
  onDrawn?: (polygon: PlotPolygon) => void
  preview?: PreviewShape[]
  /** Second line under a plot's name on the map, e.g. "2 batches · 129 kg" */
  labelSub?: (plot: Plot) => string | undefined
  /** Fill colour per plot (crop health); plots without one get a plain light fill */
  shade?: (plot: Plot) => string | undefined
  /** Change this to redraw outlines and labels when labelSub / shade results change */
  layersKey?: string
  /** Plots with a high-priority alert: drawn red with a warning label (admin Harvest map only) */
  alertPlotIds?: Set<number>
}

const VIEW: MapMode = { kind: 'view' }
const NO_PREVIEW: PreviewShape[] = []
const noop = () => {}

function PlotLayers({
  plots, selectedId, onSelect, mode = VIEW, onArea = noop, onEditShape = noop, onDrawn = noop, preview = NO_PREVIEW, labelSub,
  shade, layersKey = '', alertPlotIds,
}: LayerProps) {
  const map = useMap()
  // Latest callbacks, so the layers are not rebuilt when a parent re-renders
  const cb = useRef({ onSelect, onArea, onEditShape, onDrawn, labelSub, shade })
  cb.current = { onSelect, onArea, onEditShape, onDrawn, labelSub, shade }

  // Plot outlines
  useEffect(() => {
    const group = L.layerGroup().addTo(map)
    const viewing = mode.kind === 'view'
    const labelled: Labelled[] = []
    for (const plot of plots) {
      if (!plot.boundary) continue
      const editing = mode.kind === 'edit' && mode.plotId === plot.id
      const picked = editing || plot.id === selectedId
      const alert = !!alertPlotIds?.has(plot.id) && !editing
      let style: L.PathOptions = picked ? SELECTED : plot.is_active ? STYLE : INACTIVE
      if (cb.current.shade && !editing) {
        // Crop health: the fill carries the value; a dark outline keeps even a near-white plot visible
        const fill = cb.current.shade(plot)
        style = { ...style, color: DARK_GREEN, weight: picked ? 5 : 2.5,
          fillColor: fill ?? '#ffffff', fillOpacity: fill ? 0.78 : 0.12 }
      }
      if (alert) style = picked ? ALERT_SELECTED : ALERT
      const poly = L.polygon(latLngsOf(plot.boundary), { ...style, interactive: viewing || editing })
      poly.bindTooltip(label(plot.name, cb.current.labelSub?.(plot), alert),
        { permanent: true, direction: 'center', className: alert ? 'plot-label plot-label-alert' : 'plot-label', interactive: false })
      if (viewing) {
        poly.on('click', (e) => {
          L.DomEvent.stopPropagation(e)
          cb.current.onSelect(plot.id)
        })
      }
      poly.addTo(group)
      labelled.push({ poly, first: plot.id === selectedId, alert, area: plot.area_m2 ?? 0 })
      if (editing) {
        const report = () => {
          const latlngs = poly.getLatLngs()[0] as L.LatLng[]
          cb.current.onArea(areaOf(latlngs))
          cb.current.onEditShape(toPolygon(latlngs))
        }
        poly.pm.enable({ allowSelfIntersection: false, snappable: false, removeVertexOn: 'contextmenu' })
        poly.on('pm:edit pm:change pm:vertexremoved', report)
        report()
      }
    }
    // Keep labels from overlapping: drop the second line first, then the whole label
    const tidy = () => declutter(labelled)
    const frame = requestAnimationFrame(tidy)
    map.on('zoomend moveend resize', tidy)
    return () => {
      cancelAnimationFrame(frame)
      map.off('zoomend moveend resize', tidy)
      group.eachLayer((layer) => (layer as L.Polygon).pm?.disable())
      group.remove()
    }
  }, [map, plots, selectedId, mode, layersKey, alertPlotIds])

  // Tapping empty map clears the selection
  useEffect(() => {
    if (mode.kind !== 'view') return
    const clear = () => cb.current.onSelect(null)
    map.on('click', clear)
    return () => { map.off('click', clear) }
  }, [map, mode])

  // Drawing a new outline
  useEffect(() => {
    if (mode.kind !== 'draw') return
    const onStart: L.LeafletEventHandlerFn = (e) => {
      const working = (e as unknown as { workingLayer: L.Polyline }).workingLayer
      working.on('pm:vertexadded pm:vertexremoved', () => cb.current.onArea(areaOf(working.getLatLngs() as L.LatLng[])))
    }
    const onCreate: L.LeafletEventHandlerFn = (e) => {
      const layer = (e as unknown as { layer: L.Polygon }).layer
      const latlngs = layer.getLatLngs()[0] as L.LatLng[]
      map.removeLayer(layer)
      cb.current.onDrawn(toPolygon(latlngs))
    }
    map.on('pm:drawstart', onStart)
    map.on('pm:create', onCreate)
    map.pm.enableDraw('Polygon', {
      allowSelfIntersection: false,
      snappable: true,
      snapDistance: 16,
      tooltips: false, // instructions are shown, translated, above the map
      templineStyle: DRAW_PATH,
      hintlineStyle: { color: DARK_GREEN, dashArray: [6, 6] },
      pathOptions: DRAW_PATH,
    })
    cb.current.onArea(0)
    return () => {
      map.off('pm:drawstart', onStart)
      map.off('pm:create', onCreate)
      map.pm.disableDraw()
      cb.current.onArea(null)
    }
  }, [map, mode])

  // Shapes from an import file, before they are saved
  useEffect(() => {
    if (!preview.length) return
    const group = L.layerGroup().addTo(map)
    for (const shape of preview) {
      L.polygon(latLngsOf(shape.polygon), { ...PREVIEW, interactive: false })
        .bindTooltip(label(shape.label), { permanent: true, direction: 'center', className: 'plot-label plot-label-preview' })
        .addTo(group)
    }
    fitTo(map, preview.map((s) => s.polygon))
    return () => { group.remove() }
  }, [map, preview])

  // Hide labels when zoomed out
  useEffect(() => {
    const container = map.getContainer()
    const update = () => container.classList.toggle('plot-labels-hidden', map.getZoom() < LABEL_ZOOM)
    update()
    map.on('zoomend', update)
    return () => { map.off('zoomend', update) }
  }, [map])

  return null
}

export default function PlotMap({ base, center, zoom, onReady, ...layers }: LayerProps & {
  base: BaseLayerId
  center: [number, number]
  zoom: number
  onReady: (map: L.Map) => void
}) {
  const layer = BASE_LAYERS[base]
  return (
    // isolate: Leaflet's panes use z-indexes up to 1000; keep them under dialogs and menus
    <div className="farm-map isolate h-full w-full">
      <MapContainer center={center} zoom={zoom} maxZoom={MAX_ZOOM} ref={(m) => { if (m) onReady(m) }}
        attributionControl={false} zoomControl={false} className="h-full w-full rounded-xl" tapTolerance={20}>
        {/* Bottom left, so the overlays at the top of the map stay clear */}
        <ZoomControl position="bottomleft" />
        <TileLayer key={layer.id} url={layer.url} attribution={layer.attribution}
          maxZoom={MAX_ZOOM} maxNativeZoom={layer.maxNativeZoom} />
        <AttributionControl position="bottomright"
          prefix='<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>' />
        <PlotLayers {...layers} />
      </MapContainer>
    </div>
  )
}
