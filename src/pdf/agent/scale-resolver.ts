/**
 * The one scale resolver of the drawing readers: every tool that turns paper into real mm
 * (`read_grids`, `read_levels`, `read_dimensions`, `get_page_geometry`, `locate_marks`,
 * `compare_grids`, `read_spot_elevations`, `read_slab_outline`, `read_framing`, `to_real`, and
 * later `measure` and `check_scale`) asks it, and answers what it chose as `scale: { ratio, name,
 * source, alternatives, agree }`.
 *
 * Order, first found wins:
 * 1. `input`: the call's own `scale` (the agent asked for it; a disagreeing calibration is listed).
 * 2. `calibration`: the user's calibration under the area (a scale region holding the area's
 *    centre, else the page scale). The user's calibration beats anything read from the drawing;
 *    before `AT-3` the readers put the view's OCR'd title first.
 * 3. `view`: the scale written in the view's title, or the sheet's title block for a sheet of one
 *    view (`detail: 'sheet'`).
 * 4. `scale-text`: the one scale the area's text names (`textScaleIn`, as the index's workers read).
 * 5. `dimensions`: the scale the dimension strings agree on (`readDimensions`), added by the reader
 *    once it has read them (`withDimensions`).
 *
 * Every other source found is listed in `alternatives` with its ratio; `agree` is true when each
 * is within `SCALE_AGREE_TOLERANCE` of the chosen ratio. A reader that disagrees says so in a note
 * (`scaleNote`). Pure apart from reading the document's calibrations: no index, no linework.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import { textScaleIn } from '../drawing-index/page-areas'
import { boxCenter } from '../drawing/frame'
import { formatScaleName, pdfScaleLabel } from '../measure/format'
import { scaleAt } from '../measure/scale'
import { scalesInLine } from '../measure/scale-text'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { round } from './define'

/** Where a scale came from, in the resolver's order. */
export type ScaleSource = 'input' | 'calibration' | 'view' | 'scale-text' | 'dimensions'

/** The resolver's order (see the module comment). */
export const SCALE_SOURCES: readonly ScaleSource[] = Object.freeze([
  'input',
  'calibration',
  'view',
  'scale-text',
  'dimensions',
])

/** Two scales agree within this share of the chosen ratio (1 %). */
export const SCALE_AGREE_TOLERANCE = 0.01

/** One scale a source gives. */
export interface ScaleCandidate {
  /** Real mm per paper mm. */
  ratio: number
  source: ScaleSource
  /** `calibration`: a scale region or the page scale; `view`: the view's title or the sheet's. */
  detail?: 'region' | 'page' | 'view' | 'sheet'
  /** The scale's own name where the source writes one ("1/8″ = 1′-0″", a region's name). */
  name?: string
  /** The unit family the source writes in, where known. */
  family?: 'imperial' | 'metric'
  /** The calibration itself (`source: 'calibration'`), for its display format. */
  calibration?: PdfCalibration
}

/** The scale a reader uses, with every other source it found. */
export interface ResolvedScale extends ScaleCandidate {
  alternatives: ScaleCandidate[]
}

/** The `scale` field of a reader's answer (C5). */
export interface ScaleReport {
  ratio: number
  name: string
  source: ScaleSource
  detail?: ScaleCandidate['detail']
  alternatives: { ratio: number; name: string; source: ScaleSource; detail?: string }[]
  agree: boolean
}

/** A scale input (a ratio, or text such as 1/8" = 1'-0" or 1:50) as a ratio; null: no scale. */
export function ratioOfScaleInput(input: number | string): number | null {
  if (typeof input === 'number') return Number.isFinite(input) && input > 0 ? input : null
  return scalesInLine(input)[0]?.ratio ?? null
}

/** The refusal of a scale input that is no scale. */
export const notAScale = (given: number | string): string =>
  `"${given}" is no scale. Give a ratio (96) or text such as 1/8" = 1'-0" or 1:50.`

/** The family a ratio is most likely written in: multiples of 12 imperial, else metric. */
export const familyOfRatio = (ratio: number): 'imperial' | 'metric' =>
  Math.abs(ratio / 12 - Math.round(ratio / 12)) < 1e-6 ? 'imperial' : 'metric'

/** Whether `a` and `b` agree within `SCALE_AGREE_TOLERANCE`. */
export const scalesAgree = (a: number, b: number): boolean =>
  Math.abs(a - b) <= SCALE_AGREE_TOLERANCE * Math.max(Math.abs(a), Math.abs(b))

/**
 * The scale of `candidates` by the resolver's order (the first of the earliest source), the others
 * as alternatives (one per source and ratio); null when there are none.
 */
export function chooseScale(candidates: readonly ScaleCandidate[]): ResolvedScale | null {
  const sorted = [...candidates]
    .filter((c) => Number.isFinite(c.ratio) && c.ratio > 0)
    .sort((a, b) => SCALE_SOURCES.indexOf(a.source) - SCALE_SOURCES.indexOf(b.source))
  const [chosen, ...rest] = sorted
  if (!chosen) return null
  const alternatives: ScaleCandidate[] = []
  for (const candidate of rest)
    if (
      !alternatives.some(
        (seen) => seen.source === candidate.source && scalesAgree(seen.ratio, candidate.ratio),
      )
    )
      alternatives.push(candidate)
  return { ...chosen, alternatives }
}

