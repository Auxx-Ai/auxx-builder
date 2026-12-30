/**
 * The Compare results section of the left panel (brief P5-i): the regions of the last run per page
 * pair on pages of the active document, a group per pair, Previous and Next through every region, a
 * click centering the view on its region, and Remove compare results in the section's menu. The
 * results are kept by the app while it is open (`CompareResultPair`); the clouds are the saved
 * result.
 */
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useMemo, useState } from 'react'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { TreeRow } from '../../ui/components/tree-row'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { TreeRowList } from '../../ui/components/tree-row-list'
import type { PdfCompareResultsPanel } from '../app/ports'
import {
  type CompareResultRow,
  compareBoxText,
  compareChangeLabel,
  compareResultGroups,
  steppedCompareRow,
} from '../compare/compare-model'
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { PdfCompareChange } from '../model/link'
import { Count } from './count'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'

const CHANGE_COLORS: Readonly<Record<PdfCompareChange, string>> = Object.freeze({
  added: PDF_COMPARE.addedColor,
  removed: PDF_COMPARE.removedColor,
  changed: PDF_COMPARE.changedColor,
})

export function CompareResultsSection({
  documentId,
  compare,
  goToPage,
}: {
  documentId: string
  compare: PdfCompareResultsPanel
  goToPage(pageId: string, pointMm: { x: number; y: number }, placement: 'centre'): void
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('compare')
  const [current, setCurrent] = useState<string | null>(null)
  const folders = useExpandState()
  const groups = useMemo(
    () => compareResultGroups(compare.pairs, documentId),
    [compare.pairs, documentId],
  )
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups])
  // The expand and collapse keys: the groups of changes.
  const expandScope = useExpandScope({
    nodes: () =>
      groups.map((group) => ({
        id: group.key,
        parentId: null,
        hasChildren: group.rows.length > 0,
        open: folders.isOpen(group.key),
      })),
    apply: folders.apply,
  })
  if (!groups.length) return null
  const runIds = [...new Set(groups.map((group) => group.runId))]
  const index = rows.findIndex((row) => row.key === current)

  const show = (row: CompareResultRow | null) => {
    if (!row) return
    setCurrent(row.key)
    goToPage(row.pageId, row.centerMm, 'centre')
  }

  return (
    <div data-testid="pdf-compare-results">
      <SectionRow
        sectionId="compare"
        label="Compare results"
        icon={<SidebarIcon id="compare" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          rows.length > 0 ? (
            <Count
              value={index >= 0 ? `${index + 1} / ${rows.length}` : rows.length}
              title={`${rows.length} ${rows.length === 1 ? 'change' : 'changes'}`}
            />
          ) : undefined
        }
        menu={runIds.map((runId, n) => (
          <DropdownMenuItem
            key={runId}
            variant="destructive"
            onSelect={() => compare.remove(runId)}
          >
            <Trash2 />
            {runIds.length === 1 ? 'Remove compare results' : `Remove compare results ${n + 1}`}
          </DropdownMenuItem>
        ))}
        trailing={
          <>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label="Previous change"
              disabled={rows.length === 0}
              onClick={() => show(steppedCompareRow(rows, current, -1))}
            >
              <ChevronUp />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label="Next change"
              disabled={rows.length === 0}
              onClick={() => show(steppedCompareRow(rows, current, 1))}
            >
              <ChevronDown />
            </IconButton>
          </>
        }
      >
        <div className="contents" {...expandScope}>
          <TreeRowList
            items={groups}
            getKey={(group) => group.key}
            renderRow={(group) => (
              <TreeRow
                compact
                label={group.heading}
                icon={<SidebarIcon id="compare" />}
                secondary={
                  <Count
                    value={group.rows.length}
                    title={`${group.rows.length} ${group.rows.length === 1 ? 'change' : 'changes'}`}
                  />
                }
                expandable
                expandId={group.rows.length > 0 ? group.key : undefined}
                isOpen={folders.isOpen(group.key)}
                onToggleOpen={() => folders.toggle(group.key)}
              >
                {group.rows.length === 0 ? (
                  <p className="panel-empty">No differences</p>
                ) : (
                  <TreeRowList
                    items={group.rows}
                    getKey={(row) => row.key}
                    renderRow={(row) => (
                      <TreeRow
                        compact
                        active={row.key === current}
                        icon={
                          <span
                            aria-hidden="true"
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ background: CHANGE_COLORS[row.change] }}
                          />
                        }
                        label={compareChangeLabel(row.change)}
                        secondary={compareBoxText(row.boundsMm)}
                        ariaLabel={`${compareChangeLabel(row.change)}, ${compareBoxText(row.boundsMm)}`}
                        onRowClick={() => show(row)}
                      />
                    )}
                  />
                )}
              </TreeRow>
            )}
          />
        </div>
      </SectionRow>
    </div>
  )
}
