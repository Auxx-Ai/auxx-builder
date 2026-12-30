/**
 * Markup › Links › Batch Link… (`BL`) in the editor dialog anatomy, on two pages
 * (`DialogNavPages`), its links taken from the drawing index's callouts:
 *
 * - **Batch Link**: the PDFs to link as a list (the open PDFs with the active one checked; with an
 *   active set its members, every one checked, opened in the background by `set.openMembers`, links
 *   between them naming the member's file `set.scope.fileNames`), each with what the run does in
 *   it. A checked PDF whose callouts are not current starts (or extends) its index run when the
 *   dialog shows it (LK2) and its row says "Indexing, 34 of 120 pages"; its links appear as its
 *   pages finish. With the open PDFs as the scope and members of the set not open, "Open the
 *   project's other PDFs" (Q4) opens them and takes the set as the scope.
 * - **Batch Link › <document>**, opened from a document's row: its pages by sheet number or label
 *   (the targets), and the links on its pages grouped by target. Rows are selected as in the
 *   design library (a checkbox over the icon; a click on a row checks it) and the bar over the foot
 *   of the list skips or includes the selected rows. A callout naming several sheets offers them
 *   in its row (LK4) and is included once one is picked.
 *
 * Every New, Update and Remove row with a target starts included; Keep and locked rows have nothing
 * to do. A skipped target is left out of the review. Create writes each document's included rows
 * as one undo step of that document, all tagged with one new run id.
 */
