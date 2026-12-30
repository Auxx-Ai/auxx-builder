/**
 * Which files a drawing volume would split into: pure over the document and its stored drawing
 * index, so the Auto-setup row, the intake toast, the member menu and the agent tools all read the
 * same groups.
 *
 * - **A page's key** is its sheet number's UDS designator (`disciplineOf`: general, fire alarm, …;
 *   a known modifier letter keeps its discipline, "AD-101" architectural); a letter prefix the UDS
 *   table lacks is `prefix:<LETTERS>`; a page without a sheet number read with confidence has none.
 * - **Stray sheets (VS4):** a run of one page between two pages of the same other key joins them;
 *   a key with fewer than `PDF_VOLUME_SPLIT.minGroupSheets` sheets in the volume stays with the run
 *   before it (after it when it leads). Both get a note. General is always its own file (VS3).
 * - **Pages without a key** go with the run before them; leading ones (a cover without a number)
 *   with General when the volume has it, else with the first run.
 * - **One file per key (VS10):** a key in separate runs is one group, its pages in volume order.
 * - **Confirmation:** a bookmark named for a discipline ("STRUCTURAL", from the file's outline when
 *   passed, or the document's own outline made by hand) that opens a page of another group gives
 *   that group a note. The cover sheet's index table (the `tables` pass) is not compared yet.
 * - **A candidate** has two or more groups, the `sheet` pass current on every page, and is a
 *   drawing set (`isDrawingSet`'s rule); while the sheet pass is still going the state is
 *   `indexing` and there are no groups.
 * - **Work (VS5):** `volumeHasWork`; a volume with work is `blocked: 'work'`.
 */
import { PDF_VOLUME_SPLIT } from '../../config/pdf-policy'
import type { PdfBookmark } from '../../integrations/pdf'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  isSetDiscipline,
  type SetDiscipline,
  UDS_DESIGNATORS,
} from '../../persistence/set-disciplines'
import { findingRefs } from '../../persistence/set-findings'
import type { DocumentIndex, IndexedSheet } from '../drawing-index/index-view'
import { disciplineOf } from '../drawing-index/passes'
import type { PdfDocument } from '../model/document'
import { isUntouchedImport } from '../model/imported'

/** One file of a split, as the review lists it. */
export interface VolumeSplitGroup {
  /** The designator's discipline ('general', 'fire alarm') or a prefix ('prefix:AV'). */
  key: string
  /** The new file's name: "Vol 2 – Fire alarm". */
  name: string
  /** The member discipline the new file gets (`other` for a prefix outside the UDS list). */
  discipline: SetDiscipline
  /** In volume order. */
  pageIds: string[]
  /** The first and last sheet number of its pages, in volume order: 'E-001', 'E-604'. */
  firstSheet: string
  lastSheet: string
  /** 'A-501 on page 90 kept here (1 stray sheet)'. */
  notes: string[]
}

export interface VolumeSplit {
  state: 'indexing' | 'ready'
  /** In volume order (by each group's first page); none while indexing. */
  groups: VolumeSplitGroup[]
  /** VS5: the volume carries work, so it cannot be split yet. */
  blocked?: 'work'
}

export interface VolumeSplitOptions {
  /** The project holding the volume: its findings and sheet links count as work (VS5). */
  project?: ProjectDocument | null
  /** The file's bookmarks (not saved: read from the PDF), to confirm the boundaries. */
  bookmarks?: readonly PdfBookmark[]
  /** The index's run of the PDF is going (pages yet to be read). */
  indexing?: boolean
  /** The file's page labels by source page index, so labels set by hand count as work. */
  fileLabels?: readonly (string | null)[]
}

const SHEET_PREFIX = /^([A-Z]+)[-\s._]*\d/

/**
 * A sheet number's key (see the file comment), or null. The designator and its modifier letters
 * are read by `disciplineOf` (`udsDisciplineOf`, with `UDS_MODIFIERS`), the one rule members'
 * disciplines follow too, so "AV-101" is `prefix:AV` here and Other on a member.
 */
export function volumeKeyOf(sheetNumber: string | null | undefined): string | null {
  const number = sheetNumber?.trim().toUpperCase()
  if (!number) return null
  const letters = SHEET_PREFIX.exec(number)?.[1]
  if (!letters) return null
  return disciplineOf(letters) ?? `prefix:${letters}`
}

/** The member discipline of a key: the designator's where the list has it, else `other`. */
export function volumeKeyDiscipline(key: string): SetDiscipline {
  if (key.startsWith('prefix:')) return 'other'
  const value = key.replace(/ /g, '-')
  return isSetDiscipline(value) ? value : 'other'
}

