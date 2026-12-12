/**
 * Base maps for the Farm Map, each with the attribution its provider requires.
 *
 * Satellite: Esri World Imagery through the ArcGIS basemap service, which needs
 * an ArcGIS API key in VITE_ARCGIS_API_KEY (frontend/.env, never committed).
 * The key is sent with every tile request, so it is visible in the browser:
 * restrict it to this site's referrer URLs in the ArcGIS developer dashboard.
 * Esri requires "Powered by Esri" and the imagery sources to be shown.
 *
 * Street: OpenStreetMap's standard tiles, for light use under the OSM Tile Usage
 * Policy, with the required "© OpenStreetMap contributors" credit.
 *
 * Tiles are never downloaded in bulk or cached offline here (both providers forbid it).
 */

export type BaseLayerId = 'satellite' | 'street'

export interface BaseLayer {
  id: BaseLayerId
  url: string
  attribution: string
  /** Highest zoom the provider serves; Leaflet enlarges tiles beyond it */
  maxNativeZoom: number
}

const ARCGIS_KEY = (import.meta.env.VITE_ARCGIS_API_KEY as string | undefined)?.trim() || ''

export const SATELLITE_AVAILABLE = ARCGIS_KEY.length > 0

export const BASE_LAYERS: Record<BaseLayerId, BaseLayer> = {
  satellite: {
    id: 'satellite',
    url: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(ARCGIS_KEY)}`,
    attribution: 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener noreferrer">Esri</a> | '
      + 'Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    // Rural imagery is not always available above 18; beyond it tiles are enlarged instead
    maxNativeZoom: 18,
  },
  street: {
    id: 'street',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    maxNativeZoom: 19,
  },
}

export const MAX_ZOOM = 20

/** Neutral start until the admin sets the farm location: Peninsular Malaysia */
export const DEFAULT_VIEW = { lat: 4.2, lng: 102.0, zoom: 7 }

const STORAGE_KEY = 'pinetrack_farm_map_base'

export function savedBaseLayer(): BaseLayerId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'satellite' && SATELLITE_AVAILABLE) return 'satellite'
    if (saved === 'street') return 'street'
  } catch { /* not stored */ }
  return SATELLITE_AVAILABLE ? 'satellite' : 'street'
}

export function saveBaseLayer(id: BaseLayerId) {
  try { localStorage.setItem(STORAGE_KEY, id) } catch { /* not stored */ }
}
