import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd, KbdSubmit } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { SaveInRow, useSaveIn } from '../../ui/save-in-row'
import { StoreInRow, useStoreIn, type StoreIn } from '../../ui/store-in-row'
import type { NewFileLocation } from '../../platform/platform'
import {
  blankPdfError,
  DEFAULT_PAGE_SIZE_ID,
  formatPageSize,
  MAX_BLANK_PAGES,
  orientedSize,
  PAGE_SIZES,
  toPoints,
  type BlankPdfOptions,
  type PageOrientation,
  type PageSizeUnit,
} from '../session/blank-pdf'

const CUSTOM = 'custom'

export interface NewPdfDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Writes and opens the PDF; resolves with an error message or null once it is open.
   * `newPdfTemplate` false: "None this time" (the default template is not applied).
   */
  onCreate: (
    options: BlankPdfOptions,
    create: { newPdfTemplate: boolean },
    /** Desktop: where the new PDF's file goes; null elsewhere. */
    location: NewFileLocation | null,
    /** With the cloud: the Location row's choice; `create` moves the opened PDF there. */
    storeIn: StoreIn | null,
  ) => Promise<string | null>
  /** The default template for new PDFs, offered with "None this time". */
  templateName?: string | null
}

/**
 * File › New PDF: a preview of the page, then a field panel with the name, a standard or custom
 * page size, the orientation and the number of blank pages.
 */