import { Ban, Check, ChevronRight, File, FileText, Files, Link2 } from 'lucide-react'
import {
  memo,
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent } from '../../ui/components/dialog'
import { DialogNav, DialogNavPage, DialogNavPages } from '../../ui/components/dialog-nav'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { RowSelectionBar } from '../../ui/components/row-selection-bar'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { Section } from '../../ui/components/section'
import { Spinner } from '../../ui/components/spinner'
import { TooltipProvider } from '../../ui/components/tooltip'
import { type RowCheckModifiers, TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { cn } from '../../ui/lib/utils'
import type { HistoryMutation } from '../../shell/history/document-history'
import { newPdfId, type PdfDocument } from '../model/document'
import { EMPTY_ROW_SELECTION } from '../panel/panel-model'
import { useRowSelection } from '../panel/row-selection'
import { SectionRow, sectionChecked } from '../panel/section-row'
import { PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { CalloutReading } from '../drawing-index/callout-reading'
import type { SheetStore } from '../store/types'
import { linkActionRegion } from '../links/link-regions'
import type { PdfLinkStyle } from '../model/link'
import { markupDefaultLinkLook, markupDefaultStyle } from '../settings/markup-defaults'
import { appBatchLinkIndex, type BatchLinkIndex } from './index-source'
import { BatchLinkStyleRow } from './style-row'
import {
  type BatchLinkRow,
  type BatchLinkTarget,
  batchLinkChoose,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargetCheckedByDefault,
  batchLinkTargets,
} from './review'

/** The active set as a Batch Link scope (S5): its open members in set order. */
export interface BatchLinkSetScope {
  name: string
  scope: {
    documents: readonly PdfDocument[]
    /** The file name links to each member name. */
    fileNames: ReadonlyMap<string, string>
    /** Members not open (not found, or not opened yet), by name. */
    missing: readonly string[]
  }
  /** Opens the members found that are not open yet (in the background). */
  openMembers(): Promise<unknown>
}

export interface PdfBatchLinkDialogProps {
  open: boolean
  /** The active set, offered as a scope; null or absent without one. */
  set?: BatchLinkSetScope | null
  /** The open documents, in tab order; the active one starts checked. */
  documents: readonly PdfDocument[]
  activeId: string | null
  /** The drawing index's callouts and runs; default the app's (`appBatchLinkIndex`). */
  index?: BatchLinkIndex
  /**
   * The sheet store of an open document: its callouts read from each page's own file (a project
   * tab's sheet files); absent or null: the document's own index.
   */
  storeOf?(documentId: string): Pick<SheetStore, 'indexDocumentOf' | 'refOf' | 'indexKeyOf'> | null
  /** One command on the open document `documentId`: the refusal, or null. */
  run(documentId: string, mutate: HistoryMutation<PdfDocument>): string | null
  /** The markup author the links are written by (the first-markup dialog may ask). */
  author(): Promise<string>
  onClose(): void
}

/** Review rows added per frame. */
const REVIEW_SLICE = 60
/** The store is read again at most this often while runs write it. */
const READ_PAUSE_MS = 400

const EMPTY_READING: CalloutReading = {
  sheetNumbers: new Map(),
  callouts: new Map(),
  views: new Map(),
}

const STATE_LABELS: Record<BatchLinkRow['state'], string> = {
  new: 'New',
  update: 'Update',
  keep: 'Keep',
  remove: 'Remove',
}

const DESCRIPTION =
  'Link every callout the drawing index finds in the chosen PDFs to its sheet. Review the links before they are made.'

export function PdfBatchLinkDialog(props: PdfBatchLinkDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent position="tc" innerClassName="p-0" size="content">
        {props.open && (
          <TooltipProvider>
            <BatchLinkContents {...props} />
          </TooltipProvider>
        )}
      </DialogContent>
    </Dialog>
  )
}

type ChangeCounts = Record<'new' | 'update' | 'remove', number>

const countChanges = (rows: readonly BatchLinkRow[]): ChangeCounts => {
  const counts: ChangeCounts = { new: 0, update: 0, remove: 0 }
  for (const row of rows) if (row.state !== 'keep') counts[row.state]++
  return counts
}

/** "8 new, 2 updated, 1 removed"; empty when nothing changes. */
const changesText = (counts: ChangeCounts) =>
  [
    counts.new && `${counts.new} new`,
    counts.update && `${counts.update} updated`,
    counts.remove && `${counts.remove} removed`,
  ]
    .filter(Boolean)
    .join(', ')

/**
 * The pages of a document Batch Link can read in full: its callouts and its views current (a
 * callout's region is the view with its detail number, LK8; without the views a re-run keeps
 * every old page link).
 */
const indexedPages = (reading: CalloutReading | undefined) =>
  Math.min(reading?.callouts.size ?? 0, reading?.views.size ?? 0)

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * A document's indexing as its row says it (LK2), or null when its callouts and views are current.
 */
function indexingNote(
  document: PdfDocument,
  reading: CalloutReading | undefined,
  progress: ReturnType<BatchLinkIndex['progress']>,
  refusal: string | undefined,
): { text: string; running: boolean } | null {
  if (progress?.state === 'running')
    return {
      text: `Indexing, ${progress.done} of ${plural(progress.total || document.pages.length, 'page')}`,
      running: true,
    }
  const current = indexedPages(reading)
  if (current >= document.pages.length) return null
  if (refusal) return { text: refusal, running: false }
  if (progress?.state === 'failed' && progress.error)
    return { text: progress.error, running: false }
  if (!reading) return { text: 'Reading the drawing index…', running: true }
  return {
    text: `${current} of ${plural(document.pages.length, 'page')} indexed`,
    running: false,
  }
}

function BatchLinkContents({
  documents,
  set,
  activeId,
  index = appBatchLinkIndex(),
  storeOf,
  run,
  author,
  onClose,
}: PdfBatchLinkDialogProps) {
  /** Open PDFs (checked in the list) or the active set's members (`set`). */
  const [scopeKind, setScopeKind] = useState<'documents' | 'set'>('documents')
  const [opening, setOpening] = useState(false)
  const inSet = scopeKind === 'set' && !!set
  const listed = inSet && set ? set.scope.documents : documents
  /** The open PDFs checked (the active one at first). */
  const [checkedOpen, setCheckedOpen] = useState<ReadonlySet<string>>(
    () => new Set(activeId ? [activeId] : documents.slice(0, 1).map((d) => d.documentId)),
  )
  /** A set's members the user unchecked: every member starts checked. */
  const [uncheckedMembers, setUncheckedMembers] = useState<ReadonlySet<string>>(new Set())
  const inScope = useCallback(
    (documentId: string) =>
      inSet ? !uncheckedMembers.has(documentId) : checkedOpen.has(documentId),
    [inSet, uncheckedMembers, checkedOpen],
  )
  const scoped = useMemo(
    () => listed.filter((document) => inScope(document.documentId)),
    [listed, inScope],
  )
  const setFileNames = inSet ? set?.scope.fileNames : undefined
  /** Style of new links (LK11): from the link style remembered in this browser. */
  const [look, setLook] = useState<PdfLinkStyle>(() => ({
    ...markupDefaultLinkLook(),
    style: markupDefaultStyle('link'),
  }))
  const [restyle, setRestyle] = useState(false)

  // The index's callouts of the scoped PDFs, read again as their runs write the store (LK2).
  const [readings, setReadings] = useState<ReadonlyMap<string, CalloutReading>>(new Map())
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(new Map())
  /** Re-renders the rows' progress as runs move. */
  const [, setTick] = useState(0)
  /** Documents whose run this dialog asked for (once each). */
  const requested = useRef(new Set<string>())
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let reading = false
    let again = false
    const read = async () => {
      if (reading) {
        again = true
        return
      }
      reading = true
      try {
        const next = new Map<string, CalloutReading>()
        for (const document of scoped) {
          const reading = await index
            .read(document, storeOf?.(document.documentId))
            .catch(() => EMPTY_READING)
          // While its run goes, a detail callout to a page without views waits for them (LK8).
          const coming = index.progress(document.documentId)?.state === 'running'
          next.set(document.documentId, coming ? { ...reading, viewsComing: true } : reading)
        }
        if (!alive) return
        startTransition(() => setReadings(next))
        // A PDF whose callouts or views are not all current: its run, once per dialog.
        for (const document of scoped) {
          const id = document.documentId
          if (indexedPages(next.get(id)) >= document.pages.length) continue
          if (requested.current.has(id) || !index.available()) continue
          requested.current.add(id)
          // A project tab's pages not current run in their own sheet files.
          const store = storeOf?.(id)
          const read = next.get(id)
          const view = store && {
            document,
            store,
            pageIds: document.pages
              .filter((page) => !read?.callouts.has(page.id) || !read.views.has(page.id))
              .map((page) => page.id),
          }
          void index
            .index(id, view)
            .then(
              (refusal) =>
                refusal && alive && setRefusals((current) => new Map(current).set(id, refusal)),
            )
        }
      } finally {
        reading = false
        if (again && alive) {
          again = false
          schedule()
        }
      }
    }
    const schedule = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        void read()
      }, READ_PAUSE_MS)
    }
    void read()
    const unsubscribe = index.subscribe(() => {
      setTick((n) => n + 1)
      schedule()
    })
    return () => {
      alive = false
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [index, scoped])

  const sheetNumbers = useMemo(
    () => new Map([...readings].map(([id, reading]) => [id, reading.sheetNumbers])),
    [readings],
  )
  const targets = useMemo(
    () => batchLinkTargets(scoped, setFileNames, sheetNumbers),
    [scoped, setFileNames, sheetNumbers],
  )
  const multiple = scoped.length > 1
  /** Targets the user included or skipped; the others follow `batchLinkTargetCheckedByDefault`. */
  const [targetToggles, setTargetToggles] = useState<ReadonlyMap<string, boolean>>(new Map())
  const isTargetChecked = useCallback(
    (target: BatchLinkTarget) =>
      targetToggles.get(target.key) ?? batchLinkTargetCheckedByDefault(target),
    [targetToggles],
  )
  const chosenTargets = useMemo(() => targets.filter(isTargetChecked), [targets, isTargetChecked])
  /** The target picked for an ambiguous callout, by row id (LK4). */
  const [choices, setChoices] = useState<ReadonlyMap<string, string>>(new Map())
  const rows = useMemo(() => {
    const review = batchLinkReview(scoped, chosenTargets, readings)
    return review.map((row) => {
      const key = choices.get(row.id)
      return key ? batchLinkChoose(row, key) : row
    })
  }, [scoped, chosenTargets, readings, choices])
  /** Review rows the user skipped; every other row with something to do is included. */
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  /** The document whose page is shown; null: the list. */
  const [openId, setOpenId] = useState<string | null>(null)

  const checkDocument = (documentId: string, on: boolean) => {
    const toggle = (current: ReadonlySet<string>, add: boolean) => {
      const next = new Set(current)
      if (add) next.add(documentId)
      else next.delete(documentId)
      return next
    }
    if (inSet) setUncheckedMembers((current) => toggle(current, !on))
    else setCheckedOpen((current) => toggle(current, on))
    setError(null)
  }
  const skipTargets = useCallback((keys: readonly string[], skip: boolean) => {
    setTargetToggles((current) => {
      const next = new Map(current)
      for (const key of keys) next.set(key, !skip)
      return next
    })
  }, [])
  const skipRows = useCallback(
    (ids: readonly string[], skip: boolean) =>
      setSkipped((current) => {
        const next = new Set(current)
        for (const id of ids) {
          if (skip) next.add(id)
          else next.delete(id)
        }
        return next
      }),
    [],
  )
  const chooseTarget = useCallback(
    (rowId: string, targetKey: string) =>
      setChoices((current) => new Map(current).set(rowId, targetKey)),
    [],
  )
  const chooseSet = () => {
    if (!set) return
    setScopeKind('set')
    setError(null)
    setOpening(true)
    void set.openMembers().finally(() => setOpening(false))
  }

  const isIncluded = useCallback(
    (row: BatchLinkRow) => batchLinkRowCheckable(row) && !skipped.has(row.id),
    [skipped],
  )
  const included = useMemo(() => rows.filter(isIncluded), [rows, isIncluded])
  /** Each document's included changes, for its row in the list. */
  const changesByDocument = useMemo(() => {
    const byDocument = new Map<string, BatchLinkRow[]>()
    for (const row of included) {
      const own = byDocument.get(row.documentId)
      if (own) own.push(row)
      else byDocument.set(row.documentId, [row])
    }
    return byDocument
  }, [included])

  const create = async () => {
    const runId = newPdfId()
    const writer = await author()
    const failures: string[] = []
    for (const document of scoped) {
      const own = changesByDocument.get(document.documentId)
      if (!own?.length) continue
      const refusal = run(
        document.documentId,
        batchLinkMutation(own, runId, { author: writer }, { look, restyle }),
      )
      if (refusal) failures.push(`${document.name}: ${refusal}`)
    }
    if (failures.length) setError(failures.join(' '))
    else onClose()
  }

  const noteOf = (document: PdfDocument) =>
    indexingNote(
      document,
      readings.get(document.documentId),
      index.progress(document.documentId),
      refusals.get(document.documentId),
    )
  const indexing = scoped.map((document) => [document, noteOf(document)] as const)
  const running = indexing.filter(([, note]) => note?.running)
  const runningPages = running.reduce(
    (sum, [document]) => {
      const progress = index.progress(document.documentId)
      return progress?.state === 'running'
        ? { done: sum.done + progress.done, total: sum.total + progress.total }
        : sum
    },
    { done: 0, total: 0 },
  )
  /** Members of the set not open while the open PDFs are the scope (Q4). */
  const closedMembers = !inSet && set ? set.scope.missing.length : 0

  const openDocument = openId ? listed.find((document) => document.documentId === openId) : null
  const toList = () => setOpenId(null)
  const changes = changesText(countChanges(included))
  return (
    <>
      <DialogNav
        title="Batch Link"
        description={DESCRIPTION}
        crumbs={
          openDocument
            ? [{ label: 'Batch Link', onClick: toList }, { label: openDocument.name }]
            : [{ label: 'Batch Link' }]
        }
        onBack={openDocument ? toList : undefined}
        actions={
          running.length > 0 ? (
            <div
              className="flex items-center gap-2"
              role="status"
              data-testid="pdf-batch-link-indexing"
            >
              <Spinner />
              <span className="text-xs text-muted-foreground">
                {runningPages.total
                  ? `Indexing, ${runningPages.done} of ${plural(runningPages.total, 'page')}`
                  : 'Reading the drawing index…'}
              </span>
            </div>
          ) : undefined
        }
      />
      <DialogNavPages value={openDocument ? 'document' : 'list'} footerGutter={false}>
        <DialogNavPage value="list" size="lg">
          <PdfDialogBody className="gap-0 p-0">
            <Section
              title="Documents"
              collapsible={false}
              secondary={`${scoped.length} of ${listed.length}`}
              className="[&>[data-slot=section]]:border-b-0"
              actions={
                set && (
                  <RadioTab
                    size="sm"
                    aria-label="Scope"
                    value={scopeKind}
                    onValueChange={(value) => {
                      if (value === 'set') chooseSet()
                      else setScopeKind('documents')
                    }}
                  >
                    <RadioTabItem value="documents" data-testid="pdf-batch-link-scope-documents">
                      Open PDFs
                    </RadioTabItem>
                    <RadioTabItem value="set" data-testid="pdf-batch-link-scope-set">
                      {`Project: ${set.name}`}
                    </RadioTabItem>
                  </RadioTab>
                )
              }
            >
              {inSet && opening ? (
                <p className="muted text-sm">Opening the PDFs of the project…</p>
              ) : listed.length === 0 ? (
                <p className="muted text-sm">No PDF to link.</p>
              ) : (
                <TreeRowList
                  items={[...listed]}
                  getKey={(document) => document.documentId}
                  renderRow={(document) => (
                    <DocumentRow
                      document={document}
                      active={document.documentId === activeId}
                      checked={inScope(document.documentId)}
                      summary={documentSummary(document)}
                      onCheck={(on) => checkDocument(document.documentId, on)}
                      onOpen={() => setOpenId(document.documentId)}
                    />
                  )}
                />
              )}
              {inSet && !opening && set.scope.missing.length > 0 && (
                <p className="muted mt-2 text-xs" data-testid="pdf-batch-link-missing">
                  Not found, left out: {set.scope.missing.join(', ')}
                </p>
              )}
              {closedMembers > 0 && set && (
                <div className="mt-2 flex items-center gap-2" data-testid="pdf-batch-link-closed">
                  <p className="muted text-xs">
                    {`${plural(closedMembers, 'PDF')} of the project ${set.name} ${closedMembers === 1 ? 'is' : 'are'} not open, so callouts to ${closedMembers === 1 ? 'it' : 'them'} get no links.`}
                  </p>
                  <Button variant="outline" size="sm" onClick={chooseSet}>
                    Open the project's other PDFs
                  </Button>
                </div>
              )}
            </Section>
            <Section
              title="Style"
              collapsible={false}
              className="[&>[data-slot=section]]:border-b-0"
            >
              <BatchLinkStyleRow
                look={look}
                onLook={setLook}
                restyle={restyle}
                onRestyle={setRestyle}
              />
            </Section>
          </PdfDialogBody>
        </DialogNavPage>
        <DialogNavPage value="document" size="lg">
          {openDocument && (
            <DocumentPage
              key={openDocument.documentId}
              document={openDocument}
              targets={batchLinkTargets([openDocument], setFileNames, sheetNumbers)}
              isTargetChecked={isTargetChecked}
              onSkipTargets={skipTargets}
              rows={rows.filter((row) => row.documentId === openDocument.documentId)}
              note={inScope(openDocument.documentId) ? noteOf(openDocument) : null}
              inScope={inScope(openDocument.documentId)}
              showTargetDocument={multiple}
              isIncluded={isIncluded}
              onSkipRows={skipRows}
              onChoose={chooseTarget}
            />
          )}
        </DialogNavPage>
      </DialogNavPages>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel={changes ? `Create (${changes})` : 'Create'}
        submitDisabled={!included.length}
        onSubmit={() => void create()}
      />
    </>
  )

  /** A document row's note: its indexing (LK2), then what the run does in it. */
  function documentSummary(document: PdfDocument): string {
    if (!inScope(document.documentId)) {
      const own = batchLinkTargets([document], undefined, sheetNumbers)
      return own.length ? plural(own.length, 'sheet') : 'No sheet numbers or page labels'
    }
    const note = noteOf(document)
    const text = changesText(countChanges(changesByDocument.get(document.documentId) ?? []))
    if (note) return text ? `${note.text} · ${text}` : note.text
    return text || 'Nothing to change'
  }
}

