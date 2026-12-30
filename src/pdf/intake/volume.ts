/**
 * Reading a received volume at intake: what it is and how it is cut into sheet files. Pure
 * functions over page sizes and text runs (page mm, `src/integrations/pdf/text.ts`), so the
 * browser, the desktop app and the unit tests read the same.
 *
 * - **Drawings or spec book** (`classifyVolume`): a volume of large sheets is drawings without
 *   reading its text; a document-sized one (Letter, A4) is a spec book when the section footer
 *   `NNNNNN - n` is on enough sampled pages, or its pages are dense text. The person may override.
 * - **Spec sections** (`specSections`, SH5: per section, never per page): pages grouped by the
 *   section number of their footer ("092900 - 3", "09 29 00 - 3"); a page without a footer joins
 *   the section before it (covers and dividers), leading ones the front matter (no number).
 * - **Drawing sheets** (`readVolumeSheets`): the sheet pass (`listSheets`, title blocks by page
 *   size) run over **this volume's** pages, not across the project (measured on 100 Main: 45 of
 *   786 numbers read across the bindings, 734 per binding); a page it reads no number on is read
 *   alone, then by its own page label.
 */
import { PDF_INTAKE } from '../../config/pdf-policy'
import type { PdfTextRun } from '../../integrations/pdf'
import { type SetDiscipline, sheetNumberDiscipline } from '../../persistence/set-disciplines'
import {
  listSheets,
  type SheetPageText,
  type SheetRead,
  type TitleBlockLayout,
} from '../drawing/title-block'
import { ownLabel } from '../project/slip-sheet-plan'

/** What a received volume holds. */
export type VolumeKind = 'drawings' | 'specs'

/** A page's unrotated size, mm. */
export interface VolumePageSize {
  widthMm: number
  heightMm: number
}

/** One page's text as intake reads it (`PdfTextPage`: its index in the volume from 0). */
export interface VolumeTextPage extends VolumePageSize {
  pageIndex: number
  runs: readonly PdfTextRun[]
}

export interface VolumeClassification {
  kind: VolumeKind
  /** Why: the person's choice, the page sizes, the section footers, or the text density. */
  reason: 'override' | 'page-size' | 'footer' | 'text-density' | 'no-footer'
  /** Share of document-sized pages. */
  documentShare: number
  /** Share of sampled pages with a section footer (absent: no text was read). */
  footerShare?: number
}

/** Whether a page is document-sized (`PDF_INTAKE.documentPageMaxMm`). */
export const isDocumentPage = (page: VolumePageSize): boolean =>
  Math.max(page.widthMm, page.heightMm) <= PDF_INTAKE.documentPageMaxMm

/** The share of document-sized pages of a volume. */
export const documentPageShare = (pages: readonly VolumePageSize[]): number =>
  pages.length ? pages.filter(isDocumentPage).length / pages.length : 0

/** Whether classifying `pages` needs a text sample (they are mostly document-sized). */
export const needsTextSample = (pages: readonly VolumePageSize[]): boolean =>
  documentPageShare(pages) >= PDF_INTAKE.documentPageShare

/** The pages read for the sample: the first ones, then spread over the rest; ascending. */
export function samplePageIndices(
  pageCount: number,
  count: number = PDF_INTAKE.samplePages,
): number[] {
  if (pageCount <= count) return Array.from({ length: pageCount }, (_, i) => i)
  const head = Math.ceil(count / 3)
  const picked = new Set<number>(Array.from({ length: head }, (_, i) => i))
  const rest = count - head
  for (let i = 0; i < rest; i++)
    picked.add(head + Math.floor(((i + 0.5) * (pageCount - head)) / rest))
  return [...picked].sort((a, b) => a - b)
}

const characters = (runs: readonly PdfTextRun[]) => {
  let count = 0
  for (const run of runs) count += run.text.replace(/[^\p{L}\p{N}]/gu, '').length
  return count
}

/**
 * Whether the volume is drawings or a spec book (see the file comment): `sample` is the text of
 * sampled pages (`samplePageIndices`), read only when `needsTextSample`; null when not read.
 */
