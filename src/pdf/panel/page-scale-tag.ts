/**
 * A page's scale as the Pages section shows it: the tag after a row's label (`pageScaleTag`) and
 * the chip in a tile's picture (`pageScaleChip`, item views plan, "The icon tile").
 */
import { unitFamily } from '../../units/length'
import { measureLengthFormat, pdfScaleLabel } from '../measure/format'
import { pageRegions, pageScaleOf } from '../measure/regions'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'

const FOOT_SUFFIX = ' = 1′-0″'

/**
 * One object per text, so the row of a page whose scale reads the same keeps its `memo`
 * (`PageListItem`). A project has a handful of scales.
 */
const tags = new Map<string, { short: string; full: string }>()
const chips = new Map<string, { text: string; title: string }>()

/** A calibration's scale: "1/4″" short for an architectural scale, else the scale ("1:50"). */
function scaleTag(calibration: PdfCalibration): { short: string; full: string } {
  const full = pdfScaleLabel(
    calibration.ratio,
    unitFamily(measureLengthFormat(calibration.format).displayUnits),
  )
  let tag = tags.get(full)
  if (!tag) {
    const short = full.endsWith(FOOT_SUFFIX) ? full.slice(0, -FOOT_SUFFIX.length) : full
    tag = { short, full }
    tags.set(full, tag)
  }
  return tag
}

/** A page's scale tag: "1/4″" for an architectural scale, else the scale ("1:50"); null: none. */
export function pageScaleTag(
  document: PdfDocument,
  pageId: string,
): { short: string; full: string } | null {
  const scale = pageScaleOf(document, pageId)
  return scale ? scaleTag(scale) : null
}

/**
 * A tile's scale chip: the short form of the page scale, with "+N" for the page's scale regions
 * ("1/4″ +2"); a page with regions only shows its first region's. `title` lists every scale, one
 * per line. Null without any scale (V3: nothing shown).
 */
export function pageScaleChip(
  document: PdfDocument,
  pageId: string,
): { text: string; title: string } | null {
  const page = pageScaleOf(document, pageId)
  const regions = pageRegions(document, pageId)
  const all = [
    ...(page ? [{ name: 'Page scale', tag: scaleTag(page) }] : []),
    ...regions.map((region) => ({ name: region.region.name, tag: scaleTag(region) })),
  ]
  if (!all.length) return null
  const more = all.length - 1
  const text = more > 0 ? `${all[0].tag.short} +${more}` : all[0].tag.short
  const title = all.map((entry) => `${entry.name}: ${entry.tag.full}`).join('\n')
  const key = `${text}\n${title}`
  let chip = chips.get(key)
  if (!chip) {
    chip = { text, title }
    chips.set(key, chip)
  }
  return chip
}
