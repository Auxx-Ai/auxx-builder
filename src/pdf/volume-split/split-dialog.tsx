/**
 * **Split by discipline**: the review of a volume's split, one row per file (the builder's
 * `DataTable`, as Detect scales): the first page's thumbnail and the file name (edited in place),
 * the discipline (a searchable picker, as LG-10's), the pages ("4–61"), the sheet count, the first
 * page with ‹ › moving the boundary to the file above by one sheet, the first and last sheet, and
 * the notes, with Merge into the file above. **Split** writes the files (`runVolumeSplit`, through
 * `onSplit`) with the progress shown and Cancel stopping it.
 *
 * Refusals are shown before anything runs: a volume with work (VS5, `blocked: 'work'`), a file
 * too large for the web (VS13), an encrypted file, a PDF already split or homed elsewhere. Plain
 * props: the host (`host.tsx`) reads the document, its index and its project.
 */
import { ArrowUpToLine, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, useState } from 'react'
import type { PdfReader } from '../../integrations/pdf'
import {
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../../persistence/set-disciplines'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { DATA_TABLE_CONTROL_CELL_CLASS, TextCell } from '../../ui/data-table-cells'
import { cn } from '../../ui/lib/utils'
import { LevelsPickerList } from '../app/levels-toolbar'
import type { PdfDocument } from '../model/document'
import { TonedPreviewImage } from '../appearance/use-preview-tone'
import { useThumbnail } from '../panel/reader-data'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { VolumeSplit } from './detect'
import {
  editVolumeSplitRow,
  mergeVolumeSplitRow,
  moveVolumeSplitBoundary,
  type VolumeSplitPages,
  type VolumeSplitRow,
  volumeSplitFirstPageText,
  volumeSplitPageText,
  volumeSplitRows,
  volumeSplitRowsRefusal,
  volumeSplitSheetText,
  volumeSplitSpecs,
} from './review-model'
import {
  VOLUME_SPLIT_WORK_REASON,
  type VolumeSplitFileSpec,
  type VolumeSplitOutcome,
  type VolumeSplitProgress,
  volumeNameOf,
} from './run'

/** What the dialog reviews, read by the host. */
export interface VolumeSplitReview {
  document: PdfDocument
  /** `volumeSplitOf`'s result: null when the PDF is not a candidate. */
  split: VolumeSplit | null
  pages: VolumeSplitPages
  /** Why Split cannot run (too large, encrypted, already split, …); null when it can. */
  refusal: string | null
}

export interface VolumeSplitDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** Null while the host reads. */
  review: VolumeSplitReview | null
  /** The volume's reader when it is open (thumbnails); null: none. */
  reader: PdfReader | null
  /** Runs the split; the dialog closes on success (the host shows the toast). */
  onSplit(
    files: VolumeSplitFileSpec[],
    options: { signal: AbortSignal; onProgress(progress: VolumeSplitProgress): void },
  ): Promise<VolumeSplitOutcome>
}

