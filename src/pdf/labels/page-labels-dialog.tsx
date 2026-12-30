/**
 * The preview of Document › Page labels from region: the pages' text is read once (the
 * `pdf.text-scan` job, cancelled when the dialog closes), then every option change only recomputes
 * the rows (`pageLabelRows`). Apply relabels the checked rows as one undo step.
 */
import { useEffect, useMemo, useState } from 'react'
import { Checkbox } from '../../ui/components/checkbox'
import { Input } from '../../ui/components/input'
import { Label } from '../../ui/components/label'
import { Spinner } from '../../ui/components/spinner'
import { cn } from '../../ui/lib/utils'
import { setPageLabelsMutation } from '../commands/rename'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { fileSheetQuery } from '../store/file-query'
import {
  DEFAULT_PAGE_LABEL_OPTIONS,
  type PageLabelOptions,
  type PageLabelRow,
  type PageLabelText,
  type PageLabelTexts,
  type PdfPageRegion,
  pageLabelChanges,
  pageLabelRows,
  pageLabelTextsOf,
} from './labels-from-region'

/**
 * Reads the text of the document's pages by `sourceIndex` of the document's one drawn file (the app
 * runs `scanPdfText`), which the dialog keys by page (`pageLabelTextsOf`). A project's sheets never
 * get here: labels write the page list, which their store cannot change.
 */
export type PageLabelScan = (options: {
  signal: AbortSignal
  onProgress: (done: number, total: number) => void
}) => Promise<ReadonlyMap<number, PageLabelText>>

export interface PdfPageLabelsDialogProps {
  /** The document, the region drawn on it and the read of its text; null: closed. */
  request: { document: PdfDocument; region: PdfPageRegion; scan: PageLabelScan } | null
  run: PdfRunCommand
  onClose(): void
}

type Phase =
  | { kind: 'reading'; done: number; total: number }
  | { kind: 'ready'; texts: PageLabelTexts }
  | { kind: 'failed'; message: string }

export function PdfPageLabelsDialog(props: PdfPageLabelsDialogProps) {
  const { request } = props
  return (
    <PdfDialog
      open={!!request}
      onOpenChange={(open) => !open && props.onClose()}
      title="Page labels from region"
      description="The label every page reads from the rectangle. Check the pages to relabel."
      size="md"
    >
      {request && (
        <PageLabelsContents
          // A new region reads the text again.
          key={`${request.document.documentId} ${request.region.pageId} ${request.region.x} ${request.region.y}`}
          {...props}
          request={request}
        />
      )}
    </PdfDialog>
  )
}

