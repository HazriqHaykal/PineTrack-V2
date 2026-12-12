import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { List, Map as MapIcon } from 'lucide-react'

import { tr } from '../../i18n'

/** The map view carries the map library, so it loads only when Map is chosen */
export const LazyHarvestMapView = React.lazy(() => import('./HarvestMapView'))

export type HarvestView = 'list' | 'map'

/** List or Map, kept in the address (?view=map) so Back and shared links work */
export function useHarvestView(): [HarvestView, (v: HarvestView) => void] {
  const [params, setParams] = useSearchParams()
  const view: HarvestView = params.get('view') === 'map' ? 'map' : 'list'
  const setView = (v: HarvestView) => {
    const next = new URLSearchParams(params)
    if (v === 'map') next.set('view', 'map')
    else {
      next.delete('view')
      next.delete('plot')
    }
    setParams(next)
  }
  return [view, setView]
}

/** List | Map switch for the Harvest pages (admin and worker) */
export default function HarvestViewSwitch({ view, onChange }: { view: HarvestView; onChange: (v: HarvestView) => void }) {
  const options: { id: HarvestView; label: string; Icon: typeof List }[] = [
    { id: 'list', label: tr("List"), Icon: List },
    { id: 'map', label: tr("Map"), Icon: MapIcon },
  ]
  return (
    <div role="group" aria-label={tr("Harvest view")} className="inline-flex rounded-xl bg-green-50 p-1">
      {options.map(({ id, label, Icon }) => (
        <button key={id} type="button" aria-pressed={view === id} onClick={() => onChange(id)}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 text-sm font-semibold transition-colors ${
            view === id ? 'bg-green-900 text-white' : 'text-green-900 hover:bg-green-100'}`}>
          <Icon size={15} /> {label}
        </button>
      ))}
    </div>
  )
}

/** Shown while the map view loads */
export function MapViewFallback() {
  return <div className="h-[56vh] min-h-[380px] rounded-xl border border-gray-200 bg-white" />
}
