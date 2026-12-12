import { tr } from '../../i18n'
import { lang } from '../../i18n'

/**
 * Map search: coordinates or a place name.
 *
 * Coordinates ("1.4854, 103.3920") are read here and never leave the app.
 *
 * Place names go to a geocoding service, limited to Malaysia:
 *  - Esri World Geocoding when VITE_ARCGIS_API_KEY is set (the same key as the
 *    satellite tiles). Results are only shown, never stored, so they count as
 *    non-stored geocodes (forStorage is left false).
 *  - Otherwise OpenStreetMap Nominatim, under its usage policy
 *    (https://operations.osmfoundation.org/policies/nominatim/): one search per
 *    press of the Search button, at most one request per second, no search as
 *    you type, repeated searches answered from a cache, and the OpenStreetMap
 *    credit shown with the results. The browser sends the site as the referrer.
 */

export interface SearchResult {
  label: string
  detail?: string
  lat: number
  lng: number
  /** [south, west, north, east] when the provider gives an area */
  bounds?: [number, number, number, number]
}

export type SearchProvider = 'coordinates' | 'esri' | 'osm'

export interface SearchOutcome {
  provider: SearchProvider
  results: SearchResult[]
}

const ARCGIS_KEY = (import.meta.env.VITE_ARCGIS_API_KEY as string | undefined)?.trim() || ''

export const SEARCH_CREDIT: Record<Exclude<SearchProvider, 'coordinates'>, string> = {
  esri: 'Search: Esri',
  osm: 'Search results © OpenStreetMap contributors',
}

// ── Coordinates ──────────────────────────────────────────────────────────────

/**
 * "1.4854, 103.3920", "1.4854 103.3920", "1.4854N 103.3920E" or "1.4854° N, 103.3920° E".
 * Latitude first, as Google Maps copies it. Returns null when the text is not coordinates.
 */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  const m = text.trim().match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i,
  )
  if (!m) return null
  let lat = Number(m[1])
  let lng = Number(m[3])
  if (m[2]?.toUpperCase() === 'S') lat = -Math.abs(lat)
  if (m[4]?.toUpperCase() === 'W') lng = -Math.abs(lng)
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat, lng }
}

// ── Place names ──────────────────────────────────────────────────────────────

const cache = new Map<string, SearchOutcome>()
let lastRequestAt = 0
const MIN_INTERVAL_MS = 1100

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function esri(query: string): Promise<SearchResult[]> {
  const url = new URL('https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates')
  url.search = new URLSearchParams({
    f: 'json', singleLine: query, countryCode: 'MYS', maxLocations: '5',
    outFields: 'PlaceName,Place_addr', langCode: lang === 'ms' ? 'MS' : 'EN', token: ARCGIS_KEY,
  }).toString()
  const res = await fetch(url)
  const data = await res.json()
  if (!res.ok || data.error) throw new Error('esri')
  return (data.candidates ?? []).map((c: {
    address: string; location: { x: number; y: number }; attributes?: { Place_addr?: string }
    extent?: { xmin: number; ymin: number; xmax: number; ymax: number }
  }) => ({
    label: c.address,
    detail: c.attributes?.Place_addr && c.attributes.Place_addr !== c.address ? c.attributes.Place_addr : undefined,
    lat: c.location.y,
    lng: c.location.x,
    bounds: c.extent ? [c.extent.ymin, c.extent.xmin, c.extent.ymax, c.extent.xmax] : undefined,
  }))
}

async function nominatim(query: string): Promise<SearchResult[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.search = new URLSearchParams({
    format: 'jsonv2', q: query, countrycodes: 'my', limit: '5', 'accept-language': lang === 'ms' ? 'ms,en' : 'en',
  }).toString()
  const res = await fetch(url)
  if (!res.ok) throw new Error('osm')
  const data = await res.json() as { display_name: string; lat: string; lon: string; boundingbox?: string[] }[]
  return data.map((d) => {
    const [first, ...rest] = d.display_name.split(', ')
    const bb = d.boundingbox?.map(Number)
    return {
      label: first,
      detail: rest.join(', ') || undefined,
      lat: Number(d.lat),
      lng: Number(d.lon),
      bounds: bb && bb.length === 4 ? [bb[0], bb[2], bb[1], bb[3]] : undefined,
    }
  })
}

/** Search for coordinates or a place. Throws an Error with a plain message. */
export async function searchLocation(text: string): Promise<SearchOutcome> {
  const query = text.trim()
  const coords = parseCoordinates(query)
  if (coords) {
    return { provider: 'coordinates', results: [{ label: `${coords.lat}, ${coords.lng}`, ...coords }] }
  }
  if (query.length < 2) throw new Error(tr("Type a place name or coordinates."))

  const provider: SearchProvider = ARCGIS_KEY ? 'esri' : 'osm'
  const key = `${provider}:${query.toLowerCase()}`
  const cached = cache.get(key)
  if (cached) return cached

  const since = Date.now() - lastRequestAt
  if (since < MIN_INTERVAL_MS) await wait(MIN_INTERVAL_MS - since)
  lastRequestAt = Date.now()
  try {
    const results = provider === 'esri' ? await esri(query) : await nominatim(query)
    const outcome = { provider, results }
    cache.set(key, outcome)
    return outcome
  } catch {
    throw new Error(tr("The place search is not available right now. You can still enter coordinates."))
  }
}
