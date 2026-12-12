import type { PlotPolygon } from '../../types'
import { locale, tr } from '../../i18n'

/**
 * Plot geometry helpers for the Farm Map. The area uses the same spherical
 * formula as the backend (app/services/plot_geometry.py), so the live figure
 * shown while drawing matches the one saved.
 */

const EARTH_RADIUS_M = 6378137
const rad = (d: number) => (d * Math.PI) / 180

/** Area in m² of a ring of [lng, lat] positions (closed or not) */
export function ringAreaM2(ring: number[][]): number {
  if (ring.length < 3) return 0
  const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring : [...ring, ring[0]]
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [lng1, lat1] = pts[i]
    const [lng2, lat2] = pts[i + 1]
    total += rad(lng2 - lng1) * (2 + Math.sin(rad(lat1)) + Math.sin(rad(lat2)))
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2)
}

/** "1.25 ha (12,500 m²)" */
export function formatArea(m2: number | null | undefined): string {
  if (m2 == null) return tr("No outline yet")
  const ha = m2 / 10000
  const haText = ha.toLocaleString(locale, { maximumFractionDigits: ha < 10 ? 2 : 1 })
  return tr("{0} ha ({1} m²)", haText, Math.round(m2).toLocaleString(locale))
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return ''
  return new Date(value).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Leaflet lat/lng pairs to a closed GeoJSON Polygon */
export function toPolygon(latlngs: { lat: number; lng: number }[]): PlotPolygon {
  const ring = latlngs.map((p) => [round(p.lng), round(p.lat)])
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
    ring.push([...ring[0]])
  }
  return { type: 'Polygon', coordinates: [ring] }
}

const round = (v: number) => Math.round(v * 1e7) / 1e7

// ── Reading KML / GeoJSON files ─────────────────────────────────────────────

export interface FileShape {
  /** The plot name as written in the file; matched to a plot by the backend */
  name: string
  /** Sent as found; the backend checks it with the same rules as drawing */
  geometry: unknown
}

export interface ParsedFile {
  shapes: FileShape[]
  /** Placemarks / features with no polygon (points, lines), not imported */
  ignored: number
}

const MAX_SHAPES = 200

/** Read a .kml, .geojson or .json file into named shapes. Throws an Error with a plain message. */
export async function readOutlineFile(file: File): Promise<ParsedFile> {
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.kmz')) {
    throw new Error(tr("KMZ files are compressed. In Google Earth, save the plots as KML instead, then import that file."))
  }
  if (file.size > 5 * 1024 * 1024) throw new Error(tr("The file is larger than 5 MB."))
  const text = await file.text()
  const parsed = lower.endsWith('.kml') || text.trimStart().startsWith('<') ? parseKml(text) : parseGeoJson(text)
  if (!parsed.shapes.length) throw new Error(tr("No polygons were found in this file."))
  if (parsed.shapes.length > MAX_SHAPES) throw new Error(tr("The file has more than {0} shapes.", MAX_SHAPES))
  return parsed
}

function parseKml(text: string): ParsedFile {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error(tr("This KML file could not be read."))
  const shapes: FileShape[] = []
  let ignored = 0
  for (const placemark of Array.from(doc.getElementsByTagNameNS('*', 'Placemark'))) {
    const nameEl = Array.from(placemark.children).find((c) => c.localName === 'name')
    const name = nameEl?.textContent?.trim() ?? ''
    const polygons = Array.from(placemark.getElementsByTagNameNS('*', 'Polygon')).map((poly) => {
      const rings = (tag: string) => Array.from(poly.getElementsByTagNameNS('*', tag))
        .map((b) => kmlCoords(b.getElementsByTagNameNS('*', 'coordinates')[0]?.textContent ?? ''))
      // Holes are passed on so the backend can say they are not supported
      return [...rings('outerBoundaryIs'), ...rings('innerBoundaryIs')]
    })
    if (!polygons.length) {
      ignored++
      continue
    }
    shapes.push({
      name,
      geometry: polygons.length === 1
        ? { type: 'Polygon', coordinates: polygons[0] }
        : { type: 'MultiPolygon', coordinates: polygons },
    })
  }
  return { shapes, ignored }
}

/** "lng,lat[,alt] lng,lat[,alt] ..." */
function kmlCoords(text: string): number[][] {
  return text.trim().split(/\s+/).filter(Boolean).map((t) => t.split(',').map(Number))
}

const NAME_KEYS = ['name', 'Name', 'NAME', 'plot', 'Plot', 'PLOT', 'plot_name', 'title', 'label']

function parseGeoJson(text: string): ParsedFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(tr("This GeoJSON file could not be read."))
  }
  const obj = data as { type?: string; features?: unknown[] }
  const features = obj?.type === 'FeatureCollection' && Array.isArray(obj.features) ? obj.features
    : obj?.type === 'Feature' ? [obj] : null
  if (!features) throw new Error(tr("The file must be a GeoJSON FeatureCollection with a name for each plot."))

  const shapes: FileShape[] = []
  let ignored = 0
  for (const f of features as { geometry?: { type?: string }; properties?: Record<string, unknown>; id?: unknown }[]) {
    const kind = f?.geometry?.type
    if (kind !== 'Polygon' && kind !== 'MultiPolygon') {
      ignored++
      continue
    }
    const props = f.properties ?? {}
    const key = NAME_KEYS.find((k) => typeof props[k] === 'string' || typeof props[k] === 'number')
    const name = key ? String(props[key]).trim() : f.id != null ? String(f.id) : ''
    shapes.push({ name, geometry: f.geometry })
  }
  return { shapes, ignored }
}
