import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Pencil } from 'lucide-react'

import { apiClient, apiErrorMessage } from '../../services/api'
import type { Harvest, Plot } from '../../types'
import { tr } from '../../i18n'
import AppSelect from '../ui/AppSelect'
import { Dialog, btnPrimary, btnSecondary } from '../ui/Dialog'

/**
 * A batch's farm-map plot on the batch page: a link to the plot on the map, and
 * for admins a way to link or unlink it (for example, older batches recorded
 * before plots existed). The field text recorded on the batch is not changed.
 */
export default function BatchPlotField({ batch, isAdmin, onChanged }: {
  batch: Harvest
  isAdmin: boolean
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [plots, setPlots] = useState<Plot[]>([])
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setValue(batch.plot_id ? String(batch.plot_id) : '')
    setError('')
    apiClient.listPlots().then(setPlots).catch(() => setPlots([]))
  }, [open, batch.plot_id])

  const save = async () => {
    setBusy(true)
    try {
      await apiClient.updateHarvest(batch.id, { plot_id: value ? Number(value) : null })
      setOpen(false)
      onChanged()
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the plot.")))
    } finally {
      setBusy(false)
    }
  }

  // The batch's current plot stays choosable even if it was deactivated since
  const options = [{ value: '', label: tr("No plot") }, ...plots.map((p) => ({ value: String(p.id), label: p.name }))]
  if (batch.plot_id && batch.plot_name && !plots.some((p) => p.id === batch.plot_id)) {
    options.push({ value: String(batch.plot_id), label: batch.plot_name })
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      {batch.plot_id && batch.plot_name ? (
        <Link to={isAdmin ? `/harvest?view=map&plot=${batch.plot_id}` : `/my-records?view=map&plot=${batch.plot_id}`} className="text-green-800 hover:underline">
          {batch.plot_name}
        </Link>
      ) : (
        <span className="text-gray-500 font-normal">{tr("Not linked")}</span>
      )}
      {isAdmin && (
        <button type="button" onClick={() => setOpen(true)} aria-label={tr("Change plot")}
          className="p-1 rounded text-gray-500 hover:bg-gray-100 hover:text-gray-800">
          <Pencil size={13} />
        </button>
      )}
      <Dialog open={open} size="sm" title={tr("Plot for {0}", batch.batch_number)} onClose={() => setOpen(false)}
        footer={<>
          <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>{tr("Cancel")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={save}>{tr("Save")}</button>
        </>}>
        <AppSelect value={value} onChange={setValue} options={options} label={tr("Plot")} />
        <p className="mt-3 text-xs text-gray-500">{tr("The field / block text on the batch stays as recorded.")}</p>
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      </Dialog>
    </span>
  )
}
