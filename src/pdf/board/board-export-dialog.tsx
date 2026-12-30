/**
 * Export board: what (the whole board or the selection), the format (PNG or a one-page PDF), the
 * scale and the resolution; Export draws it off screen (`exportBoard`) and saves the file through
 * the platform.
 */
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import type { PdfDisplayUnits } from '../app/format'
import { BOARD_EXPORT, type BoardExportFormat, type BoardExportOptions } from './board-export'
import { formatBoardLength } from './board-units'

export interface BoardExportDialogProps {
  open: boolean
  /** Items selected on the board (Selection is offered when any). */
  selectionCount: number
  onCancel(): void
  /** Draws and saves; resolves with an error message, or null once saved. */
  onExport(options: BoardExportOptions): Promise<string | null>
  /** The board's display units (BA10): the margin as shown; absent: mm. */
  units?: PdfDisplayUnits
}

export function BoardExportDialog(props: BoardExportDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="Export board"
          description="The whole board or the selection as a picture or a one-page PDF at a scale."
          crumbs={[{ label: 'Export board' }]}
        />
        {props.open && <ExportContents {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ExportContents({
  selectionCount,
  onCancel,
  onExport,
  units = 'mm',
}: BoardExportDialogProps) {
  const [options, setOptions] = useState<BoardExportOptions>({
    format: 'pdf',
    scale: 1,
    dpi: BOARD_EXPORT.defaultDpi,
    selectionOnly: selectionCount > 0,
  })
  const [working, setWorking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const run = async () => {
    if (working) return
    setWorking(true)
    setFailure(null)
    const message = await onExport(options)
    setWorking(false)
    if (message) setFailure(message)
  }
  return (
    <>
      <div className="px-5 py-3">
        <FieldPanel orientation="horizontal" defaultLabelWidth={110}>
          <FieldPanelRow title="Export">
            <FieldInputAdapter
              kind="select"
              aria-label="What to export"
              value={options.selectionOnly ? 'selection' : 'board'}
              disabled={working}
              onValueChange={(value) =>
                setOptions((current) => ({ ...current, selectionOnly: value === 'selection' }))
              }
            >
              <option value="board">Whole board</option>
              <option value="selection" disabled={selectionCount === 0}>
                {selectionCount ? `Selection (${selectionCount})` : 'Selection'}
              </option>
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Format">
            <FieldInputAdapter
              kind="select"
              variant="radio"
              aria-label="Format"
              value={options.format}
              disabled={working}
              onValueChange={(format) =>
                setOptions((current) => ({ ...current, format: format as BoardExportFormat }))
              }
            >
              <option value="pdf">PDF</option>
              <option value="png">PNG</option>
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow
            title="Scale"
            description={`100% prints every clip at its printed size times its own zoom. The page has a ${formatBoardLength(BOARD_EXPORT.marginMm, units)} margin.`}
          >
            <FieldInputAdapter
              kind="select"
              aria-label="Scale"
              value={String(options.scale)}
              disabled={working}
              onValueChange={(scale) =>
                setOptions((current) => ({ ...current, scale: Number(scale) }))
              }
            >
              {BOARD_EXPORT.scales.map((scale) => (
                <option key={scale.value} value={String(scale.value)}>
                  {scale.label}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Resolution">
            <FieldInputAdapter
              kind="select"
              aria-label="Resolution"
              value={String(options.dpi)}
              disabled={working}
              onValueChange={(dpi) => setOptions((current) => ({ ...current, dpi: Number(dpi) }))}
            >
              {BOARD_EXPORT.dpis.map((dpi) => (
                <option key={dpi} value={String(dpi)}>
                  {`${dpi} dpi`}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
        </FieldPanel>
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label={working ? 'Exporting…' : 'Export'}
            onClick={() => void run()}
            disabled={working}
          >
            {working ? (
              <>
                <Loader2 className="animate-spin" /> Exporting…
              </>
            ) : (
              'Export'
            )}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