function PageLabelsContents({
  request,
  run,
  onClose,
}: PdfPageLabelsDialogProps & { request: NonNullable<PdfPageLabelsDialogProps['request']> }) {
  const { document, region, scan } = request
  const [phase, setPhase] = useState<Phase>({ kind: 'reading', done: 0, total: 0 })
  const [options, setOptions] = useState<PageLabelOptions>({ ...DEFAULT_PAGE_LABEL_OPTIONS })
  /** The rows the user checked or unchecked; the others follow `checkedByDefault`. */
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    scan({
      signal: controller.signal,
      onProgress: (done, total) => setPhase({ kind: 'reading', done, total }),
    }).then(
      (read) =>
        !controller.signal.aborted &&
        setPhase({
          kind: 'ready',
          texts: pageLabelTextsOf(document, read),
        }),
      (failure: unknown) =>
        !controller.signal.aborted &&
        setPhase({
          kind: 'failed',
          message: failure instanceof Error ? failure.message : String(failure),
        }),
    )
    return () => controller.abort()
  }, [scan, document])

  const result = useMemo(
    () =>
      phase.kind === 'ready'
        ? pageLabelRows(document, fileSheetQuery(document).pages(), phase.texts, region, options)
        : null,
    [phase, document, region, options],
  )
  const rows = result && 'rows' in result ? result.rows : []
  const rangeError = result && 'error' in result ? result.error : null
  const isChecked = (row: PageLabelRow) =>
    row.checkable && (toggled.get(row.pageId) ?? row.checkedByDefault)
  const changes = pageLabelChanges(rows, isChecked)
  const checkable = rows.filter((row) => row.checkable)
  const checkedCount = checkable.filter(isChecked).length

  const setOption = <K extends keyof PageLabelOptions>(key: K, value: PageLabelOptions[K]) => {
    setOptions((current) => ({ ...current, [key]: value }))
    setToggled(new Map())
    setError(null)
  }
  const toggle = (ids: readonly string[], on: boolean) => {
    setToggled((current) => {
      const next = new Map(current)
      for (const id of ids) next.set(id, on)
      return next
    })
    setError(null)
  }
  const apply = () => {
    const refusal = run(setPageLabelsMutation(changes))
    if (refusal) setError(refusal)
    else onClose()
  }

  return (
    <>
      <PdfDialogBody>
        <div className="grid grid-cols-[1fr_1fr] gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="pdf-page-labels-prefix">Prefix</Label>
            <Input
              id="pdf-page-labels-prefix"
              className="h-8"
              placeholder="None"
              value={options.prefix}
              onChange={(event) => setOption('prefix', event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pdf-page-labels-range">Pages</Label>
            <Input
              id="pdf-page-labels-range"
              className="h-8"
              placeholder={`All (1-${document.pages.length})`}
              value={options.range}
              aria-invalid={rangeError ? true : undefined}
              onChange={(event) => setOption('range', event.target.value)}
            />
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Checkbox
            id="pdf-page-labels-scale"
            checked={options.scaleToPage}
            onCheckedChange={(on) => setOption('scaleToPage', on === true)}
          />
          <label htmlFor="pdf-page-labels-scale">
            Scale to page
            <span className="ml-2 text-xs text-muted-foreground">
              Pages of another size read the rectangle scaled to their size.
            </span>
          </label>
        </div>
        {rangeError && (
          <p role="alert" className="text-xs text-destructive">
            {rangeError}
          </p>
        )}
        {phase.kind === 'reading' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Reading the pages’ text
            {phase.total ? ` (${phase.done} of ${phase.total})` : ''}…
          </p>
        )}
        {phase.kind === 'failed' && (
          <p role="alert" className="text-sm text-destructive">
            {phase.message}
          </p>
        )}
        {phase.kind === 'ready' && !rangeError && (
          <table className="w-full text-sm" aria-label="Page labels">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="w-7 py-1">
                  <Checkbox
                    aria-label="Check every page"
                    disabled={!checkable.length}
                    checked={
                      checkable.length && checkedCount === checkable.length
                        ? true
                        : checkedCount
                          ? 'indeterminate'
                          : false
                    }
                    onCheckedChange={(on) =>
                      toggle(
                        checkable.map((row) => row.pageId),
                        on === true,
                      )
                    }
                  />
                </th>
                <th className="py-1 pr-3 font-medium">Page</th>
                <th className="py-1 pr-3 font-medium">Label now</th>
                <th className="py-1 pr-3 font-medium">Label read</th>
                <th className="py-1 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.pageId} className="h-7 border-t">
                  <td>
                    <Checkbox
                      aria-label={`Relabel page ${row.number}`}
                      disabled={!row.checkable}
                      checked={isChecked(row)}
                      onCheckedChange={(on) => toggle([row.pageId], on === true)}
                    />
                  </td>
                  <td className="pr-3 tabular-nums">{row.number}</td>
                  <td className="max-w-40 truncate pr-3">{row.current}</td>
                  <td className="max-w-48 truncate pr-3 font-medium">{row.label || '–'}</td>
                  <td
                    className={cn(
                      'text-xs whitespace-nowrap',
                      row.status === 'duplicate' || row.status === 'empty'
                        ? 'text-[var(--severity-warning-fg)]'
                        : 'text-muted-foreground',
                    )}
                  >
                    {row.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel={
          changes.length === 1
            ? 'Relabel 1 page'
            : changes.length
              ? `Relabel ${changes.length} pages`
              : 'Relabel pages'
        }
        submitDisabled={!changes.length}
        onSubmit={apply}
      />
    </>
  )
}
