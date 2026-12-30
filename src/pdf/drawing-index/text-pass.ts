/**
 * The stored text pass of project sheet files ("a text pass at intake … `searchText` reads the
 * stored text and opens no reader"): one entry per page of a sheet file, keyed as every index entry
 * is (`{ assetId: sha256, sourceIndex }`, pass `text`, `STORED_PASSES`), holding what the reader's
 * search needs of the page (`searchText` of `src/integrations/pdf/text.ts`, the one matcher) and
 * nothing more, packed:
 *
 * - `text`: the page's search text (`pageSearchText`: the runs joined, a space between words);
 * - `spans`: per run its start and length in `text` (two numbers per run);
 * - `lines`: per run 6 numbers, its baseline's start and end and its up vector, page mm (Float32,
 *   about 0.1 µm at a sheet's size): the hit boxes are cut from these, as the reader's are;
 * - `lineEnds`: per run 1 when it ends a line (it decides the space the matcher puts after it);
 * - `pages`: the file's page count, so a spec section's pages are read from its first page's entry.
 *
 * About 33 bytes per run plus the text (a drawing of 2,000 runs: ~80 KB; a spec page of 150 runs
 * and 3,000 characters: ~11 KB); no per-character objects. Typed arrays are structured-cloneable,
 * so the entry is stored as is in IndexedDB. Runs are made again only for pages whose text may hold
 * the query (`textMayMatch`).
 */
import {
  type PdfPageText,
  type PdfTextRun,
  pageSearchText,
  PAGE_TEXT_ASCENT,
  PAGE_TEXT_DESCENT,
} from '../../integrations/pdf'
import type { DrawingIndexKey } from '../../persistence/drawing-index-store'
import { drawingIndexStore } from './cache'
import { PASS_VERSIONS } from './passes'
import { isProjectViewAsset } from '../store/project-view-source'

/** `text`: one page's search text with its runs packed (see the file comment). */
export interface TextEntry {
  pages: number
  text: string
  spans: Uint32Array
  lines: Float32Array
  lineEnds: Uint8Array
}

/** The key of page `sourceIndex` of sheet file `sha256`'s text entry at the pass's version. */
export const textKey = (sha256: string, sourceIndex: number): DrawingIndexKey => ({
  assetId: sha256,
  sourceIndex,
  pass: 'text',
  passVersion: PASS_VERSIONS.text,
})

/** The entry of a page with `runs`, of a file of `pages` pages. */
export function textEntryOf(runs: readonly PdfTextRun[], pages: number): TextEntry {
  const text = pageSearchText({ pageIndex: 0, runs })
  const spans = new Uint32Array(runs.length * 2)
  const lines = new Float32Array(runs.length * 6)
  const lineEnds = new Uint8Array(runs.length)
  // The joined text holds every run's text in order, a space put between some (`pageSearchText`).
  let at = 0
  runs.forEach((run, r) => {
    // Where the run's text is: here, or after the space put before it.
    const from = text.startsWith(run.text, at) ? at : at + 1
    spans[r * 2] = from
    spans[r * 2 + 1] = run.text.length
    at = from + run.text.length
    lines.set(
      [run.startMm.x, run.startMm.y, run.endMm.x, run.endMm.y, run.upMm.x, run.upMm.y],
      r * 6,
    )
    lineEnds[r] = run.endsLine ? 1 : 0
  })
  return { pages, text, spans, lines, lineEnds }
}

/** Whether `value` reads as a text entry (a store may hold another shape under an old name). */
export const isTextEntry = (value: unknown): value is TextEntry =>
  !!value &&
  typeof (value as TextEntry).text === 'string' &&
  (value as TextEntry).spans instanceof Uint32Array &&
  (value as TextEntry).lines instanceof Float32Array &&
  (value as TextEntry).lineEnds instanceof Uint8Array

