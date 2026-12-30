/**
 * Reading references, the run (first built as Collect references' loop): what the References panel
 * and the agent's `collect_references` read through. It loads what `readReferenceLevel` asks for
 * (each PDF a callout or an element's occurrence names, with its stored callouts, views, sheet
 * numbers and title blocks), indexes PDFs whose pages are not current (once each, then waits for
 * the index), and reads again until nothing more can be had. Nothing is written.
 *
 * A `ReferenceReader` keeps the PDFs it loaded, so the levels of one tab share them; it forgets
 * them when the drawing index changes (`forget`). Each round's level goes to `onLevel`, so the panel
 * shows what the index already has first and fills its rows as PDFs are read and indexed.
 */
import type { BoardDocument } from '../../board/document'
import { pageRegionWithoutTitleBlock } from '../../board/geometry'
import type { BoardBox, BoardClip } from '../../board/model'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { BatchLinkIndex } from '../batch-link/index-source'
import { foldMark } from '../drawing/schedule'
import type { CalloutReading } from '../drawing-index/callout-reading'
import { DocumentIndexReader } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { type BoardElementsDeps, readBoardElements } from './board-elements'
import type { ClipRegisterRead } from './clip-versions'
import { followedDocumentId } from './follow-subject'
import type {
  CollectDocument,
  CollectElement,
  CollectReading,
  ReferenceLevel,
} from './references-read'

/** What a run reads through: the app's (`appBatchLinkIndex`, the drawing index) or a test's. */
export interface ReferenceRunDeps {
  /** A library PDF (live when open), or null. */
  readDocument(documentId: string): Promise<PdfDocument | null>
  /** The drawing index's callouts, and indexing a PDF (null when it started, else the refusal). */
  index: Pick<BatchLinkIndex, 'available' | 'read' | 'index'>
  /**
   * Waits until the drawing index has finished with `documentId` (named `name`); `onProgress` tells
   * how far it is.
   */
  idle(
    documentId: string,
    name: string,
    onProgress?: (progress: ReferenceProgress) => void,
  ): Promise<void>
  /** The title block box of each indexed page of `document`, page mm, by page id. */
  titleBlocks(document: PdfDocument): Promise<ReadonlyMap<string, BoardBox>>
}

/** What a run is doing ("Indexing A-Arch… 2/3"). */
export interface ReferenceProgress {
  message: string
  done?: number
  total?: number
}

export interface ReferenceRunOutcome {
  level: ReferenceLevel
  /** Nothing was left to read, or what is left cannot be had (not indexed and not indexable). */
  complete: boolean
  /** The drawing index's refusals, by PDF name. */
  refusals: string[]
  /** PDFs indexed during the run. */
  indexed: string[]
}

export interface ReferenceRunOptions {
  /** Index the PDFs whose pages are not current (default true). */
  index?: boolean
  /** Each round's level: what is known so far. */
  onLevel?(level: ReferenceLevel): void
  onProgress?(progress: ReferenceProgress | null): void
}

/** The rounds a run reads and indexes at most before it takes what it has. */
const MAX_ROUNDS = 12

/** The PDFs a tab's levels read, shared by its runs. */
export class ReferenceReader {
  private readonly loaded = new Map<string, CollectDocument | null>()
  private readonly loading = new Map<string, Promise<void>>()
  private readonly names = new Map<string, string>()
  /** PDFs indexed (or refused) once; not indexed again until `forget`. */
  private readonly indexing = new Map<string, Promise<string | null>>()

  constructor(private readonly deps: ReferenceRunDeps) {}

  readonly reading: CollectReading = {
    document: (id) => (this.loaded.has(id) ? this.loaded.get(id) : undefined),
  }

  /** Forgets the PDFs read and indexed (the drawing index or the library changed). */
  forget(): void {
    this.loaded.clear()
    this.loading.clear()
    this.indexing.clear()
  }

  private load(documentId: string, onProgress?: (progress: ReferenceProgress) => void) {
    const held = this.loading.get(documentId)
    if (held) return held
    const run = (async () => {
      onProgress?.({ message: `Reading ${this.names.get(documentId) ?? 'a PDF'}…` })
      const document = await this.deps.readDocument(documentId).catch(() => null)
      if (!document) {
        this.loaded.set(documentId, null)
        return
      }
      this.names.set(documentId, document.name)
      const reading: CalloutReading | null = await this.deps.index.read(document).catch(() => null)
      const titleBlocks = await this.deps
        .titleBlocks(document)
        .catch(() => new Map<string, BoardBox>())
      this.loaded.set(documentId, {
        pages: document.pages.map((page) => ({
          id: page.id,
          label: page.label,
          sheetNumber: reading?.sheetNumbers.get(page.id) ?? null,
          region: pageRegionWithoutTitleBlock(page, titleBlocks.get(page.id) ?? null),
        })),
        callouts: (pageId) => reading?.callouts.get(pageId) ?? null,
        views: (pageId) => reading?.views.get(pageId) ?? null,
      })
    })()
    this.loading.set(documentId, run)
    return run
  }

