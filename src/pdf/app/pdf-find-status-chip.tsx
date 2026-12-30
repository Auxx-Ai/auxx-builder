/**
 * The status bar's chip while search mode lasts: `Find "W12" · 3 of 47 · Esc`, the count `47+`
 * while the text is read (FN13), the wrap note in place of the count for a moment after a step
 * wrapped round (FN11; no toast). **Esc** ends search mode as the key does. It reads
 * `search-mode.ts` itself, so a step renders only the chip.
 */
import { StatusBarItem, StatusBarText } from '../../shell/ui/status-bar'
import { findCountText, findWrapText } from '../../ui/find-stepping'
import { endPdfSearchMode, usePdfSearchMode } from './search-mode'

export function PdfFindStatusChip() {
  const mode = usePdfSearchMode()
  if (!mode.active) return null
  const tail = mode.wrap
    ? findWrapText(mode.wrap)
    : mode.count
      ? findCountText(mode.count)
      : 'Searching…'
  return (
    <span
      className="flex min-w-0 items-stretch border-l border-border"
      data-testid="status-find"
      data-find-wrap={mode.wrap ?? undefined}
    >
      <StatusBarText className="min-w-0 max-w-80" title={`Find “${mode.query}”`}>
        <span className="truncate tabular-nums">
          Find “{mode.query}” · {tail}
        </span>
      </StatusBarText>
      <StatusBarItem
        aria-label="End search"
        tooltip="End search mode: clear the search (Esc)"
        onClick={() => endPdfSearchMode()}
      >
        Esc
      </StatusBarItem>
    </span>
  )
}
