/**
 * Surface A of the activity indicator: a 2 px bar over the ribbon row's bottom edge for app tasks
 * and the active document's tasks. Determinate when every one has a total. Its parent carries
 * `activity-host` (the bar's containing block).
 */
import { ProgressBar } from '../../../ui/components/progress-bar'
import { ribbonBarPick, sameBarPick } from './selections'
import { useActivitySelection } from './use-activity'
import './activity.css'

export function RibbonActivityBar({ activeDocumentId }: { activeDocumentId?: string | null }) {
  const current = useActivitySelection((view) => ribbonBarPick(view, activeDocumentId), sameBarPick)
  if (!current) return null
  return (
    <ProgressBar
      size="thin"
      className="activity-ribbon-bar"
      data-activity-surface="ribbon"
      data-activity-kind={current.kind}
      label={current.label}
      value={current.value}
    />
  )
}