export function classifyVolume(
  pages: readonly VolumePageSize[],
  sample: readonly VolumeTextPage[] | null,
  override?: VolumeKind,
): VolumeClassification {
  const documentShare = documentPageShare(pages)
  if (override) return { kind: override, reason: 'override', documentShare }
  if (documentShare < PDF_INTAKE.documentPageShare || !sample?.length)
    return { kind: 'drawings', reason: 'page-size', documentShare }
  const footerShare = sample.filter((page) => specFooterOf(page)).length / sample.length
  if (footerShare >= PDF_INTAKE.specFooterShare)
    return { kind: 'specs', reason: 'footer', documentShare, footerShare }
  const dense =
    sample.filter((page) => characters(page.runs) >= PDF_INTAKE.textDensePageCharacters).length /
    sample.length
  return dense > 0.5
    ? { kind: 'specs', reason: 'text-density', documentShare, footerShare }
    : { kind: 'drawings', reason: 'no-footer', documentShare, footerShare }
}

// ── Spec sections ─────────────────────────────────────────────────────────────────────────────

/** A section number in a footer, "092900", "09 29 00", "092900.13", then " - ", the page in it. */
const FOOTER = /(?:^|[^\d.])(\d{2} ?\d{2} ?\d{2}(?:\.\d{2})?)\s*[-–—]\s*(\d{1,3})(?![\d.])/g
/** "SECTION 09 29 00 - GYPSUM BOARD" at the start of a section. */
const HEADING = /\bSECTION\s+(\d{2} ?\d{2} ?\d{2}(?:\.\d{2})?)\s*[-–—:]?\s*(.+)$/i
/** The footer band: the bottom (or top) share of the page the footer is looked for in first. */
const BAND = 0.12

/** A section number as stored: its digits ("092900"), with a level two suffix (".13"). */
export const normalizeSectionNumber = (text: string): string => text.replace(/\s+/g, '')

/** The page's lines: runs joined until one ends a line, in the order pdf.js gives them. */
function lines(runs: readonly PdfTextRun[]): { text: string; y: number }[] {
  const out: { text: string; y: number }[] = []
  let text = ''
  let y = 0
  for (const run of runs) {
    if (!text) y = run.boxMm.minY
    text += run.text
    if (run.endsLine) {
      if (text.trim()) out.push({ text: text.replace(/\s+/g, ' ').trim(), y })
      text = ''
    } else text += ' '
  }
  if (text.trim()) out.push({ text: text.replace(/\s+/g, ' ').trim(), y })
  return out
}

/** A section's footer: its number, the page in it, and the title printed before the number. */
export interface SpecFooter {
  section: string
  page: number
  /** "GYPSUM BOARD" of "GYPSUM BOARD 092900 - 3"; null when the line has none. */
  title: string | null
}

/** The title before the number on a footer line, or null. */
const footerTitle = (before: string): string | null => {
  const title = before.replace(/[\s\-–—:|]+$/, '').trim()
  return /\p{L}{3}/u.test(title) && title.length <= 120 ? title : null
}

/** The section footer of a page (its section and the page in it), or null. */
export function specFooterOf(page: VolumeTextPage): SpecFooter | null {
  const all = lines(page.runs)
  const band = page.heightMm * BAND
  const bottom = all.filter((line) => line.y <= band)
  const top = all.filter((line) => line.y >= page.heightMm - band)
  for (const group of [bottom, top]) {
    // The lowest line first: the footer is the page's last line.
    const ordered = group === bottom ? [...group].sort((a, b) => a.y - b.y) : group
    for (const line of ordered) {
      const found = [...line.text.matchAll(FOOTER)].at(-1)
      if (found)
        return {
          section: normalizeSectionNumber(found[1]!),
          page: Number(found[2]),
          title: footerTitle(line.text.slice(0, found.index! + found[0].indexOf(found[1]!))),
        }
    }
  }
  return null
}