export function VolumeSplitDialog(props: VolumeSplitDialogProps) {
  const [busy, setBusy] = useState(false)
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      size="3xl"
      title="Split by discipline"
      description="One new PDF per discipline of this volume. The volume is kept hidden as their source."
      dismissable={!busy}
    >
      {props.open &&
        (props.review ? (
          <SplitContents
            key={props.review.document.documentId}
            {...props}
            review={props.review}
            onBusy={setBusy}
          />
        ) : (
          <>
            <PdfDialogBody>
              <p className="text-sm" role="status" data-testid="pdf-volume-split-reading">
                Reading the drawing index…
              </p>
            </PdfDialogBody>
            <PdfDialogActions cancelLabel="Cancel" onCancel={() => props.onOpenChange(false)} />
          </>
        ))}
    </PdfDialog>
  )
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const progressText = (progress: VolumeSplitProgress | null) => {
  if (!progress) return 'Starting…'
  if (progress.stage === 'writing')
    return `Writing file ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
  if (progress.stage === 'importing')
    return `Adding file ${progress.done + 1} of ${progress.total} to the library…`
  return 'Saving the project…'
}

function SplitContents({
  review,
  reader,
  onOpenChange,
  onSplit,
  onBusy,
}: VolumeSplitDialogProps & { review: VolumeSplitReview; onBusy(busy: boolean): void }) {
  const { document, split, pages } = review
  const [rows, setRows] = useState<VolumeSplitRow[]>(() => volumeSplitRows(split?.groups ?? []))
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState<{ progress: VolumeSplitProgress | null } | null>(null)
  const controller = useRef<AbortController | null>(null)
  const name = volumeNameOf(document)

  const blocked = review.refusal ?? (split?.blocked === 'work' ? VOLUME_SPLIT_WORK_REASON : null)
  const message =
    split === null
      ? `${name} does not hold two or more disciplines the drawing index can tell apart, so there is nothing to split.`
      : split.state === 'indexing'
        ? `The drawing index is still reading the sheets of ${name}. The files show once every page is read.`
        : null
  const ready = split?.state === 'ready' && rows.length > 0
  const rowsRefusal = ready ? volumeSplitRowsRefusal(rows) : null

  const change = (next: VolumeSplitRow[] | null) => {
    if (!next) return
    setError(null)
    setRows(next)
  }

  const run = async () => {
    if (blocked || rowsRefusal || running) return
    const abort = new AbortController()
    controller.current = abort
    setRunning({ progress: null })
    setError(null)
    onBusy(true)
    const done = await onSplit(volumeSplitSpecs(rows, pages), {
      signal: abort.signal,
      onProgress: (progress) => setRunning({ progress }),
    })
    onBusy(false)
    setRunning(null)
    controller.current = null
    if (done.ok) onOpenChange(false)
    else if (!done.cancelled) setError(done.reason)
  }

  const cancel = () => {
    if (controller.current) controller.current.abort()
    else onOpenChange(false)
  }

  return (
    <>
      <PdfDialogBody>
        {blocked && ready && (
          <p className="text-sm" role="alert" data-testid="pdf-volume-split-blocked">
            {blocked}
          </p>
        )}
        {message ? (
          <p className="muted text-sm" role="status" data-testid="pdf-volume-split-message">
            {message}
          </p>
        ) : (
          <>
            <p className="muted text-sm">
              {`${name} (${plural(document.pages.length, 'page')}) into ${plural(rows.length, 'file')}. Each file gets its discipline; the volume is kept hidden as their source.`}
            </p>
            <DataTable
              label="Files of the split"
              storageKey="auxx:pdf-volume-split:column-widths"
              scrollClassName="max-h-[55dvh]"
              columns={[
                { key: 'name', heading: 'File', width: 240 },
                { key: 'discipline', heading: 'Discipline', width: 150 },
                { key: 'pages', heading: 'Pages', width: 90 },
                { key: 'count', heading: 'Sheets', width: 64, minWidth: 56 },
                { key: 'first', heading: 'First page', width: 150 },
                { key: 'range', heading: 'First – last sheet', width: 150 },
              ]}
              last={{ heading: 'Notes', minWidth: 200 }}
            >
              <tbody>
                {rows.map((row, at) => {
                  const firstPage = document.pages.find((page) => page.id === row.pageIds[0])
                  const earlier = moveVolumeSplitBoundary(rows, row.id, -1, pages)
                  const later = moveVolumeSplitBoundary(rows, row.id, 1, pages)
                  return (
                    <DataTableRow key={row.id} data-pdf-volume-split-row={row.id}>
                      <DataTableRowLabel>
                        <div className={DATA_TABLE_LABEL_CLASS}>
                          <TextCell
                            label={`Name of the file of ${row.name}`}
                            value={row.name}
                            disabled={!!running}
                            prefix={
                              firstPage ? (
                                <FirstPageThumbnail
                                  reader={reader}
                                  sourceIndex={firstPage.sourceIndex}
                                  rotation={firstPage.rotation}
                                />
                              ) : undefined
                            }
                            onCommit={(text) => {
                              if (!text.trim()) return 'A file needs a name.'
                              change(editVolumeSplitRow(rows, row.id, { name: text.trim() }))
                              return null
                            }}
                          />
                        </div>
                      </DataTableRowLabel>
                      <DataTableCell>
                        <DisciplinePicker
                          label={`Discipline of ${row.name}`}
                          value={row.discipline}
                          disabled={!!running}
                          onChange={(discipline) =>
                            change(editVolumeSplitRow(rows, row.id, { discipline }))
                          }
                        />
                      </DataTableCell>
                      <DataTableCell>
                        <span className={cn(DATA_TABLE_TEXT_CLASS, 'tabular-nums')}>
                          {volumeSplitPageText(row.pageIds, pages)}
                        </span>
                      </DataTableCell>
                      <DataTableCell>
                        <span className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end tabular-nums')}>
                          {row.pageIds.length}
                        </span>
                      </DataTableCell>
                      <DataTableCell>
                        <span className={cn(DATA_TABLE_TEXT_CLASS, 'gap-0.5')}>
                          <IconButton
                            size="icon-xs"
                            label={`First page of ${row.name} one sheet earlier`}
                            disabled={!earlier || !!running}
                            onClick={() => change(earlier)}
                          >
                            <ChevronLeft />
                          </IconButton>
                          <span className="min-w-0 flex-1 truncate text-center tabular-nums">
                            {volumeSplitFirstPageText(row.pageIds, pages)}
                          </span>
                          <IconButton
                            size="icon-xs"
                            label={`First page of ${row.name} one sheet later`}
                            disabled={!later || !!running}
                            onClick={() => change(later)}
                          >
                            <ChevronRight />
                          </IconButton>
                        </span>
                      </DataTableCell>
                      <DataTableCell>
                        <span className={DATA_TABLE_TEXT_CLASS}>
                          <span className="truncate">
                            {volumeSplitSheetText(row.pageIds, pages)}
                          </span>
                        </span>
                      </DataTableCell>
                      <DataTableLastCell>
                        <span className={cn(DATA_TABLE_TEXT_CLASS, 'gap-1')}>
                          <span
                            className="muted min-w-0 flex-1 truncate"
                            title={row.notes.join('\n') || undefined}
                          >
                            {row.notes.join('; ')}
                          </span>
                          {at > 0 && (
                            <IconButton
                              size="icon-xs"
                              label={`Merge ${row.name} into the file above`}
                              disabled={!!running}
                              onClick={() => change(mergeVolumeSplitRow(rows, row.id, pages))}
                            >
                              <ArrowUpToLine />
                            </IconButton>
                          )}
                        </span>
                      </DataTableLastCell>
                    </DataTableRow>
                  )
                })}
              </tbody>
            </DataTable>
          </>
        )}
        {running && (
          <p className="text-sm" role="status" data-testid="pdf-volume-split-progress">
            {progressText(running.progress)}
          </p>
        )}
      </PdfDialogBody>
      {ready ? (
        <PdfDialogActions
          error={error ?? (running ? null : rowsRefusal)}
          onCancel={cancel}
          submitLabel={running ? undefined : `Split into ${plural(rows.length, 'file')}`}
          onSubmit={running ? undefined : () => void run()}
          submitDisabled={!!blocked || !!rowsRefusal}
        />
      ) : (
        <PdfDialogActions cancelLabel="Close" onCancel={() => onOpenChange(false)} />
      )}
    </>
  )
}

/** The first page of a file, small, when the volume's reader is there. */
function FirstPageThumbnail({
  reader,
  sourceIndex,
  rotation,
}: {
  reader: PdfReader | null
  sourceIndex: number
  rotation: PdfDocument['pages'][number]['rotation']
}) {
  const thumbnail = useThumbnail(reader, sourceIndex, rotation, NO_LAYERS, !!reader)
  if (!reader) return null
  return thumbnail.url ? (
    <TonedPreviewImage
      src={thumbnail.url}
      alt=""
      className="h-6 w-5 shrink-0 rounded-sm border object-contain"
      draggable={false}
    />
  ) : (
    <span className="h-6 w-5 shrink-0 rounded-sm border bg-muted" aria-hidden="true" />
  )
}

const NO_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})

/** The discipline of a row: a searchable list (LG-10's `LevelsPickerList`). */
function DisciplinePicker({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: SetDiscipline
  disabled?: boolean
  onChange(discipline: SetDiscipline): void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          disabled={disabled}
          className={cn(DATA_TABLE_CONTROL_CELL_CLASS, 'justify-between')}
          data-pdf-volume-split-discipline={value}
        >
          <span className="truncate">{SET_DISCIPLINE_LABELS[value]}</span>
          <ChevronDown className="size-3 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <LevelsPickerList
          name="Discipline"
          placeholder="Discipline"
          groups={[
            {
              label: 'Disciplines',
              items: SET_DISCIPLINES.map((discipline) => ({
                id: discipline,
                label: SET_DISCIPLINE_LABELS[discipline],
                current: discipline === value,
                run: () => onChange(discipline),
              })),
            },
          ]}
          onChosen={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
