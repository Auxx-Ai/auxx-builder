/**
 * Where the live overlays read their source pages: any PDF of the project, open in a tab or not, as
 * a board's clips read theirs (`ClipSourceResolver` over the background document reader,
 * `../board/clip-sources.ts`), drawn from the one page tile cache (`pageTileCache`, keyed by file
 * and page, Seam 2) by the session's shared reader (`PdfSession.sharedReader`), so the tiles are
 * the tabs' own and drawn in the drawing workers. A reader is held from the first overlay that
 * needs it until `dispose` (the overlays turned off, or the app closed).
 */
import type { Texture } from 'three'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { ClipSource } from '../board/clip-pictures'
import type { ClipReaderHandle } from '../board/clip-tiles'
import type { PdfDocument } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import { fileKeyOf } from '../store/file-store'
import type { PageContent } from '../store/types'
import type { PageTileCache } from '../view/page-tile-cache'
import { pageTileCache } from '../view/page-textures'

export interface LiveOverlaySourceOptions {
  /** A PDF as read now, the reason it cannot be read, or null while it is read. */
  source(documentId: string): ClipSource | string | null
  /** The reader `document`'s pages are drawn from, held until `release`. */
  readerOf(document: PdfDocument, source: ClipSource): ClipReaderHandle
  /** The tile cache; `pageTileCache()` by default (a test passes its own). */
  cache?: PageTileCache<Texture>
}

/** A source PDF ready to draw from: its document, its pages' content and the tile cache. */
export interface LiveOverlaySourcePdf {
  document: PdfDocument
  /** What page `pageId` of the source is drawn from; null for a page not in it. */
  contentOf(pageId: string): PageContent | null
  cache: PageTileCache<Texture>
}

interface Entry {
  handle: ClipReaderHandle
  /** The drawn file the reader is opened for (the file store's `fileKeyOf` of the document then). */
  fileKey: string
  reader: PdfReader | null
  cache: PageTileCache<Texture> | null
  error: string | null
  unsubscribe: (() => void) | null
}

export class LiveOverlaySources {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<() => void>()
  private disposed = false

  constructor(private readonly options: LiveOverlaySourceOptions) {}

  /** The source PDF `documentId` ready to draw, why it cannot be, or null while it is read. */
  pdf(documentId: string): LiveOverlaySourcePdf | string | null {
    const source = this.options.source(documentId)
    if (source === null || typeof source === 'string') return source
    const entry = this.entryOf(documentId, source)
    if (entry.error) return entry.error
    const { cache, reader, fileKey } = entry
    if (!cache || !reader) return null
    const { document } = source
    const contentOf = (pageId: string): PageContent | null => {
      const page = findPdfPage(document, pageId)
      return page ? { reader, sourceIndex: page.sourceIndex, fileKey } : null
    }
    return { document, contentOf, cache }
  }

  /** Calls `listener` when something new can be drawn (a reader opened, a tile drawn). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A source was read (the resolver's callback): draw again. */
  changed(): void {
    if (this.disposed) return
    for (const listener of this.listeners) listener()
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) {
      entry.unsubscribe?.()
      entry.handle.release()
    }
    this.entries.clear()
    this.listeners.clear()
  }

  private entryOf(documentId: string, source: ClipSource): Entry {
    const known = this.entries.get(documentId)
    if (known) return known
    const entry: Entry = {
      handle: this.options.readerOf(source.document, source),
      fileKey: fileKeyOf(source.document),
      reader: null,
      cache: null,
      error: null,
      unsubscribe: null,
    }
    this.entries.set(documentId, entry)
    entry.handle.reader.then(
      (reader) => {
        if (this.disposed || this.entries.get(documentId) !== entry) return
        entry.reader = reader
        entry.cache = this.options.cache ?? pageTileCache()
        entry.unsubscribe = entry.cache.subscribe(() => this.changed())
        this.changed()
      },
      (error: unknown) => {
        if (this.disposed || this.entries.get(documentId) !== entry) return
        entry.error = error instanceof Error && error.message ? error.message : 'Not drawn.'
        this.changed()
      },
    )
    return entry
  }
}
