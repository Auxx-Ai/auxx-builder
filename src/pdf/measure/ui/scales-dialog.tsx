/**
 * Measure › Scales…: every page scale and scale region of the PDF (page, name, scale, units), by
 * page order. Rename (regions), Recalibrate (opens the Calibrate dialog), Units and Delete are each
 * one undoable edit, applied at once. Deleting a scale that measurements use is allowed: they take
 * the page scale or read "Not calibrated".
 *
 * A row's checkbox takes the place of its icon on hover, as in the design library: a click on a
 * row checks it, and a bar over the foot of the list deletes the checked scales in one edit. The
 * search keeps the scales whose name, page or scale matches.
 *
 * WIRING for `P3-o`: `run` as for the statuses dialog; `onRecalibrate(id)` closes this dialog and
 * opens `PdfCalibrateDialog` with `{ kind: 'recalibrate', calibrationId: id }`. Copy to pages… and
 * Copy region to pages… open the Copy scale dialog through `onCopy`.
 */
import { Copy, Ruler, Scaling, SquareDashed, Trash2 } from 'lucide-react'
import { Button } from '../../../ui/components/button'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../../ui/components/dropdown-menu'
import { RowSelectionBar } from '../../../ui/components/row-selection-bar'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { TreeRow } from '../../../ui/components/tree-row'
import { TreeRowList } from '../../../ui/components/tree-row-list'
import { cn } from '../../../ui/lib/utils'
import { useRowRename } from '../../../ui/rename-input'
import { RowMenu, RowMenuDelete, RowMenuRename } from '../../../ui/row-menu'
import type { LengthUnits } from '../../../units/length'
import { deleteCalibrationsMutation, renameScaleRegionMutation } from '../../commands/calibrations'
import type { PdfRunCommand } from '../../inspector/run-command'
import type { PdfDocument } from '../../model/document'
import { EMPTY_ROW_SELECTION } from '../../panel/panel-model'
import { useRowSelection } from '../../panel/row-selection'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../../settings/dialog-parts'
import {
  changeUnitsMutation,
  type ScalesTableRow,
  scalesTableRows,
  unitsOptions,
} from './calibrate-model'
import { useState } from 'react'
import { SearchInput } from '../../../ui/components/search-clear'

export interface PdfScalesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  run: PdfRunCommand
  /** Recalibrate a scale: the app opens the Calibrate dialog for it. */
  onRecalibrate: (calibrationId: string) => void
  /**
   * Copy to pages… (a page scale) or Copy region to pages… (a region): the app opens the Copy scale
   * dialog for it; absent: no copy entries.
   */
  onCopy?: (row: ScalesTableRow) => void
}

/** The rows the dialog lists for a search: those whose name, page or scale has the text. */
export function searchedScaleRows(rows: readonly ScalesTableRow[], query: string) {
  const text = query.trim().toLowerCase()
  return rows.filter((row) =>
    [row.name, row.page, row.scale].some((value) => value.toLowerCase().includes(text)),
  )
}

export function PdfScalesDialog({
  open,
  onOpenChange,
  document,
  run,
  onRecalibrate,
  onCopy,
}: PdfScalesDialogProps) {
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const rows = scalesTableRows(document)
  // Only rows in view are acted on: a search can hide a checked scale.
  const listed = searchedScaleRows(rows, query)
  const selection = useRowSelection(listed.map((row) => row.id))
  const checkedIds = selection.selection.ids
  const selecting = checkedIds.length > 0
  const rename = useRowRename((id, name) => run(renameScaleRegionMutation(id, name)))
  return (
    <TooltipProvider>
      <PdfDialog
        open={open}
        onOpenChange={onOpenChange}
        size="md"
        title="Scales"
        description="The page scales and scale regions of this PDF. Measurements take the scale of the region they start in, else the page scale."
      >
        <div className="relative flex min-h-0 shrink flex-col">
          {/* The foot is kept free for the selection bar, so the last row scrolls clear of it. */}
          <PdfDialogBody className={cn('gap-2 p-4', selecting && 'pb-16')}>
            {rows.length > 0 && (
              <SearchInput
                type="search"
                aria-label="Search scales"
                placeholder="Search scales and pages…"
                value={query}
                className="h-8"
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
            {rows.length === 0 ? (
              <p className="muted text-sm" data-testid="pdf-scales-empty">
                No page is calibrated yet. Use Measure › Calibrate or Scale region.
              </p>
            ) : listed.length === 0 ? (
              <p className="muted text-sm">No matching scales.</p>
            ) : (
              <TreeRowList
                items={listed}
                getKey={(row) => row.id}
                renderRow={(row) => {
                  const renaming = row.isRegion ? rename.row(row.id, `Rename ${row.name}`) : null
                  return (
                    <TreeRow
                      compact
                      connector={false}
                      icon={
                        row.isRegion ? (
                          <SquareDashed aria-hidden="true" />
                        ) : (
                          <Ruler aria-hidden="true" />
                        )
                      }
                      label={row.name}
                      titleContent={renaming?.titleContent}
                      secondary={`${row.scale} · ${row.units}`}
                      description={`Page ${row.page}`}
                      ariaLabel={`Scale ${row.name}, page ${row.page}`}
                      selectable
                      selecting={selecting}
                      selected={selection.ids.has(row.id)}
                      active={false}
                      selectionLabel={`Select ${row.name}, page ${row.page}`}
                      onSelectChange={(on, modifiers) => selection.check(row.id, on, modifiers)}
                      // A scale has nothing to open: its row checks it.
                      toggleSelectionOnRowClick={!renaming}
                      actions={
                        renaming?.actions ?? (
                          <RowMenu label={`Scale actions ${row.name}, page ${row.page}`}>
                            <DropdownMenuItem onSelect={() => onRecalibrate(row.id)}>
                              <Scaling />
                              Recalibrate
                            </DropdownMenuItem>
                            {onCopy && (
                              <DropdownMenuItem onSelect={() => onCopy(row)}>
                                <Copy />
                                {row.isRegion ? 'Copy region to pages…' : 'Copy to pages…'}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger>Units</DropdownMenuSubTrigger>
                              <DropdownMenuSubContent>
                                <DropdownMenuRadioGroup
                                  value={row.unitsValue}
                                  onValueChange={(units) =>
                                    setError(
                                      run(
                                        changeUnitsMutation(document, row.id, units as LengthUnits),
                                      ),
                                    )
                                  }
                                >
                                  {unitsOptions().map((option) => (
                                    <DropdownMenuRadioItem key={option.value} value={option.value}>
                                      {option.label}
                                    </DropdownMenuRadioItem>
                                  ))}
                                </DropdownMenuRadioGroup>
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                            {row.isRegion && (
                              <RowMenuRename onSelect={() => rename.start(row.id, row.name)} />
                            )}
                            <RowMenuDelete
                              label="Delete"
                              onSelect={() => setError(run(deleteCalibrationsMutation([row.id])))}
                            />
                          </RowMenu>
                        )
                      }
                    />
                  )
                }}
              />
            )}
          </PdfDialogBody>
          {selecting && (
            <RowSelectionBar
              label="Selected scales"
              count={checkedIds.length}
              onClear={() => selection.set(EMPTY_ROW_SELECTION)}
            >
              <Button
                variant="destructive-ghost"
                onClick={() => setError(run(deleteCalibrationsMutation(checkedIds)))}
              >
                <Trash2 /> Delete
              </Button>
            </RowSelectionBar>
          )}
        </div>
        <PdfDialogActions error={error} cancelLabel="Done" onCancel={() => onOpenChange(false)} />
      </PdfDialog>
    </TooltipProvider>
  )
}
