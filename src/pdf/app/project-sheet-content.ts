/**
 * Seam 2 for a project's sheets in the app (`PS-7` wiring): the `SheetContentResolver` the project
 * store reads a sheet file's reader through, by SHA-256. A sheet file is read from the project's
 * storage (`ProjectSheetStorage.getSheetFile`) and opened with the app's reader opener
 * (`PdfSession.openBytesReader`); the readers stay open in a least-recently-used set of
 * `PROJECT_SHEET_READERS.kept`, a closed one opens again when asked.
 *
 * Kept in this one small module on purpose: the shared drawing pool and global tile cache of `PS-3`
 * (`src/integrations/pdf/**`, `reader-pool.ts`) replace the opener and the eviction here, and
 * nothing else in the wiring changes.
 */
import { type PdfReader, registerPerfProbe } from '../../integrations/pdf'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { type DocumentPresence, sheetFilePresenceId } from '../../persistence/tab-presence'
import type { SheetContentResolver } from '../store/project-types'

/** Adjustable policy of the sheet file readers of a project tab. */
export const PROJECT_SHEET_READERS = Object.freeze({
  /**
   * Readers kept open: the window (the sheet in view and `PROJECT_SCROLL.windowMargin` on each
   * side, 7) and a few recently left. A closed reader's page images are dropped with it. The
   * window's readers are never closed to make room (`keepShown`): a walk over the whole project
   * (Visual Search, the agent's reads) would otherwise close the sheet in view, its page blanking
   * and drawing again with every few sheets read.
   */
  kept: 12,
})

/** A reader the resolver opened; `close` frees it. */
export type ClosableReader = PdfReader & { close?(): void }

export interface SheetFileResolverInput {
  projectId: string
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>
  /**
   * Opens a reader on a sheet file's bytes (taken), drawn as `fileKey` (the SHA-256, the key
   * `contentOf` gives) with `file` handing the stored file to a drawing worker
   * (`PdfSession.openBytesReader` with a `PdfReaderOpenContext`).
   */
  open(
    bytes: Uint8Array,
    context: { owned: true; fileKey: string; file(): Promise<Blob | null> },
  ): Promise<ClosableReader>
  /** A reader opened (the store's `refresh`, so pages waiting for it draw). */
  onOpened?(sha256: string): void
  kept?: number
  /** Marks the files of the tabs' windows open, in any window (`openSheetFiles`, PW16). */
  presence?: Pick<DocumentPresence, 'claim' | 'release'> | null
}

export interface SheetFileResolver extends SheetContentResolver {
  /**
   * The sheet files of tab `key`'s window in view (`loadWindow`): their readers stay open whatever
   * is read meanwhile; the tab's previous window's are ordinary again (none: the tab left).
   */
  keepShown(key: string, sha256s: Iterable<string>): void
  /** Whether a sheet file is in a tab's window in view (`keepShown`). */
  isShown(sha256: string): boolean
  /** Closes every reader (the tab closed). */
  close(): void
  /** The SHA-256s open now, least recently used first (tests). */
  openIds(): string[]
}

/** The readers of every resolver open now (`globalThis.__auxxPerfStats`). */
const openSets = new Set<Map<string, ClosableReader>>()
registerPerfProbe('sheetReaders', () => [...openSets].reduce((sum, open) => sum + open.size, 0))

/** The resolver over a project's stored sheet files (see the file comment). */
export function sheetFileResolver(input: SheetFileResolverInput): SheetFileResolver {
  const kept = input.kept ?? PROJECT_SHEET_READERS.kept
  const open = new Map<string, ClosableReader>()
  openSets.add(open)
  const pending = new Map<string, Promise<ClosableReader | null>>()
  /** Each tab's window files (`keepShown`): never closed to make room. */
  const shownBy = new Map<string, ReadonlySet<string>>()
  const shown = (sha: string) => [...shownBy.values()].some((files) => files.has(sha))
  /** The files marked open now, so a window that moves claims and releases only what changed. */
  const marked = new Set<string>()
  const markShown = () => {
    const now = new Set([...shownBy.values()].flatMap((files) => [...files]))
    for (const sha of marked)
      if (!now.has(sha)) {
        marked.delete(sha)
        input.presence?.release('sheet-file', sheetFilePresenceId(input.projectId, sha))
      }
    for (const sha of now)
      if (!marked.has(sha)) {
        marked.add(sha)
        input.presence?.claim('sheet-file', sheetFilePresenceId(input.projectId, sha))
      }
  }
  let closed = false
  const touch = (sha: string, reader: ClosableReader) => {
    open.delete(sha)
    open.set(sha, reader)
  }
  const evict = () => {
    for (const [sha, reader] of open) {
      if (open.size <= kept) return
      if (shown(sha)) continue
      open.delete(sha)
      reader.close?.()
    }
  }
  return {
    readerOf(sha) {
      const reader = open.get(sha)
      if (!reader) return null
      touch(sha, reader)
      return reader
    },
    load(sha) {
      const reader = open.get(sha)
      if (reader) return Promise.resolve(reader)
      let wait = pending.get(sha)
      if (!wait) {
        wait = (async () => {
          try {
            const blob = await input.storage.getSheetFile(input.projectId, sha)
            if (!blob || closed) return null
            const opened = await input.open(new Uint8Array(await blob.arrayBuffer()), {
              owned: true,
              fileKey: sha,
              file: () => input.storage.getSheetFile(input.projectId, sha),
            })
            if (closed) {
              opened.close?.()
              return null
            }
            touch(sha, opened)
            evict()
            input.onOpened?.(sha)
            return opened
          } catch {
            return null
          } finally {
            pending.delete(sha)
          }
        })()
        pending.set(sha, wait)
      }
      return wait
    },
    keepShown(key, sha256s) {
      const files = new Set(sha256s)
      if (files.size) shownBy.set(key, files)
      else shownBy.delete(key)
      markShown()
      evict()
    },
    isShown: shown,
    close() {
      closed = true
      shownBy.clear()
      markShown()
      for (const reader of open.values()) reader.close?.()
      open.clear()
      openSets.delete(open)
    },
    openIds: () => [...open.keys()],
  }
}
