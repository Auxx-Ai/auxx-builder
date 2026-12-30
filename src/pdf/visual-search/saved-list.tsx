/**
 * The saved Visual Searches of the PDF in front, for the Visual Search section (`SSR-1` mounts it):
 * one row per search with its picture, name and what it counts, the sheets to search again or the
 * changes found, and Review changes, Rename and Delete. `visualSearchSummaries` (`summaries.ts`) is
 * the same list as data (the agent's `list_visual_searches` reads it).
 */
import { Trash2 } from 'lucide-react'
import { Button } from '../../ui/components/button'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import type { PdfDocument } from '../model/document'
import {
  type VisualSearchChanges,
  visualSearchChangesText,
  visualSearchChangesTotals,
} from './revisions'
import { type VisualSearchSummary, visualSearchSummaries } from './summaries'
import { SegmentsPicture, templatePictureText } from './ui/symbol-picture'

/** "412 on 23 sheets". */
const countedText = (summary: VisualSearchSummary) =>
  `${summary.counted} on ${summary.sheets} ${summary.sheets === 1 ? 'sheet' : 'sheets'}`

export function SavedVisualSearchList({
  document,
  changes = [],
  running = false,
  error = null,
  onReviewChanges,
  onOpen,
  onRename,
  onDelete,
}: {
  document: PdfDocument | null
  /** The background re-runs (`useVisualSearchRevisions`). */
  changes?: readonly VisualSearchChanges[]
  running?: boolean
  error?: string | null
  /** Opens Review changes for the search. */
  onReviewChanges?: (searchId: string) => void
  /** Opens the search in the section (its template and options), to search and count again. */
  onOpen?: (searchId: string) => void
  /** Starts a rename of the search (on a double-click of its name). */
  onRename?: (searchId: string) => void
  /** Deletes the search; its counts stay. */
  onDelete?: (searchId: string) => void
}) {
  const summaries = document ? visualSearchSummaries(document) : []
  if (!summaries.length)
    return (
      <p className="px-2 py-1 text-muted-foreground text-xs" data-saved-visual-searches="empty">
        Count as saves the search here, to run again on new sheets and revisions.
      </p>
    )
  const describe = (summary: VisualSearchSummary): string | undefined => {
    const change = changes.find((item) => item.searchId === summary.id)
    const text = change ? visualSearchChangesText(visualSearchChangesTotals([change])) : ''
    if (text) return `Changes: ${text}`
    if (!summary.stale.length) return undefined
    if (error) return error
    const sheets = `${summary.stale.length} ${summary.stale.length === 1 ? 'sheet' : 'sheets'}`
    return running ? `Searching ${sheets} again…` : `${sheets} to search again`
  }
  return (
    <TreeRowList
      items={summaries}
      getKey={(summary) => summary.id}
      renderRow={(summary) => {
        const change = changes.find((item) => item.searchId === summary.id)
        const hasChanges =
          !!change && !!visualSearchChangesText(visualSearchChangesTotals([change]))
        return (
          <TreeRow
            compact
            connector={false}
            icon={
              summary.picture ? (
                <img
                  src={summary.picture}
                  alt=""
                  className="size-4 rounded-sm bg-white object-contain"
                />
              ) : (
                <SegmentsPicture
                  segments={summary.template.segments}
                  sizePx={16}
                  label=""
                  text={templatePictureText(summary.template, summary)}
                  className="shrink-0 rounded-sm bg-white"
                />
              )
            }
            label={summary.name}
            secondary={countedText(summary)}
            secondaryClassName="tabular-nums"
            description={describe(summary)}
            onDoubleClick={onRename ? () => onRename(summary.id) : undefined}
            onRowClick={onOpen ? () => onOpen(summary.id) : undefined}
            rowProps={{ 'data-saved-visual-search': summary.id }}
            trailing={
              <>
                {hasChanges && onReviewChanges && (
                  <Button variant="ghost" size="xs" onClick={() => onReviewChanges(summary.id)}>
                    Review changes
                  </Button>
                )}
                {onDelete && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Delete ${summary.name} (its counts stay)`}
                    onClick={() => onDelete(summary.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </>
            }
          />
        )
      }}
    />
  )
}
