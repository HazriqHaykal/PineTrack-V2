import { useState } from 'react'
import { ChevronDown, Info, Minus } from 'lucide-react'

import { tr } from '../../i18n'
import PlotMap from './PlotMap'
import { BaseLayerId, SATELLITE_AVAILABLE, savedBaseLayer, saveBaseLayer } from './baseLayers'

type PlotMapProps = Parameters<typeof PlotMap>[0]

const LEGEND_KEY = 'pinetrack_map_legend_open'

/**
 * The plot map with its overlays, shared by the Farm Map and the Harvest map
 * view: "Approximate boundaries" at the top left and the Satellite / Street
 * switch at the top right. The chosen base map is remembered on this device.
 */
export default function MapFrame({ className = '', cropHealth, ...props }: Omit<PlotMapProps, 'base'> & {
  className?: string
  /** Experimental crop-health switch and legend */
  cropHealth?: { on: boolean; onToggle: () => void }
}) {
  const [base, setBase] = useState<BaseLayerId>(savedBaseLayer)
  // Legend open or folded, remembered on this device (open on first use)
  const [legendOpen, setLegendOpen] = useState(() => localStorage.getItem(LEGEND_KEY) !== '0')
  const toggleLegend = () => setLegendOpen((v) => {
    localStorage.setItem(LEGEND_KEY, v ? '0' : '1')
    return !v
  })
  const choose = (id: BaseLayerId) => {
    setBase(id)
    saveBaseLayer(id)
  }

  return (
    <div className={`relative rounded-2xl border border-gray-200 bg-gray-100 shadow-sm overflow-hidden ${cropHealth?.on ? 'crop-health-on' : ''} ${className}`}>
      <PlotMap base={base} {...props} />

      <span title={tr("Outlines are traced by hand on map imagery. They are not survey boundaries.")}
        className="pointer-events-auto absolute left-3 top-3 z-[1000] inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white/95 px-3 text-xs font-medium text-gray-800 shadow-sm backdrop-blur">
        <Info size={13} className="text-green-700" /> {tr("Approximate boundaries")}
      </span>

      <div className="absolute right-3 top-3 z-[1000] flex flex-col items-end gap-2">
        <div role="group" aria-label={tr("Base map")} className="inline-flex rounded-lg bg-gray-100/95 p-1 shadow-sm backdrop-blur">
          {(['satellite', 'street'] as BaseLayerId[]).map((id) => {
            const disabled = id === 'satellite' && !SATELLITE_AVAILABLE
            return (
              <button key={id} type="button" disabled={disabled} aria-pressed={base === id} onClick={() => choose(id)}
                title={disabled ? tr("Satellite view is not set up yet.") : undefined}
                className={`min-h-[32px] rounded-md px-3.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                  base === id ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-600 hover:text-gray-900'}`}>
                {id === 'satellite' ? tr("Satellite") : tr("Street")}
              </button>
            )
          })}
        </div>
        {cropHealth && (
          <button type="button" aria-pressed={cropHealth.on} onClick={cropHealth.onToggle}
            className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3 text-xs font-medium shadow-sm backdrop-blur transition-colors ${
              cropHealth.on ? 'bg-white text-green-900 ring-1 ring-green-600' : 'bg-white/95 text-gray-700 hover:text-gray-900'}`}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${cropHealth.on ? 'bg-green-600' : 'bg-gray-300'}`} />
            {cropHealth.on ? tr("Crop health: on") : tr("Crop health: off")}
          </button>
        )}
      </div>

      {cropHealth?.on && (
        <div className="absolute bottom-8 right-3 z-[1000] rounded-xl bg-white/95 text-[11px] text-gray-600 shadow-md backdrop-blur">
          <button type="button" aria-expanded={legendOpen} onClick={toggleLegend}
            className="flex min-h-[36px] w-full items-center justify-between gap-3 px-3 text-xs font-semibold text-gray-900">
            {legendOpen ? tr("Greenness (NDVI)") : tr("Legend")}
            {legendOpen ? <Minus size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </button>
          {legendOpen && (
            <div className="w-52 px-3 pb-2.5">
              <div className="h-2 rounded-full ring-1 ring-green-900/20"
                style={{ background: 'linear-gradient(to right, #ffffff, #166534)' }} aria-hidden />
              <div className="mt-1 flex justify-between tabular-nums">
                <span>{tr("{0} low", '0.2')}</span><span>{tr("{0} high", '0.85+')}</span>
              </div>
              <p className="mt-1.5 leading-snug text-gray-500">{tr("Experimental: shows greenness, not ripeness")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

