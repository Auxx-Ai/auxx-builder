/**
 * The board sidebar's Sources: the PDFs a board can clip from (`sources-model.ts`: the project's
 * PDF members inside a project, else the library's, Q1). A PDF row expands to its pages (thumbnails
 * through the set session's readers, shared with the PDF tabs; sheet number and title from the
 * drawing index) and each page to its views (the index's). Pages and views drag onto the board as
 * `BOARD_CLIP_PAYLOAD`, as the Pages section and the Drawing index's rows do (DB3); Add to board
 * places one at the centre of the view. A PDF's index is read when its row expands (or a search
 * needs it); a PDF with none lists pages only, with Index this PDF (the drawing index service's
 * run, `#742`'s background indexing, on the sheet and views passes). A PDF already on the board
 * shows its count of clips. Which rows are open is kept per browser (BW13).
 */
import { Loader2, Plus, ScanSearch } from 'lucide-react'
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { PdfReader } from '../../../integrations/pdf'
import type { LibraryEntry } from '../../../persistence/library-entry'
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'
import { DragCard } from '../../../ui/components/drag-ghost'
import { IconButton } from '../../../ui/components/icon-button'
import { TreeRow } from '../../../ui/components/tree-row'
import { type ExpandChange, withExpandChange } from '../../../ui/lib/expand/levels'
import { useExpandScope } from '../../../ui/lib/expand/scope'
import { useDragSource } from '../../../ui/drag/drag-session'
import { RowMenu, RowMenuItem } from '../../../ui/row-menu'
import { drawingIndexStore, subscribeDrawingIndex } from '../../drawing-index/cache'
import { DocumentIndexReader } from '../../drawing-index/index-view'
import { drawingIndexService } from '../../drawing-index/service-lending'
import { measurementDrawer } from '../../markups/render/measurements'
import type { PdfDocument } from '../../model/document'
import { Count, countText } from '../../panel/count'
import { PageThumbnail } from '../../panel/page-thumbnail'
import { SectionRow } from '../../panel/section-row'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import { BOARD_CLIP_PAYLOAD, type BoardDropSource, boardClipPayloadId } from '../board-drop'
import type { BoardSidebarContext } from './board-sidebar-store'
import { useRegisterSourceReads } from './register-source-reads'
import {
  boardSourcePdfs,
  matchSourcePdf,
  type SourceMember,
  type SourcePage,
  type SourcePdf,
  type SourceView,
  sourcePagesOf,
} from './sources-model'

/** What Sources reads beyond the board: the PDFs to list and a way to read each. */
export interface BoardSourcesReads {
  /** The project's PDF members when the board is in one (BW11), else null: the library's PDFs. */
  members: readonly SourceMember[] | null
  listLibrary(): Promise<LibraryEntry[]>
  /** Library ids opened last, newest first. */
  recent: readonly string[]
  /** A PDF as open here, else as saved (no tab opened). */
  readDocument(documentId: string): Promise<PdfDocument | null>
  /** A reader for a PDF's thumbnails (the set session's, shared with its tab); null: none. */
  readerOf(documentId: string): Promise<PdfReader | null>
}

/** A PDF's pages as read: null while read; `indexed` false: the drawing index has no sheets. */
interface SourceRead {
  pages: SourcePage[] | null
  document: PdfDocument | null
  indexed: boolean
  failed?: true
}

/** PDFs a search reads at most to look into their pages (the rest match by name only). */
const SEARCH_READ_LIMIT = 40
const OPEN_ROWS_KEY = 'auxx-board-sources-open'
const OPEN_ROWS_LIMIT = 50
const NO_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})
const THUMBNAIL_BOX = 'h-12 w-10'

const readOpenRows = (): string[] =>
  readJson(
    browserStorage(),
    OPEN_ROWS_KEY,
    (value) =>
      Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [],
    () => [],
  )

