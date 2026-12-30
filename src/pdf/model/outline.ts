/**
 * The document's own outline (PDF schema 36): `records.outline`, present only with at least one
 * entry. It sits beside the file's outline (read from the PDF, never saved): the Bookmarks section
 * shows it as its own branch and Export writes it to `/Outlines` as its own top-level branch, the
 * file's bookmarks unchanged.
 *
 * Entries are flat, in outline order, each with its depth from 0 (as `PdfBookmark`): an entry's
 * children follow it directly at a greater depth. Auto-setup's Sheets branch carries
 * `autoSetup` marks (`auto-setup-mark.ts`).
 */
import type { PdfBox } from '../../integrations/pdf'
import {
  isFiniteNumber,
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { autoSetupMarkErrors, type PdfAutoSetupMark } from './auto-setup-mark'

export interface PdfOutlineEntry {
  id: string
  title: string
  /** The page it opens; null for a heading. A page since removed opens nothing. */
  pageId: string | null
  /** The region of the page it fits to the window (PDF `/FitR`); absent: the whole page. */
  regionMm?: PdfBox
  /** From 0; at most one more than the entry before it (0 for the first). */
  depth: number
  /** Set when Auto-setup made it (its bookmarks step); a hand edit clears it. */
  autoSetup?: PdfAutoSetupMark
}

const ENTRY_KEYS = keysOf<PdfOutlineEntry>()([
  'id',
  'title',
  'pageId',
  'regionMm',
  'depth',
  'autoSetup',
])

const isBox = (value: unknown): value is PdfBox =>
  isPlainObject(value) &&
  isFiniteNumber(value.minX) &&
  isFiniteNumber(value.minY) &&
  isFiniteNumber(value.maxX) &&
  isFiniteNumber(value.maxY) &&
  value.maxX > value.minX &&
  value.maxY > value.minY

/** The errors of a saved `records.outline` (absent is valid; present needs an entry). */
export function outlineErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0)
    return ['The document’s outline needs a list of at least one entry, or none.']
  const errors: string[] = []
  const ids = new Set<string>()
  let previousDepth = -1
  value.forEach((entry: unknown, index) => {
    const where = `Outline entry ${index + 1}`
    if (!isPlainObject(entry)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(entry, ENTRY_KEYS).map(
        (key) => `${where} has an unsupported field "${key}".`,
      ),
    )
    if (!isSafeId(entry.id) || ids.has(entry.id)) errors.push(`${where} needs a unique id.`)
    else ids.add(entry.id)
    if (!isNonBlankText(entry.title)) errors.push(`${where} needs a title.`)
    if (entry.pageId !== null && !isSafeId(entry.pageId))
      errors.push(`${where} needs a page id or null.`)
    if (entry.regionMm !== undefined && (!isBox(entry.regionMm) || entry.pageId === null))
      errors.push(`${where} needs its region as a box on its page.`)
    const depth = entry.depth
    if (!Number.isInteger(depth) || (depth as number) < 0 || (depth as number) > previousDepth + 1)
      errors.push(`${where} needs a depth from 0, at most one below the entry before it.`)
    else previousDepth = depth as number
    if (entry.autoSetup !== undefined) errors.push(...autoSetupMarkErrors(entry.autoSetup, where))
  })
  return errors
}