  private indexDocument(documentId: string, onProgress?: (progress: ReferenceProgress) => void) {
    const held = this.indexing.get(documentId)
    if (held) return held
    const run = (async () => {
      const name = this.names.get(documentId) ?? 'a PDF'
      onProgress?.({ message: `Indexing ${name}…` })
      const refusal = await this.deps.index.index(documentId)
      if (refusal) return `${name}: ${refusal}`
      await this.deps.idle(documentId, name, onProgress)
      // Read again with what the index has now.
      this.loading.delete(documentId)
      this.loaded.delete(documentId)
      await this.load(documentId, onProgress)
      return null
    })()
    this.indexing.set(documentId, run)
    return run
  }

  /**
   * Runs `read` (one level) until nothing more can be had: PDFs it names are read, PDFs whose pages
   * are not indexed are indexed (when `options.index`), each once.
   */
  async run(
    read: (reading: CollectReading) => ReferenceLevel,
    options: ReferenceRunOptions = {},
  ): Promise<ReferenceRunOutcome> {
    const index = options.index ?? true
    const say = options.onProgress
    const refusals: string[] = []
    const indexed = new Set<string>()
    const tried = new Set<string>()
    let level: ReferenceLevel = { references: [], unread: [], unindexed: [] }
    let complete = false
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        level = read(this.reading)
        options.onLevel?.(level)
        if (level.unread.length) {
          await Promise.all(level.unread.map((id) => this.load(id, say)))
          continue
        }
        const toIndex =
          index && this.deps.index.available() ? level.unindexed.filter((id) => !tried.has(id)) : []
        if (!toIndex.length) {
          complete = !level.unindexed.length || index
          break
        }
        for (const id of toIndex) {
          tried.add(id)
          indexed.add(id)
          const refusal = await this.indexDocument(id, say)
          if (refusal) refusals.push(refusal)
        }
      }
    } finally {
      say?.(null)
    }
    return { level, complete, refusals, indexed: [...indexed] }
  }
}

/**
 * The element of an Element board, read from the drawing index by its key, else by its mark; null
 * when the board's subject is no element or the index does not have it.
 */
export async function boardCollectElement(
  board: Pick<BoardDocument, 'subject'>,
  clip: Pick<BoardClip, 'source'> | null,
  deps: BoardElementsDeps & {
    /** The register a PDF belongs to: the subject's document is followed. */
    readRegister?: ClipRegisterRead
  },
): Promise<CollectElement | null> {
  const subject = board.subject
  if (subject?.kind !== 'element') return null
  const named = subject.documentId ?? clip?.source.documentId
  if (!named) return null
  // L7: an element of an earlier revision's sheet file is read in the sheet's current revision.
  const documentId = await followedDocumentId(named, deps.readRegister)
  const read = await readBoardElements(deps, documentId).catch(() => null)
  if (!read || typeof read === 'string') return null
  const element =
    read.elements.find((item) => item.key === subject.elementId) ??
    read.elements.find((item) => foldMark(item.mark) === foldMark(subject.mark))
  return element
    ? {
        mark: element.mark,
        occurrences: element.occurrences.map((occurrence) => ({
          documentId: occurrence.documentId,
          pageId: occurrence.pageId,
          atMm: occurrence.atMm,
        })),
      }
    : null
}

/** The title block box of each indexed page of `document` (page mm, by page id) from `store`. */
export async function indexTitleBlocks(
  document: PdfDocument,
  store: DrawingIndexStore | null,
): Promise<Map<string, BoardBox>> {
  const out = new Map<string, BoardBox>()
  if (!store) return out
  const read = await new DocumentIndexReader(store).read(document).catch(() => null)
  for (const sheet of read?.sheets ?? []) {
    const box = sheet.titleBlockMm
    if (box)
      out.set(sheet.pageId, {
        x: box.minX,
        y: box.minY,
        width: box.maxX - box.minX,
        height: box.maxY - box.minY,
      })
  }
  return out
}
