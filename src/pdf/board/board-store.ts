/**
 * One open detail board: the shared `DocumentStore` (`src/shell/history/`, `DB-R`) with the board's
 * history kind, its writer (the whole board validated before each write, `modifiedAt` stamped) and
 * the app's autosave delay. Every tab of one board shares one store (`openBoardStore`), released
 * when its last tab closes. Since `BA-3` the board's markups are checked by the PDF's markup
 * validation on every edit (`boardStoreErrors`).
 */
import { type BoardDocument, boardDocumentErrors } from '../../board/document'
import { autosaveDelayMs } from '../../persistence/save-status'
import type { DocumentHistoryKind } from '../../shell/history/document-history'
import { DocumentStore } from '../../shell/history/document-store'
import { lendOpenBoardRename } from '../../shell/open-board-rename'
import { renameBoard } from './edits'
import { boardMarkupErrors } from './markups'

/**
 * A board's errors: the saved shape (`boardDocumentErrors`) and its markups by the PDF's own
 * markup validation (`boardMarkupErrors`, BA1), which `src/board` cannot run.
 */
export const boardStoreErrors = (document: BoardDocument): string[] => {
  const errors = boardDocumentErrors(document)
  return errors.length ? errors : boardMarkupErrors(document)
}

/** The board's undo history: every edit validated whole. */
export const BOARD_HISTORY_KIND: DocumentHistoryKind<BoardDocument, object> = {
  clone: (document) => structuredClone(document),
  validate: (document) => boardStoreErrors(document),
  newId: () => globalThis.crypto.randomUUID(),
  documentId: (document) => document.documentId,
  identityError: 'An edit cannot change the board’s identity.',
  defaultContext: { policyRevision: 'pdf', ruleRevision: 'db-1' },
  reconcile: () => {},
  release: () => {},
  refusalIds: () => undefined,
}

/** How a board is written (the library's `saveBoard`, structurally). */
export interface BoardWriter {
  saveBoard(document: unknown, baseRevisionId: string | null): Promise<unknown>
}

export class BoardStore extends DocumentStore<BoardDocument> {
  constructor(
    document: BoardDocument,
    writer: BoardWriter,
    stored: string | null = document.revisionId,
  ) {
    super(
      document,
      BOARD_HISTORY_KIND,
      {
        errors: boardStoreErrors,
        write: async (board, base) => {
          await writer.saveBoard({ ...board, modifiedAt: new Date().toISOString() }, base)
        },
      },
      stored,
      { delayMs: autosaveDelayMs() },
    )
  }
}

/** The library as the board stores read and write it (`LibraryStore`'s, structurally). */
export interface BoardLibrary extends BoardWriter {
  readBoard(id: string): Promise<BoardDocument>
}

interface OpenBoard {
  store: Promise<BoardStore>
  users: number
}
const open = new Map<string, OpenBoard>()
/** The stores read so far, by board id (synchronous lookups: Undo, the toolbar). */
const ready = new Map<string, BoardStore>()

/**
 * The store of board `id`, read from `library` on first use and shared by every caller until each
 * released it (`release`). A board that cannot be read rejects; the next call reads it again.
 */
export function openBoardStore(
  library: BoardLibrary,
  id: string,
): { store: Promise<BoardStore>; release: () => void } {
  let entry = open.get(id)
  if (!entry) {
    const store = library.readBoard(id).then((document) => {
      const made = new BoardStore(document, library)
      ready.set(id, made)
      return made
    })
    entry = { store, users: 0 }
    open.set(id, entry)
    store.catch(() => {
      if (open.get(id) === entry) open.delete(id)
    })
  }
  entry.users++
  const held = entry
  let released = false
  return {
    store: held.store,
    release: () => {
      if (released) return
      released = true
      held.users--
      if (held.users > 0) return
      if (open.get(id) !== held) return
      open.delete(id)
      ready.delete(id)
      void held.store.then((store) => store.dispose()).catch(() => {})
    },
  }
}

/** The open store of board `id`, if a tab holds it and it was read (Undo, the Clip tool). */
export const openedBoardStore = (id: string): BoardStore | null => ready.get(id) ?? null

// A list outside the PDF app renames an open board as one of its edits (src/shell/open-board-rename.ts).
lendOpenBoardRename((id, name) => {
  const board = openedBoardStore(id)
  if (!board) return null
  const result = board.run(renameBoard(name), 'Rename')
  if (!result.ok) return Promise.reject(new Error(result.error))
  return board.flush()
})
