/**
 * The rows of the **Split by discipline** review: one row per file, made from the detected groups,
 * edited by the dialog, read as the files to write (`VolumeSplitFileSpec`). Pure.
 *
 * - A row's **name** and **discipline** are the person's to change.
 * - **Merge into the row above:** the row's pages join the row listed above it (pages in volume
 *   order, notes kept).
 * - **First page earlier / later:** the boundary moves by one sheet. Earlier takes the page before
 *   the row's first page from the row holding it; later gives the row's first page to the row
 *   holding the page before it. Neither empties a row.
 * - Rows are listed by their first page, as the groups are.
 */
import type { SetDiscipline } from '../../persistence/set-disciplines'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { groupDisciplines, pageRangesText } from './apply'
import type { VolumeSplitGroup } from './detect'
import type { VolumeSplitFileSpec } from './run'

export interface VolumeSplitRow {
  /** Stable while the dialog is open: the group's key (the upper row's after a merge). */
  id: string
  name: string
  discipline: SetDiscipline
  /** In volume order. */
  pageIds: string[]
  notes: string[]
}

/** A page as the review reads it: its number from 1 and its sheet number, if read. */
interface VolumeSplitPage {
  pageNumber: number
  sheet: string | null
}

export type VolumeSplitPages = ReadonlyMap<string, VolumeSplitPage>

