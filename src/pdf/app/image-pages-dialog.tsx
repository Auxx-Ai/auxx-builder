import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd, KbdSubmit } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { SaveInRow, useSaveIn } from '../../ui/save-in-row'
import type { NewFileLocation } from '../../platform/platform'
import { PdfPaperLengthField } from '../inspector/paper-length-field'
import { formatPageSize } from '../session/blank-pdf'
import {
  IMAGE_PAGE_SIZE,
  type ImagePagePlacement,
  type ImagePagesOptions,
  MAX_IMAGE_PAGE_MARGIN_MM,
  readImagePagesOptions,
  writeImagePagesOptions,
} from '../session/image-pages'
import { PAGE_SIZES } from '../session/page-sizes'

export interface ImagePagesDialogProps {
  /** What the images become, or null while the dialog is closed. */
  request: {
    count: number
    mode: 'open' | 'insert'
    /** `open`: the new PDF's name (its file name on desktop). */
    name?: string
  } | null
  onCancel: () => void
  /**
   * Writes the pages; resolves with an error message, or null once they are there. `location`:
   * desktop, opened as a new PDF: where its file goes; else null.
   */
  onConfirm: (
    options: ImagePagesOptions,
    location: NewFileLocation | null,
  ) => Promise<string | null>
}

/**
 * The page size of images that become pages: Image size, or a named page size with Fit or Fill and
 * a margin; a named page is turned to each image. The choice is remembered per browser and offered
 * again next time.
 */
export function ImagePagesDialog(props: ImagePagesDialogProps) {
  const { request } = props
  const images = request ? (request.count === 1 ? '1 image' : `${request.count} images`) : ''
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title={request?.mode === 'insert' ? 'Insert pages from images' : 'Open images as a PDF'}
          description={
            request?.mode === 'insert'
              ? `${images} become pages of this PDF, a page each.`
              : `${images} become a new PDF, a page each.`
          }
          crumbs={[{ label: request?.mode === 'insert' ? 'Insert pages' : 'Open images' }]}
        />
        {request && <ImagePagesContents {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ImagePagesContents({ request, onCancel, onConfirm }: ImagePagesDialogProps) {
  const [options, setOptions] = useState<ImagePagesOptions>(readImagePagesOptions)
  const [working, setWorking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const named = options.size !== IMAGE_PAGE_SIZE
  const insert = request?.mode === 'insert'
  const desktopSaveIn = useSaveIn('pdf', request?.name ?? 'Images')
  const saveIn = insert ? null : desktopSaveIn
  const confirm = async () => {
    if (working || (saveIn && !saveIn.folder)) return
    setWorking(true)
    setFailure(null)
    writeImagePagesOptions(options)
    const message = await onConfirm(options, saveIn?.location() ?? null)
    setWorking(false)
    if (message) setFailure(message)
  }
  const doing = insert ? 'Inserting…' : 'Opening…'
  const action = insert ? 'Insert' : 'Open'
  return (
    <>
      <div className="px-5 py-3">
        <FieldPanel orientation="horizontal" defaultLabelWidth={110}>
          <SaveInRow saveIn={saveIn} disabled={working} />
          <FieldPanelRow
            title="Page size"
            description="Image size makes each page as large as its image is on paper."
          >
            <FieldInputAdapter
              kind="select"
              aria-label="Page size"
              value={options.size}
              disabled={working}
              onValueChange={(size) => setOptions((current) => ({ ...current, size }))}
            >
              <option value={IMAGE_PAGE_SIZE}>Image size</option>
              {PAGE_SIZES.map((size) => (
                <option key={size.id} value={size.id}>
                  {size.label}
                  <span className="ml-2 text-muted-foreground">
                    {formatPageSize(size.width, size.height, size.unit)}
                  </span>
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          {named && (
            <>
              <FieldPanelRow
                title="Image"
                description="Fit shows the whole image. Fill covers the page inside the margins and cuts the rest."
              >
                <FieldInputAdapter
                  kind="select"
                  aria-label="Image placement"
                  value={options.placement}
                  disabled={working}
                  onValueChange={(placement) =>
                    setOptions((current) => ({
                      ...current,
                      placement: placement as ImagePagePlacement,
                    }))
                  }
                >
                  <option value="fit">Fit</option>
                  <option value="fill">Fill</option>
                </FieldInputAdapter>
              </FieldPanelRow>
              <PdfPaperLengthField
                label="Margin"
                state={{ value: options.marginMm, mixed: false }}
                min={0}
                max={MAX_IMAGE_PAGE_MARGIN_MM}
                disabled={working}
                onCommit={(marginMm) => {
                  setOptions((current) => ({ ...current, marginMm }))
                  return null
                }}
              />
            </>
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
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label={working ? doing : action}
            onClick={() => void confirm()}
            disabled={working}
          >
            {working ? (
              <>
                <Loader2 className="animate-spin" /> {doing}
              </>
            ) : (
              <>
                {action} <KbdSubmit variant="outline" size="sm" />
              </>
            )}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
