/**
 * How finely a PDF page can hold a position, and what that means for a written length. Plotter and
 * Bluebeam output stores positions as whole steps of a print grid (`0.12 0 0 0.12 cm` is 1/600″,
 * `0.06` is 1/1200″), so an 18″ column at 1/8″ = 1′-0″ is stored as 17.92″ or 18.08″ and 1/16″
 * rounding shows the error as if it were a real difference. Pure: geometry stays as read, only the
 * written text is coarser.
 */
import { isFractionUnits, MM_PER_INCH } from '../../units/length'
import type { PdfMeasureFormat } from '../model/calibration'
import { measureLengthFormat } from './format'

/** Print grids looked for, coarsest first, dots per paper inch. */
const CANDIDATE_DPI = [150, 300, 600, 1200] as const
/** Residue bins per step of the finest candidate: positions within one bin count as on it. */
const FINEST_STEP_BINS = 16
/** At least this share of the coordinates must lie on one phase of a grid for it to count. */
const MIN_ON_GRID = 0.3
/** A coarser grid must hold this share of what the finest holds: half of a 1/600″ grid is 1/300″. */
const COARSEST_SHARE = 0.75
/** Fewer coordinates than this say nothing about a grid (a page of a few lines). */
const MIN_SAMPLES = 400
/** Coordinates sampled at most: a dense page reads the same with fewer. */
const MAX_SAMPLES = 40_000

/** The smallest rounding a grid supports, in grid steps: both ends of a length are rounded. */
const STEPS_PER_ROUNDING = 1.5
/** Fractions of an inch a label may round to, finest first. */
const INCH_DENOMINATORS = [64, 32, 16, 8, 4, 2, 1] as const
/** The default every scale saves: a finer choice was made on purpose and is kept. */
export const DEFAULT_IMPERIAL_DENOMINATOR = 16

/** Share of the sampled coordinates on the best phase of a grid of `stepMm`. */
function shareOnGrid(coords: ArrayLike<number>, stepMm: number, toleranceMm: number) {
  const bins = Math.max(1, Math.round(stepMm / (2 * toleranceMm)))
  const counts = new Uint32Array(bins)
  const stride = Math.max(1, Math.floor(coords.length / MAX_SAMPLES))
  let total = 0
  for (let i = 0; i < coords.length; i += stride) {
    const steps = coords[i] / stepMm
    counts[Math.min(bins - 1, Math.floor((steps - Math.floor(steps)) * bins))]++
    total++
  }
  return total ? Math.max(...counts) / total : 0
}

/**
 * The print grid of a page's linework (`[ax, ay, bx, by]` per segment, page mm), paper mm per step;
 * null when the coordinates lie on none, as a direct vector export's do.
 */
export function detectCoordinateGridMm(coords: ArrayLike<number>): number | null {
  if (coords.length < MIN_SAMPLES) return null
  const finest = CANDIDATE_DPI[CANDIDATE_DPI.length - 1]
  const toleranceMm = MM_PER_INCH / finest / FINEST_STEP_BINS / 2
  const shares = CANDIDATE_DPI.map((dpi) => shareOnGrid(coords, MM_PER_INCH / dpi, toleranceMm))
  const best = Math.max(...shares)
  // A grid is real only well above chance, one bin of the finest candidate's.
  if (best < MIN_ON_GRID) return null
  const index = shares.findIndex((share) => share >= best * COARSEST_SHARE)
  return MM_PER_INCH / CANDIDATE_DPI[index]
}

/** One grid step on the building, in real mm. */
export const realGridStepMm = (gridPaperMm: number, ratio: number) => gridPaperMm * ratio

/** The finest fraction of an inch a page's grid supports at a scale, never finer than `floor`. */
export function gridInchDenominator(
  gridPaperMm: number,
  ratio: number,
  floor = DEFAULT_IMPERIAL_DENOMINATOR,
): number {
  const needInches = (realGridStepMm(gridPaperMm, ratio) * STEPS_PER_ROUNDING) / MM_PER_INCH
  const fitting = INCH_DENOMINATORS.find((d) => d <= floor && 1 / d >= needInches)
  return fitting ?? INCH_DENOMINATORS[INCH_DENOMINATORS.length - 1]
}

/** Millimetre rounding steps a metric label may take. */
const METRIC_INCREMENTS_MM = [1, 2, 5, 10, 20, 50, 100] as const

/** The finest whole millimetre rounding a page's grid supports at a scale, at least `floorMm`. */
export function gridMetricIncrementMm(gridPaperMm: number, ratio: number, floorMm = 1): number {
  const need = realGridStepMm(gridPaperMm, ratio) * STEPS_PER_ROUNDING
  return (
    METRIC_INCREMENTS_MM.find((step) => step >= floorMm && step >= need) ??
    METRIC_INCREMENTS_MM[METRIC_INCREMENTS_MM.length - 1]
  )
}

const lineworkGrids = new WeakMap<object, number | null>()

/** `detectCoordinateGridMm` of a page's linework, worked out once per reading. */
export function lineworkGridMm(linework: {
  coords: Float64Array
  segmentCount: number
}): number | null {
  let grid = lineworkGrids.get(linework)
  if (grid === undefined) {
    grid = detectCoordinateGridMm(linework.coords.subarray(0, 4 * linework.segmentCount))
    lineworkGrids.set(linework, grid)
  }
  return grid
}

/**
 * A scale's format with its rounding no finer than the page's grid supports. A scale saves 1/16″
 * by default, so that value cannot be told from a choice and is coarsened; a finer scale rounding
 * is a choice and stays, a coarser one is already enough. Decimal units keep their places. A type's
 * or a measurement's own rounding goes over this (`measurementFormat`).
 */
export function gridRoundedFormat(
  format: PdfMeasureFormat,
  gridPaperMm: number | null | undefined,
  ratio: number,
): PdfMeasureFormat {
  if (!gridPaperMm) return format
  const {
    displayUnits,
    imperialDenominator = DEFAULT_IMPERIAL_DENOMINATOR,
    metricIncrementMm = 1,
  } = measureLengthFormat(format)
  if (isFractionUnits(displayUnits)) {
    if (imperialDenominator > DEFAULT_IMPERIAL_DENOMINATOR) return format
    const next = gridInchDenominator(gridPaperMm, ratio, imperialDenominator)
    return next === imperialDenominator
      ? format
      : { ...format, length: { ...format.length, imperialDenominator: next } }
  }
  if (displayUnits !== 'metric' || metricIncrementMm < 1) return format
  const next = gridMetricIncrementMm(gridPaperMm, ratio, metricIncrementMm)
  return next === metricIncrementMm
    ? format
    : { ...format, length: { ...format.length, metricIncrementMm: next } }
}
