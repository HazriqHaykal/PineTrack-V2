import type { AdminAlert, AdminAlertKey } from '../../types'
import { tr } from '../../i18n'

/**
 * Wording of the high-priority alerts, shared by the Dashboard pop-up and the
 * Harvest map and list, so both say the same thing in English and Malay.
 * Built here from the figures (not sent by the server) so it can be translated.
 */
export function describeAlert(a: AdminAlert): { title: string; reason: string; path: string } {
  switch (a.key) {
    case 'spoilage':
      return {
        title: tr("Spoilage rate is above target"),
        reason: tr("Spoilage is {0}% of harvested weight; target {1}%.", a.figures.rate.toFixed(1), a.figures.target),
        path: '/waste',
      }
    case 'rejection':
      return {
        title: tr("Rejection rate is above target"),
        reason: tr("{0}% of harvested weight was rejected; target {1}%.", a.figures.rate.toFixed(1), a.figures.target),
        path: '/harvest',
      }
    case 'overdue_deliveries':
      return {
        title: a.figures.count === 1 ? tr("1 delivery overdue") : tr("{0} deliveries overdue", a.figures.count),
        reason: tr("Past the scheduled date and not marked delivered."),
        path: '/transport',
      }
    case 'overdue_pickups':
      return {
        title: a.figures.count === 1 ? tr("1 buyer collection overdue") : tr("{0} buyer collections overdue", a.figures.count),
        reason: tr("Past the collection date and not confirmed as collected."),
        path: '/transport',
      }
  }
}

/** One short "what to do" line per alert, from the PineTrack Agent's rule-based actions */
export function alertAction(key: AdminAlertKey): string {
  switch (key) {
    case 'spoilage':
      return tr("Review harvest timing and shorten the time to cold storage.")
    case 'rejection':
      return tr("Check grading on the plots with the highest losses.")
    case 'overdue_deliveries':
      return tr("Follow up with the driver, then mark it delivered.")
    case 'overdue_pickups':
      return tr("Contact the buyer, then confirm or cancel the collection.")
  }
}