/** One spec section of a volume: its pages in order. */
export interface SpecSection {
  /** "092900"; null for the front matter before the first section. */
  number: string | null
  title: string | null
  sourceIndexes: number[]
}

const cleanTitle = (title: string) =>
  title
    .replace(/\s+PART\s+1\b.*$/i, '')
    .replace(/\s+(?:END OF SECTION|PAGE \d+).*$/i, '')
    .trim()
    .slice(0, 120) || null

/**
 * The section's title: printed before the number on its footer ("GYPSUM BOARD 092900 - 1"), else
 * from its "SECTION 092900 - TITLE" heading, or null.
 */
function sectionTitle(pages: readonly VolumeTextPage[], number: string): string | null {
  for (const page of pages.slice(0, 3)) {
    const footer = specFooterOf(page)
    if (footer?.section === number && footer.title) return footer.title
  }
  for (const page of pages.slice(0, 2))
    for (const line of lines(page.runs)) {
      const found = HEADING.exec(line.text)
      if (found && normalizeSectionNumber(found[1]!) === number) return cleanTitle(found[2]!)
    }
  return null
}

/**
 * The volume's sections (SH5): `pages` in volume order (every page of the volume). A section is
 * the run of pages whose footer names it, with the pages without a footer after them.
 */
export function specSections(pages: readonly VolumeTextPage[]): SpecSection[] {
  const sections: (SpecSection & { pages: VolumeTextPage[] })[] = []
  for (const page of pages) {
    const footer = specFooterOf(page)
    const current = sections.at(-1)
    if (current && (!footer || footer.section === current.number)) {
      current.sourceIndexes.push(page.pageIndex)
      current.pages.push(page)
    } else
      sections.push({
        number: footer?.section ?? null,
        title: null,
        sourceIndexes: [page.pageIndex],
        pages: [page],
      })
  }
  return sections.map(({ pages: own, ...section }) => ({
    ...section,
    title: section.number ? sectionTitle(own, section.number) : null,
  }))
}

// ── Drawing sheets ─────────────────────────────────────────────────────────────────────────────

/** One page of a drawing volume as the sheet pass read it. */
export interface VolumeSheet {
  sourceIndex: number
  number: string | null
  title: string | null
  discipline: SetDiscipline | null
  /** Where the number came from: the volume's sheet pass, the page read alone, its page label. */
  from: 'volume' | 'page' | 'label' | null
  /** The page's sheet reading (for the drawing index's `sheet` entry), and its title blocks. */
  read: SheetRead
  layouts: readonly TitleBlockLayout[]
}

const pageText = (page: VolumeTextPage, index: number): SheetPageText => ({
  pageId: `v${page.pageIndex}`,
  number: index + 1,
  widthMm: page.widthMm,
  heightMm: page.heightMm,
  runs: page.runs,
})

/**
 * Every page's sheet number, title and discipline (see the file comment): `pages` are every page
 * of the volume in order, `labels` the volume's own page labels (null: none).
 */
export function readVolumeSheets(
  pages: readonly VolumeTextPage[],
  labels: readonly string[] | null = null,
): VolumeSheet[] {
  const index = listSheets(pages.map(pageText))
  return pages.map((page, i) => {
    let read = index.sheets[i]!
    let layouts: readonly TitleBlockLayout[] = index.layouts
    let from: VolumeSheet['from'] = read.sheetNumber ? 'volume' : null
    if (!read.sheetNumber) {
      const alone = listSheets([pageText(page, i)])
      if (alone.sheets[0]?.sheetNumber) {
        read = { ...alone.sheets[0], pageId: read.pageId, number: read.number }
        layouts = alone.layouts
        from = 'page'
      }
    }
    let number = read.sheetNumber?.text.trim() || null
    if (!number) {
      number = ownLabel(labels?.[page.pageIndex] ?? null, page.pageIndex)
      if (number) from = 'label'
    }
    return {
      sourceIndex: page.pageIndex,
      number,
      title: read.title?.text.trim() || null,
      discipline: number ? sheetNumberDiscipline(number) : null,
      from,
      read,
      layouts,
    }
  })
}
