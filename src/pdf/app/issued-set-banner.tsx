/**
 * The slim banner of a Sheets tab showing the set as issued: at the top of the tile, under the
 * scene toolbar's band, "As issued 100CD (Sep 30) · read-only · Back to current". Back to current
 * shows the tab's current set (`currentSetFilter`: Show as issued off). Nothing on a tab showing
 * the current set. Info severity tokens, as the app's other bands.
 */
import { History } from 'lucide-react'
import { Button } from '../../ui/components/button'
import { currentSetFilter, issuedSetBanner, issuedSetOf } from './issued-set'
import type { ProjectSheetTab } from './project-sheet-tab'

export function IssuedSetBanner({ tab }: { tab: ProjectSheetTab }) {
  const issue = issuedSetOf(tab)
  if (!issue) return null
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] z-10 flex justify-center px-2 pt-1"
      data-testid="issued-set-banner"
      data-issued-set={issue.id}
    >
      <div
        className="pointer-events-auto flex h-7 max-w-full items-center gap-1.5 rounded-md border border-[var(--severity-info-border)] bg-[var(--severity-info-bg)] pr-1 pl-2 text-xs text-[var(--severity-info-fg)] shadow-sm"
        role="status"
      >
        <History size={13} className="shrink-0" aria-hidden />
        <span className="truncate font-medium">{issuedSetBanner(issue)}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">read-only</span>
        <span aria-hidden>·</span>
        <Button
          size="xs"
          variant="ghost"
          className="h-5 px-1.5 text-xs"
          data-testid="issued-set-back"
          onClick={() => tab.setSectionFilter(currentSetFilter(tab.sectionFilter()))}
        >
          Back to current
        </Button>
      </div>
    </div>
  )
}