const DocumentRow = memo(function DocumentRow({
  document,
  active,
  checked,
  summary,
  onCheck,
  onOpen,
}: {
  document: PdfDocument
  active: boolean
  checked: boolean
  summary: string
  onCheck: (on: boolean) => void
  onOpen: () => void
}) {
  return (
    <div data-testid="pdf-batch-link-document">
      <TreeRow
        compact
        connector={false}
        icon={<FileText aria-hidden="true" />}
        label={document.name}
        secondary={active ? `This document · ${summary}` : summary}
        ariaLabel={`Open ${document.name}`}
        // The check is the scope, so every row shows it.
        selectable
        selecting
        selected={checked}
        active={false}
        selectionLabel={`Link ${document.name}`}
        onSelectChange={onCheck}
        onRowClick={onOpen}
        trailing={<ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />}
      />
    </div>
  )
})

type ReviewItem =
  | { kind: 'group'; id: string; target: BatchLinkTarget | null; hits: BatchLinkRow[] }
  | { kind: 'hit'; id: string; row: BatchLinkRow }

const targetId = (target: BatchLinkTarget) => `target:${target.key}`
const hitId = (row: BatchLinkRow) => `hit:${row.id}`

/**
 * One document: its pages by label (the targets), and after a scan the links on its pages grouped
 * by target. Selected rows are skipped or included from the bar over the foot of the list.
 */