/** The pages of `document` with the sheet numbers its index read with confidence. */
export function volumeSplitPages(document: PdfDocument, index: DocumentIndex): VolumeSplitPages {
  const sheets = new Map((index.sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
  return new Map(
    document.pages.map((page, i) => {
      const sheet = sheets.get(page.id)
      const read =
        sheet && (sheet.confidence === 'high' || sheet.confidence === 'medium')
          ? sheet.sheetNumber?.trim() || null
          : null
      return [page.id, { pageNumber: i + 1, sheet: read }]
    }),
  )
}

export const volumeSplitRows = (groups: readonly VolumeSplitGroup[]): VolumeSplitRow[] =>
  groups.map((group) => ({
    id: group.key,
    name: group.name,
    discipline: group.discipline,
    pageIds: [...group.pageIds],
    notes: [...group.notes],
  }))

const pageNumberOf = (pages: VolumeSplitPages, id: string) =>
  pages.get(id)?.pageNumber ?? Number.MAX_SAFE_INTEGER

const byVolumeOrder = (pages: VolumeSplitPages) => (a: string, b: string) =>
  pageNumberOf(pages, a) - pageNumberOf(pages, b)

const sorted = (rows: VolumeSplitRow[], pages: VolumeSplitPages): VolumeSplitRow[] =>
  rows
    .map((row) => ({ ...row, pageIds: [...row.pageIds].sort(byVolumeOrder(pages)) }))
    .sort((a, b) => pageNumberOf(pages, a.pageIds[0]!) - pageNumberOf(pages, b.pageIds[0]!))

/** `rows` with row `id` changed by `patch` (name, discipline). */
export const editVolumeSplitRow = (
  rows: readonly VolumeSplitRow[],
  id: string,
  patch: Partial<Pick<VolumeSplitRow, 'name' | 'discipline'>>,
): VolumeSplitRow[] => rows.map((row) => (row.id === id ? { ...row, ...patch } : row))

/** `rows` with row `id` merged into the row above it; unchanged for the first row. */
export function mergeVolumeSplitRow(
  rows: readonly VolumeSplitRow[],
  id: string,
  pages: VolumeSplitPages,
): VolumeSplitRow[] {
  const at = rows.findIndex((row) => row.id === id)
  if (at <= 0) return [...rows]
  const above = rows[at - 1]!
  const merged: VolumeSplitRow = {
    ...above,
    pageIds: [...above.pageIds, ...rows[at]!.pageIds],
    notes: [...above.notes, ...rows[at]!.notes],
  }
  return sorted(
    rows.flatMap((row, i) => (i === at ? [] : i === at - 1 ? [merged] : [row])),
    pages,
  )
}

/**
 * `rows` with row `id` merged into row `intoId` (any row, not only the one above: the agent's
 * `apply_volume_split { groups: [{ key, mergeInto }] }`); unchanged when either is unknown or both
 * are the same row.
 */
export function mergeVolumeSplitRowInto(
  rows: readonly VolumeSplitRow[],
  id: string,
  intoId: string,
  pages: VolumeSplitPages,
): VolumeSplitRow[] {
  const from = rows.find((row) => row.id === id)
  const into = rows.find((row) => row.id === intoId)
  if (!from || !into || from === into) return [...rows]
  return sorted(
    rows.flatMap((row) =>
      row === from
        ? []
        : row === into
          ? [
              {
                ...row,
                pageIds: [...row.pageIds, ...from.pageIds],
                notes: [...row.notes, ...from.notes],
              },
            ]
          : [row],
    ),
    pages,
  )
}

/** The page ids of the volume in order. */
const volumeOrder = (pages: VolumeSplitPages): string[] =>
  [...pages.keys()].sort(byVolumeOrder(pages))

/**
 * Whether row `id`'s first page can move `step` (−1 earlier, +1 later) and, if so, the rows after
 * the move; null when it cannot (the volume's first page, or a row would be left empty).
 */
export function moveVolumeSplitBoundary(
  rows: readonly VolumeSplitRow[],
  id: string,
  step: -1 | 1,
  pages: VolumeSplitPages,
): VolumeSplitRow[] | null {
  const row = rows.find((item) => item.id === id)
  if (!row) return null
  const order = volumeOrder(pages)
  const first = row.pageIds[0]!
  const before = order[order.indexOf(first) - 1]
  if (!before) return null
  const holder = rows.find((item) => item.pageIds.includes(before))
  if (!holder || holder.id === row.id) return null
  const [from, to, page] = step === -1 ? [holder, row, before] : [row, holder, first]
  if (from.pageIds.length <= 1) return null
  return sorted(
    rows.map((item) =>
      item.id === from.id
        ? { ...item, pageIds: item.pageIds.filter((each) => each !== page) }
        : item.id === to.id
          ? { ...item, pageIds: [...item.pageIds, page] }
          : item,
    ),
    pages,
  )
}

/** "4–61", "1–3, 90": a row's page numbers as ranges. */
export const volumeSplitPageText = (pageIds: readonly string[], pages: VolumeSplitPages): string =>
  pageRangesText(pageIds.flatMap((id) => pages.get(id)?.pageNumber ?? []))

/** A row's first and last sheet number, in volume order (one; or empty). */
export function volumeSplitSheetText(pageIds: readonly string[], pages: VolumeSplitPages): string {
  const sheets = pageIds.flatMap((id) => pages.get(id)?.sheet ?? [])
  if (!sheets.length) return ''
  return sheets.length === 1 || sheets[0] === sheets.at(-1)
    ? sheets[0]!
    : `${sheets[0]} – ${sheets.at(-1)}`
}

/** The row's first page: "p. 4 · M-101". */
export function volumeSplitFirstPageText(
  pageIds: readonly string[],
  pages: VolumeSplitPages,
): string {
  const first = pages.get(pageIds[0] ?? '')
  if (!first) return ''
  return first.sheet ? `p. ${first.pageNumber} · ${first.sheet}` : `p. ${first.pageNumber}`
}

/** Why the rows cannot be split as they are, or null. */
export function volumeSplitRowsRefusal(rows: readonly VolumeSplitRow[]): string | null {
  if (rows.length < 2) return 'Only one file is left: there is nothing to split.'
  if (rows.some((row) => !row.name.trim())) return 'Every file needs a name.'
  const names = rows.map((row) => row.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) return 'Two files have the same name.'
  return null
}

/** The files to write from the rows (`runVolumeSplit`). */
export const volumeSplitSpecs = (
  rows: readonly VolumeSplitRow[],
  pages: VolumeSplitPages,
): VolumeSplitFileSpec[] =>
  rows.map((row) => {
    const disciplines = groupDisciplines(
      row.discipline,
      row.pageIds.map((id) => pages.get(id)?.sheet ?? null),
    )
    return {
      name: row.name.trim(),
      discipline: row.discipline,
      ...(disciplines.length > 1 && { disciplines }),
      pageIds: [...row.pageIds],
    }
  })
