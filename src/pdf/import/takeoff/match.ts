/**
 * Matching a takeoff package's pages to the PDFs the user adds. Pure: the Import takeoff dialog and
 * the agent tool `import_takeoff` share it.
 *
 * Pre-matching, in this order, a page taken by the first rule that finds it:
 *
 * 1. **File name**: the page's drawing file name without its extension is the added PDF's
 *    (`Stairs - A500-A509.tif` and `Stairs - A500-A509.pdf`): the drawing's page (`drawingPageIndex`).
 * 2. **Numbered image**: OST converts a PDF to one image per page named `<pdf>(<n>).tif`; with
 *    `<pdf>` the added PDF's name, page `n` (from 1).
 * 3. **Sheet number**: a sheet number in the page's name or its drawing's file name (`A201`,
 *    `S202.1`) that is the page label of exactly one page of the added PDFs. Page labels are the
 *    PDF's own `/PageLabels` (or a library PDF's labels, which Detect page labels may have set);
 *    the drawing index is not read here.
 *
 * The rest is chosen by hand: a page per row, or a whole drawing group (the numbered images of one
 * PDF, or one multi-page drawing) onto one added PDF by page number (`matchDrawingGroup`). A page
 * with no match imports onto a blank page of its paper size.
 */
import type { PkgPage, TakeoffPackage } from '../../../import/takeoff-package'
import type { PdfPageRotation } from '../../model/document'
import type { TakeoffMatches, TakeoffPageMatch } from './plan'

/** A page of an added PDF as matching reads it. */
export interface TakeoffMatchPage {
  /** The page label, or null when the file gives none. */
  label: string | null
  /** The unrotated page size in mm and its `/Rotate`. */
  widthMm: number
  heightMm: number
  rotation: PdfPageRotation
}

/** A PDF the user added (a picked file or a library PDF). */
export interface TakeoffMatchFile {
  fileId: string
  fileName: string
  pages: readonly TakeoffMatchPage[]
}

export type TakeoffMatchReason = 'file-name' | 'numbered-image' | 'sheet-number' | 'by-hand'

export const TAKEOFF_MATCH_REASON_LABELS: Record<TakeoffMatchReason, string> = {
  'file-name': 'File name',
  'numbered-image': 'Image number',
  'sheet-number': 'Sheet number',
  'by-hand': 'By hand',
}

export interface TakeoffPageChoice {
  fileId: string
  /** From 0. */
  pageIndex: number
  reason: TakeoffMatchReason
}

/** Page key → its choice; null or absent: a blank page. */
export type TakeoffPageChoices = ReadonlyMap<string, TakeoffPageChoice | null>

/** The file name without its extension, lower case, trimmed. */
export const fileStem = (name: string): string =>
  name
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .trim()
    .toLowerCase()

/** `Block 12E(3).tif` → `{ base: 'block 12e', number: 3 }`; null for a name without `(n)`. */
export function numberedImage(fileName: string): { base: string; number: number } | null {
  const match = /^(.*?)\s*\((\d{1,4})\)$/.exec(fileStem(fileName))
  if (!match || !match[1]) return null
  const number = Number(match[2])
  return number >= 1 ? { base: match[1].trim(), number } : null
}

const SHEET_TOKEN = /(?<![A-Z0-9])([A-Z]{1,3})[-\s]?(\d{1,4}(?:\.\d{1,3})?[A-Z]?)(?![A-Z0-9])/gi

/**
 * The sheet numbers in `text`, normalized (`a-201` → `A201`): a letter prefix and a number of two
 * digits or more or with a dot (`A1.1`), so level names (`L1`) are not taken for sheets.
 */
export function sheetNumbers(text: string | null | undefined): string[] {
  if (!text) return []
  const found = new Set<string>()
  // Two digits or a dot: "L1" and "B2" name levels more often than sheets.
  for (const match of text.matchAll(SHEET_TOKEN))
    if (/\d\d|\./.test(match[2])) found.add(`${match[1]}${match[2]}`.toUpperCase())
  return [...found]
}

/** A sheet number that is the whole label (`S-202.1`), or null. */
function labelSheetNumber(label: string | null): string | null {
  if (!label) return null
  const numbers = sheetNumbers(label)
  return numbers.length === 1 && label.replace(/[\s-]/g, '').length <= numbers[0].length + 1
    ? numbers[0]
    : null
}

/** Pre-matches every page it can (rules above); pages it cannot are absent. */
export function preMatchTakeoffPages(
  pkg: Pick<TakeoffPackage, 'pages' | 'drawings'>,
  files: readonly TakeoffMatchFile[],
): Map<string, TakeoffPageChoice> {
  const drawings = new Map(pkg.drawings.map((drawing) => [drawing.key, drawing]))
  const byStem = new Map<string, TakeoffMatchFile>()
  for (const file of files)
    if (!byStem.has(fileStem(file.fileName))) byStem.set(fileStem(file.fileName), file)
  // Sheet numbers that label exactly one page of the added files.
  const bySheet = new Map<string, { fileId: string; pageIndex: number } | null>()
  for (const file of files)
    file.pages.forEach((page, pageIndex) => {
      const sheet = labelSheetNumber(page.label)
      if (!sheet) return
      bySheet.set(sheet, bySheet.has(sheet) ? null : { fileId: file.fileId, pageIndex })
    })
  const choices = new Map<string, TakeoffPageChoice>()
  for (const page of pkg.pages) {
    const drawing = page.drawingKey ? drawings.get(page.drawingKey) : undefined
    const choice = drawing ? byDrawingName(page, drawing.fileName, byStem) : null
    if (choice) {
      choices.set(page.key, choice)
      continue
    }
    const names = [page.name, drawing ? fileStem(drawing.fileName) : null]
    for (const sheet of names.flatMap((name) => sheetNumbers(name))) {
      const hit = bySheet.get(sheet)
      if (hit) {
        choices.set(page.key, { ...hit, reason: 'sheet-number' })
        break
      }
    }
  }
  return choices
}

