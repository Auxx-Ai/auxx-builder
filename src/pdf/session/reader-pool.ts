/**
 * The PDF session's readers: one reader per document and drawn file, shared by everything that
 * reads it (its tabs, the Set panel's thumbnails), and kept for a while after nothing uses it.
 *
 * - **Keys** name a document and the revision of the file its pages are drawn from
 *   (`readerKey`: the document id and `pdfDrawingKey`). Two documents never share a reader: each
 *   sets its own form values on it.
 * - **Holders** use a reader (an open document, the Set panel). A held reader is never closed by
 *   the pool.
 * - **Kept** (owner answer S5): the readers nobody holds stay open, most recently used first, up
 *   to `keep` readers in all (held ones count); the rest are closed. Going back and forth between
 *   two members of a Set, or closing a tab and opening it again, finds the reader (and the page
 *   images drawn with it) ready.
 * - **Parked**: a reader nobody has held for `parkedAfterMs` is handed to `onParked` (the session
 *   drops its page tiles, keeping the low-resolution page images); a reader held again before is
 *   not.
 */

/** A reader as the pool keeps it: anything with a `close`. */
export interface PooledReader {
  close(): void
}

/** The pool's key of document `documentId`'s reader on drawn file `drawingKey` (`pdfDrawingKey`). */
export const readerKey = (documentId: string, drawingKey: string): string =>
  `${documentId}\u0000${drawingKey}`

interface Entry<R> {
  reader: Promise<R>
  holders: Set<string>
  /** The wait before `onParked`, while nobody holds the reader. */
  parked?: ReturnType<typeof setTimeout>
}

/** What the pool does with readers nobody holds. */
export interface PdfReaderPoolOptions<R> {
  /** How long a reader rests unheld before `onParked`, ms. */
  parkedAfterMs?: number
  /** Called once per rest with a reader nobody has held for `parkedAfterMs`. */
  onParked?(reader: R): void
}

const closeOpened = <R extends PooledReader>(reader: Promise<R>) =>
  void reader.then((opened) => opened.close()).catch(() => {})

/** Stops the wait before `onParked` of `entry`. */
const unpark = (entry: { parked?: ReturnType<typeof setTimeout> }) => {
  if (entry.parked === undefined) return
  clearTimeout(entry.parked)
  entry.parked = undefined
}

export class PdfReaderPool<R extends PooledReader> {
  /** Least recently used first. */
  private readonly entries = new Map<string, Entry<R>>()

  /** `keep`: readers kept open in all, held or not (S5: 4). */
  constructor(
    private readonly keep: number,
    private readonly options: PdfReaderPoolOptions<R> = {},
  ) {}

  /**
   * The reader at `key`, opened with `open` when the pool has none, held for `holder` and made the
   * most recently used. A failed open leaves nothing behind: the next call opens again.
   */
  use(key: string, holder: string, open: () => Promise<R>): Promise<R> {
    let entry = this.entries.get(key)
    if (!entry) {
      const reader = open()
      const opened: Entry<R> = { reader, holders: new Set() }
      entry = opened
      reader.catch(() => {
        if (this.entries.get(key) === opened) this.entries.delete(key)
      })
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    entry.holders.add(holder)
    unpark(entry)
    this.trim()
    return entry.reader
  }

  /** Puts `reader`, opened elsewhere, at `key` for `holder`; a different reader there is closed. */
  add(key: string, holder: string, reader: Promise<R>): void {
    const existing = this.entries.get(key)
    if (existing && existing.reader !== reader) {
      this.entries.delete(key)
      unpark(existing)
      closeOpened(existing.reader)
    }
    this.use(key, holder, () => reader)
  }

  /** `holder` no longer uses the reader at `key`; it stays open while the pool keeps it. */
  release(key: string, holder: string): void {
    const entry = this.entries.get(key)
    if (!entry?.holders.delete(holder)) return
    this.park(key, entry)
    this.trim()
  }

  /** Closes the reader at `key` now, held or not (its file changed under it). */
  close(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    unpark(entry)
    closeOpened(entry.reader)
  }

  /** Closes the reader at `key` now unless someone holds it (nothing will draw its file again). */
  closeUnheld(key: string): void {
    if (this.entries.get(key)?.holders.size === 0) this.close(key)
  }

  /** Whether the pool has a reader at `key` (open or opening). */
  has(key: string): boolean {
    return this.entries.has(key)
  }

  /**
   * The readers kept (open or opening): all of them, or only those nobody holds (`parked`), least
   * recently used first.
   */
  readers(which: 'all' | 'parked' = 'all'): Promise<R>[] {
    return [...this.entries.values()]
      .filter((entry) => which === 'all' || entry.holders.size === 0)
      .map((entry) => entry.reader)
  }

  /** The keys of the readers kept, least recently used first (tests). */
  keys(): string[] {
    return [...this.entries.keys()]
  }

  /** Closes every reader. */
  dispose(): void {
    for (const entry of this.entries.values()) {
      unpark(entry)
      closeOpened(entry.reader)
    }
    this.entries.clear()
  }

  /** Starts the wait before `onParked` of a reader nobody holds now. */
  private park(key: string, entry: Entry<R>): void {
    const { parkedAfterMs, onParked } = this.options
    if (entry.holders.size || parkedAfterMs === undefined || !onParked) return
    unpark(entry)
    entry.parked = setTimeout(() => {
      entry.parked = undefined
      if (this.entries.get(key) !== entry || entry.holders.size) return
      entry.reader.then(onParked, () => {})
    }, parkedAfterMs)
  }

  /** Closes the readers nobody holds, least recently used first, while more than `keep` are open. */
  private trim(): void {
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.keep) break
      if (entry.holders.size) continue
      this.entries.delete(key)
      unpark(entry)
      closeOpened(entry.reader)
    }
  }
}
