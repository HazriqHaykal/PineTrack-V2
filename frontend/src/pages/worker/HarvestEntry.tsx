import { ClipboardList } from 'lucide-react'
import { Link } from 'react-router-dom'
import WorkerLayout from '../../components/layout/WorkerLayout'
import NewHarvestForm from '../../components/batch/NewHarvestForm'
import { WorkerScreen, onGreenBtn } from '../../components/worker/ui'
import { tr } from '../../i18n'

/** Worker New Harvest: field and date, then the batch is graded fruit by fruit */
export default function HarvestEntry() {
  return (
    <WorkerLayout>
      <WorkerScreen title={tr("New harvest")} subtitle={tr("Grade the fruit one by one")} narrow
        actions={
          <Link to="/my-records" className={onGreenBtn}>
            <ClipboardList size={16} strokeWidth={2} /> {tr("My Records")}
          </Link>
        }>
        <NewHarvestForm worker />
      </WorkerScreen>
    </WorkerLayout>
  )
}