export function NewPdfDialog(props: NewPdfDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="New PDF"
          description="Start a PDF of blank pages to draw and mark up on."
          crumbs={[{ label: 'New PDF' }]}
        />
        {props.open && <NewPdfContents {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function NewPdfContents({ onOpenChange, onCreate, templateName }: NewPdfDialogProps) {
  const [newPdfTemplate, setNewPdfTemplate] = useState(true)
  const [name, setName] = useState('Untitled')
  const [sizeId, setSizeId] = useState(DEFAULT_PAGE_SIZE_ID)
  const [orientation, setOrientation] = useState<PageOrientation>('portrait')
  const [custom, setCustom] = useState({ width: 8.5, height: 11 })
  const [customUnit, setCustomUnit] = useState<PageSizeUnit>('in')
  const [pageCount, setPageCount] = useState(1)
  const [creating, setCreating] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const standard = PAGE_SIZES.find((size) => size.id === sizeId)
  const unit = standard?.unit ?? customUnit
  const { width, height } = standard ? orientedSize(standard, orientation) : custom
  const error = blankPdfError({ width, height, unit, pageCount })
  const title = name.trim()
  // With the cloud: this browser or an organization; an organization's PDF has no file.
  const storeIn = useStoreIn('pdf')
  const fileSaveIn = useSaveIn('pdf', title)
  const saveIn = storeIn?.orgId ? null : fileSaveIn
  const canCreate = !creating && !error && !!title && (!saveIn || !!saveIn.folder)
  // PDF's page limits (3 to 14,400 points) in the custom unit.
  const range = customUnit === 'in' ? { min: 0.05, max: 200 } : { min: 1.1, max: 5080 }

  const create = async () => {
    if (!canCreate) return
    setCreating(true)
    setFailure(null)
    const message = await onCreate(
      { width, height, unit, pageCount, title },
      { newPdfTemplate: !!templateName && newPdfTemplate },
      saveIn?.location() ?? null,
      storeIn,
    )
    setCreating(false)
    if (message) setFailure(message)
    else onOpenChange(false)
  }

  // The page preview: the longer side 72px.
  const ratio = width > 0 && height > 0 ? width / height : 1
  const preview = ratio >= 1 ? { width: 72, height: 72 / ratio } : { width: 72 * ratio, height: 72 }

  return (
    <>
      <div className="flex items-stretch gap-3 p-4">
        <div className="flex w-32 shrink-0 flex-col items-center justify-center gap-2 rounded-lg bg-muted/50 p-3">
          <div
            aria-hidden
            className="grid size-[72px] place-items-center"
            data-testid="new-pdf-preview"
          >
            <div
              className="rounded-[2px] border border-border bg-white shadow-sm"
              style={{ width: preview.width, height: preview.height }}
            />
          </div>
          <p className="muted text-center text-xs" role="status">
            {error ??
              `${formatPageSize(width, height, unit)}, ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`}
          </p>
        </div>
        <FieldPanel
          orientation="horizontal"
          defaultLabelWidth={110}
          className="min-w-0 flex-1 px-1.5 py-0.5"
        >
          <FieldPanelRow title="Name">
            <FieldInputAdapter
              aria-label="PDF name"
              value={name}
              disabled={creating}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
          </FieldPanelRow>
          <StoreInRow storeIn={storeIn} disabled={creating} />
          <SaveInRow saveIn={saveIn} disabled={creating} />
          <FieldPanelRow title="Page size">
            <FieldInputAdapter
              kind="select"
              aria-label="Page size"
              value={sizeId}
              disabled={creating}
              onValueChange={(value) => {
                setSizeId(value)
                setFailure(null)
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size.id} value={size.id}>
                  {size.label}
                  <span className="ml-2 text-muted-foreground">
                    {formatPageSize(size.width, size.height, size.unit)}
                  </span>
                </option>
              ))}
              <option value={CUSTOM}>Custom size</option>
            </FieldInputAdapter>
          </FieldPanelRow>
          {standard ? (
            <FieldPanelRow title="Orientation">
              <FieldInputAdapter
                kind="select"
                aria-label="Orientation"
                value={orientation}
                disabled={creating}
                onValueChange={(value) => setOrientation(value as PageOrientation)}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </FieldInputAdapter>
            </FieldPanelRow>
          ) : (
            <>
              <FieldPanelRow title="Unit">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Unit"
                  value={customUnit}
                  disabled={creating}
                  onValueChange={(value) => {
                    const next = value as PageSizeUnit
                    // The page keeps its size: the values convert to the new unit.
                    const factor = toPoints(1, customUnit) / toPoints(1, next)
                    const round = (n: number) => Math.round(n * factor * 100) / 100
                    setCustom((size) => ({ width: round(size.width), height: round(size.height) }))
                    setCustomUnit(next)
                  }}
                >
                  <option value="in">Inches</option>
                  <option value="mm">Millimeters</option>
                </FieldInputAdapter>
              </FieldPanelRow>
              {(['width', 'height'] as const).map((side) => (
                <FieldPanelRow key={side} title={side === 'width' ? 'Width' : 'Height'}>
                  <FieldInputAdapter
                    kind="number"
                    aria-label={side === 'width' ? 'Page width' : 'Page height'}
                    value={custom[side]}
                    min={range.min}
                    max={range.max}
                    unit={customUnit}
                    disabled={creating}
                    onValueChange={(next) => {
                      if (next !== undefined) setCustom((size) => ({ ...size, [side]: next }))
                    }}
                  />
                </FieldPanelRow>
              ))}
            </>
          )}
          <FieldPanelRow title="Pages">
            <FieldInputAdapter
              kind="number"
              aria-label="Number of pages"
              value={pageCount}
              min={1}
              max={MAX_BLANK_PAGES}
              integer
              disabled={creating}
              onValueChange={(next) => {
                if (next !== undefined) setPageCount(next)
              }}
            />
          </FieldPanelRow>
          {templateName && (
            <FieldPanelRow title="Template">
              <FieldInputAdapter
                kind="select"
                aria-label="Template"
                value={newPdfTemplate ? 'default' : 'none'}
                disabled={creating}
                onValueChange={(value) => setNewPdfTemplate(value === 'default')}
              >
                <option value="default">{templateName}</option>
                <option value="none">None this time</option>
              </FieldInputAdapter>
            </FieldPanelRow>
          )}
        </FieldPanel>
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={() => onOpenChange(false)}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label={creating ? 'Creating…' : 'Create'}
            onClick={() => void create()}
            disabled={!canCreate}
          >
            {creating ? (
              <>
                <Loader2 className="animate-spin" /> Creating…
              </>
            ) : (
              <>
                Create <KbdSubmit variant="outline" size="sm" />
              </>
            )}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
