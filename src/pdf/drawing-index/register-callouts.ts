/**
 * Callout targets from the project's drawing register (Callouts and consumers, One reference type).
 * In project mode a callout names a **sheet of the register**, not a page found again by number in
 * some member's index: each drawing sheet is one key (`CalloutKey`) with its number, the sheet
 * (`sheetId`) and its current revision's page (`documentId`, `pageId`). A new revision changes only
 * where a key points; the raw candidates (`readCalloutCandidates`, of the page alone) stay current,
 * and the resolver gives the same callouts with the new page.
 *
 * - **Keys** (`registerCalloutKeys`) are memoised by the register array (a register read again
 *   gives the same keys, so `calloutTargets` and the readers that compare remembered keys by
 *   identity see no change). Spec sections (`kind: 'spec'`) are keys of their own
 *   (`CalloutKey.spec`): their number as stored ("092900"), their title, and their current
 *   revision's first page; only a spec candidate (a section number) names them, never a drawing
 *   callout, and they name no sheet a detail is on.
 * - **The register of keys** (`registerOfCalloutKeys`): the keys remember the register they came
 *   from, so a reader given only the keys (Batch Link's reading) can follow a link to an older
 *   revision to the sheet's current one.
 * - **Views** of target sheets (`registerCalloutViews`, LK8: a callout's region is the view with
 *   its detail number) are read lazily, only for the keys asked: a sheet file's page from its
 *   stored `sheet` and `views` entries (the content key `{ assetId: sha256, sourceIndex }` intake
 *   and the project store write, `indexKey`), a library page through its document when a reader
 *   for it is given. No member's whole index is opened.
 */
