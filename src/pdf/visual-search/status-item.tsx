/**
 * The status bar's progress of a Visual Search across the set (plan: progress in the section and
 * the status bar, with a Cancel): "Visual Search 12 / 64 · 230 found" while it runs; a click
 * cancels it. Nothing shows while no search runs.
 */
import { X } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { StatusBarItem } from '../../shell/ui/status-bar'
import { subscribeVisualSearchProgress, visualSearchProgress } from './progress'

export function VisualSearchStatusItem() {
  const progress = useSyncExternalStore(subscribeVisualSearchProgress, visualSearchProgress)
  if (!progress) return null
  return (
    <StatusBarItem
      aria-label="Visual Search progress"
      data-testid="status-visual-search"
      tooltip="Visual Search reads the sheets of the set. Click to cancel it."
      onClick={progress.cancel}
    >
      <span className="tabular-nums">
        {`${progress.label} ${progress.done} / ${progress.total} · ${progress.found} found`}
      </span>
      <X aria-hidden="true" />
    </StatusBarItem>
  )
}
