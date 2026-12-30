/**
 * The sheet furniture of an open set: read once from a few sheets spread over it
 * (`PDF_SHEET_FURNITURE.sampleSheets`) when something first asks, kept for the session against
 * those sheets, so a new revision of one reads again. Nothing is stored.
 */
import { PDF_SHEET_FURNITURE } from '../../config/pdf-policy'
import type { PageLinework } from '../../integrations/pdf/linework'
import { readSheetFurniture, type SheetFurniture } from '../drawing/sheet-furniture'

export type SheetLinework = (pageId: string) => Promise<PageLinework | null>
type Pages = readonly { id: string }[]

/** Sets kept; a project keeps a tab or two open. */
const KEPT_SETS = 8
const reads = new Map<string, Promise<SheetFurniture | null>>()
const done = new Map<string, SheetFurniture | null>()
/** Sets some of whose sheets could not be read: an inspection asks again, a snap query does not. */
const unread = new Set<string>()
const samples = new WeakMap<Pages, string[]>()

/** The sheets read: spread over the set, so that they differ as much as they can. */
function sampleOf(pages: Pages): string[] {
  let sample = samples.get(pages)
  if (!sample) {
    const K = Math.min(PDF_SHEET_FURNITURE.sampleSheets, pages.length)
    sample =
      pages.length < PDF_SHEET_FURNITURE.minSheets
        ? []
        : Array.from(
            { length: K },
            (_, i) => pages[Math.round((i * (pages.length - 1)) / (K - 1))].id,
          )
    samples.set(pages, sample)
  }
  return sample
}

/** The set's furniture; null for a set too small, or when too few of its sheets can be read. */
export function sheetFurnitureOf(
  pages: Pages,
  lineworkOf: SheetLinework,
): Promise<SheetFurniture | null> {
  const sample = sampleOf(pages)
  if (!sample.length) return Promise.resolve(null)
  const key = sample.join('|')
  if (unread.delete(key)) reads.delete(key)
  let read = reads.get(key)
  if (!read) {
    read = Promise.all(sample.map((id) => lineworkOf(id).catch(() => null))).then((read) => {
      if (read.includes(null)) unread.add(key)
      const lineworks = read.filter(
        (linework): linework is PageLinework => !!linework && !linework.tooDense,
      )
      const furniture = readSheetFurniture(lineworks)
      done.set(key, furniture)
      return furniture
    })
    reads.set(key, read)
    if (reads.size > KEPT_SETS) {
      const oldest = reads.keys().next().value as string
      reads.delete(oldest)
      done.delete(oldest)
      unread.delete(oldest)
    }
  }
  return read
}

/** The furniture when read, starting the reading when it is not: for what answers at once. */
export function sheetFurnitureNow(pages: Pages, lineworkOf: SheetLinework): SheetFurniture | null {
  const sample = sampleOf(pages)
  if (!sample.length) return null
  const known = done.get(sample.join('|'))
  if (known !== undefined) return known
  void sheetFurnitureOf(pages, lineworkOf)
  return null
}