/** What a reader knows of an area's scale before it reads it (`scaleCandidates`). */
export interface ScaleQuery {
  document: Pick<PdfDocument, 'records' | 'pages'>
  pageId: string
  /** The area read (page mm); null: the whole page. */
  area: PdfBox | null
  /** The area's text, for the one scale it names; absent: not read. */
  runs?: readonly PdfTextRun[]
  /** The call's own `scale`. */
  input?: number | string | undefined
  /** The view's scale: a ratio, text, or the view's read scale (`detail` sheet: the title block's). */
  view?:
    | number
    | string
    | {
        ratio: number | null
        label?: string | null
        family?: 'imperial' | 'metric' | null
        source?: 'view' | 'sheet'
      }
    | null
    | undefined
  /** Where the calibration is looked up; default the area's centre (the page's without one). */
  at?: Point2
}

/**
 * Every scale an area has before its dimensions are read, or the refusal of a given scale (the
 * call's or the view's) that is no scale.
 */
export function scaleCandidates(query: ScaleQuery): ScaleCandidate[] | string {
  const out: ScaleCandidate[] = []
  if (query.input !== undefined) {
    const ratio = ratioOfScaleInput(query.input)
    if (!ratio) return notAScale(query.input)
    out.push({
      ratio,
      source: 'input',
      ...(typeof query.input === 'string' ? { name: query.input } : {}),
      ...(typeof query.input === 'string'
        ? { family: /^\s*\d+(?:\.\d+)?\s*:/.test(query.input) ? 'metric' : 'imperial' }
        : {}),
    })
  }
  const page = query.document.pages.find((p) => p.id === query.pageId)
  const at =
    query.at ??
    (query.area
      ? boxCenter(query.area)
      : { x: (page?.widthMm ?? 0) / 2, y: (page?.heightMm ?? 0) / 2 })
  const calibration = scaleAt(query.document, query.pageId, at)
  if (calibration)
    out.push({
      ratio: calibration.ratio,
      source: 'calibration',
      detail: calibration.region ? 'region' : 'page',
      ...(calibration.region ? { name: calibration.region.name } : {}),
      calibration,
    })
  const view = query.view
  if (view !== undefined && view !== null) {
    if (typeof view === 'object') {
      if (view.ratio)
        out.push({
          ratio: view.ratio,
          source: 'view',
          detail: view.source ?? 'view',
          ...(view.label ? { name: view.label } : {}),
          ...(view.family ? { family: view.family } : {}),
        })
    } else {
      const ratio = ratioOfScaleInput(view)
      // Indexed labels such as AS NOTED/NTS are absence of a scale, not an invalid user input.
      // They must never discard a valid calibration or an explicit scale already collected.
      if (ratio) out.push({ ratio, source: 'view', detail: 'view' })
    }
  }
  if (query.runs) {
    const text = textScaleIn(query.area, query.runs)
    if (text) out.push({ ratio: text.ratio, source: 'scale-text' })
  }
  return out
}

/** `chooseScale(scaleCandidates(query))`: the area's scale, null without one, or the refusal. */
export function resolveScale(query: ScaleQuery): ResolvedScale | null | string {
  const candidates = scaleCandidates(query)
  return typeof candidates === 'string' ? candidates : chooseScale(candidates)
}

/**
 * `scale` with the dimension strings' agreed ratio added: chosen when there was no scale, else
 * listed as an alternative (the dimensions check the scale, they never override it).
 */
export function withDimensions(
  scale: ResolvedScale | null,
  ratioFromDimensions: number | null | undefined,
): ResolvedScale | null {
  if (!ratioFromDimensions) return scale
  const dimensions: ScaleCandidate = { ratio: ratioFromDimensions, source: 'dimensions' }
  if (!scale) return { ...dimensions, alternatives: [] }
  if (scale.source === 'dimensions' || scale.alternatives.some((a) => a.source === 'dimensions'))
    return scale
  return { ...scale, alternatives: [...scale.alternatives, dimensions] }
}

/** A scale's name: its own, else the preset name of its ratio in its family. */
export function scaleName(scale: ScaleCandidate): string {
  if (scale.calibration) return formatScaleName(scale.calibration)
  if (scale.name) return scale.name
  return pdfScaleLabel(scale.ratio, scale.family ?? familyOfRatio(scale.ratio))
}

/** Whether every alternative agrees with the chosen ratio. */
export const scaleAgrees = (scale: ResolvedScale): boolean =>
  scale.alternatives.every((alternative) => scalesAgree(alternative.ratio, scale.ratio))

/** The answer's `scale` (C5), or null without one. */
export function scaleReport(scale: ResolvedScale | null): ScaleReport | null {
  if (!scale) return null
  return {
    ratio: round(scale.ratio, 4),
    name: scaleName(scale),
    source: scale.source,
    ...(scale.detail ? { detail: scale.detail } : {}),
    alternatives: scale.alternatives.map((alternative) => ({
      ratio: round(alternative.ratio, 4),
      name: scaleName(alternative),
      source: alternative.source,
      ...(alternative.detail ? { detail: alternative.detail } : {}),
    })),
    agree: scaleAgrees(scale),
  }
}

/** The note of a scale whose sources disagree, or null. */
export function scaleNote(scale: ResolvedScale | null): string | null {
  if (!scale || scaleAgrees(scale)) return null
  const others = scale.alternatives
    .filter((alternative) => !scalesAgree(alternative.ratio, scale.ratio))
    .map((alternative) => `${alternative.source} ${scaleName(alternative)}`)
  return `The scale used (${scale.source} ${scaleName(scale)}) disagrees with ${others.join(', ')}: check the calibration (set_page_scales) or give "scale".`
}
