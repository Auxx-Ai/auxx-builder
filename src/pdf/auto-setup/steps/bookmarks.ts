/**
 * The bookmarks step of Auto-setup: a **Sheets** branch in the document's own outline
 * (`records.outline`, beside the file's bookmarks): disciplines (`IndexedSheet.designator`, the UDS
 * designator's, so cover sheets read General; else `IndexedSheet.discipline`), the sheets under
 * them as `S-501 Wall sections`, and each sheet's views as `5 · WALL SECTION`, opening their
 * region.
 *
 * One row per sheet (key: its page id). A sheet's entries Auto-setup made (every one marked with
 * the row's key) give an **update** when the index now reads otherwise; a sheet whose entries were
 * edited by hand (one without the mark) a **replace**, unticked; a sheet with none an **add**.
 * Apply rebuilds the branch in page order, grouped by discipline, with the sheets of unticked rows
 * kept as they are; the rest of the outline is not touched.
 */
import { refuse } from '../../commands/markups'
import type { DocumentIndex, IndexedSheet } from '../../drawing-index/index-view'
import { autoSetupMark, hasAutoSetupMark } from '../../model/auto-setup-mark'
import { newPdfId, type PdfDocument } from '../../model/document'
import type { PdfOutlineEntry } from '../../model/outline'
import { type AutoSetupRowDraft, defineAutoSetupStep } from '../step'

/** The branch's title, and its discipline heading for sheets of none. */
export const SHEETS_BRANCH_TITLE = 'Sheets'
export const OTHER_DISCIPLINE_TITLE = 'Other'

const ROOT_KEY = 'root'
const disciplineKey = (title: string) => `discipline:${title}`

/** What a row writes: the sheet's entries (the sheet at depth 2, its views at 3), no ids yet. */
interface BookmarksPayload {
  discipline: string
  entries: Omit<PdfOutlineEntry, 'id' | 'autoSetup'>[]
}

/** "WALL SECTIONS" as "Wall sections"; mixed case as written. */
function sentenceCase(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, ' ')
  if (trimmed !== trimmed.toUpperCase()) return trimmed
  const lower = trimmed.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

function disciplineTitle(sheet: IndexedSheet): string {
  const discipline = sheet.designator ?? sheet.discipline?.replace(/-/g, ' ') ?? null
  const text = discipline ? sentenceCase(discipline) : ''
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : OTHER_DISCIPLINE_TITLE
}

/** The entries of `sheet`, or null when the index names it neither by number nor by title. */
function sheetEntries(sheet: IndexedSheet): BookmarksPayload['entries'] | null {
  const number = sheet.sheetNumber?.trim()
  const title = sheet.title ? sentenceCase(sheet.title) : ''
  const heading = [number, title].filter(Boolean).join(' ')
  if (!heading) return null
  const views = (sheet.views ?? []).flatMap((view) => {
    const text = [view.number?.trim(), view.title?.trim()].filter(Boolean).join(' · ')
    return text
      ? [{ title: text, pageId: sheet.pageId, regionMm: { ...view.boxMm }, depth: 3 }]
      : []
  })
  return [{ title: heading, pageId: sheet.pageId, depth: 2 }, ...views]
}

/** Where the Sheets branch lies in `outline`: [start, end), or null. */
function branchRange(outline: readonly PdfOutlineEntry[]): [number, number] | null {
  let start = outline.findIndex(
    (entry) => entry.depth === 0 && hasAutoSetupMark(entry, 'bookmarks', ROOT_KEY),
  )
  if (start < 0)
    start = outline.findIndex(
      (entry) => entry.depth === 0 && entry.title.trim() === SHEETS_BRANCH_TITLE,
    )
  if (start < 0) return null
  let end = start + 1
  while (end < outline.length && outline[end].depth > 0) end++
  return [start, end]
}

/** The sheet blocks of the branch (an entry at depth 2 and what is under it), by page id. */
function sheetBlocks(branch: readonly PdfOutlineEntry[]): Map<string, PdfOutlineEntry[]> {
  const blocks = new Map<string, PdfOutlineEntry[]>()
  let current: PdfOutlineEntry[] | null = null
  for (const entry of branch) {
    if (entry.depth <= 1) current = null
    else if (entry.depth === 2) {
      current = entry.pageId && !blocks.has(entry.pageId) ? [entry] : null
      if (current && entry.pageId) blocks.set(entry.pageId, current)
    } else current?.push(entry)
  }
  return blocks
}