import type { ProjectSheet } from '../../persistence/project-register'
import { currentRevision } from '../../persistence/project-register'
import { isSheetFileDocumentId, sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { DrawingIndexKey } from '../../persistence/drawing-index-store'
import type { DrawingView } from '../drawing/views'
import type { PdfDocument } from '../model/document'
import { readIndexEntry } from './cache'
import { specSectionKey } from './spec-references'
import { storedPageViews } from './callout-reading'
import { type CalloutKeysBesides, targetKey } from './callout-resolver'
import {
  type CalloutKey,
  type IndexPass,
  PASS_VERSIONS,
  type SheetEntry,
  type ViewsEntry,
  viewsBasis,
} from './passes'

/** The keys of one register: all of them, and by the document left out. */
interface RegisterKeys {
  length: number
  all: readonly CalloutKey[]
  /** The ids of the sheets with a revision in each document. */
  sheetsOf: Map<string, Set<string>>
  besides: Map<string, CalloutKeysBesides>
}
const memo = new WeakMap<readonly ProjectSheet[], RegisterKeys>()
/** The register each keys array was built from. */
const registers = new WeakMap<readonly CalloutKey[], readonly ProjectSheet[]>()

/** Whether a register names sheet files (a revision whose document is `sf-…`). */
export const registerNamesSheetFiles = (sheets: readonly ProjectSheet[] | undefined): boolean =>
  !!sheets?.some((sheet) =>
    sheet.revisions.some((revision) => isSheetFileDocumentId(revision.documentId)),
  )

/**
 * One key per sheet of `sheets`, in register order: its number (trimmed), its current revision's
 * `documentId` and `pageId`, and its `sheetId`; a spec section's tagged `spec` with its title, its
 * number as stored without spaces. With `leaveOut`, the sheets with a revision in that document are
 * left out: the document's own index gives its own sheets first (`documentTargetKeys`), as without
 * a register. Memoised by the register array.
 */
export function registerCalloutKeys(
  sheets: readonly ProjectSheet[],
  options: { leaveOut?: string } = {},
): readonly CalloutKey[] {
  const { leaveOut } = options
  return leaveOut === undefined
    ? keysOfRegister(sheets).all
    : registerCalloutKeysBesides(sheets, leaveOut).keys()
}

/**
 * `registerCalloutKeys(sheets, { leaveOut })` described, not listed (a project's documents each have
 * theirs, so listing them all costs the register's size per document, in time and memory): one
 * object per register and document, so readers comparing remembered keys see the same keys.
 */
export function registerCalloutKeysBesides(
  sheets: readonly ProjectSheet[],
  leaveOut: string,
): CalloutKeysBesides {
  const held = keysOfRegister(sheets)
  let described = held.besides.get(leaveOut)
  if (!described) {
    const { all } = held
    const own: ReadonlySet<string> = held.sheetsOf.get(leaveOut) ?? new Set()
    let list: readonly CalloutKey[] | null = null
    described = {
      all,
      leaveOut: own,
      keys() {
        if (!list) {
          list = own.size ? all.filter((key) => !own.has(key.sheetId!)) : all
          if (list !== all) registers.set(list, sheets)
        }
        return list
      },
    }
    held.besides.set(leaveOut, described)
  }
  return described
}

function keysOfRegister(sheets: readonly ProjectSheet[]): RegisterKeys {
  let held = memo.get(sheets)
  if (!held || held.length !== sheets.length) {
    const all: CalloutKey[] = []
    const sheetsOf = new Map<string, Set<string>>()
    for (const sheet of sheets) {
      for (const { documentId } of sheet.revisions) {
        const ids = sheetsOf.get(documentId)
        if (ids) ids.add(sheet.id)
        else sheetsOf.set(documentId, new Set([sheet.id]))
      }
      const spec = sheet.kind === 'spec'
      const number = spec ? specSectionKey(sheet.number) : sheet.number.trim()
      if (!number || !sheet.revisions.length) continue
      const current = currentRevision(sheet)
      all.push({
        sheet: number,
        documentId: current.documentId,
        pageId: current.pageId,
        sheetId: sheet.id,
        ...(spec ? { spec: true as const, ...(sheet.title ? { title: sheet.title } : {}) } : {}),
      })
    }
    held = { length: sheets.length, all, sheetsOf, besides: new Map() }
    memo.set(sheets, held)
    registers.set(all, sheets)
  }
  return held
}

/** The register `keys` were built from (`registerCalloutKeys`), or null for keys read otherwise. */
export const registerOfCalloutKeys = (
  keys: readonly CalloutKey[],
): readonly ProjectSheet[] | null => registers.get(keys) ?? null

/** Whether `keys` hold a key of a register (a callout then names a sheet). */
export const hasRegisterKeys = (keys: readonly CalloutKey[]): boolean =>
  keys.some((key) => key.sheetId !== undefined && key.pageId !== undefined)

const entryKey = (assetId: string, sourceIndex: number, pass: IndexPass): DrawingIndexKey => ({
  assetId,
  sourceIndex,
  pass,
  passVersion: PASS_VERSIONS[pass],
})

/**
 * The views stored for page `sourceIndex` of sheet file `sha256`, read against its stored sheet
 * reading (the views' `basis`); null when either is not stored or they disagree. A sheet file is
 * read alone (intake's sheet pass per file), so its sheet entry needs no document to be current.
 */
export async function sheetFilePageViews(
  sha256: string,
  sourceIndex: number,
): Promise<readonly DrawingView[] | null> {
  const sheet = await readIndexEntry<SheetEntry>(entryKey(sha256, sourceIndex, 'sheet'))
  if (!sheet?.value?.sheet) return null
  const views = await readIndexEntry<ViewsEntry>(entryKey(sha256, sourceIndex, 'views'))
  if (
    !views ||
    views.value.basis !== viewsBasis(sheet.value.sheet as Parameters<typeof viewsBasis>[0])
  )
    return null
  return views.value.views
}

/**
 * The views of the target sheets among `keys` (register keys: with `pageId`), by `targetKey` for
 * `calloutTargets(keys, views)`; read only for these keys. A sheet file's page from its stored
 * entries; a library page through `document` when given (`storedPageViews`); a page whose views
 * are not stored is absent.
 */
export async function registerCalloutViews(
  keys: readonly CalloutKey[],
  options: { document?(documentId: string): Promise<PdfDocument | null> } = {},
): Promise<Map<string, readonly DrawingView[]>> {
  const out = new Map<string, readonly DrawingView[]>()
  const documents = new Map<string, Promise<PdfDocument | null>>()
  for (const key of keys) {
    if (!key.documentId || !key.pageId) continue
    const at = targetKey(key)
    if (out.has(at)) continue
    const file = sheetFileOfPage(key.documentId, key.pageId)
    let views: readonly DrawingView[] | null = null
    if (file) views = await sheetFilePageViews(file.sha256, file.sourceIndex).catch(() => null)
    else if (options.document) {
      const id = key.documentId
      let pending = documents.get(id)
      if (!pending) {
        pending = options.document(id).catch(() => null)
        documents.set(id, pending)
      }
      const document = await pending
      views = document
        ? ((await storedPageViews(document, key.pageId).catch(() => null))?.views ?? null)
        : null
    }
    if (views) out.set(at, views)
  }
  return out
}
