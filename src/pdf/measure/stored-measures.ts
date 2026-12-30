/**
 * Measures computed once and kept with a project sheet's index (a markup's index row holds its base
 * measures and its zone cell split).
 *
 * The project index stores, per measurement of a sheet that is not loaded, what the geometry gives
 * before any condition setting is applied: the paper measure and the measure at its scales
 * (`measureValue`'s `paper` and `measured`), and the geometric splits by the zone sets that have
 * zones on its page (`geometricZoneSplit`, `zoneCellSplit`'s cells). `measureValue` and the splits
 * read them through `storedMeasuresOf` **as a cache**: only when the inputs they were computed under
 * (`basis`: the Perimeter from setting, the band the measurement is measured on, the scale) are the
 * ones now; otherwise they measure the geometry, which the index keeps. So a condition edit (waste,
 * height, depth, slope, a sized count's footprint, a hole rule) reindexes nothing, and an answer
 * never differs from a single PDF's: the same functions run, with the same inputs.
 *
 * Condition settings, formula columns, rule bands and zone multipliers are applied when read, never
 * stored.
 */
import type { PdfCalibration } from '../model/calibration'
import type { PdfMarkup } from '../model/markup'
import type { PdfPerimeterFrom } from '../model/measurement-type'
import type { PdfZoneCellSplit, PdfZoneSplit } from '../takeoff/zone-split'
import type { PdfBandSpec } from './chain'
import type { PaperMeasure } from './quantities'

/** What the project index keeps of one measurement (see the file comment). */
export interface StoredMeasures {
  /** The inputs the rest was measured under (`measureBasis`). */
  basis: string
  /** `measureValue`'s `paper` and `measured`. */
  paper: PaperMeasure
  measured: PaperMeasure
  /**
   * `geometricZoneSplit` by set id, for the sets with zones on its page; `''`: the split of a set
   * without zones there (one part). Takeoff objects only.
   */
  splits?: Readonly<Record<string, PdfZoneSplit>>
  /** `zoneCellSplit`'s cells as drawn over every set with zones on its page, when two or more. */
  cells?: PdfZoneCellSplit
}

/** The key of a set without zones on the page in `StoredMeasures.splits`. */
export const NO_ZONES_SPLIT = ''

/** The inputs a measurement's geometry is measured under, as one key. */
export function measureBasis(
  perimeterFrom: PdfPerimeterFrom,
  band: PdfBandSpec | null,
  scale: Pick<PdfCalibration, 'id' | 'ratio'> | null,
): string {
  return JSON.stringify([
    perimeterFrom,
    band ? [band.thicknessMm, band.justification] : null,
    scale ? [scale.id, scale.ratio] : null,
  ])
}

const stored = new WeakMap<object, StoredMeasures>()

/** The measures the index keeps for `markup` (a record of a sheet read from its index), if any. */
export const storedMeasuresOf = (markup: PdfMarkup): StoredMeasures | undefined =>
  stored.get(markup)

/** Keeps `measures` for `markup` (the record object a query reads). */
export function keepStoredMeasures(markup: PdfMarkup, measures: StoredMeasures): void {
  stored.set(markup, measures)
}
