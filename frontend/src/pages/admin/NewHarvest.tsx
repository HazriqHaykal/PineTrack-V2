import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import AdminLayout from '../../components/layout/AdminLayout'
import NewHarvestForm from '../../components/batch/NewHarvestForm'
import { tr } from '../../i18n'

/** Admin New Harvest: the same short form as the worker's; grading returns to Harvest Management */
export default function AdminNewHarvest() {
  return (
    <AdminLayout title={tr("New Harvest Batch")} subtitle={tr("Enter where and when, then grade the fruit one by one")}>
      <div className="max-w-xl space-y-4">
        <Link to="/harvest" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft size={15} /> {tr("Harvest Management")}
        </Link>
        <NewHarvestForm />
      </div>
    </AdminLayout>
  )
}