function DocumentPage({
  document,
  targets,
  isTargetChecked,
  onSkipTargets,
  rows,
  note,
  inScope,
  showTargetDocument,
  isIncluded,
  onSkipRows,
  onChoose,
}: {
  document: PdfDocument
  targets: readonly BatchLinkTarget[]
  isTargetChecked: (target: BatchLinkTarget) => boolean
  onSkipTargets: (keys: readonly string[], skip: boolean) => void
  /** This document's review rows (its pages indexed so far). */
  rows: readonly BatchLinkRow[]
  /** Its indexing (LK2), or null when its callouts are current. */
  note: { text: string; running: boolean } | null
  inScope: boolean
  showTargetDocument: boolean
  isIncluded: (row: BatchLinkRow) => boolean
  onSkipRows: (ids: readonly string[], skip: boolean) => void
  onChoose: (rowId: string, targetKey: string) => void
}) {
  const items = useMemo(() => {
    const groups = new Map<string, Extract<ReviewItem, { kind: 'group' }>>()
    for (const row of rows) {
      const key = row.target?.key ?? (row.choices ? 'choose' : 'gone')
      const group = groups.get(key)
      if (group) group.hits.push(row)
      else groups.set(key, { kind: 'group', id: `group:${key}`, target: row.target, hits: [row] })
    }
    return [...groups.values()].flatMap((group): ReviewItem[] => [
      group,
      ...group.hits.map((row): ReviewItem => ({ kind: 'hit', id: hitId(row), row })),
    ])
  }, [rows])
  /**
   * Rows rendered so far: a long review is added a slice per frame (each a transition), so no one
   * commit mounts hundreds of rows. A new review starts again from the first slice.
   */
  const [shown, setShown] = useState({ items, count: REVIEW_SLICE })
  const shownCount = shown.items === items ? shown.count : REVIEW_SLICE
  const tile = useTileWindow()
  useEffect(() => {
    if (shownCount >= items.length) return
    const win = tile.window
    const frame = win.requestAnimationFrame(() =>
      startTransition(() => setShown({ items, count: shownCount + REVIEW_SLICE })),
    )
    return () => win.cancelAnimationFrame(frame)
  }, [items, shownCount, tile])
  const shownItems = useMemo(() => items.slice(0, shownCount), [items, shownCount])
  /** Each page's name, looked up once per document. */
  const pageNames = useMemo(
    () =>
      new Map(document.pages.map((page, index) => [page.id, `${page.label} (page ${index + 1})`])),
    [document],
  )
  const pageName = (row: BatchLinkRow) => pageNames.get(row.pageId) ?? 'Page'

  const checkableHits = rows.filter(batchLinkRowCheckable)
  // In the rows' order on screen (a Shift-click range): the targets, then the links under each target.
  const selection = useRowSelection([
    ...targets.map(targetId),
    ...items.flatMap((item) =>
      item.kind === 'hit' && batchLinkRowCheckable(item.row) ? [item.id] : [],
    ),
  ])
  const selecting = selection.selection.ids.length > 0
  const selectedTargets = targets.filter((target) => selection.ids.has(targetId(target)))
  const selectedHits = checkableHits.filter((row) => selection.ids.has(hitId(row)))
  const checkIds = (ids: readonly string[], on: boolean) =>
    selection.set({
      ids: [...selection.selection.ids.filter((id) => !ids.includes(id)), ...(on ? ids : [])],
      anchor: null,
    })
  const apply = (skip: boolean) => {
    if (selectedHits.length)
      onSkipRows(
        selectedHits.map((row) => row.id),
        skip,
      )
    if (selectedTargets.length)
      onSkipTargets(
        selectedTargets.map((target) => target.key),
        skip,
      )
    selection.set(EMPTY_ROW_SELECTION)
  }
  const chosen = targets.filter(isTargetChecked).length
  const targetIds = targets.map(targetId)
  /** The pages are open until there is a review to read. */
  const [pagesOpen, setPagesOpen] = useState(rows.length === 0)
  const changes = changesText(countChanges(rows.filter(isIncluded)))

  return (
    <div className="relative flex min-h-0 shrink flex-col">
      {/* The foot is kept free for the selection bar, so the last row scrolls clear of it. */}
      <PdfDialogBody className={cn('gap-0 p-0', selecting && 'pb-16')}>
        {!inScope && (
          <p className="muted px-3 pt-3 text-sm">
            This PDF is not checked, so it gets no links. Its pages can still be linked to.
          </p>
        )}
        {inScope && note && (
          <p
            className="muted flex items-center gap-2 px-3 pt-3 text-sm"
            data-testid="pdf-batch-link-document-indexing"
          >
            {note.running && <Spinner />}
            {note.running ? `${note.text}. Links appear as its pages are indexed.` : note.text}
          </p>
        )}
        <div className={cn('p-3', 'border-b')}>
          <SectionRow
            label="Pages by sheet"
            icon={<Files aria-hidden="true" />}
            description="The pages a link can open, by the sheet number the drawing index read, else by page label. A page skipped here gets no links; labels of digits only start skipped."
            secondary={`${chosen} of ${targets.length}`}
            open={pagesOpen}
            onToggle={() => setPagesOpen((open) => !open)}
            // The heading's checkbox selects every page.
            selection={
              targetIds.length
                ? {
                    selected: sectionChecked(targetIds, selection.ids),
                    selecting,
                    label: 'Select every page',
                    onChange: (on) => checkIds(targetIds, on),
                  }
                : undefined
            }
          >
            {targets.length === 0 ? (
              <p className="muted text-sm">
                No sheet number was read and no page has a label. Set them with Document › Page
                labels from region.
              </p>
            ) : (
              <TreeRowList
                items={[...targets]}
                getKey={targetId}
                renderRow={(target) => {
                  const skippedTarget = !isTargetChecked(target)
                  return (
                    <div data-testid="pdf-batch-link-target">
                      <TreeRow
                        compact
                        connector={false}
                        depth={1}
                        icon={<File aria-hidden="true" />}
                        label={target.label}
                        secondary={
                          target.sheetNumber && target.pageLabel !== target.sheetNumber
                            ? `Page ${target.pageIndex + 1}${target.pageLabel ? ` · ${target.pageLabel}` : ''}`
                            : `Page ${target.pageIndex + 1}`
                        }
                        ariaLabel={`Page ${target.label}`}
                        rowClassName={cn(skippedTarget && 'opacity-55')}
                        selectable
                        selecting={selecting}
                        selected={selection.ids.has(targetId(target))}
                        active={false}
                        onSelectChange={(on, modifiers) =>
                          selection.check(targetId(target), on, modifiers)
                        }
                        toggleSelectionOnRowClick
                        trailing={skippedTarget && <StateTag>Skip</StateTag>}
                      />
                    </div>
                  )
                }}
              />
            )}
          </SectionRow>
        </div>
        {(rows.length > 0 || !note) && (
          <Section
            title="Links"
            collapsible={false}
            secondary={changes || 'Nothing to change'}
            className="[&>[data-slot=section]]:border-b-0"
          >
            <div role="region" aria-label="Batch Link review">
              {items.length === 0 ? (
                <p className="muted text-sm">
                  The drawing index found no callout to another sheet on this PDF's pages.
                </p>
              ) : (
                <TreeRowList
                  items={shownItems}
                  getKey={(item) => item.id}
                  renderRow={(item) => {
                    if (item.kind === 'hit')
                      return (
                        <HitRow
                          row={item.row}
                          pageName={pageName(item.row)}
                          included={isIncluded(item.row)}
                          selecting={selecting}
                          selected={selection.ids.has(item.id)}
                          onSelect={selection.check}
                          onChoose={onChoose}
                        />
                      )
                    const hitIds = item.hits.filter(batchLinkRowCheckable).map(hitId)
                    const title =
                      item.target?.label ??
                      (item.hits.some((hit) => hit.choices)
                        ? 'Choose a sheet'
                        : 'Target no longer found')
                    return (
                      <TreeRow
                        compact
                        connector={false}
                        icon={<FileText aria-hidden="true" />}
                        label={title}
                        secondary={[
                          showTargetDocument && item.target?.documentName,
                          plural(item.hits.length, 'link'),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        ariaLabel={`Links to ${title}`}
                        // The target's checkbox selects every link to it.
                        selectable={hitIds.length > 0}
                        selecting={selecting}
                        selected={sectionChecked(hitIds, selection.ids)}
                        active={false}
                        selectionLabel={`Select every link to ${title}`}
                        onSelectChange={(on) => checkIds(hitIds, on)}
                        toggleSelectionOnRowClick={hitIds.length > 0}
                      />
                    )
                  }}
                />
              )}
            </div>
          </Section>
        )}
      </PdfDialogBody>
      {selecting && (
        <RowSelectionBar
          label="Selected rows"
          count={selection.selection.ids.length}
          onClear={() => selection.set(EMPTY_ROW_SELECTION)}
        >
          <Button
            variant="ghost"
            disabled={
              !selectedHits.some((row) => !isIncluded(row)) &&
              selectedTargets.every(isTargetChecked)
            }
            onClick={() => apply(false)}
          >
            <Check /> Include
          </Button>
          <Button
            variant="ghost"
            disabled={!selectedHits.some(isIncluded) && !selectedTargets.some(isTargetChecked)}
            onClick={() => apply(true)}
          >
            <Ban /> Skip
          </Button>
        </RowSelectionBar>
      )}
    </div>
  )
}

function StateTag({ children, warning }: { children: ReactNode; warning?: boolean }) {
  return (
    <span
      className={cn(
        'px-1 text-xs whitespace-nowrap',
        warning ? 'text-[var(--severity-warning-fg)]' : 'text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
}

/** One link of the review; memoized so selecting one row re-renders only that row. */
const HitRow = memo(function HitRow({
  row,
  pageName,
  included,
  selecting,
  selected,
  onSelect,
  onChoose,
}: {
  row: BatchLinkRow
  pageName: string
  included: boolean
  selecting: boolean
  selected: boolean
  onSelect: (id: string, on: boolean, modifiers: RowCheckModifiers) => void
  onChoose: (rowId: string, targetKey: string) => void
}) {
  const checkable = batchLinkRowCheckable(row)
  const skippedRow = checkable && !included
  // A link to a view (LK8) names it beside its page.
  const from = row.action ? linkActionRegion(row.action)?.from : undefined
  const at = from ? ` · view ${from.detail ?? from.title ?? ''}`.trimEnd() : ''
  return (
    <div data-testid="pdf-batch-link-row">
      <TreeRow
        compact
        connector={false}
        depth={1}
        icon={<Link2 aria-hidden="true" />}
        label={row.text}
        secondary={`${pageName}${at}`}
        ariaLabel={`${STATE_LABELS[row.state]} link ${row.text} on ${pageName}`}
        rowClassName={cn(skippedRow && 'opacity-55')}
        selectable={checkable}
        selecting={selecting}
        selected={selected}
        active={false}
        selectionLabel={`Select link ${row.text} on ${pageName}`}
        onSelectChange={(on, modifiers) => onSelect(hitId(row), on, modifiers)}
        toggleSelectionOnRowClick={checkable}
        trailing={
          <>
            {row.choices && (
              <Select value={row.target?.key ?? ''} onValueChange={(key) => onChoose(row.id, key)}>
                <SelectTrigger
                  size="sm"
                  aria-label={`Sheet ${row.text} on ${pageName} links to`}
                  data-testid="pdf-batch-link-choice"
                  className="w-40"
                >
                  <SelectValue placeholder="Choose a sheet" />
                </SelectTrigger>
                <SelectContent>
                  {row.choices.map((choice) => (
                    <SelectItem key={choice.key} value={choice.key}>
                      {choice.documentId === row.documentId
                        ? choice.label
                        : `${choice.label} (${choice.documentName})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <StateTag warning={row.state === 'remove' && !skippedRow}>
              {skippedRow ? 'Skip' : STATE_LABELS[row.state]}
              {row.locked ? ' (locked)' : ''}
            </StateTag>
          </>
        }
      />
    </div>
  )
})
