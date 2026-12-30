/**
 * PDF feature results (pdf-app-split.md wave 2): the PDF app's board, as the editor's `resultsOf`
 * (`src/app/editor-runtime/features/results.ts`). That board is keyed by `EditorFeatureResults`, so
 * the PDF app keeps its own slots apart from the editor's.
 *
 * - A feature declares its slot in its own `results.ts`:
 *   `declare module '../../results' { interface PdfAppFeatureResults { views: ViewsResults } }`.
 * - Its hook calls `pdfResultsOf(runtime).publish('views', result)` during render, right after it
 *   computes the result (the one sanctioned render-time write).
 * - A reader calls `pdfResultsOf(runtime).read('views')` later in the same render (the publisher's
 *   hook runs earlier in the root) or at event time.
 */

// biome-ignore lint/suspicious/noEmptyInterface: augmented by each feature
export interface PdfAppFeatureResults {}

export type PdfAppFeatureResultKey = keyof PdfAppFeatureResults

export interface PdfAppResultsBoard {
  publish<K extends PdfAppFeatureResultKey>(key: K, value: PdfAppFeatureResults[K]): void
  /** The latest published value; throws if the slot was never published. */
  read<K extends PdfAppFeatureResultKey>(key: K): PdfAppFeatureResults[K]
  has(key: PdfAppFeatureResultKey): boolean
}

export function createPdfAppResultsBoard(): PdfAppResultsBoard {
  const values = new Map<PdfAppFeatureResultKey, unknown>()
  return {
    publish(key, value) {
      values.set(key, value)
    },
    read(key) {
      if (!values.has(key))
        throw new Error(`PDF feature result "${String(key)}" is read before its hook published it.`)
      return values.get(key) as PdfAppFeatureResults[typeof key]
    },
    has: (key) => values.has(key),
  }
}

const boards = new WeakMap<object, PdfAppResultsBoard>()

/** The results board of a PDF app runtime (one per runtime, created on first use). */
export function pdfResultsOf(runtime: object): PdfAppResultsBoard {
  let board = boards.get(runtime)
  if (!board) {
    board = createPdfAppResultsBoard()
    boards.set(runtime, board)
  }
  return board
}
