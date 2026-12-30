/**
 * The Overlay pages dialog (brief P5-j): a row per input page (a page of any open PDF, its color,
 * its alignment onto the first row with an Align… button that opens Align pages for the pair;
 * without a remembered alignment the pages' grid fit), Add page, Bring markups, and Create, which
 * writes the overlay as a new PDF document and opens it. A page that cannot be embedded is named in
 * the refusal line.
 *
 * **On a project**: with a row of a project tab, Create is offered as **Export overlay as PDF…**
 * (the overlay written and saved out as a file, never a library document; Bring markups and Save in
 * do not apply), and **Show on sheet** draws two revisions of one sheet as the tab's overlay view
 * mode (nothing written).
 */
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel } from '../../ui/field-panel'
import { SaveInRow, useSaveIn } from '../../ui/save-in-row'
import type { NewFileLocation } from '../../platform/platform'
import { transformText } from '../compare/align-pages-model'
import type { PdfAlignPagesRequest } from '../compare/align-pages-model'
import { PdfColorPopover } from '../inspector/fields'
import type { PdfDocument } from '../model/document'
import type { PdfAlignedPageRef } from '../model/page-alignment'
import type { PageFitLookup } from './live-overlay'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  nextOverlayRow,
  OVERLAY_MAX_ROWS,
  type OverlayRequest,
  type OverlayRow,
  overlayRowAlignment,
  overlayRowsError,
  overlaySourceNames,
  overlayTitle,
} from './overlay-model'

export interface PdfOverlayPagesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The rows to open on (`defaultOverlayRows`); null closes the contents. */
  initialRows: OverlayRow[] | null
  /** The open PDFs whose pages can be picked; their remembered alignments show live. */
  documents: readonly PdfDocument[]
  /** Opens Align pages for a row and the first row (the newer side). */
  onAlign: (pair: PdfAlignPagesRequest) => void
  /** The pages' grid fit, the default alignment where none is remembered (LG9); absent: none. */
  fitOf?: PageFitLookup
  /**
   * Writes and opens the overlay; resolves with a refusal, or null once it is open. `location`:
   * desktop, where the new PDF's file goes; else null.
   */
  onCreate: (request: OverlayRequest, location: NewFileLocation | null) => Promise<string | null>
  /** Project tabs' rows; absent: every row is a PDF's. */
  project?: OverlayDialogProject
}

/** What the dialog does with rows of a project tab. */
export interface OverlayDialogProject {
  /** Whether a row's document is a view with no file of its own (`DocumentSource.viewOnly`). */
  viewOnly(documentId: string): boolean
  /** Writes the overlay and saves it out as a file; resolves with a refusal, or null once saved. */
  onExport(request: OverlayRequest): Promise<string | null>
  /** Shows the two rows as the tab's overlay; the refusal, or null once shown. */
  onShow(rows: readonly OverlayRow[]): string | null
}

export function PdfOverlayPagesDialog(props: PdfOverlayPagesDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Overlay pages"
      description="Stack pages in colors as a new PDF with a layer per page."
      size="xl"
    >
      {props.open && props.initialRows && (
        <OverlayContents {...props} initialRows={props.initialRows} />
      )}
    </PdfDialog>
  )
}

