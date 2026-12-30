import { RevealHiddenToggle, StatusNotice } from '../../ui/hide-isolate-parts'
import type { HideMode } from '../view/hide-isolate'
import { newObjectNoticeText, showAllConditionText } from '../view/hide-isolate-reveal'

/**
 * Reveal Hidden in the PDF app's bottom bar: the lightbulb beside the Hide/Isolate button and the
 * notice for new objects of a hidden condition, on the parts shared with the builder
 * (`src/ui/hide-isolate-parts.tsx`). The frame is the shared `ViewModeFrame`, drawn by the pane.
 */
export interface PdfRevealHiddenControlProps {
  /** Reveal Hidden is on in the active tab. */
  on: boolean
  onToggle: () => void
  /** New objects of hidden or dimmed conditions shown anyway, one notice per condition. */
  notices: readonly { conditionId: string; name: string; mode: HideMode }[]
  onShowCondition: (conditionId: string) => void
  /** The current page's hidden drawing items could not be hidden (the guard). */
  drawnWhole?: string | null
}

export function PdfRevealHiddenControl({
  on,
  onToggle,
  notices,
  onShowCondition,
  drawnWhole,
}: PdfRevealHiddenControlProps) {
  return (
    <span className="flex min-w-0 items-stretch">
      <RevealHiddenToggle on={on} onToggle={onToggle} testId="status-reveal-hidden" />
      {notices.map((notice) => (
        <StatusNotice
          key={notice.conditionId}
          text={newObjectNoticeText(notice.name, notice.mode)}
          action={{
            label: showAllConditionText(notice.name),
            run: () => onShowCondition(notice.conditionId),
          }}
          data={{ 'data-hidden-condition-notice': notice.conditionId }}
        />
      ))}
      {drawnWhole && <StatusNotice text={drawnWhole} data={{ 'data-hidden-drawn-whole': '' }} />}
    </span>
  )
}