export function BoardSourcesSection({
  context,
  reads: given,
  query,
}: {
  context: BoardSidebarContext
  reads: BoardSourcesReads
  query: string
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('boardSources')
  const { store } = context
  // A project's register sheets in place of its PDF members.
  const reads = useRegisterSourceReads(given, context)
  const revision = useSyncExternalStore(store.subscribe, () => store.snapshot)
  const latest = useRef(reads)
  latest.current = reads

  // The library's PDFs, read when the section opens outside a project.
  const inProject = reads.members !== null
  const [library, setLibrary] = useState<readonly LibraryEntry[] | null>(null)
  useEffect(() => {
    if (inProject || !open) return
    let live = true
    void latest.current.listLibrary().then(
      (entries) => live && setLibrary(entries),
      () => live && setLibrary([]),
    )
    return () => {
      live = false
    }
  }, [inProject, open])
  const pdfs = useMemo(
    () =>
      boardSourcePdfs({
        members: reads.members,
        library: library ?? [],
        recent: reads.recent,
        items: store.document.items,
      }),
    [reads.members, library, reads.recent, store, revision],
  )

  // Rows opened, kept per browser.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(readOpenRows()))
  const toggle = (documentId: string) =>
    setOpened((current) => {
      const next = new Set(current)
      if (next.has(documentId)) next.delete(documentId)
      else next.add(documentId)
      writeJson(browserStorage(), OPEN_ROWS_KEY, [...next].slice(-OPEN_ROWS_LIMIT))
      return next
    })
  // The expand and collapse keys write the same set, and keep it the same way.
  const applyOpened = (change: ExpandChange) =>
    setOpened((current) => {
      const next = withExpandChange(current, 'open', change)
      if (next !== current)
        writeJson(browserStorage(), OPEN_ROWS_KEY, [...next].slice(-OPEN_ROWS_LIMIT))
      return next
    })

  // Pages and the index of each PDF wanted: the open rows, and while searching the first PDFs.
  const [readsById, setReads] = useState<ReadonlyMap<string, SourceRead>>(() => new Map())
  const [indexVersion, setIndexVersion] = useState(0)
  useEffect(() => subscribeDrawingIndex(() => setIndexVersion((v) => v + 1)), [])
  const searching = query.trim().length > 0
  const wanted = useMemo(
    () =>
      pdfs
        .filter(
          (pdf, index) => opened.has(pdf.documentId) || (searching && index < SEARCH_READ_LIMIT),
        )
        .map((pdf) => pdf.documentId),
    [pdfs, opened, searching],
  )
  const started = useRef(new Map<string, number>())
  useEffect(() => {
    for (const documentId of wanted) {
      if (started.current.get(documentId) === indexVersion) continue
      started.current.set(documentId, indexVersion)
      const sheetId = pdfs.find((pdf) => pdf.documentId === documentId)?.sheetId
      void readSource(latest.current, documentId, sheetId).then((read) =>
        setReads((current) => new Map(current).set(documentId, read)),
      )
    }
  }, [wanted, indexVersion, pdfs])

  // Index this PDF: the drawing index's sheet and views passes, then read again.
  const [indexing, setIndexing] = useState<ReadonlySet<string>>(() => new Set())
  const indexPdf = (documentId: string) => {
    const service = drawingIndexService()
    if (!service) return
    setIndexing((current) => new Set(current).add(documentId))
    void (async () => {
      const status = await service.request(documentId, { passes: ['sheet', 'views'] })
      if (!('refusal' in status)) await service.idle(documentId)
      setIndexing((current) => {
        const next = new Set(current)
        next.delete(documentId)
        return next
      })
      started.current.delete(documentId)
      setIndexVersion((v) => v + 1)
    })()
  }

  const shown = pdfs.flatMap((pdf) => {
    const read = readsById.get(pdf.documentId)
    const match = matchSourcePdf(pdf, read?.pages ?? null, query)
    return match.shown ? [{ pdf, read, match }] : []
  })
  // The expand and collapse keys: the PDFs shown, open by a match or by the user.
  const expandScope = useExpandScope({
    nodes: () =>
      shown.map(({ pdf, match }) => ({
        id: pdf.documentId,
        parentId: null,
        hasChildren: true,
        open: match.open || opened.has(pdf.documentId),
      })),
    apply: applyOpened,
  })

  return (
    <SectionRow
      sectionId="boardSources"
      label="Sources"
      icon={<SidebarIcon id="est-sources" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={
        pdfs.length ? (
          <Count value={pdfs.length} title={countText(pdfs.length, 'PDF', 'PDFs')} />
        ) : null
      }
      description={
        inProject
          ? 'The project’s PDFs; drag a page or a view onto the board.'
          : 'The library’s PDFs; drag a page or a view onto the board.'
      }
    >
      <div data-board-sources={inProject ? 'project' : 'library'} className="pb-1" {...expandScope}>
        {!inProject && library === null ? (
          <p className="panel-empty">Reading the library…</p>
        ) : !pdfs.length ? (
          <p className="panel-empty">
            {inProject ? 'The project has no PDFs' : 'The library has no PDFs'}
          </p>
        ) : !shown.length ? (
          <p className="panel-empty">No PDF matches the search</p>
        ) : null}
        {shown.map(({ pdf, read, match }) => (
          <SourcePdfRow
            key={pdf.documentId}
            pdf={pdf}
            read={read}
            pages={match.pages}
            open={match.open || opened.has(pdf.documentId)}
            onToggle={() => toggle(pdf.documentId)}
            indexing={indexing.has(pdf.documentId)}
            onIndex={() => indexPdf(pdf.documentId)}
            context={context}
            reads={reads}
          />
        ))}
      </div>
    </SectionRow>
  )
}

/** A PDF's pages with its index's sheets and views (none when it has no index). */
async function readSource(
  reads: BoardSourcesReads,
  documentId: string,
  sheetId?: string,
): Promise<SourceRead> {
  const document = await reads.readDocument(documentId).catch(() => null)
  if (!document) return { pages: [], document: null, indexed: false, failed: true }
  const store = drawingIndexStore()
  const index = store ? await new DocumentIndexReader(store).read(document).catch(() => null) : null
  const sheets = index?.sheets ?? null
  return { pages: sourcePagesOf(document, sheets, sheetId), document, indexed: sheets !== null }
}

function SourcePdfRow({
  pdf,
  read,
  pages,
  open,
  onToggle,
  indexing,
  onIndex,
  context,
  reads,
}: {
  pdf: SourcePdf
  read: SourceRead | undefined
  pages: SourcePage[] | null
  open: boolean
  onToggle(): void
  indexing: boolean
  onIndex(): void
  context: BoardSidebarContext
  reads: BoardSourcesReads
}) {
  const canIndex = !!read && !read.failed && !read.indexed && !!drawingIndexService()
  return (
    <div data-board-source-pdf={pdf.documentId} data-board-source-name={pdf.name}>
      <TreeRow
        compact
        depth={0}
        icon={<SidebarIcon id="doc-pdf" />}
        label={pdf.name}
        expandable
        expandId={pdf.documentId}
        isOpen={open}
        onToggleOpen={onToggle}
        onRowClick={onToggle}
        secondary={
          pdf.clips ? (
            <span
              className="rounded-sm border px-1 text-[10px] text-muted-foreground leading-4"
              title={`${countText(pdf.clips, 'clip', 'clips')} of it on the board`}
              data-board-source-clips={pdf.clips}
            >
              {pdf.clips} on board
            </span>
          ) : null
        }
        trailing={
          canIndex ? (
            <RowMenu label={`Source actions ${pdf.name}`}>
              <RowMenuItem onSelect={onIndex}>
                <ScanSearch />
                Index this PDF
              </RowMenuItem>
            </RowMenu>
          ) : undefined
        }
      />
      {open &&
        (!read || pages === null ? (
          <p className="panel-empty flex items-center gap-2">
            <Loader2 className="size-3 animate-spin" aria-hidden /> Reading its pages…
          </p>
        ) : read.failed ? (
          <p className="panel-empty">This PDF could not be read</p>
        ) : (
          <SourcePages pdf={pdf} read={read} pages={pages} context={context} reads={reads}>
            {!read.indexed && (
              <div className="flex items-center gap-2 px-3 py-1 text-muted-foreground text-xs">
                <span className="min-w-0 flex-1">No drawing index: pages only.</span>
                {canIndex || indexing ? (
                  <button
                    type="button"
                    className="shrink-0 text-primary hover:underline disabled:opacity-60"
                    disabled={indexing}
                    data-board-source-index=""
                    onClick={onIndex}
                  >
                    {indexing ? 'Indexing…' : 'Index this PDF'}
                  </button>
                ) : null}
              </div>
            )}
          </SourcePages>
        ))}
    </div>
  )
}

function SourcePages({
  pdf,
  read,
  pages,
  context,
  reads,
  children,
}: {
  pdf: SourcePdf
  read: SourceRead
  pages: SourcePage[]
  context: BoardSidebarContext
  reads: BoardSourcesReads
  children?: ReactNode
}) {
  // The thumbnails' reader, opened once the pages show.
  const [reader, setReader] = useState<PdfReader | null>(null)
  const readerOf = useRef(reads.readerOf)
  readerOf.current = reads.readerOf
  useEffect(() => {
    let live = true
    void readerOf.current(pdf.documentId).then(
      (opened) => live && setReader(opened),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [pdf.documentId])
  const document = read.document
  const drawMarkup = useMemo(() => (document ? measurementDrawer(document) : null), [document])
  if (!pages.length) return <p className="panel-empty">No pages</p>
  return (
    <div data-board-source-pages="">
      {children}
      {pages.map((page) => {
        const pdfPage = document?.pages.find((candidate) => candidate.id === page.pageId)
        return (
          <div key={page.pageId}>
            <SourceDragRow
              source={page.source}
              name={page.source.name ?? `${pdf.name} ${page.label}`}
              depth={1}
              context={context}
              rowAttribute={{ 'data-board-source-page': page.pageId }}
              label={
                <span className="flex min-w-0 items-center gap-2">
                  {pdfPage && drawMarkup && (
                    <PageThumbnail
                      reader={reader}
                      page={pdfPage}
                      layerVisibility={NO_LAYERS}
                      markups={undefined}
                      drawMarkup={drawMarkup}
                      current={false}
                      className={THUMBNAIL_BOX}
                    />
                  )}
                  <span className="min-w-0 truncate">
                    {page.sheetNumber ?? page.label}
                    {page.title && <span className="ml-1 text-muted-foreground">{page.title}</span>}
                  </span>
                </span>
              }
            />
            {page.views.map((view) => (
              <SourceViewRow key={view.key} view={view} context={context} />
            ))}
          </div>
        )
      })}
    </div>
  )
}

function SourceViewRow({ view, context }: { view: SourceView; context: BoardSidebarContext }) {
  const label = [view.number, view.title].filter(Boolean).join(' ') || 'View'
  return (
    <SourceDragRow
      source={view.source}
      name={view.source.name ?? label}
      depth={2}
      context={context}
      rowAttribute={{ 'data-board-source-view': view.key }}
      label={<span className="min-w-0 truncate">{label}</span>}
    />
  )
}

/** A page or a view: dragged onto the board, or placed by Add to board. */
function SourceDragRow({
  source,
  name,
  depth,
  label,
  context,
  rowAttribute,
}: {
  source: BoardDropSource
  /** The drag card's words. */
  name: string
  depth: number
  label: ReactNode
  context: BoardSidebarContext
  rowAttribute: Record<`data-${string}`, string>
}) {
  const { startDrag } = useDragSource()
  const start = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as Element).closest('button[data-board-source-add], [role=menu]')) return
    startDrag(event, {
      type: BOARD_CLIP_PAYLOAD,
      ids: [boardClipPayloadId(source)],
      cards: [<DragCard key={name} icon={<SidebarIcon id="doc-pdf" />} name={name} />],
    })
  }
  return (
    <div onPointerDown={start} className="cursor-grab active:cursor-grabbing">
      <TreeRow
        compact
        depth={depth}
        label={label}
        description="Drag onto the board, or Add to board"
        rowProps={rowAttribute}
        trailing={
          <IconButton
            label="Add to board"
            tooltip="Add to board: place it at the center of the view"
            size="icon-xs"
            data-board-source-add=""
            onClick={() => context.addToBoard([source])}
          >
            <Plus />
          </IconButton>
        }
      />
    </div>
  )
}
