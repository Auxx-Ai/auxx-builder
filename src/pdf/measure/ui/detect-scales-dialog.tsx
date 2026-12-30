/**
 * Measure › Detect scales… (PDF scales across pages), also in the Pages panel's menu and
 * Auto-setup's Review… (`openDetectScales`).
 *
 * 1. Reads the scales each page of the picker (default All pages) names from the drawing index
 *    (AS12 of pdf-auto-setup.md: the sheet scale and each view's scale) and the file's `/VP` data.
 *    Pages the index has not read are "Indexing…" rows, filled in as the run started for them
 *    writes the store (as Batch Link's dialog).
 * 2. A review table (the builder's `DataTable`): ☐ (its own column, ticking all in its heading), Page,
 *    Current scale, Detected (every scale
 *    found with where, No change, Custom…), Found. Choosing follows `detectScaleRows`.
 * 3. Apply sets a page scale for every ticked row in one undo step ("Set scales of 57 pages").
 *    Regions are never created here.
 */
import { TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { PdfSourceViewport } from '../../../integrations/pdf/viewports'
import { Checkbox } from '../../../ui/components/checkbox'
import { toast } from '../../../ui/components/sonner'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../../ui/data-table'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { usePhone } from '../../../ui/lib/device-layout'
import { cn } from '../../../ui/lib/utils'
import type { UnitFamily } from '../../../units/length'
import { PdfPagePicker } from '../../app/page-picker'
import { type PdfPageTarget, resolvePageTarget } from '../../commands/page-target'
import { setPageScalesMutation } from '../../commands/scale-pages'
import type { PdfRunCommand } from '../../inspector/run-command'
import type { PdfDocument } from '../../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../../settings/dialog-parts'
import {
  type PdfDetectedChoice,
  type PdfDetectedMatch,
  type PdfDetectedScaleRow,
  detectedMatchLabel,
  detectedScaleEntries,
  detectScaleRows,
  pageScaleMatches,
  setScalesLabel,
} from '../detect-scales'
import {
  appDetectScalesIndex,
  type DetectScalesIndex,
  type DetectScalesStore,
} from '../detect-scales-index'

export interface PdfDetectScalesRequest {
  /** The picker's first value (All pages from the menu). */
  target: PdfPageTarget
  /** Selected pages of this dialog (a Pages panel row outside the selection); else the panel's. */
  selectedPageIds?: readonly string[]
  /** Rows to open with (Auto-setup's Review…), instead of the first read; Detect reads again. */
  rows?: readonly PdfDetectedScaleRow[]
}

// ── The opener (Auto-setup's Review…) ────────────────────────────────────────────────────────

const openers = new Set<(request: PdfDetectScalesRequest) => void>()

/**
 * Opens Detect scales with `request` (for example `{ target: { kind: 'selected' },
 * selectedPageIds, rows }`) in the PDF app that registered with `useDetectScalesOpener`; false
 * when none did.
 */
export function openDetectScales(request: PdfDetectScalesRequest): boolean {
  for (const open of openers) open(request)
  return openers.size > 0
}

/** Registers the app's way to open the dialog (its request state's setter). */
export function useDetectScalesOpener(open: (request: PdfDetectScalesRequest) => void): void {
  const ref = useRef(open)
  ref.current = open
  useEffect(() => {
    const listener = (request: PdfDetectScalesRequest) => ref.current(request)
    openers.add(listener)
    return () => void openers.delete(listener)
  }, [])
}

export interface PdfDetectScalesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  request: PdfDetectScalesRequest | null
  run: PdfRunCommand
  /** The file's `/VP` viewports of a page (the second source after the drawing index). */
  readViewports?: (pageId: string) => Promise<readonly PdfSourceViewport[]>
  /** The drawing index's scales and runs; default the app's (`appDetectScalesIndex`). */
  index?: DetectScalesIndex
  /** The document's sheet store: each page's scales from its own file's index. */
  store?: DetectScalesStore | null
  currentPageId: string | null
  /** The Pages panel's selection. */
  selectedPageIds?: readonly string[]
  /** The unit family of a typed scale without marks. */
  defaultFamily?: UnitFamily
}

