import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { Loader2, MapPin, Search, X } from 'lucide-react'

import { tr } from '../../i18n'
import { SEARCH_CREDIT, SearchOutcome, SearchResult, searchLocation } from './geocode'

/**
 * Search box for the Farm Map: coordinates or a place name. Choosing a result
 * only moves the map and marks the spot; no plot or setting is changed.
 */
export default function MapSearch({ map }: { map: L.Map | null }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null)
  const marker = useRef<L.CircleMarker | null>(null)
  const [marked, setMarked] = useState(false)

  const clearMarker = () => {
    marker.current?.remove()
    marker.current = null
    setMarked(false)
  }
  useEffect(() => () => { marker.current?.remove() }, [])

  const go = (r: SearchResult) => {
    if (!map) return
    clearMarker()
    marker.current = L.circleMarker([r.lat, r.lng], {
      radius: 9, color: '#ffffff', weight: 3, fillColor: '#15803d', fillOpacity: 1,
    }).bindTooltip(r.label, { direction: 'top', offset: [0, -8] }).addTo(map)
    setMarked(true)
    const [s, w, n, e] = r.bounds ?? [r.lat, r.lng, r.lat, r.lng]
    // A wide area (a town or district) is fitted; a point is shown close up
    if (n - s > 0.002 || e - w > 0.002) {
      map.fitBounds([[s, w], [n, e]], { maxZoom: 17, padding: [24, 24] })
    } else {
      map.setView([r.lat, r.lng], Math.max(map.getZoom(), 17))
    }
    setOutcome(null)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    setOutcome(null)
    try {
      const found = await searchLocation(text)
      if (found.provider === 'coordinates') go(found.results[0])
      else if (!found.results.length) setError(tr("No places found in Malaysia for \"{0}\".", text.trim()))
      else if (found.results.length === 1) go(found.results[0])
      else setOutcome(found)
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Search failed."))
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setText('')
    setError('')
    setOutcome(null)
    clearMarker()
  }

  return (
    <div className="relative w-full">
      <form onSubmit={submit} role="search" className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <label htmlFor="map-search" className="sr-only">{tr("Search a place or coordinates")}</label>
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input id="map-search" value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="search"
            placeholder={tr("Search a place or coordinates, for example 1.4854, 103.3920")}
            className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-10 pr-9 text-sm shadow-sm min-h-[46px] focus:outline-none focus:ring-2 focus:ring-green-600" />
          {(text || marked) && (
            <button type="button" onClick={reset} aria-label={tr("Clear search")}
              className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-md text-gray-400 hover:text-gray-700">
              <X size={15} />
            </button>
          )}
        </div>
        <button type="submit" disabled={busy || !map || !text.trim()} aria-label={tr("Search")}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-700 px-5 text-sm font-semibold text-white shadow-sm hover:bg-green-800 min-h-[46px] min-w-[46px] disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} className="sm:hidden" />}
          <span className="hidden sm:inline">{tr("Search")}</span>
        </button>
      </form>

      {error && <p className="mt-1.5 text-xs text-red-700">{error}</p>}

      {outcome && outcome.provider !== 'coordinates' && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1.5 rounded-xl border border-gray-200 bg-white shadow-lg">
          <ul className="max-h-72 overflow-y-auto py-1">
            {outcome.results.map((r, i) => (
              <li key={i}>
                <button type="button" onClick={() => go(r)}
                  className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left hover:bg-green-50 min-h-[48px]">
                  <MapPin size={15} className="mt-0.5 shrink-0 text-green-700" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900">{r.label}</span>
                    {r.detail && <span className="block text-xs text-gray-500 truncate">{r.detail}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-gray-100 px-3.5 py-1.5">
            <span className="text-[11px] text-gray-500">{SEARCH_CREDIT[outcome.provider]}</span>
            <button type="button" onClick={() => setOutcome(null)} className="text-xs font-medium text-gray-600 hover:text-gray-900 py-1">
              {tr("Close")}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
