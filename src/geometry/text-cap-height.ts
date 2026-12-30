import type { TextFamily } from './text-fonts'

/**
 * Cap height ÷ units per em of each family, from its metrics table (`capHeight / unitsPerEm` of the
 * regular face, `src/geometry/text-metrics/*.json`). Static so the synchronous import does not wait
 * for the metrics to load; a test checks each entry against the loaded tables.
 *
 * Arimo and Arimo Narrow take Arial's 1,467 / 2,048, not their own table's 1,409: they draw with
 * Arial's (and Arial Narrow's) widths, and Revit sized the text by Arial's capitals, so Arial's
 * ratio gives Revit's em and with it Revit's word widths (measured 0.716 on S2.08).
 */
export const CAP_HEIGHT_RATIO: Readonly<Record<TextFamily, number>> = Object.freeze({
  inter: 1490 / 2048,
  serif: 670 / 1000,
  mono: 730 / 1000,
  osifont: 1515 / 2048,
  arimo: 1467 / 2048,
  'arimo-narrow': 1467 / 2048,
  tinos: 1341 / 2048,
  cousine: 1349 / 2048,
  carlito: 1314 / 2048,
  caladea: 667 / 1000,
  gelasio: 1419 / 2048,
})

/** A family with no entry (unknown or absent) uses Arimo's ratio: Revit's default font is Arial. */
export const capHeightRatio = (family: TextFamily | undefined): number =>
  (family && CAP_HEIGHT_RATIO[family]) || CAP_HEIGHT_RATIO.arimo