export function PdfDetectScalesDialog(props: PdfDetectScalesDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      size="3xl"
      title="Detect scales"
      description="The sheet and view scales the drawing index read on each page, and the PDF's scale data. Ticked pages get the chosen scale as their page scale, in one undo step."
    >
      {props.open && props.request && <DetectContents {...props} request={props.request} />}
    </PdfDialog>
  )
}

type Phase = { kind: 'reading' } | { kind: 'review'; rows: PdfDetectedScaleRow[] }

/** A checkbox and its words on a phone, over the app's own `label` look. */
const PHONE_LABEL_CLASS = 'm-0! flex! items-center gap-2! text-sm!'

const choiceValue = (choice: PdfDetectedChoice): string =>
  choice.kind === 'match' ? `match:${choice.index}` : choice.kind

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function DetectContents({
  document,
  request,
  run,
  readViewports,
  index = appDetectScalesIndex(),
  store = null,
  onOpenChange,
  currentPageId,
  selectedPageIds = [],
  defaultFamily = 'imperial',
}: PdfDetectScalesDialogProps & { request: PdfDetectScalesRequest }) {
  const selected = request.selectedPageIds ?? selectedPageIds
  const phone = usePhone()
  const RowName = phone ? 'label' : 'div'
  const [target, setTarget] = useState<PdfPageTarget>(request.target)
  const [phase, setPhase] = useState<Phase>(
    request.rows ? { kind: 'review', rows: [...request.rows] } : { kind: 'reading' },
  )
  const [error, setError] = useState<string | null>(null)
  const [runId, setRunId] = useState(0)
  const [, setTick] = useState(0)
  // The document at the start of a read: rows are made against it.
  const documentRef = useRef(document)
  documentRef.current = document
  const readViewportsRef = useRef(readViewports)
  readViewportsRef.current = readViewports
  const storeRef = useRef(store)
  storeRef.current = store

  useEffect(() => {
    const pages = resolvePageTarget(documentRef.current, target, {
      currentPageId: currentPageId ?? documentRef.current.pages[0]?.id ?? '',
      selectedPageIds: selected,
    })
    if (!pages.ok) {
      setError(pages.error)
      setPhase({ kind: 'review', rows: [] })
      return
    }
    let stale = false
    let requested = false
    // One read at a time; a store write during a read asks for one more. None once all are read.
    let busy = false
    let again = false
    let pendingLeft = true
    setError(null)
    const preset = runId === 0 && !!request.rows
    if (!preset) setPhase({ kind: 'reading' })
    const viewports = new Map<string, readonly PdfSourceViewport[]>()
    const viewportsRead = Promise.all(
      pages.pageIds.map(async (pageId) => {
        const read = (await readViewportsRef.current?.(pageId).catch(() => [])) ?? []
        viewports.set(pageId, read)
      }),
    )
    /** Reads the index again; replaces the rows still indexing (all of them the first time). */
    const refresh = async (first: boolean): Promise<void> => {
      if (busy) {
        again = true
        return
      }
      busy = true
      try {
        await read(first)
      } finally {
        busy = false
      }
      if (again && !stale && pendingLeft) {
        again = false
        await refresh(false)
      }
    }
    const read = async (first: boolean) => {
      await viewportsRead
      const doc = documentRef.current
      const reading = await index.read(doc, storeRef.current).catch(() => new Map())
      if (stale) return
      const available = index.available()
      const pending = new Set(available ? pages.pageIds.filter((id) => !reading.has(id)) : [])
      const found = new Map<string, PdfDetectedMatch[]>(
        pages.pageIds.map((id) => [
          id,
          pageScaleMatches(reading.get(id) ?? null, viewports.get(id)),
        ]),
      )
      pendingLeft = pending.size > 0
      const fresh = detectScaleRows(doc, pages.pageIds, found, undefined, pending)
      setPhase((current) => {
        if (first && !preset) return { kind: 'review', rows: fresh }
        if (current.kind !== 'review') return { kind: 'review', rows: fresh }
        const byId = new Map(fresh.map((row) => [row.pageId, row]))
        return {
          kind: 'review',
          rows: current.rows.map((row) => (row.indexing ? (byId.get(row.pageId) ?? row) : row)),
        }
      })
      if (pending.size && !requested) {
        requested = true
        void index.index(doc, [...pending], storeRef.current).then((refusal) => {
          if (refusal && !stale) setError(refusal)
        })
      }
    }
    void refresh(true)
    const unsubscribe = index.subscribe(() => {
      if (stale || !pendingLeft) return
      setTick((tick) => tick + 1)
      void refresh(false)
    })
    return () => {
      stale = true
      unsubscribe()
    }
  }, [runId, index])

  const rows = phase.kind === 'review' ? phase.rows : []
  const setRow = (pageId: string, patch: Partial<PdfDetectedScaleRow>) => {
    setError(null)
    setPhase((current) =>
      current.kind === 'review'
        ? {
            kind: 'review',
            rows: current.rows.map((row) => (row.pageId === pageId ? { ...row, ...patch } : row)),
          }
        : current,
    )
  }
  const tickable = rows.filter((row) => row.choice.kind !== 'none')
  const tickAll = (on: boolean) => {
    setError(null)
    const ids = new Set(tickable.map((row) => row.pageId))
    setPhase((current) =>
      current.kind === 'review'
        ? {
            kind: 'review',
            rows: current.rows.map((row) => (ids.has(row.pageId) ? { ...row, ticked: on } : row)),
          }
        : current,
    )
  }
  const tickedCount = rows.filter((row) => row.ticked && row.choice.kind !== 'none').length
  const everyPage = (
    <Checkbox
      aria-label="Set the scale of every page"
      checked={tickedCount === 0 ? false : tickedCount === tickable.length ? true : 'indeterminate'}
      disabled={tickable.length === 0}
      onCheckedChange={(on) => tickAll(on === true)}
    />
  )
  const indexingCount = rows.filter((row) => row.indexing).length
  const progress = indexingCount ? index.progress(document.documentId) : null

  const apply = () => {
    const entries = detectedScaleEntries(document, rows, defaultFamily)
    if (!entries.ok) return setError(entries.error)
    const refusal = run(setPageScalesMutation(entries.entries))
    if (refusal) return setError(refusal)
    toast.success(`${setScalesLabel(entries.entries.length)}.`)
    onOpenChange(false)
  }

  return (
    <>
      <PdfDialogBody>
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-sm">Pages</span>
          <div className="min-w-0 flex-1">
            <PdfPagePicker
              value={target}
              onChange={(next) => {
                setTarget(next)
                setError(null)
              }}
              selectedCount={selected.length}
              selectedPageIds={selected}
              label="Detect on"
              rangeLabel="Pages to detect on"
              disabled={phase.kind === 'reading'}
            />
          </div>
          {phase.kind === 'review' && (
            <button
              type="button"
              className="shrink-0 rounded-md border px-2 py-1 text-xs hover:bg-accent"
              onClick={() => setRunId((id) => id + 1)}
            >
              Detect
            </button>
          )}
        </div>
        {phone && rows.length > 1 && (
          <label className={cn(PHONE_LABEL_CLASS, 'min-h-11')}>
            {everyPage}
            Every page
          </label>
        )}
        {indexingCount > 0 && (
          <p className="muted text-sm" role="status" data-testid="pdf-detect-scales-indexing">
            {progress?.running
              ? `Indexing, ${progress.done} of ${plural(progress.total, 'page')}. Scales appear as pages are indexed.`
              : `Indexing ${plural(indexingCount, 'page')}…`}
          </p>
        )}
        {phase.kind === 'reading' ? (
          <p className="text-sm" role="status" data-testid="pdf-detect-scales-progress">
            Reading the drawing index…
          </p>
        ) : rows.length === 0 ? (
          <p className="muted text-sm">No pages read.</p>
        ) : (
          <DataTable
            label="Detected scales"
            stack={{ open: true }}
            storageKey="auxx:pdf-detect-scales:column-widths"
            scrollClassName="max-h-[55dvh]"
            columns={[
              {
                key: 'apply',
                heading: <span className="flex justify-center">{everyPage}</span>,
                width: 36,
                minWidth: 36,
              },
              // On a phone the page's name stands beside its checkbox.
              ...(phone ? [] : [{ key: 'page', heading: 'Page', width: 140 }]),
              { key: 'current', heading: 'Current scale', width: 120 },
              { key: 'detected', heading: 'Detected', width: 250 },
            ]}
            last={{ heading: 'Found', minWidth: 120 }}
          >
            <tbody>
              {rows.map((row) => (
                <DataTableRow key={row.pageId} data-pdf-detect-row={row.pageId}>
                  <DataTableRowLabel className="pe-0">
                    <RowName
                      className={
                        phone ? PHONE_LABEL_CLASS : cn(DATA_TABLE_LABEL_CLASS, 'justify-center')
                      }
                    >
                      <Checkbox
                        aria-label={`Set the scale of page ${row.label}`}
                        checked={row.ticked}
                        disabled={row.choice.kind === 'none'}
                        onCheckedChange={(on) => setRow(row.pageId, { ticked: on === true })}
                      />
                      {phone && <span className="truncate">{row.label}</span>}
                    </RowName>
                  </DataTableRowLabel>
                  {!phone && (
                    <DataTableCell>
                      <span className={DATA_TABLE_TEXT_CLASS}>
                        <span className="truncate">{row.label}</span>
                      </span>
                    </DataTableCell>
                  )}
                  <DataTableCell>
                    <span className={DATA_TABLE_TEXT_CLASS}>
                      {row.current ?? <span className="muted">No scale</span>}
                    </span>
                  </DataTableCell>
                  <DataTableCell>
                    <div className="flex min-w-0 gap-1">
                      <FieldInputAdapter
                        kind="select"
                        aria-label={`Detected scale of page ${row.label}`}
                        value={choiceValue(row.choice)}
                        onValueChange={(value) => {
                          const choice: PdfDetectedChoice =
                            value === 'none'
                              ? { kind: 'none' }
                              : value === 'custom'
                                ? { kind: 'custom', text: '' }
                                : { kind: 'match', index: Number(value.slice('match:'.length)) }
                          setRow(row.pageId, { choice, ticked: choice.kind !== 'none' })
                        }}
                      >
                        {row.matches.map((match, index) => (
                          <option key={`match:${index}`} value={`match:${index}`}>
                            {detectedMatchLabel(match)}
                          </option>
                        ))}
                        <option value="none">No change</option>
                        <option value="custom">Custom…</option>
                      </FieldInputAdapter>
                      {row.choice.kind === 'custom' && (
                        <FieldInputAdapter
                          aria-label={`Custom scale of page ${row.label}`}
                          placeholder="1″ = 15′"
                          value={row.choice.text}
                          onChange={(event) =>
                            setRow(row.pageId, {
                              choice: { kind: 'custom', text: event.target.value },
                            })
                          }
                        />
                      )}
                    </div>
                  </DataTableCell>
                  <DataTableLastCell>
                    <span className={`${DATA_TABLE_TEXT_CLASS} justify-end`}>
                      {row.reducedWarning && (
                        <span title={row.reducedWarning} className="flex">
                          <TriangleAlert
                            className="size-3.5 shrink-0 text-yellow-600 dark:text-yellow-400"
                            aria-label={row.reducedWarning}
                          />
                        </span>
                      )}
                      <span className={row.matches.length ? undefined : 'muted'}>
                        {row.note ?? row.matches.length}
                      </span>
                    </span>
                  </DataTableLastCell>
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
        )}
      </PdfDialogBody>
      {phase.kind === 'reading' ? (
        <PdfDialogActions cancelLabel="Cancel" onCancel={() => onOpenChange(false)} />
      ) : (
        <PdfDialogActions
          error={error}
          onCancel={() => onOpenChange(false)}
          submitLabel={tickedCount ? setScalesLabel(tickedCount) : 'Apply'}
          submitDisabled={tickedCount === 0}
          onSubmit={apply}
        />
      )}
    </>
  )
}