/** A key as a file name reads it: 'Fire alarm', 'AV'. */
export function volumeKeyLabel(key: string): string {
  if (key.startsWith('prefix:')) return key.slice('prefix:'.length)
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/** A sheet number the index read with confidence; null otherwise. */
const readNumber = (sheet: IndexedSheet | undefined): string | null => {
  if (!sheet || (sheet.confidence !== 'high' && sheet.confidence !== 'medium')) return null
  return sheet.sheetNumber?.trim() || null
}

/** `isDrawingSet`'s rule over the stored sheets: a sheet number in a title block on most pages. */
const isDrawingSetIndex = (sheets: readonly IndexedSheet[]): boolean =>
  sheets.length > 0 &&
  sheets.filter((sheet) => sheet.titleBlockMm && sheet.sheetNumber).length > sheets.length / 2

const strayNote = (sheet: string, pageNumber: number) =>
  `${sheet} on page ${pageNumber} kept here (1 stray sheet)`

interface PageRead {
  pageId: string
  pageNumber: number
  sheet: string | null
  key: string | null
  /** The key the page goes with; null until unkeyed pages are placed. */
  group: string | null
  stray: boolean
}

/** The split `document` would get, or null when it is not a candidate (see the file comment). */
export function volumeSplitOf(
  document: PdfDocument,
  index: DocumentIndex,
  options: VolumeSplitOptions = {},
): VolumeSplit | null {
  const sheets = index.sheets
  const byPage = new Map((sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
  if (!sheets || document.pages.some((page) => !byPage.has(page.id)))
    return options.indexing || index.state === 'partial' ? { state: 'indexing', groups: [] } : null
  if (!isDrawingSetIndex(sheets)) return null

  const reads: PageRead[] = document.pages.map((page, i) => {
    const sheet = readNumber(byPage.get(page.id))
    const key = volumeKeyOf(sheet)
    return { pageId: page.id, pageNumber: i + 1, sheet, key, group: key, stray: false }
  })
  const groups = groupPages(reads)
  if (groups.length < 2) return null

  const name = volumeName(document)
  const result: VolumeSplitGroup[] = groups.map(({ key, pages }) => {
    const numbered = pages.filter((page) => page.sheet)
    return {
      key,
      name: `${name} – ${volumeKeyLabel(key)}`,
      discipline: volumeKeyDiscipline(key),
      pageIds: pages.map((page) => page.pageId),
      firstSheet: numbered[0]?.sheet ?? '',
      lastSheet: numbered.at(-1)?.sheet ?? '',
      notes: pages.flatMap((page) =>
        page.stray && page.sheet ? [strayNote(page.sheet, page.pageNumber)] : [],
      ),
    }
  })
  addOutlineNotes(document, result, reads, options.bookmarks ?? [])
  const blocked = volumeHasWork(document, options.project, { fileLabels: options.fileLabels })
  return { state: 'ready', groups: result, ...(blocked ? { blocked: 'work' as const } : {}) }
}

/** The pages by group, the groups in order of their first page (see the file comment). */
function groupPages(reads: PageRead[]): { key: string; pages: PageRead[] }[] {
  const keyed = reads.filter((page) => page.key !== null)
  if (!keyed.length) return []

  // A run of one between two runs of the same other key joins them (VS4).
  const runs: PageRead[][] = []
  for (const page of keyed) {
    const last = runs.at(-1)
    if (last && last[0].key === page.key) last.push(page)
    else runs.push([page])
  }
  for (let r = 1; r < runs.length - 1; r++) {
    const [page] = runs[r]
    const around = runs[r - 1][0].key
    if (runs[r].length === 1 && page.key !== 'general' && around === runs[r + 1][0].key) {
      page.group = around
      page.stray = true
    }
  }

  // A key with too few sheets in the volume stays with the run around it (VS4, VS9).
  const counts = new Map<string, number>()
  for (const page of keyed)
    if (!page.stray) counts.set(page.key ?? '', (counts.get(page.key ?? '') ?? 0) + 1)
  for (const page of keyed)
    if (
      !page.stray &&
      page.key !== 'general' &&
      (counts.get(page.key ?? '') ?? 0) < PDF_VOLUME_SPLIT.minGroupSheets
    ) {
      page.group = null
      page.stray = true
    }

  // Pages without a group follow the page before; leading ones go with General, else the first.
  let previous: string | null = null
  const leading: PageRead[] = []
  for (const page of reads) {
    if (page.group === null) {
      if (previous === null) leading.push(page)
      else page.group = previous
    }
    previous = page.group
  }
  const placed = reads.filter((page) => page.group !== null)
  if (!placed.length) return []
  const first = placed.some((page) => page.group === 'general') ? 'general' : placed[0].group
  for (const page of leading) page.group = first

  const byKey = new Map<string, PageRead[]>()
  for (const page of reads) {
    const key = page.group ?? ''
    const pages = byKey.get(key) ?? []
    pages.push(page)
    byKey.set(key, pages)
  }
  return [...byKey].map(([key, pages]) => ({ key, pages }))
}

/** The volume's name without its extension: "Vol 2". */
const volumeName = (document: PdfDocument) =>
  document.name.replace(/\.pdf$/i, '').trim() || document.name

// ── Confirmation by the outline ──────────────────────────────────────────────────────────────

/** The UDS disciplines by name ('structural', 'fire alarm'), as a bookmark may name one. */
const UDS_NAMES: ReadonlySet<string> = new Set(
  [...UDS_DESIGNATORS.values()].filter((name) => name !== 'other' && name !== 'sketch'),
)

/** The discipline a bookmark's title names ("STRUCTURAL", "Fire Alarm Drawings"), or null. */
function disciplineNamed(title: string): string | null {
  const words = title
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .replace(/ (drawings|sheets|plans|series|set)$/, '')
  return UDS_NAMES.has(words) ? words : null
}

function addOutlineNotes(
  document: PdfDocument,
  groups: VolumeSplitGroup[],
  reads: readonly PageRead[],
  bookmarks: readonly PdfBookmark[],
): void {
  const bySource = new Map(document.pages.map((page) => [page.sourceIndex, page.id]))
  const entries: { title: string; pageId: string | undefined }[] = bookmarks.map((mark) => ({
    title: mark.title,
    pageId: mark.pageIndex === null ? undefined : bySource.get(mark.pageIndex),
  }))
  // The document's own outline made by hand (Auto-setup's entries are read from the index).
  const outline = document.records.outline ?? []
  outline.forEach((entry, i) => {
    if (entry.autoSetup) return
    let pageId = entry.pageId
    // A heading opens the page of its first entry below it.
    for (let j = i + 1; !pageId && j < outline.length && outline[j].depth > entry.depth; j++)
      pageId = outline[j].pageId
    entries.push({ title: entry.title, pageId: pageId ?? undefined })
  })

  const readOf = new Map(reads.map((page) => [page.pageId, page]))
  for (const { title, pageId } of entries) {
    const named = disciplineNamed(title)
    const page = pageId ? readOf.get(pageId) : undefined
    if (!named || !page) continue
    const group = groups.find((item) => item.pageIds.includes(page.pageId))
    if (!group || group.key === named) continue
    const sheet = page.sheet ? ` (${page.sheet})` : ''
    const note = `The bookmark “${title.trim()}” opens page ${page.pageNumber}${sheet}`
    if (!group.notes.includes(note)) group.notes.push(note)
  }
}

// ── Work (VS5) ───────────────────────────────────────────────────────────────────────────────

/**
 * Whether the volume carries work a split would leave behind (VS5): markups (takeoff items and
 * links are markups) other than the file's own untouched annotations, calibrations, page versions,
 * page labels set by hand (only known when `fileLabels` are passed: else a label may be the file's
 * and is not counted), and in `project`, findings or sheet links naming the document. What
 * Auto-setup made (the `autoSetup` mark) does not count: it is offered again on the split files.
 */
export function volumeHasWork(
  document: PdfDocument,
  project?: ProjectDocument | null,
  options: { fileLabels?: readonly (string | null)[] } = {},
): boolean {
  const records = document.records
  if (records.markups.some((markup) => !markup.autoSetup && !isUntouchedImport(markup))) return true
  if (records.calibrations.some((calibration) => !calibration.autoSetup)) return true
  if (document.pageVersions?.length) return true
  const fileLabels = options.fileLabels
  if (
    fileLabels &&
    document.pages.some(
      (page, i) =>
        !page.autoSetup &&
        page.label !== String(i + 1) &&
        page.label !== String(page.sourceIndex + 1) &&
        page.label !== (fileLabels[page.sourceIndex] ?? undefined),
    )
  )
    return true
  if (!project) return false
  const id = document.documentId
  if (
    project.sheetLinks?.some(
      (link) => link.pdf.documentId === id || (link.kind === 'sheet' && link.to.documentId === id),
    )
  )
    return true
  return !!project.findings?.some(
    (finding) =>
      ((finding.kind === 'note' || finding.kind === 'exclusion') &&
        finding.scope.documentId === id) ||
      findingRefs(finding).some(({ ref }) => ref.documentId === id),
  )
}

// ── Member disciplines ───────────────────────────────────────────────────────────────────────

/**
 * The member disciplines of a volume's sheets (`ProjectMember.disciplines`, VS11): each distinct
 * one, the most frequent first (ties in order of their first sheet).
 */
export function volumeDisciplinesOf(index: Pick<DocumentIndex, 'sheets'>): SetDiscipline[] {
  const counts = new Map<SetDiscipline, number>()
  for (const sheet of index.sheets ?? []) {
    const key = volumeKeyOf(readNumber(sheet))
    if (!key) continue
    const discipline = volumeKeyDiscipline(key)
    counts.set(discipline, (counts.get(discipline) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([discipline]) => discipline)
}