function OverlayContents({
  initialRows,
  documents,
  onOpenChange,
  onAlign,
  onCreate,
  fitOf,
  project,
}: PdfOverlayPagesDialogProps & { initialRows: OverlayRow[] }) {
  const [rows, setRows] = useState(initialRows)
  const [bringMarkups, setBringMarkups] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problem = overlayRowsError(documents, rows)
  const names = overlaySourceNames(
    documents,
    rows.map((row) => row.page),
  )

  const change = (index: number, row: Partial<OverlayRow>) => {
    setRows((current) => current.map((item, i) => (i === index ? { ...item, ...row } : item)))
    setError(null)
  }
  const add = () => {
    const next = nextOverlayRow(documents, rows)
    if (next) setRows((current) => [...current, next])
  }
  const remove = (index: number) => setRows((current) => current.filter((_, i) => i !== index))

  // A row of a project tab: the overlay is exported as a file (SH5), not made a library PDF.
  const exporting = !!project && rows.some((row) => project.viewOnly(row.page.documentId))
  const saveInHere = useSaveIn('pdf', overlayTitle(names))
  const saveIn = exporting ? null : saveInHere
  const create = async () => {
    if (creating || problem || (saveIn && !saveIn.folder)) return
    setCreating(true)
    setError(null)
    const request = {
      rows,
      bringMarkups: exporting ? false : bringMarkups,
      ...(fitOf && { fitOf }),
    }
    const refusal =
      exporting && project
        ? await project.onExport(request)
        : await onCreate(request, saveIn?.location() ?? null)
    setCreating(false)
    if (refusal) setError(refusal)
    else onOpenChange(false)
  }

  return (
    <>
      <PdfDialogBody>
        <ol className="flex flex-col gap-2" aria-label="Pages to overlay">
          {rows.map((row, index) => {
            const { alignment, fit } = overlayRowAlignment(documents, rows, index, fitOf)
            return (
              <li
                // Rows are positions: a page may repeat while it is being picked.
                key={index}
                className="flex flex-wrap items-center gap-2"
                data-testid={`overlay-row-${index}`}
              >
                <PdfColorPopover
                  label={`Color of ${names[index]}`}
                  state={{ value: row.color, mixed: false }}
                  disabled={creating}
                  triggerClassName="h-7 w-7 justify-center px-0"
                  onCommit={(color) => {
                    if (color) change(index, { color })
                    return null
                  }}
                  onError={setError}
                >
                  {(value) => (
                    <span
                      aria-hidden="true"
                      className="size-4 shrink-0 rounded-full border border-primary-300"
                      style={{ background: value ?? 'transparent' }}
                    />
                  )}
                </PdfColorPopover>
                <PageChoice
                  index={index}
                  documents={documents}
                  value={row.page}
                  disabled={creating}
                  onChange={(page) => change(index, { page })}
                />
                <span
                  className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                  data-overlay-alignment
                >
                  {index === 0
                    ? 'Base page'
                    : alignment
                      ? transformText(alignment.transform)
                      : fit
                        ? `${fit.text}: ${transformText(fit.transform)}`
                        : 'Lower-left corners together'}
                </span>
                {index > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={creating}
                    aria-label={`Align ${names[index]}`}
                    onClick={() => onAlign({ older: row.page, newer: rows[0].page })}
                  >
                    Align…
                  </Button>
                )}
                {rows.length > 2 && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={creating}
                    aria-label={`Remove ${names[index]}`}
                    onClick={() => remove(index)}
                  >
                    <X />
                  </Button>
                )}
              </li>
            )
          })}
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={creating || rows.length >= OVERLAY_MAX_ROWS}
            onClick={add}
          >
            <Plus /> Add page
          </Button>
          {!exporting && (
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id="pdf-overlay-bring-markups"
                aria-label="Bring markups"
                disabled={creating}
                checked={bringMarkups}
                onCheckedChange={(on) => setBringMarkups(on === true)}
              />
              <label htmlFor="pdf-overlay-bring-markups">Bring markups</label>
            </div>
          )}
          <span className="ml-auto truncate text-xs text-muted-foreground" data-overlay-name>
            {problem ?? overlayTitle(names)}
          </span>
        </div>
        {saveIn && (
          <FieldPanel orientation="horizontal" defaultLabelWidth={90} className="px-1.5 py-0.5">
            <SaveInRow saveIn={saveIn} disabled={creating} />
          </FieldPanel>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        {...(exporting && project && rows.length === 2
          ? {
              leadingAction: (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={creating || !!problem}
                  data-overlay-show-on-sheet
                  onClick={() => {
                    const refusal = project.onShow(rows)
                    if (refusal) setError(refusal)
                    else onOpenChange(false)
                  }}
                >
                  Show on sheet
                </Button>
              ),
            }
          : {})}
        onCancel={() => onOpenChange(false)}
        submitLabel={
          exporting
            ? creating
              ? 'Exporting…'
              : 'Export overlay as PDF…'
            : creating
              ? 'Creating…'
              : 'Create'
        }
        onSubmit={() => void create()}
        submitDisabled={creating || !!problem}
      />
    </>
  )
}

function PageChoice({
  index,
  documents,
  value,
  disabled,
  onChange,
}: {
  index: number
  documents: readonly PdfDocument[]
  value: PdfAlignedPageRef
  disabled: boolean
  onChange: (ref: PdfAlignedPageRef) => void
}) {
  const document = documents.find((d) => d.documentId === value.documentId)
  return (
    <>
      <FieldInputAdapter
        kind="select"
        aria-label={`Page ${index + 1} document`}
        className="w-48 min-w-0"
        disabled={disabled}
        value={value.documentId}
        onValueChange={(documentId) => {
          const next = documents.find((d) => d.documentId === documentId)
          if (next?.pages.length) onChange({ documentId, pageId: next.pages[0].id })
        }}
      >
        {documents.map((d) => (
          <option key={d.documentId} value={d.documentId}>
            {d.name}
          </option>
        ))}
      </FieldInputAdapter>
      <FieldInputAdapter
        kind="select"
        aria-label={`Page ${index + 1} page`}
        className="w-28 shrink-0"
        disabled={disabled}
        value={value.pageId}
        onValueChange={(pageId) => onChange({ documentId: value.documentId, pageId })}
      >
        {(document?.pages ?? []).map((p, i) => (
          <option key={p.id} value={p.id}>
            {p.label || String(i + 1)}
          </option>
        ))}
      </FieldInputAdapter>
    </>
  )
}