const sameEntries = (
  block: readonly PdfOutlineEntry[],
  entries: BookmarksPayload['entries'],
): boolean =>
  block.length === entries.length &&
  block.every((entry, i) => {
    const next = entries[i]
    const a = entry.regionMm
    const b = next.regionMm
    return (
      entry.title === next.title &&
      entry.pageId === next.pageId &&
      entry.depth === next.depth &&
      (a === b ||
        (!!a &&
          !!b &&
          Math.abs(a.minX - b.minX) < 0.01 &&
          Math.abs(a.minY - b.minY) < 0.01 &&
          Math.abs(a.maxX - b.maxX) < 0.01 &&
          Math.abs(a.maxY - b.maxY) < 0.01))
    )
  })

const describe = (entries: readonly { title: string }[]): string => {
  const views = entries.length - 1
  return views
    ? `${entries[0].title} (${views} ${views === 1 ? 'view' : 'views'})`
    : entries[0].title
}

function currentBranch(document: PdfDocument): PdfOutlineEntry[] {
  const outline = document.records.outline ?? []
  const range = branchRange(outline)
  return range ? outline.slice(range[0], range[1]) : []
}

/** The rows of the step (see the file comment). */
function bookmarkRows(document: PdfDocument, index: DocumentIndex) {
  const blocks = sheetBlocks(currentBranch(document))
  const pages = new Set(document.pages.map((page) => page.id))
  return (index.sheets ?? []).flatMap((sheet): AutoSetupRowDraft<BookmarksPayload>[] => {
    if (!pages.has(sheet.pageId) || sheet.views === null) return []
    const entries = sheetEntries(sheet)
    const block = blocks.get(sheet.pageId)
    if (!entries) return []
    if (block && sameEntries(block, entries)) return []
    const made =
      !!block && block.every((entry) => hasAutoSetupMark(entry, 'bookmarks', sheet.pageId))
    return [
      {
        key: sheet.pageId,
        kind: !block ? 'add' : made ? 'update' : 'replace',
        pageId: sheet.pageId,
        current: block ? describe(block) : null,
        suggestion: describe(entries),
        payload: { discipline: disciplineTitle(sheet), entries },
      },
    ]
  })
}

export const bookmarksStep = defineAutoSetupStep<undefined, BookmarksPayload>({
  kind: 'bookmarks',
  // The outline: left out where the store has none of its own (a project's sheets, SG3).
  writes: ['outline'],
  name: 'Bookmarks',
  summary: (count) => (count === 1 ? '1 sheet bookmarked' : `${count} sheets bookmarked`),
  rows: ({ document, index }) => bookmarkRows(document, index),
  mutation:
    (rows, { index }) =>
    (candidate) => {
      const outline = candidate.records.outline ?? []
      const range = branchRange(outline)
      const branch = range ? outline.slice(range[0], range[1]) : []
      const blocks = sheetBlocks(branch)
      const pageIds = new Set(candidate.pages.map((page) => page.id))
      const disciplines = new Map(
        (index.sheets ?? []).map((sheet) => [sheet.pageId, disciplineTitle(sheet)]),
      )
      for (const row of rows) {
        if (!row.pageId || !pageIds.has(row.pageId)) refuse('A bookmarked sheet’s page is gone.')
        disciplines.set(row.pageId, row.payload.discipline)
        blocks.set(
          row.pageId,
          row.payload.entries.map((entry) => ({
            ...entry,
            ...(entry.regionMm ? { regionMm: { ...entry.regionMm } } : {}),
            id: newPdfId(),
            autoSetup: autoSetupMark('bookmarks', row.key),
          })),
        )
      }
      // Headings kept where they were (their ids and a hand-edited title), made where new.
      const root = branch[0] ?? {
        id: newPdfId(),
        title: SHEETS_BRANCH_TITLE,
        pageId: null,
        depth: 0,
        autoSetup: autoSetupMark('bookmarks', ROOT_KEY),
      }
      const headings = new Map(
        branch
          .filter((entry) => entry.depth === 1 && entry.pageId === null)
          .map((entry) => [entry.autoSetup?.key ?? disciplineKey(entry.title), entry]),
      )
      const grouped = new Map<string, PdfOutlineEntry[]>()
      for (const page of candidate.pages) {
        const block = blocks.get(page.id)
        if (!block) continue
        const discipline = disciplines.get(page.id) ?? OTHER_DISCIPLINE_TITLE
        const list = grouped.get(discipline) ?? []
        list.push(...block)
        grouped.set(discipline, list)
      }
      const next: PdfOutlineEntry[] = [root]
      for (const [discipline, entries] of grouped) {
        const key = disciplineKey(discipline)
        next.push(
          headings.get(key) ?? {
            id: newPdfId(),
            title: discipline,
            pageId: null,
            depth: 1,
            autoSetup: autoSetupMark('bookmarks', key),
          },
          ...entries,
        )
      }
      const updated = range
        ? [...outline.slice(0, range[0]), ...next, ...outline.slice(range[1])]
        : [...outline, ...next]
      candidate.records.outline = updated
    },
})