function byDrawingName(
  page: PkgPage,
  drawingFileName: string,
  byStem: ReadonlyMap<string, TakeoffMatchFile>,
): TakeoffPageChoice | null {
  const same = byStem.get(fileStem(drawingFileName))
  if (same && page.drawingPageIndex < same.pages.length)
    return { fileId: same.fileId, pageIndex: page.drawingPageIndex, reason: 'file-name' }
  const numbered = numberedImage(drawingFileName)
  const base = numbered ? byStem.get(numbered.base) : undefined
  if (numbered && base && page.drawingPageIndex === 0 && numbered.number <= base.pages.length)
    return { fileId: base.fileId, pageIndex: numbered.number - 1, reason: 'numbered-image' }
  return null
}

/**
 * The package's drawings in groups for matching a whole group to one PDF: the numbered images of
 * one PDF (`Block 12E(1).tif` … `(15)`) are one group, any other drawing its own; pages with no
 * drawing are left out. In the order of the first page of each group.
 */
export interface TakeoffDrawingGroup {
  key: string
  /** "Block 12E(1…15).tif", or the drawing's file name. */
  label: string
  /** The group's pages with the page of the PDF each one is, from 0. */
  pages: { pageKey: string; pageIndex: number }[]
}

export function takeoffDrawingGroups(
  pkg: Pick<TakeoffPackage, 'pages' | 'drawings'>,
): TakeoffDrawingGroup[] {
  const drawings = new Map(pkg.drawings.map((drawing) => [drawing.key, drawing]))
  const groups = new Map<string, TakeoffDrawingGroup & { numbers: number[]; extension: string }>()
  for (const page of pkg.pages) {
    const drawing = page.drawingKey ? drawings.get(page.drawingKey) : undefined
    if (!drawing) continue
    const numbered = page.drawingPageIndex === 0 ? numberedImage(drawing.fileName) : null
    const key = numbered ? `numbered:${numbered.base}` : `drawing:${drawing.key}`
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        label: drawing.fileName,
        pages: [],
        numbers: [],
        extension: /\.[a-z0-9]{1,5}$/i.exec(drawing.fileName)?.[0] ?? '',
      }
      groups.set(key, group)
    }
    group.pages.push({
      pageKey: page.key,
      pageIndex: numbered ? numbered.number - 1 : page.drawingPageIndex,
    })
    if (numbered) group.numbers.push(numbered.number)
  }
  return [...groups.values()].map(({ numbers, extension, ...group }) => {
    if (numbers.length < 2) return group
    const base = /^(.*?)\s*\(\d+\)\.[a-z0-9]+$/i.exec(group.label)?.[1] ?? group.label
    return {
      ...group,
      label: `${base}(${Math.min(...numbers)}…${Math.max(...numbers)})${extension}`,
    }
  })
}

/** Every page of `group` matched by number to `file` (pages past its end are left out). */
export function matchDrawingGroup(
  group: TakeoffDrawingGroup,
  file: TakeoffMatchFile,
): Map<string, TakeoffPageChoice> {
  const choices = new Map<string, TakeoffPageChoice>()
  for (const page of group.pages)
    if (page.pageIndex < file.pages.length)
      choices.set(page.pageKey, {
        fileId: file.fileId,
        pageIndex: page.pageIndex,
        reason: 'by-hand',
      })
  return choices
}

/** The builder's matches of the choices: each with its PDF page's geometry. */
export function takeoffMatchesOf(
  choices: TakeoffPageChoices,
  files: readonly TakeoffMatchFile[],
): TakeoffMatches {
  const byId = new Map(files.map((file) => [file.fileId, file]))
  const out = new Map<string, TakeoffPageMatch>()
  for (const [pageKey, choice] of choices) {
    if (!choice) continue
    const page = byId.get(choice.fileId)?.pages[choice.pageIndex]
    if (!page) continue
    out.set(pageKey, {
      fileId: choice.fileId,
      pageIndex: choice.pageIndex,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: page.rotation,
    })
  }
  return out
}

/** How many pages of the package carry anything to place (takeoff, annotations or totals). */
export function takeoffPageContent(
  pkg: Pick<TakeoffPackage, 'markups' | 'annotations'>,
): Map<string, { markups: number; annotations: number }> {
  const content = new Map<string, { markups: number; annotations: number }>()
  const of = (key: string) => {
    let entry = content.get(key)
    if (!entry) {
      entry = { markups: 0, annotations: 0 }
      content.set(key, entry)
    }
    return entry
  }
  for (const markup of pkg.markups) of(markup.pageKey).markups++
  for (const annotation of pkg.annotations) of(annotation.pageKey).annotations++
  return content
}