/** The page's runs again from its entry, as the reader's `pageText` gives them, at `pageIndex`. */
export function pageTextOf(entry: TextEntry, pageIndex: number): PdfPageText {
  const { text, spans, lines, lineEnds } = entry
  const runs: PdfTextRun[] = new Array(lineEnds.length)
  for (let r = 0; r < lineEnds.length; r++) {
    const o = r * 6
    const startMm = { x: lines[o]!, y: lines[o + 1]! }
    const endMm = { x: lines[o + 2]!, y: lines[o + 3]! }
    const upMm = { x: lines[o + 4]!, y: lines[o + 5]! }
    // The run's whole box (`boxMm`), as the reader's: its baseline from below to above the text.
    const x0 = startMm.x - upMm.x * PAGE_TEXT_DESCENT
    const x1 = startMm.x + upMm.x * PAGE_TEXT_ASCENT
    const x2 = endMm.x - upMm.x * PAGE_TEXT_DESCENT
    const x3 = endMm.x + upMm.x * PAGE_TEXT_ASCENT
    const y0 = startMm.y - upMm.y * PAGE_TEXT_DESCENT
    const y1 = startMm.y + upMm.y * PAGE_TEXT_ASCENT
    const y2 = endMm.y - upMm.y * PAGE_TEXT_DESCENT
    const y3 = endMm.y + upMm.y * PAGE_TEXT_ASCENT
    const start = spans[r * 2]!
    runs[r] = {
      text: text.slice(start, start + spans[r * 2 + 1]!),
      startMm,
      endMm,
      upMm,
      boxMm: {
        minX: Math.min(x0, x1, x2, x3),
        minY: Math.min(y0, y1, y2, y3),
        maxX: Math.max(x0, x1, x2, x3),
        maxY: Math.max(y0, y1, y2, y3),
      },
      endsLine: lineEnds[r] === 1,
    }
  }
  return { pageIndex, runs }
}

/**
 * A test of a page's search text that is true wherever the reader's matcher (`searchText`: case
 * ignored per character, any white space for any white space) can find `query`, so pages it
 * rejects need no runs made again. The matcher then finds the hits themselves. Null: no query.
 */
export function textMayMatch(query: string): ((text: string) => boolean) | null {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const pattern = new RegExp(words.map(escape).join('\\s+'), 'iu')
  return (text) => pattern.test(text)
}

/**
 * The text entries at `keys` in one read of the configured store, in order (null where none, or
 * without a store, or when the store fails: the caller reads those pages through their files).
 */
export async function readTextEntries(
  keys: readonly DrawingIndexKey[],
): Promise<(TextEntry | null)[]> {
  const store = drawingIndexStore()
  if (!store || !keys.length) return keys.map(() => null)
  try {
    const values = await store.values(keys)
    return values.map((value) => (isTextEntry(value) ? value : null))
  } catch {
    return keys.map(() => null)
  }
}

/**
 * Writes the text entries of pages of sheet file `sha256` (of `pages` pages) read elsewhere (the
 * queue's reader, a search through the file) in one step. Without a store, nothing; a store that
 * fails is a cache miss (the pages are read through the file again next time).
 */
export async function writeTextEntries(
  sha256: string,
  pages: number,
  texts: readonly PdfPageText[],
): Promise<void> {
  const store = drawingIndexStore()
  // Never under a project view's stand-in asset.
  if (!store || !texts.length || isProjectViewAsset(sha256)) return
  try {
    await store.putMany(
      texts.map((page) => ({
        key: textKey(sha256, page.pageIndex),
        value: textEntryOf(page.runs, pages),
        complete: true,
      })),
    )
  } catch {
    // A cache miss.
  }
}

/**
 * The pages of sheet file `sha256` (of `pages` pages) without a current text entry, from the
 * store's list of the file's entries (no value read). Without a store, none (nothing to write to).
 */
export async function pagesWithoutText(sha256: string, pages: number): Promise<number[]> {
  const store = drawingIndexStore()
  if (!store) return []
  const metas = await store.entries(sha256).catch(() => [])
  const stored = new Set(
    metas
      .filter(
        (meta) => meta.pass === 'text' && meta.passVersion === PASS_VERSIONS.text && meta.complete,
      )
      .map((meta) => meta.sourceIndex),
  )
  return Array.from({ length: pages }, (_, i) => i).filter((i) => !stored.has(i))
}
