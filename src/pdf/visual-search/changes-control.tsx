/**
 * Visual Search changes after a revision, in the PDF app's bottom bar after Auto-setup and in the
 * Visual Search section:
 *
 * - **The badge** (`PdfVisualSearchChangesControl`): **Visual Search: +6 −2 on 3 sheets**, shown
 *   only while saved searches re-ran with changes, glowing amber to orange above its right end until
 *   opened (the Auto-setup pattern, AS1 to AS3, in its own color). Its popover holds Review changes
 *   and Apply, which updates the counts in one undo step.
 * - **Review changes** (`VisualSearchChangesList`): per search, the sheets with their added and
 *   missing points and the new hits to review; a sheet opens its page.
 */
import { ScanSearch } from 'lucide-react'
import { useState } from 'react'
import { StatusBarItem } from '../../shell/ui/status-bar'
import { Button } from '../../ui/components/button'
import { GlowHalo } from '../../ui/components/glow-halo'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '../../ui/components/popover'
import { ScrollArea } from '../../ui/components/scroll-area'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { cn } from '../../ui/lib/utils'
import type { PdfDocument } from '../model/document'
import {
  type VisualSearchChanges,
  type VisualSearchPageDelta,
  visualSearchChangesText,
  visualSearchChangesTotals,
} from './revisions'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { VisualSearchRevisionsLive } from './use-visual-search-revisions'

/** "+3 −1", "3 to review" for a sheet or a search. */
function deltaText(pages: readonly VisualSearchPageDelta[]): string {
  const added = pages.reduce((sum, page) => sum + page.added.length, 0)
  const missing = pages.reduce((sum, page) => sum + page.missing.length, 0)
  return (
    [added ? `+${added}` : '', missing ? `−${missing}` : ''].filter(Boolean).join(' ') ||
    'No change'
  )
}

const reviewText = (pages: readonly VisualSearchPageDelta[]) => {
  const review = pages.reduce((sum, page) => sum + page.review, 0)
  return review ? `${review} more to review in the Visual Search section` : undefined
}

/**
 * Review changes: one row per search with changes and under it one per sheet. `onGoToPage` opens a
 * sheet's page (the Compare clouds of a slip sheet are on it).
 */
export function VisualSearchChangesList({
  document,
  changes,
  onGoToPage,
}: {
  document: PdfDocument | null
  changes: readonly VisualSearchChanges[]
  onGoToPage?: (pageId: string) => void
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const shown = changes.filter((change) =>
    change.pages.some((page) => page.added.length || page.missing.length || page.review),
  )
  if (!shown.length)
    return <p className="px-2 py-1 text-muted-foreground text-xs">No changes to review.</p>
  const nameOf = (id: string) =>
    document?.records.visualSearches?.find((search) => search.id === id)?.name ?? 'Visual Search'
  const labelOf = (pageId: string) =>
    document?.pages.find((page) => page.id === pageId)?.label ?? 'Page'
  return (
    <TreeRowList
      items={shown}
      getKey={(change) => change.searchId}
      renderRow={(change) => {
        const pages = change.pages.filter(
          (page) => page.added.length || page.missing.length || page.review,
        )
        const open = !closed.has(change.searchId)
        return (
          <TreeRow
            compact
            connector={false}
            label={nameOf(change.searchId)}
            secondary={deltaText(pages)}
            secondaryClassName="tabular-nums"
            expandable
            isOpen={open}
            onToggleOpen={() =>
              setClosed((current) => {
                const next = new Set(current)
                if (!next.delete(change.searchId)) next.add(change.searchId)
                return next
              })
            }
            rowProps={{ 'data-visual-search-changes': change.searchId }}
          >
            {open && (
              <TreeRowList
                items={pages}
                getKey={(page) => page.pageId}
                renderRow={(page) => (
                  <TreeRow
                    compact
                    depth={1}
                    label={labelOf(page.pageId)}
                    secondary={deltaText([page])}
                    secondaryClassName="tabular-nums"
                    description={reviewText([page])}
                    onRowClick={onGoToPage ? () => onGoToPage(page.pageId) : undefined}
                    rowProps={{ 'data-visual-search-changes-page': page.pageId }}
                  />
                )}
              />
            )}
          </TreeRow>
        )
      }}
    />
  )
}

export interface PdfVisualSearchChangesControlProps {
  live: Pick<VisualSearchRevisionsLive, 'changes' | 'glow' | 'animate' | 'markSeen'>
  document: PdfDocument | null
  /** Applies every change as one undo step; the refusal, or null when applied. */
  onApply: (changes: readonly VisualSearchChanges[]) => string | null
  onGoToPage?: (pageId: string) => void
}

/** The footer badge; nothing while no saved search has changes. */
export function PdfVisualSearchChangesControl({
  live,
  document,
  onApply,
  onGoToPage,
}: PdfVisualSearchChangesControlProps) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const totals = visualSearchChangesTotals(live.changes)
  const text = visualSearchChangesText(totals)
  if (!text) return null
  const short = [totals.added ? `+${totals.added}` : '', totals.missing ? `−${totals.missing}` : '']
    .filter(Boolean)
    .join(' ')
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setError(null)
        if (next) live.markSeen()
      }}
    >
      <span className="relative isolate inline-flex min-w-0 items-stretch">
        {live.glow && (
          <GlowHalo
            colors={PDF_VISUAL_SEARCH.saved.glow}
            placement="above-end"
            animate={live.animate}
          />
        )}
        <PopoverTrigger asChild>
          <StatusBarItem
            aria-label={`Visual Search: ${text}`}
            data-testid="status-visual-search"
            data-glow={live.glow ? (live.animate ? 'moving' : 'still') : undefined}
            tooltip={`Saved Visual Searches ran again on new or revised sheets: ${text}. Click to review.`}
          >
            <ScanSearch aria-hidden="true" />
            <span className="max-[800px]:hidden">Visual Search:</span>
            <span
              data-testid="status-visual-search-count"
              className={cn(
                'rounded-full px-1.5 text-[10px] leading-4 font-medium tabular-nums',
                PDF_VISUAL_SEARCH.saved.badgeClass,
              )}
            >
              {short}
            </span>
            <span className="max-[800px]:hidden tabular-nums">
              on {totals.sheets} {totals.sheets === 1 ? 'sheet' : 'sheets'}
            </span>
          </StatusBarItem>
        </PopoverTrigger>
      </span>
      <PopoverContent
        side="top"
        align="start"
        className="w-[24rem] gap-0 p-0"
        data-testid="pdf-visual-search-changes"
      >
        <PopoverHeader className="px-3 pt-3 pb-2">
          <PopoverTitle>Review changes</PopoverTitle>
          <PopoverDescription>
            Saved Visual Searches on new and revised sheets. Rejected hits stay rejected.
          </PopoverDescription>
        </PopoverHeader>
        <ScrollArea className="min-h-0 shrink" viewportClassName="max-h-[50dvh]" noFade>
          <div className="flex flex-col gap-px px-2 pb-1">
            <VisualSearchChangesList
              document={document}
              changes={live.changes}
              onGoToPage={onGoToPage}
            />
          </div>
        </ScrollArea>
        <div className="flex items-center gap-2 border-t px-3 py-2">
          {error && (
            <p role="alert" className="min-w-0 flex-1 text-xs text-destructive">
              {error}
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            data-testid="pdf-visual-search-apply"
            onClick={() => {
              const refusal = onApply(live.changes)
              setError(refusal)
              if (!refusal) setOpen(false)
            }}
          >
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
