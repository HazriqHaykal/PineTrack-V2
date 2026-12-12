import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Map as MapIcon, Save } from 'lucide-react'

import { apiClient, apiErrorMessage } from '../../services/api'
import { tr } from '../../i18n'

const inputCls = 'w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-green-500'
const labelCls = 'block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5'

/**
 * Settings card for where the Farm Map opens: the farm's centre (latitude,
 * longitude in decimal degrees) and zoom. Can also be set from the map itself.
 */
export default function FarmMapViewCard() {
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [zoom, setZoom] = useState('17')
  const [isSet, setIsSet] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    apiClient.getFarmMapView()
      .then((v) => {
        setIsSet(v.is_set)
        if (v.is_set) {
          setLat(String(v.lat))
          setLng(String(v.lng))
          setZoom(String(v.zoom))
        }
      })
      .catch((err) => setError(apiErrorMessage(err, tr("Could not load the farm location."))))
  }, [])

  const save = async () => {
    const la = Number(lat), lo = Number(lng), z = Number(zoom)
    if (!lat.trim() || !lng.trim() || !Number.isFinite(la) || !Number.isFinite(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
      return setError(tr("Enter the latitude (-90 to 90) and longitude (-180 to 180) in decimal degrees, e.g. 1.4854 and 103.3920."))
    }
    if (!Number.isInteger(z) || z < 1 || z > 20) return setError(tr("Zoom must be a whole number from 1 to 20."))
    setBusy(true)
    setError('')
    try {
      await apiClient.saveFarmMapView({ lat: la, lng: lo, zoom: z })
      setIsSet(true)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the farm location.")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-100">
        <MapIcon size={15} className="text-slate-600" />
        <h3 className="text-sm font-bold text-gray-900">{tr("Farm Map Start View")}</h3>
      </div>
      <div className="p-5 space-y-4">
        <p className="text-xs text-gray-500 -mt-1">
          {isSet
            ? tr("Where the Farm Map opens. You can also set it on the map with \"Use this view as farm start\".")
            : tr("Not set yet: the Farm Map opens on a general view of Malaysia. Enter the farm's centre, or set it on the map.")}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="map-lat" className={labelCls}>{tr("Latitude")}</label>
            <input id="map-lat" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="1.4854" className={inputCls} />
          </div>
          <div>
            <label htmlFor="map-lng" className={labelCls}>{tr("Longitude")}</label>
            <input id="map-lng" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="103.3920" className={inputCls} />
          </div>
          <div>
            <label htmlFor="map-zoom" className={labelCls}>{tr("Zoom")}</label>
            <input id="map-zoom" inputMode="numeric" value={zoom} onChange={(e) => setZoom(e.target.value)} className={inputCls} />
          </div>
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={busy}
            className="inline-flex items-center gap-2 bg-green-700 hover:bg-green-800 text-white px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-60">
            {saved ? <CheckCircle2 size={15} /> : <Save size={15} />} {saved ? tr("Saved") : tr("Save start view")}
          </button>
          <Link to="/farm-map" className="text-sm font-medium text-green-800 hover:underline">{tr("Open Farm Map")}</Link>
        </div>
      </div>
    </div>
  )
}
