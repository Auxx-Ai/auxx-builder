/**
 * Reading drawings as data (improvement plan IM-6 part B; and IL-46 to IL-48 and IL-58):
 * `read_grids`, `read_levels`, `read_dimensions`, `get_page_geometry`, `locate_marks` and
 * `compare_grids`, over the pure readers in `../drawing`. Every value comes with its evidence
 * (page, box in PDF points, the text it was read from) and a confidence where it is a guess: `high
 * | medium | low` with `reasons`, and `needsReview` per answer (C3, `./review.ts`); low readings
 * are listed, never dropped by default. Boxes in and out are `{ x, y, width, height }`
 * (`./area-input.ts`, C5). None of them changes the PDF.
 *
 * They are `documentKind: 'any'` read tools over the background reader (`./document-reader.ts`):
 * any library PDF by `documentId`, from any route, registered with the other PDF read tools
 * (`./read-entry.ts`). Pages come through `readDrawingPage` (`./drawing-source.ts`). The scale of a
 * view comes from the one resolver (`./scale-resolver.ts`, C5), in order: the call's `scale`, the
 * calibration under the area, the `view`'s, the one scale the area's text names, the scale the
 * dimension strings agree on; without one, results are on paper only. Each answer's `scale` lists
 * the other sources and whether they agree.
 *
 * `read_grids`, `read_levels` and `locate_marks` read an area's grids and levels through the
 * drawing index's derived store when one is configured (`../drawing-index/cache.ts`): the same area
 * at the same scale is read from the store instead of the page's linework.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, aliasConflict } from '../../agent/core/define'
import { cappedList, listPage, pagingInput } from '../../agent/core/paging'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { compareGrids, type PageGrids } from '../drawing/compare-grids'
import { readDimensions } from '../drawing/dimensions'
import { type DrawingFrame, toReal } from '../drawing/drawing-frame'
import {
  PAGE_GEOMETRY_LISTS,
  type PageGeometryCut,
  type PageGeometryList,
  pageGeometry,
} from '../drawing/geometry'
import { HOLE_SUGGESTION_NAMES } from '../drawing/regions'
import { snapGridsToDimensions } from '../drawing/grid-snap'
import { gridInReal, type GridsResult, readGrids } from '../drawing/grids'
import { type LevelsResult, readLevels } from '../drawing/levels'
import { areaReading } from '../drawing-index/cache'
import { areaVariant } from '../drawing-index/passes'
import { viewAreaMm } from '../drawing-index/page-areas'
import { DEFAULT_MARK_PATTERN, locateMarks, type MarkReading, markPattern } from '../drawing/marks'
import { readTagObjects } from '../drawing/tag-objects'
import { readSpotElevations, slabTopAt } from '../drawing/spot-elevations'
import { segmentIndex } from '../drawing/segment-index'
import { boxCenter } from '../drawing/frame'
import type { AnyAgentTool } from '../../agent/core/types'
import {
  type BoxInput,
  boxHasArea,
  boxInput,
  boxMmOf,
  boxOut,
  resolveViewRef,
  scaleInput,
  type ViewRef,
  viewRef,
} from './area-input'
import { mmToPt, pointToMm, pointToPt, ptPoint, round } from './define'
import { defineReadTool, documentIdField } from './document-read-tools'
import { gridTransformOut } from './grid-transform'
import type { PdfDocumentReader } from './document-reader-core'
import {
  type DrawingPageData,
  type DrawingSource,
  drawingPageInput,
  drawingSource,
  pageOf,
  readDrawingPage,
} from './drawing-source'
import {
  type Confidence,
  keeps,
  minConfidenceField,
  reviewed,
  reviewNote,
  reviewSummary,
} from './review'
import {
  type ResolvedScale as ReaderScale,
  resolveScale,
  type ScaleSource,
  scaleNote,
  scaleReport,
  withDimensions,
} from './scale-resolver'

const box = boxInput

const AREA_NOTE =
  'Reads the whole page unless "view" or "region" limits it (a sheet with several drawings needs one). Without pageId the page on screen (else the first). Boxes in and out are { x, y, width, height } in PDF points ({ min, max } accepted); real lengths in mm; "scale" says the scale used, its source (input, calibration, view, scale-text, dimensions: the user\'s calibration before the drawing\'s text), the other sources found and whether they agree.'

/** PDF points as page mm. */
const ptToMmValue = (value: number) => (value * 25.4) / 72
/** A real length or coordinate, mm to 0.1. */
const mm1 = (value: number) => round(value, 1)

/**
 * The scale an area reading is stored with in the drawing index (its variants' key and value, the
 * index's worker too, `../drawing-index/page-passes.ts`): ratio and source only.
 */
export interface AreaScale {
  ratio: number
  source: ScaleSource
}

/** The stored scale's old name (the index's worker reads it). */
export type ResolvedScale = AreaScale

/** A reader's scale as stored with an area reading (and in its variant key). */
export const areaScaleOf = (scale: AreaScale | null): AreaScale | null =>
  scale ? { ratio: scale.ratio, source: scale.source } : null

/**
 * A stored area reading's scale as the readers answer it: the call's (with its alternatives) when
 * it had one, else the dimensions' the reading found.
 */
export const readerScaleOf = (
  prepared: ReaderScale | null,
  stored: AreaScale | null | undefined,
): ReaderScale | null =>
  prepared ?? (stored ? { ratio: stored.ratio, source: stored.source, alternatives: [] } : null)

/** The answer's `scale` (C5: `{ ratio, name, source, alternatives, agree }`). */
const scaleSummary = scaleReport

/** A reader's notes with the scale's disagreement (C5) when its sources disagree. */
const withScaleNote = (notes: readonly string[], scale: ReaderScale | null): string[] => {
  const note = scaleNote(scale)
  return note ? [...notes, note] : [...notes]
}

/** A call's page, area, scale and rotation (`prepareArea`). */
export interface PreparedArea {
  page: DrawingPageData
  area: PdfBox | null
  scale: ReaderScale | null
  rotation: number
}

/**
 * Reads the page, the area and the scale of a call, or a refusal. `linework` false reads the
 * text only (the area readings read the linework when the store has no reading). The scale comes
 * from the one resolver (`./scale-resolver.ts`): the call's, the calibration, the view's, the
 * area's text; the dimensions are added by the readers that read them.
 */
export async function prepareArea(
  source: DrawingSource,
  input: {
    pageId?: string | number
    view?: ViewRef
    region?: BoxInput
    scale?: number | string
  },
  linework: 'segments' | 'paths' | false,
): Promise<string | PreparedArea> {
  const info = await pageOf(source, input.pageId)
  if (typeof info === 'string') return info
  const chosen = await resolveViewRef(source, info, input.view)
  if (typeof chosen === 'string') return chosen
  const page = await readDrawingPage(source, info, linework)
  if (typeof page === 'string') return page
  // A read view's box goes through PDF points as a box input would (`viewAreaMm`), so the area and
  // its variant are those the index's worker stores (`sheetFileAreas`).
  const area = chosen
    ? chosen.view
      ? viewAreaMm(chosen.boxMm)
      : chosen.boxMm
    : input.region
      ? boxMmOf(input.region)
      : null
  if (area && !boxHasArea(area)) return 'The region has no area.'
  const scale = resolveScale({
    document: page.document,
    pageId: page.pageId,
    area,
    runs: page.text.runs,
    input: input.scale,
    view: chosen?.scale,
  })
  if (typeof scale === 'string') return scale
  return {
    page,
    area,
    scale,
    rotation: chosen?.rotation ?? 0,
  }
}

const TOO_DENSE = 'The page is too dense to read its linework: only its text was read.'
const tooDenseNote = (page: DrawingPageData | { tooDense: boolean }) =>
  ('tooDense' in page ? page.tooDense : page.linework?.tooDense) ? [TOO_DENSE] : []

/** `page` with its linework (segments), or the refusal when it cannot be read. */
async function withLinework(
  source: DrawingSource,
  page: DrawingPageData,
): Promise<DrawingPageData | string> {
  if (page.linework) return page
  try {
    return { ...page, linework: await source.linework(page.pageId, false) }
  } catch (error) {
    return `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** An area's grids as `gridsOf` reads them, and whether the page was too dense for linework. */
export interface GridsReading {
  grids: GridsResult
  /** The scale read with, as stored (`areaScaleOf`); answers use `readerScaleOf`. */
  scale: AreaScale | null
  tooDense: boolean
}

/** The grids of a prepared area through the drawing index (read_grids, locate_marks). */
export function gridsReading(
  source: DrawingSource,
  prepared: PreparedArea,
  origin?: [string, string],
): Promise<GridsReading | string> {
  const variant = areaVariant(prepared.area, areaScaleOf(prepared.scale), origin ?? null)
  return areaReading(prepared.page.document, prepared.page.pageId, 'grids', variant, async () => {
    const page = await withLinework(source, prepared.page)
    if (typeof page === 'string') return page
    const { grids, scale } = gridsOf(page, prepared.area, prepared.scale, origin)
    return { grids, scale: areaScaleOf(scale), tooDense: !!page.linework?.tooDense }
  })
}

/** An area's levels as `readLevels` reads them, and whether the page was too dense. */
export interface LevelsReading {
  result: LevelsResult
  tooDense: boolean
}

/** The levels of a prepared area through the drawing index (read_levels). */
export function levelsReading(
  source: DrawingSource,
  prepared: PreparedArea,
): Promise<LevelsReading | string> {
  const ratio = prepared.scale?.ratio ?? null
  const variant = areaVariant(prepared.area, ratio)
  return areaReading(prepared.page.document, prepared.page.pageId, 'levels', variant, async () => {
    const page = await withLinework(source, prepared.page)
    if (typeof page === 'string') return page
    const result = readLevels({
      runs: page.text.runs,
      linework: page.linework,
      ...(prepared.area ? { box: prepared.area } : {}),
      ratio,
    })
    return { result, tooDense: !!page.linework?.tooDense }
  })
}

/**
 * Grids, dimensions and scale of one area, shared by read_grids, compare_grids and the grid
 * crossings of a sheet (`./sheet-source.ts`).
 */
export function gridsOf(
  page: DrawingPageData,
  area: PdfBox | null,
  scale: ReaderScale | null,
  origin?: [string, string],
): { grids: GridsResult; scale: ReaderScale | null } {
  const index = page.linework
    ? segmentIndex(page.linework, area ? { box: grow(area, 200) } : {})
    : undefined
  const dims = readDimensions({
    runs: page.text.runs,
    linework: page.linework,
    ...(area ? { box: area } : {}),
    ratio: scale?.ratio ?? null,
    ...(index ? { index } : {}),
  })
  const resolved = withDimensions(scale, dims.ratioFromDimensions)
  const grids = readGrids({
    runs: page.text.runs,
    linework: page.linework,
    ...(area ? { box: area } : {}),
    dimensions: dims.dimensions,
    ratio: resolved?.ratio ?? null,
    ...(origin ? { origin } : {}),
    ...(index ? { index } : {}),
  })
  return { grids, scale: resolved }
}

const grow = (b: PdfBox, by: number): PdfBox => ({
  minX: b.minX - by,
  minY: b.minY - by,
  maxX: b.maxX + by,
  maxY: b.maxY + by,
})

const areaInputs = {
  documentId: documentIdField,
  pageId: drawingPageInput.optional(),
  view: viewRef.optional(),
  region: box.optional().describe('Only this part of the page, in PDF points.'),
  scale: scaleInput.optional(),
}

/** The skipped grid bubbles `read_grids` lists at most (`skippedTotal` past it). */
const MAX_SKIPPED_GRIDS = 50

const readGridsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_grids',
    title: 'Read grids',
    description: `The gridlines of a drawing: bubbles (circles with a label such as 7, B, 3.5) and the lines leaving them. Each gridline gets start and end in real mm (end at the bubble) measured from an origin at a grid crossing (default the first gridline of each direction; "origin" names two), x and y along the drawing: pass them to create_gridline as they are to put that crossing at Project 0, 0. Spacings between neighbors are checked against the dimension strings; snap: "dimensions" takes each spacing from its dimension string where the two agree within snapTolerance (mm, default 25), moving the gridlines onto the dimensioned positions (the origin's gridlines stay; each spacing says measured and snapped, each moved gridline by how much). Evidence: bubble center, line and label in PDF points; confidence high (line found), medium (a spacing disagrees with its dimension), low (no line), with reasons; needsReview counts the low ones. ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject({
      ...areaInputs,
      origin: z
        .tuple([z.string().min(1), z.string().min(1)])
        .optional()
        .describe('The two gridlines whose crossing reads 0, 0, e.g. ["1", "A"].'),
      snap: z
        .enum(['measured', 'dimensions'])
        .default('measured')
        .describe(
          'measured: positions from the linework; dimensions: spacings from the dimension strings where they agree.',
        ),
      snapTolerance: z.number().positive().default(25).describe('Millimeters'),
    }),
    async run(target, input) {
      const source = drawingSource(target)
      const prepared = await prepareArea(source, input, false)
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, rotation } = prepared
      const reading = await gridsReading(source, prepared, input.origin)
      if (typeof reading === 'string') return agentRefusal(reading)
      const { grids } = reading
      const scale = readerScaleOf(prepared.scale, reading.scale)
      if (input.snap === 'dimensions' && !scale)
        return agentRefusal(
          'Snapping to the dimensions needs a scale: give "scale" (or calibrate the page).',
        )
      if (input.origin && !grids.origin)
        return agentRefusal(
          `Gridlines ${input.origin.join(' and ')} were not both read, or are parallel. Read: ${grids.grids.map((g) => g.name).join(', ') || 'none'}.`,
        )
      const frame: DrawingFrame = {
        ratio: scale?.ratio ?? null,
        rotation,
        origin: grids.origin?.point ?? { x: 0, y: 0 },
      }
      const snap =
        input.snap === 'dimensions'
          ? snapGridsToDimensions(
              grids.grids.map((grid) => ({ name: grid.name, ...gridInReal(grid, frame)! })),
              grids.families.map((family) => ({
                names: family.names,
                spacings: family.spacings.map((s) => ({
                  from: s.from,
                  to: s.to,
                  spacingMm: s.spacingMm,
                  dimensionMm: s.dimension?.valueMm ?? null,
                })),
              })),
              input.snapTolerance,
              grids.origin?.grids ?? [],
            )
          : null
      const snappedSpacing = (from: string, to: string) =>
        snap?.spacings.find((s) => s.from === from && s.to === to)
      // C3: each gridline's level and why it is less than high.
      const gridReviews = grids.grids.map((grid) =>
        reviewed(grid.confidence, [
          !grid.lineFound && 'no-line',
          grid.lineFound && grid.confidence !== 'high' && 'spacing-disagrees-with-dimension',
          grids.duplicates.includes(grid.name) && 'read-more-than-once',
        ]),
      )
      const review = reviewSummary(gridReviews)
      const notes = withScaleNote(
        [
          ...tooDenseNote(reading),
          ...(scale
            ? []
            : ['No scale: give "scale" (or calibrate the page) for real coordinates.']),
          ...(grids.duplicates.length
            ? [
                `Gridlines ${grids.duplicates.join(', ')} were read more than once (several drawings): give a view or region.`,
              ]
            : []),
          ...[reviewNote(review, 'gridlines')].filter((n): n is string => !!n),
        ],
        scale,
      )
      return agentOk({
        pageId: page.pageId,
        scale: scaleSummary(scale),
        needsReview: review.needsReview,
        origin: grids.origin
          ? { grids: grids.origin.grids, at: pointToPt(grids.origin.point) }
          : null,
        gridlines: grids.grids.map((grid, g) => {
          const inReal = gridInReal(grid, frame)
          const moved = snap?.moved.get(grid.name)
          const line = moved !== undefined ? snap!.lines.get(grid.name)! : inReal
          const xy = (p: Point2) => ({ x: mm1(p.x) || 0, y: mm1(p.y) || 0 })
          return {
            name: grid.name,
            start: line ? xy(line.start) : null,
            end: line ? xy(line.end) : null,
            ...(moved !== undefined ? { moved: xy(moved) } : {}),
            bubbles: grid.bubbles,
            ...gridReviews[g],
            evidence: {
              label: grid.text,
              bubbles: grid.bubbleCentres.map(pointToPt),
              line: { from: pointToPt(grid.start), to: pointToPt(grid.end) },
              lineFound: grid.lineFound,
            },
          }
        }),
        families: grids.families.map((family) => ({
          directionDeg: round((family.angleRad * 180) / Math.PI, 2),
          names: family.names,
          spacings: family.spacings.map((s) => ({
            from: s.from,
            to: s.to,
            ...(() => {
              const snapped = snappedSpacing(s.from, s.to)
              return snapped
                ? {
                    spacing: mm1(snapped.spacingMm),
                    measured: mm1(snapped.measuredMm),
                    snapped: snapped.snapped,
                  }
                : { spacing: s.spacingMm === null ? null : mm1(s.spacingMm) }
            })(),
            spacingPt: mmToPt(s.paperMm),
            dimension: s.dimension
              ? {
                  text: s.dimension.text,
                  value: mm1(s.dimension.valueMm),
                  box: boxOut(s.dimension.textBox),
                }
              : null,
            agrees: s.agrees,
          })),
        })),
        // C2: the skipped bubbles were cut at 20 silently.
        ...cappedList('skipped', grids.skipped, MAX_SKIPPED_GRIDS, (s) => ({
          text: s.text,
          at: pointToPt(s.center),
          reason: s.reason,
        })),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/** The level readings `read_levels` lists at most (`readingsTotal` past it). */
const MAX_LEVEL_READINGS = 200

const readLevelsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_levels',
    title: 'Read levels',
    description: `The levels a section, elevation or reference table gives: level tags ("LEVEL 9" over "91' - 0"", "ROOF EL. 24'-6"") and their elevations in mm, ready for create_level (name, elevation). "levels" has one entry per name, by elevation; "readings" the evidence: the texts, box in PDF points, level line and target symbol found beside each tag, source (tag or table), confidence (low: its height on the drawing disagrees with the others at the scale; such readings stay in readings, out of levels) and reasons; needsReview counts the low ones. ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject(areaInputs),
    async run(target, input) {
      const source = drawingSource(target)
      const prepared = await prepareArea(source, input, false)
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, scale } = prepared
      const reading = await levelsReading(source, prepared)
      if (typeof reading === 'string') return agentRefusal(reading)
      const { result } = reading
      const conflicting = new Set(result.conflicts.map((c) => c.name.toUpperCase()))
      // C3: each reading's level and why it is less than high.
      const levelReviews = result.levels.map((l) =>
        reviewed(l.confidence, [
          l.confidence === 'low' && 'height-disagrees-with-scale',
          l.source === 'table' && 'from-table',
          l.source === 'tag' && !l.line && !l.symbol && 'no-level-line',
          conflicting.has(l.name.toUpperCase()) && 'elevations-conflict',
        ]),
      )
      const review = reviewSummary(levelReviews)
      const notes = withScaleNote(
        [
          ...tooDenseNote(reading),
          ...result.conflicts.map(
            (c) =>
              `${c.name} is read with different elevations (${c.elevationsMm.join(', ')} mm): the most read is listed.`,
          ),
          ...(review.needsReview
            ? [
                `${review.needsReview} reading${review.needsReview === 1 ? '' : 's'} disagree${review.needsReview === 1 ? 's' : ''} with the others' heights at the scale: listed under readings (low), left out of levels; check on render_page.`,
              ]
            : []),
        ],
        scale,
      )
      return agentOk({
        pageId: page.pageId,
        scale: scaleSummary(scale),
        needsReview: review.needsReview,
        levels: result.unique.map((u) => ({
          name: u.name,
          elevation: u.elevationMm,
          readCount: u.count,
        })),
        ...cappedList('readings', result.levels, MAX_LEVEL_READINGS, (l, i) => ({
          name: l.name,
          elevation: mm1(l.elevationMm),
          text: l.nameText ? `${l.nameText} / ${l.elevationText}` : l.elevationText,
          source: l.source,
          ...levelReviews[i],
          box: boxOut(l.box),
          line: l.line ? { from: pointToPt(l.line.a), to: pointToPt(l.line.b) } : null,
          symbol: l.symbol,
        })),
        ...(result.levels.length > MAX_LEVEL_READINGS ? { truncated: true } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/** The note of a `read_dimensions` call given the deprecated `includeLow` (AT2). */
const INCLUDE_LOW_DEPRECATED_NOTE =
  'includeLow is deprecated and will be refused after this release: pass minConfidence ("medium" for includeLow false; every reading is listed by default).'

/** `includeLow` as the `minConfidence` it stands for (AT2): false medium, true low. */
const includeLowAsMinConfidence = (includeLow: boolean | undefined): Confidence | undefined =>
  includeLow === undefined ? undefined : includeLow ? 'low' : 'medium'

const readDimensionsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_dimensions',
    title: 'Read dimensions',
    description: `The dimension strings of a drawing ("31' - 0"", "6 1/2"", "3600" on a metric drawing), each with its value in mm and the two witness points it measures (in PDF points, found from the dimension line and its ticks, arrows or extension lines). With a scale each is checked: measured is the witness distance at the scale; confidence high (agrees within 2 %), medium (unchecked or within 10 %), low (disagrees, or no witness found: often a note rather than a dimension), with reasons. Every reading is listed, low ones flagged and counted in needsReview; minConfidence keeps only the surer ones (leftOut says how many it left out). ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject({
      ...areaInputs,
      minConfidence: minConfidenceField,
      includeLow: z
        .boolean()
        .optional()
        .describe(
          'Deprecated (use minConfidence): false lists medium and high only; low readings are listed by default now.',
        ),
      ...pagingInput(300, 1000),
    }),
    async run(target, input) {
      const prepared = await prepareArea(drawingSource(target), input, 'segments')
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, area } = prepared
      const result = readDimensions({
        runs: page.text.runs,
        linework: page.linework,
        ...(area ? { box: area } : {}),
        ratio: prepared.scale?.ratio ?? null,
      })
      const scale = withDimensions(prepared.scale, result.ratioFromDimensions)
      // C3: low readings are kept unless asked otherwise. AT2: `includeLow` is the old name of
      // `minConfidence` (false: medium, true: low), kept one release; given beside it with
      // another meaning it is refused, as every old input name is (`aliasConflict`).
      const fromIncludeLow = includeLowAsMinConfidence(input.includeLow)
      if (
        fromIncludeLow &&
        input.minConfidence !== undefined &&
        input.minConfidence !== fromIncludeLow
      )
        return agentRefusal(aliasConflict('includeLow', 'minConfidence'))
      const min: Confidence | undefined = input.minConfidence ?? fromIncludeLow
      const reviews = result.dimensions.map((d) =>
        reviewed(d.confidence, [
          !d.witness && 'no-witness',
          d.witness && d.measuredMm === null && 'unchecked-no-scale',
          d.witness &&
            d.measuredMm !== null &&
            d.confidence !== 'high' &&
            (d.confidence === 'low' ? 'disagrees-with-scale' : 'within-10-percent'),
          d.witness && d.measuredMm === null && d.confidence === 'low' && 'weak-ticks',
        ]),
      )
      const kept = result.dimensions
        .map((d, i) => ({ d, review: reviews[i] }))
        .filter(({ review }) => keeps(review.confidence, min))
      const review = reviewSummary(reviews)
      const notes = withScaleNote(
        [
          ...tooDenseNote(page),
          ...[reviewNote(review, 'dimensions')].filter((n): n is string => !!n),
          ...(input.includeLow !== undefined ? [INCLUDE_LOW_DEPRECATED_NOTE] : []),
        ],
        scale,
      )
      // C2: paged over the dimensions kept (`total`); `leftOut` counts the ones minConfidence left out.
      const paged = listPage(kept, input, 'read_dimensions')
      if (typeof paged === 'string') return agentRefusal(paged)
      return agentOk({
        pageId: page.pageId,
        scale: scaleSummary(scale),
        needsReview: review.needsReview,
        leftOut: result.dimensions.length - kept.length,
        dimensions: paged.rows.map(({ d, review }) => ({
          text: d.text,
          value: mm1(d.valueMm),
          witness: d.witness ? d.witness.map(pointToPt) : null,
          measured: d.paperMm !== null && scale ? mm1(d.paperMm * scale.ratio) : null,
          ...review,
          box: boxOut(d.textBox),
        })),
        ...paged.page,
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/**
 * A rectangle's turn as reported: the direction of its long side in degrees, [0, 180),
 * counterclockwise from x, less the drawing frame's turn when positions are in its frame.
 */
export function longSideDeg(directionRad: number, frameTurnDeg = 0): number {
  const deg = round(((((directionRad * 180) / Math.PI - frameTurnDeg) % 180) + 180) % 180, 2)
  return deg >= 180 ? 0 : deg
}

/** Shapes per list in get_page_geometry's summary (openings) and sizes per fill. */
const SUMMARY_LIST = 15

/** Items per list get_page_geometry gives at most in one call; each list is capped on its own. */
export const GEOMETRY_LIST_CAP = 200

/** What each list of get_page_geometry holds, for its limits and offsets. */
const GEOMETRY_LIST_NOTES: Record<PageGeometryList, string> = {
  fills: 'fill colors',
  shapes: 'shapes of each fill',
  hatches: 'hatched areas',
  lineStyles: 'line styles',
  lines: 'lines of each line style',
  outlines: 'closed outlines',
  openings: 'openings',
}

/** A per-list input of get_page_geometry: one optional count per list. */
const perListInput = (min: number, note: string) =>
  z
    .strictObject(
      Object.fromEntries(
        PAGE_GEOMETRY_LISTS.map((list) => [
          list,
          z.number().int().min(min).optional().describe(GEOMETRY_LIST_NOTES[list]),
        ]),
      ) as Record<PageGeometryList, z.ZodOptional<z.ZodNumber>>,
    )
    .describe(note)

/**
 * The lists a get_page_geometry result cut, said in one sentence with the call that reads the rest,
 * or null when none was cut.
 */
export function geometryCutNote(cut: readonly PageGeometryCut[]): string | null {
  if (!cut.length) return null
  const lists = cut.map((c) =>
    c.groups !== undefined
      ? `${c.list} (${c.shown} of ${c.total}, cut in ${c.groups} ${c.list === 'shapes' ? (c.groups === 1 ? 'fill' : 'fills') : c.groups === 1 ? 'line style' : 'line styles'})`
      : `${c.list} (${c.offset ? `${c.offset + 1} to ${c.offset + c.shown}` : c.shown} of ${c.total})`,
  )
  const offsets = cut.map((c) => `${c.list}: ${c.nextOffset}`).join(', ')
  return `Cut at their limit: ${lists.join(', ')}. The rest: call again with offsets { ${offsets} } (and limits for only those lists), or raise their limits (${GEOMETRY_LIST_CAP} at most each). The other lists came whole.`
}

/**
 * The origin a call names, as a frame for real coordinates, or a refusal: the crossing of two
 * gridlines read as read_grids reads them (same area, same scale), so the points come out in its
 * frame.
 */
function gridFrame(
  page: DrawingPageData,
  area: PdfBox | null,
  scale: ReaderScale | null,
  rotation: number,
  origin: [string, string],
):
  | { frame: DrawingFrame; scale: ReaderScale; origin: { grids: [string, string]; at: Point2 } }
  | string {
  const read = gridsOf(page, area, scale, origin)
  if (!read.grids.origin)
    return `Gridlines ${origin.join(' and ')} were not both read, or are parallel. Read: ${read.grids.grids.map((g) => g.name).join(', ') || 'none'}.`
  if (!read.scale) return 'Real coordinates need a scale: give "scale" (or calibrate the page).'
  const at = read.grids.origin.point
  return {
    frame: { ratio: read.scale.ratio, rotation, origin: at },
    scale: read.scale,
    origin: { grids: read.grids.origin.grids, at },
  }
}

const getPageGeometryTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'get_page_geometry',
    title: 'Get page geometry',
    description: `The drawing of a page by kind: filled shapes as polygons grouped by fill color (points, center and area; poché walls, columns; rectangles with width, length and rotationDeg, the direction of the long side from 0° to 180° counterclockwise from x (a square's turn from 0° to 90°)), hatched areas, openings (faces with an X across them: shafts and floor openings of any outline, L-shaped, stepped or along a slanted wall, found whatever widths their sides and X are drawn in; "outline" its corners, "rectangle" when it is one, "kind" void, infill or unknown from the text inside ("OPEN", "SHAFT" or none: void; "CONC ON … DECK", "INFILL": infill), "suggestedHoleType" "Opening" when it suggests that (a label take_off_regions matches to a holes field's choice); "openingsTruncated" when the page has more X diagonals than one read looks at, so some may be missing: read a view or region), lines grouped by width, color and dash (dash-dot gridlines, heavy cut lines, dashed overhead) with their longest lines, and closed outlines (slab edges; loops closed across line styles and fills too). group: "fill" (default: fills, hatch, openings), "style" (lines, outlines, openings) or "all". Without "limit" or "limits" a summary: counts, total areas, the rectangle sizes per fill with their counts, the line styles, the openings; with them every list with its shapes, largest first: "limit" is the most of each list, "limits" the most of the lists it names (${PAGE_GEOMETRY_LISTS.join(', ')}; the others take "limit", default 50), at most ${GEOMETRY_LIST_CAP} each (a larger value reads ${GEOMETRY_LIST_CAP} and says so). "cut" names each list cut at its limit with how many came and its nextOffset, and "more" says how to read the rest. Positions in PDF points, or with "origin" (two gridline names, as read_grids) in real mm from that grid crossing, x and y along the drawing: the frame of read_grids, ready for create_* tools. Sizes, lengths and areas in real mm and mm² at the scale; without one, shapes' sizes in PDF points (widthPt, lengthPt, areaPt2) and lengths null. Fills of every color are read, under a hatch or pattern and inside form XObjects too; "skipped" counts the filled paths left out and why (small: under 1 paper mm²; clipped: wholly outside a clip; transparent; filtered: by "fill" or "side"), and "notLinework" the shadings and images on the page, which are not read. Long lists page: "offset" skips that many shapes, lines, outlines and openings (largest first), "offsets" skips per list (as "limits"), and "nextOffset" gives the next part while the lists cut agree on it (else read "cut"); "fill" (colors as listed, e.g. ["#c0c0c0"]) and "side" (the shape's shorter side, real mm with a scale, else PDF points) keep only the wanted shapes. For a slab edge as one closed loop with a confidence use read_slab_outline; for beams with their supports use read_framing. ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject({
      ...areaInputs,
      group: z.enum(['fill', 'style', 'all']).default('fill'),
      limit: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          `Items per list (at most ${GEOMETRY_LIST_CAP} each); without it and limits a summary.`,
        ),
      limits: perListInput(
        1,
        `Items of the lists named (at most ${GEOMETRY_LIST_CAP} each), over limit: { shapes: 8 } leaves the openings whole.`,
      ).optional(),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe(
          'Shapes, lines, outlines and openings to skip (the next part: nextOffset of the last call).',
        ),
      offsets: perListInput(
        0,
        'Items to skip of the lists named, over offset (the next part of a list: its nextOffset in cut).',
      ).optional(),
      fill: z
        .union([z.string().min(1), z.array(z.string().min(1)).min(1).max(20)])
        .optional()
        .describe('Only fills of these colors ("#c0c0c0", "pattern").'),
      side: z
        .strictObject({
          min: z.number().min(0).optional(),
          max: z.number().positive().optional(),
        })
        .optional()
        .describe(
          'Only filled shapes whose shorter side lies within: real mm with a scale, else PDF points.',
        ),
      origin: z
        .tuple([z.string().min(1), z.string().min(1)])
        .optional()
        .describe(
          'Two gridlines whose crossing reads 0, 0, e.g. ["7", "B"]: positions in real mm in the frame of read_grids.',
        ),
    }),
    async run(target, input) {
      const prepared = await prepareArea(drawingSource(target), input, 'paths')
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, area, rotation } = prepared
      if (!page.linework || page.linework.tooDense)
        return agentRefusal('The page is too dense to read its drawing.')
      let scale = prepared.scale
      let frame: DrawingFrame | null = null
      let originOut: { grids: [string, string]; at: { x: number; y: number } } | null = null
      if (input.origin) {
        const grid = gridFrame(page, area, scale, rotation, input.origin)
        if (typeof grid === 'string') return agentRefusal(grid)
        frame = grid.frame
        scale = grid.scale
        originOut = { grids: grid.origin.grids, at: pointToPt(grid.origin.at) }
      }
      const summary = input.limit === undefined && input.limits === undefined
      // Each list is capped on its own; a larger limit reads the cap and says so.
      const capped: string[] = []
      const cap = (value: number | undefined, name: string) => {
        if (value === undefined || value <= GEOMETRY_LIST_CAP) return value
        capped.push(`${name} ${value}`)
        return GEOMETRY_LIST_CAP
      }
      const limit = summary ? undefined : cap(input.limit, 'limit')
      const limits: Partial<Record<PageGeometryList, number>> = {}
      for (const list of PAGE_GEOMETRY_LISTS) {
        const value = cap(input.limits?.[list], `limits.${list}`)
        if (value !== undefined) limits[list] = value
      }
      const offsets: Partial<Record<PageGeometryList, number>> = {}
      for (const list of PAGE_GEOMETRY_LISTS)
        if (input.offsets?.[list] !== undefined) offsets[list] = input.offsets[list]
      const k = scale?.ratio ?? null
      // The side filter in paper mm: real mm through the scale, else PDF points.
      const sidePaper = (value: number | undefined) =>
        value === undefined ? undefined : k ? value / k : ptToMmValue(value)
      const geometry = pageGeometry({
        linework: page.linework,
        runs: page.text.runs,
        ...(area ? { box: area } : {}),
        ...(input.group === 'all' ? {} : { group: input.group }),
        limit: summary ? Number.MAX_SAFE_INTEGER : (limit ?? 50),
        ...(summary ? {} : { offset: input.offset, limits, offsets }),
        ...(input.fill
          ? { fills: typeof input.fill === 'string' ? [input.fill] : input.fill }
          : {}),
        ...(input.side
          ? { sideMm: { min: sidePaper(input.side.min), max: sidePaper(input.side.max) } }
          : {}),
      })
      const len = (paperMm: number) => (k ? mm1(paperMm * k) : null)
      const area2 = (paperMm2: number) => (k ? Math.round(paperMm2 * k * k) : null)
      const pt2 = (paperMm2: number) => round(paperMm2 / (25.4 / 72) ** 2, 1)
      // Positions: PDF points, or real mm in the grid frame.
      const at = (p: Point2) => {
        if (!frame) return pointToPt(p)
        const r = toReal(frame, p)!
        return { x: mm1(r.x) || 0, y: mm1(r.y) || 0 }
      }
      const boxAt = (b: PdfBox) => {
        if (!frame) return boxOut(b)
        const corners = [
          { x: b.minX, y: b.minY },
          { x: b.maxX, y: b.minY },
          { x: b.maxX, y: b.maxY },
          { x: b.minX, y: b.maxY },
        ].map((p) => toReal(frame, p)!)
        const xs = corners.map((p) => p.x)
        const ys = corners.map((p) => p.y)
        return {
          x: mm1(Math.min(...xs)),
          y: mm1(Math.min(...ys)),
          width: mm1(Math.max(...xs) - Math.min(...xs)),
          height: mm1(Math.max(...ys) - Math.min(...ys)),
        }
      }
      type Polygon = (typeof geometry.outlines)[number]
      // A shape once: its points, centre and area, and a rectangle's sides and turn; sizes in real
      // mm with a scale, else in PDF points. Its box is the points' extent, so it is left out: each
      // shape said itself four ways, most of a full read (the agent token budget).
      const rectangle = (p: Polygon) =>
        p.rectangle
          ? {
              rectangle: {
                ...(k
                  ? { width: len(p.rectangle.widthMm), length: len(p.rectangle.lengthMm) }
                  : {
                      widthPt: mmToPt(p.rectangle.widthMm),
                      lengthPt: mmToPt(p.rectangle.lengthMm),
                    }),
                rotationDeg: longSideDeg(p.rectangle.directionRad, frame ? rotation : 0),
              },
            }
          : {}
      const centre = (p: Polygon) => at(boxCenter(p.box))
      const areaOf = (p: Polygon) => (k ? { area: area2(p.areaMm2) } : { areaPt2: pt2(p.areaMm2) })
      const polygon = (p: Polygon) => ({
        points: p.points.map(at),
        ...(p.simplified ? { simplified: true } : {}),
        ...areaOf(p),
        centre: centre(p),
        ...rectangle(p),
        ...(p.holes ? { holes: p.holes } : {}),
      })
      type Opening = (typeof geometry.openings)[number]
      const opening = (p: Opening) => ({
        // Any outline, with what the text inside says.
        outline: p.points.map(at),
        kind: p.kind,
        ...(p.holeKind ? { suggestedHoleType: HOLE_SUGGESTION_NAMES[p.holeKind] } : {}),
        centre: centre(p),
        ...areaOf(p),
        ...rectangle(p),
      })
      const stats = page.linework.stats
      const head = {
        pageId: page.pageId,
        scale: scaleSummary(scale),
        ...(scaleNote(scale) ? { notes: [scaleNote(scale)] } : {}),
        ...(originOut ? { origin: originOut, units: 'mm' } : { units: 'pt' }),
        ...(geometry.skipped.length ? { skipped: geometry.skipped } : {}),
        ...(stats && (stats.shadings || stats.images)
          ? { notLinework: { shadings: stats.shadings, images: stats.images } }
          : {}),
      }
      const wantFill = input.group !== 'style'
      const wantStyle = input.group !== 'fill'
      if (summary) {
        const sizeOf = (p: Polygon) =>
          p.rectangle
            ? k
              ? `${Math.round(p.rectangle.widthMm * k)} x ${Math.round(p.rectangle.lengthMm * k)} mm`
              : `${round(mmToPt(p.rectangle.widthMm), 1)} x ${round(mmToPt(p.rectangle.lengthMm), 1)} pt`
            : null
        const sizes = (shapes: readonly Polygon[]) => {
          const counts = new Map<string, number>()
          let other = 0
          for (const shape of shapes) {
            const size = sizeOf(shape)
            if (size) counts.set(size, (counts.get(size) ?? 0) + 1)
            else other++
          }
          return {
            sizes: [...counts]
              .sort((a, b) => b[1] - a[1])
              .slice(0, SUMMARY_LIST)
              .map(([size, count]) => ({ size, count })),
            ...(other ? { otherShapes: other } : {}),
          }
        }
        const brief: Record<string, unknown> = {
          ...head,
          summary: true,
          ...(wantFill
            ? {
                ...(geometry.fills.length > SUMMARY_LIST
                  ? { fillCount: geometry.fills.length }
                  : {}),
                fills: geometry.fills.slice(0, SUMMARY_LIST).map((g) => ({
                  fill: g.fill,
                  count: g.count,
                  totalArea: area2(g.totalAreaMm2),
                  ...sizes(g.shapes),
                })),
                hatches: geometry.hatches.length,
              }
            : {}),
          ...(wantStyle
            ? {
                lineStyles: geometry.lineStyles.slice(0, SUMMARY_LIST).map((s) => ({
                  widthPt: round(s.widthMm / (25.4 / 72), 3),
                  color: s.color,
                  dashed: s.dashed,
                  segmentCount: s.segmentCount,
                  length: len(s.lengthMm),
                })),
                outlines: {
                  count: geometry.outlines.length,
                  largest: geometry.outlines.slice(0, 3).map((o) => ({
                    corners: o.points.length,
                    area: area2(o.areaMm2),
                    box: boxAt(o.box),
                  })),
                },
              }
            : {}),
          openings: geometry.openings.slice(0, SUMMARY_LIST).map(opening),
          ...(geometry.openings.length > SUMMARY_LIST
            ? { openingCount: geometry.openings.length }
            : {}),
          ...(geometry.openingsTruncated
            ? { openingsTruncated: true, openingsNote: OPENINGS_TRUNCATED }
            : {}),
          note: 'A summary. Give "limit" for the shapes, lines and outlines themselves (largest first), and a view or region to keep it short.',
        }
        return agentOk(brief)
      }
      const full: Record<string, unknown> = {
        ...head,
        ...(wantFill
          ? {
              fills: geometry.fills.map((g) => ({
                fill: g.fill,
                count: g.count,
                totalArea: area2(g.totalAreaMm2),
                shapes: g.shapes.map(polygon),
              })),
              hatches: geometry.hatches.map((h) => ({
                box: boxAt(h.box),
                width: len(h.box.maxX - h.box.minX),
                height: len(h.box.maxY - h.box.minY),
                anglesDeg: h.anglesDeg,
                segmentCount: h.segmentCount,
              })),
            }
          : {}),
        ...(wantStyle
          ? {
              lineStyles: geometry.lineStyles.map((s) => ({
                widthPt: round(s.widthMm / (25.4 / 72), 3),
                color: s.color,
                dashed: s.dashed,
                segmentCount: s.segmentCount,
                length: len(s.lengthMm),
                lengthPt: mmToPt(s.lengthMm),
                lines: s.lines.map((l) => ({
                  from: at(l.a),
                  to: at(l.b),
                  length: len(l.lengthMm),
                })),
              })),
              outlines: geometry.outlines.map(polygon),
            }
          : {}),
        openings: geometry.openings.map(opening),
        ...(geometry.openingsTruncated
          ? { openingsTruncated: true, openingsNote: OPENINGS_TRUNCATED }
          : {}),
        truncated: geometry.truncated,
        ...(input.offset ? { offset: input.offset } : {}),
        ...(geometry.nextOffset !== null ? { nextOffset: geometry.nextOffset } : {}),
        ...(geometry.cut.length ? { cut: geometry.cut } : {}),
        ...(geometry.cut.length ? { more: geometryCutNote(geometry.cut) } : {}),
        ...(capped.length
          ? {
              capped: `${capped.join(', ')} ${capped.length === 1 ? 'is' : 'are'} above ${GEOMETRY_LIST_CAP}, the most of one list in one call: ${GEOMETRY_LIST_CAP} were read; page on with offsets.`,
            }
          : {}),
      }
      return agentOk(full)
    },
  })

const OPENINGS_TRUNCATED =
  'The page has more X diagonals than are looked at in one read: some openings may be missing. Read a view or region for the rest.'

/** Marks listed by locate_marks at most. */
const MAX_MARKS = 500

/**
 * RY18 with RY7: `locate_marks { byMark: true }` rows, one per mark (upper-cased): its count, the
 * crossings it is at, how many are low confidence, and each ambiguous place as the crossing read
 * with the second one (alsoNear) so the doubt survives the shorter answer.
 */
export const marksByMark = (
  marks: readonly Pick<MarkReading, 'text' | 'crossing' | 'ambiguous' | 'alsoNear'>[],
  confidences: readonly Confidence[],
) => {
  const counts = new Map<
    string,
    {
      mark: string
      count: number
      crossings: string[]
      needsReview: number
      ambiguous: { crossing: string; alsoNear: string | null }[]
    }
  >()
  marks.forEach((mark, m) => {
    const key = mark.text.toUpperCase()
    let row = counts.get(key)
    if (!row)
      counts.set(key, (row = { mark: key, count: 0, crossings: [], needsReview: 0, ambiguous: [] }))
    row.count++
    if (mark.crossing) row.crossings.push(mark.crossing.grids.join('/'))
    if (confidences[m] === 'low') row.needsReview++
    if (mark.ambiguous && mark.crossing)
      row.ambiguous.push({
        crossing: mark.crossing.grids.join('/'),
        alsoNear: mark.alsoNear ? mark.alsoNear.grids.join('/') : null,
      })
  })
  return [...counts.values()].map((row) => ({
    mark: row.mark,
    count: row.count,
    crossings: row.crossings,
    ...(row.needsReview ? { needsReview: row.needsReview } : {}),
    ...(row.ambiguous.length ? { ambiguous: row.ambiguous } : {}),
  }))
}

const locateMarksTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'locate_marks',
    title: 'Locate marks',
    description: `Marks on a plan (column marks C1…C12 on a key plan, wall or footing marks) with the grid crossing nearest each, read as read_grids reads the gridlines: each mark (its text) at its position, the crossing { grids: ["7", "F"], at } and the mark's offset from it, with ambiguous when a second grid crossing lies within 1.25× the nearest's distance (that crossing named in alsoNear; the crossing is in doubt, not the mark); each mark has a confidence (low: no crossing; medium: ambiguous, or no or an ambiguous shape) and reasons, needsReview counts the low ones. "pattern" is a regular expression the whole text must match (default ${DEFAULT_MARK_PATTERN}, case ignored); labels inside grid bubbles and text outside the gridlines' area (a schedule beside the plan) are left out. byMark lists the crossings of each mark ("14/C"). Input byMark: true answers per mark only (RY18): its count, the crossings it is at, how many need review and its ambiguous crossings (each with the crossing alsoNear), with no location per mark (much shorter for a plan of many marks; unclaimed shapes as a count). With a scale, positions and offsets are real mm in the frame of read_grids (origin as there); without one, PDF points. Pair with read_table { interpret: "column-schedule" } for the sizes. attach: "fills" also ties each mark to the filled shape it tags (IL-67): the nearest filled shape (any color but white masks; not walls or slabs longer than 40 paper mm) within 25 paper mm of the mark, with its fill, center, box, size (real mm with a scale, else PDF points), turn (rotationDeg: the long side's direction, 0° to 180°) and distance from the mark (ambiguousShape when another is nearly as near), the symbol drawn around the mark (circle, hexagon, diamond, box, triangle, other, none), and "unclaimed": the shapes like the claimed ones (same fill, similar size) no mark claims, such as an untagged column. ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject({
      ...areaInputs,
      pattern: z.string().min(1).default(DEFAULT_MARK_PATTERN),
      origin: z
        .tuple([z.string().min(1), z.string().min(1)])
        .optional()
        .describe('The two gridlines whose crossing reads 0, 0, e.g. ["1", "A"].'),
      attach: z
        .enum(['grid', 'fills'])
        .default('grid')
        .describe('grid: the nearest grid crossing; fills: also the filled shape each mark tags'),
      byMark: z
        .boolean()
        .default(false)
        .describe(
          'true: per mark its count, crossings and needsReview instead of every location (RY18)',
        ),
    }),
    async run(target, input) {
      const pattern = markPattern(input.pattern)
      if (!pattern) return agentRefusal(`"${input.pattern}" is no regular expression.`)
      const source = drawingSource(target)
      const prepared = await prepareArea(source, input, false)
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, area, rotation } = prepared
      const reading = await gridsReading(source, prepared, input.origin)
      if (typeof reading === 'string') return agentRefusal(reading)
      const { grids } = reading
      const scale = readerScaleOf(prepared.scale, reading.scale)
      if (input.origin && !grids.origin)
        return agentRefusal(
          `Gridlines ${input.origin.join(' and ')} were not both read, or are parallel. Read: ${grids.grids.map((g) => g.name).join(', ') || 'none'}.`,
        )
      if (grids.grids.length < 2)
        return agentRefusal(
          `Too few gridlines read to place marks (${grids.grids.map((g) => g.name).join(', ') || 'none'}). Give the view or region of the plan.`,
        )
      const found = locateMarks({
        runs: page.text.runs,
        grids: grids.grids,
        pattern,
        ...(area ? { box: area } : {}),
      })
      const frame: DrawingFrame | null = scale
        ? { ratio: scale.ratio, rotation, origin: grids.origin?.point ?? { x: 0, y: 0 } }
        : null
      const at = (p: Point2) => {
        if (!frame) return pointToPt(p)
        const r = toReal(frame, p)!
        return { x: mm1(r.x) || 0, y: mm1(r.y) || 0 }
      }
      const byMark: Record<string, string[]> = {}
      for (const mark of found.marks)
        if (mark.crossing)
          (byMark[mark.text.toUpperCase()] ??= []).push(mark.crossing.grids.join('/'))
      // attach "fills": the shape each mark tags, from the page's painted paths.
      let objects: ReturnType<typeof readTagObjects> | null = null
      if (input.attach === 'fills') {
        let paths = page.linework?.paths ? page.linework : null
        if (!paths) {
          try {
            paths = await source.linework(page.pageId, true)
          } catch (error) {
            return agentRefusal(
              `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
        }
        if (paths.tooDense) return agentRefusal('The page is too dense to read its shapes.')
        objects = readTagObjects(
          paths,
          found.marks.map((mark) => ({ text: mark.text, boxMm: mark.box })),
          area ? { box: area } : {},
        )
      }
      const k = scale?.ratio ?? null
      const lengthOut = (paperMm: number) => (frame && k ? mm1(paperMm * k) : mmToPt(paperMm))
      const shapeOut = (index: number) => {
        const shape = objects!.shapes[index]
        const p = shape.polygon
        const rect = p.rectangle
        return {
          fill: shape.fill,
          centre: at(boxCenter(p.box)),
          box: boxOut(p.box),
          ...(rect
            ? {
                width: lengthOut(rect.widthMm),
                length: lengthOut(rect.lengthMm),
                rotationDeg: longSideDeg(rect.directionRad),
              }
            : {
                width: lengthOut(Math.min(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY)),
                length: lengthOut(Math.max(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY)),
              }),
        }
      }
      // C3: a mark is sure when it has one nearest crossing (and shape, with attach fills); every
      // mark is reviewed, so needsReview counts the ones past MAX_MARKS too.
      const markReviews = found.marks.map((mark, m) => {
        const tag = objects?.tags[m]
        const reasons = [
          !mark.crossing && 'no-crossing',
          mark.ambiguous && 'another-crossing-near',
          tag && tag.shape < 0 && 'no-shape',
          tag?.ambiguous && 'another-shape-near',
        ]
        const level: Confidence = !mark.crossing ? 'low' : reasons.some(Boolean) ? 'medium' : 'high'
        return reviewed(level, reasons)
      })
      const review = reviewSummary(markReviews)
      const notes = [
        ...tooDenseNote(reading),
        ...[scaleNote(scale), reviewNote(review, 'marks')].filter((n): n is string => !!n),
        ...(scale ? [] : ['No scale: positions are in PDF points. Give "scale" for real mm.']),
        ...(grids.duplicates.length
          ? [
              `Gridlines ${grids.duplicates.join(', ')} were read more than once (several drawings): give a view or region.`,
            ]
          : []),
        ...(found.marks.some((m) => m.ambiguous)
          ? [
              'Ambiguous marks have a second grid crossing within 1.25× the nearest (alsoNear names it): check them on render_page.',
            ]
          : []),
      ]
      const head = {
        pageId: page.pageId,
        scale: scaleSummary(scale),
        units: frame ? 'mm' : 'pt',
        needsReview: review.needsReview,
        origin: grids.origin
          ? { grids: grids.origin.grids, at: pointToPt(grids.origin.point) }
          : null,
      }
      // RY18: counts per mark, each with the crossings it is at, instead of every location.
      if (input.byMark) {
        return agentOk<Record<string, unknown>>({
          ...head,
          total: found.marks.length,
          marks: marksByMark(
            found.marks,
            markReviews.map((r) => r.confidence),
          ),
          ...(objects ? { unclaimed: objects.unclaimed.length } : {}),
          ...(found.outside ? { outside: found.outside } : {}),
          ...(notes.length ? { notes } : {}),
        })
      }
      return agentOk<Record<string, unknown>>({
        ...head,
        ...cappedList('marks', found.marks, MAX_MARKS, (mark, m) => {
          const here = at(mark.centre)
          const crossing = mark.crossing ? at(mark.crossing.point) : null
          const tag = objects?.tags[m]
          return {
            mark: mark.text,
            at: here,
            crossing: mark.crossing ? { grids: mark.crossing.grids, at: crossing } : null,
            offset: crossing
              ? { x: round(here.x - crossing.x, 1), y: round(here.y - crossing.y, 1) }
              : null,
            // RY7: ambiguous is about the crossing (a second one within 1.25×), named here.
            ...(mark.ambiguous ? { ambiguous: true } : {}),
            ...(mark.alsoNear
              ? { alsoNear: { grids: mark.alsoNear.grids, at: at(mark.alsoNear.point) } }
              : {}),
            ...markReviews[m],
            ...(tag
              ? {
                  symbol: tag.symbol,
                  shape:
                    tag.shape >= 0
                      ? { ...shapeOut(tag.shape), distance: lengthOut(tag.distanceMm ?? 0) }
                      : null,
                  ...(tag.ambiguous ? { ambiguousShape: true } : {}),
                }
              : {}),
          }
        }),
        byMark,
        ...(objects ? cappedList('unclaimed', objects.unclaimed, MAX_MARKS, shapeOut) : {}),
        ...(found.marks.length > MAX_MARKS ? { truncated: true } : {}),
        ...(found.outside ? { outside: found.outside } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

const compareGridsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'compare_grids',
    title: 'Compare grids',
    description:
      "Reads the gridlines of two or more pages (as read_grids does, each page at its own scale) and compares them on the names they share: the spacing between neighboring gridlines page by page, with those that differ by more than the tolerance (mm, default 25), and the names some pages lack. \"transforms\" gives, for each page after the first, the transform that best maps its grid crossings onto the first page's (least squares on the crossings both name; offset, uniform scale and rotationDeg counterclockwise, x' = a·x + c·y + e, y' = b·x + d·y + f in PDF points), with the residual and worst miss in points (and real mm at the first page's scale) and each crossing's miss; null with fewer than two shared crossings. Give each page a view or region when it holds several drawings.",
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      pageIds: z
        .array(
          z.union([
            drawingPageInput,
            z.strictObject({
              page: drawingPageInput,
              view: viewRef.optional(),
              region: box.optional(),
              scale: scaleInput.optional(),
            }),
          ]),
        )
        .min(2)
        .max(12)
        .describe('Pages ("S2.09", 70) or { page, view?, region?, scale? }.'),
      tolerance: z.number().positive().default(25).describe('Millimeters'),
    }),
    async run(target, { pageIds: pages, tolerance }) {
      const source = drawingSource(target)
      const read: PageGrids[] = []
      const perPage: {
        page: string | number
        pageId: string
        scale: ReturnType<typeof scaleSummary>
        gridlines: string[]
      }[] = []
      for (const given of pages) {
        const entry = typeof given === 'object' ? given : { page: given }
        const prepared = await prepareArea(source, { ...entry, pageId: entry.page }, 'segments')
        if (typeof prepared === 'string') return agentRefusal(`${entry.page}: ${prepared}`)
        const { grids, scale } = gridsOf(prepared.page, prepared.area, prepared.scale)
        read.push({ page: prepared.page.pageId, grids, ratio: scale?.ratio ?? null })
        perPage.push({
          page: entry.page,
          pageId: prepared.page.pageId,
          scale: scaleSummary(scale),
          gridlines: grids.grids.map((g) => g.name),
        })
      }
      const comparison = compareGrids(read, tolerance)
      // Each page onto the first, fitted on the crossings both read.
      const asPage = (r: PageGrids) => ({ pageId: r.page, grids: r.grids, ratio: r.ratio })
      const transforms = read.slice(1).map((r) => ({
        page: r.page,
        fit: gridTransformOut(asPage(r), asPage(read[0])),
      }))
      return agentOk({
        pages: perPage,
        transforms: transforms.map(
          ({ page, fit }) => fit ?? { from: page, to: read[0].page, transform: null },
        ),
        shared: comparison.shared,
        differing: comparison.spacings
          .filter((s) => s.differs)
          .map((s) => ({
            from: s.from,
            to: s.to,
            difference: mm1(s.differenceMm),
            spacings: s.values.map((v) => ({ pageId: v.page, spacing: mm1(v.spacingMm) })),
          })),
        spacings: comparison.spacings.map((s) => ({
          from: s.from,
          to: s.to,
          difference: mm1(s.differenceMm),
          differs: s.differs,
          spacings: s.values.map((v) => ({ pageId: v.page, spacing: mm1(v.spacingMm) })),
        })),
        partial: comparison.partial,
        ...(comparison.unscaled.length ? { unscaled: comparison.unscaled } : {}),
        ...(comparison.ambiguous.length ? { ambiguous: comparison.ambiguous } : {}),
      })
    },
  })

const readSpotElevationsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_spot_elevations',
    title: 'Read spot elevations',
    description: `The spot elevations of a plan (IL-69) and the slab step lines between them: each elevation text ("EL -9' - 8"", "-10' - 11"", "T.O. SLAB EL. 100'-6"", "+12.500" in meters on a metric drawing; unsigned lengths without EL are dimensions and left out) with its value in mm, its box, and its target: the far end of its leader (followed through up to three joined pieces; dot true when a dot or arrow is drawn there), else the text's center (confidence low; reasons, needsReview counts the low ones). Steps are long lines with short ticks along one side (from, to, the tick count, side: the unit normal toward the ticks), the boundaries between slab zones. With "at" (a point in PDF points) also slabTop: the nearest elevation reached from the point without crossing a step line, and nearestAcrossStep when a nearer one is across a step. Everything in PDF points. ${AREA_NOTE}`,
    effect: 'read',
    input: z.strictObject({
      ...areaInputs,
      at: ptPoint.optional().describe('A point whose slab top to find (PDF points)'),
      limit: z.number().int().min(1).max(1000).default(300),
    }),
    async run(target, input) {
      const prepared = await prepareArea(drawingSource(target), input, 'paths')
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { page, area, scale } = prepared
      if (!page.linework || page.linework.tooDense)
        return agentRefusal('The page is too dense to read its drawing.')
      // Metric scales are multiples of 5 (1:50, 1:100); imperial ones of 12 or powers of 2.
      const ratio = Math.round(scale?.ratio ?? 0)
      const metric = ratio > 0 && ratio % 5 === 0 && ratio % 12 !== 0
      const result = readSpotElevations({
        runs: page.text.runs,
        linework: page.linework,
        ...(area ? { box: area } : {}),
        bare: metric ? 'm' : null,
      })
      const spotOut = (spot: (typeof result.spots)[number]) => ({
        text: spot.text,
        value: spot.valueMm,
        ...(spot.prefixed ? { prefixed: true } : {}),
        box: boxOut(spot.boxMm),
        target: pointToPt(spot.target),
        ...(spot.leader.length ? { leader: spot.leader.map(pointToPt) } : {}),
        dot: spot.dot,
        ...spotReview(spot),
      })
      const spotReview = (spot: (typeof result.spots)[number]) =>
        reviewed(spot.confidence, [
          !spot.leader.length && 'no-leader',
          spot.leader.length > 0 && !spot.dot && 'no-dot-at-leader-end',
        ])
      const review = reviewSummary(result.spots.map(spotReview))
      const top = input.at ? slabTopAt(pointToMm(input.at), result) : null
      const note = reviewNote(review, 'spot elevations')
      return agentOk({
        pageId: page.pageId,
        needsReview: review.needsReview,
        ...(note ? { notes: [note] } : {}),
        // C2: spots and steps each the first `limit`, with their totals (steps were cut silently).
        ...cappedList('spots', result.spots, input.limit, spotOut),
        ...(result.spots.length > input.limit ? { truncated: true } : {}),
        ...cappedList('steps', result.steps, input.limit, (step) => ({
          from: pointToPt(step.a),
          to: pointToPt(step.b),
          ticks: step.ticks,
          side: { x: round(step.side.x, 3) || 0, y: round(step.side.y, 3) || 0 },
        })),
        ...(result.steps.length > input.limit ? { truncated: true } : {}),
        ...(top
          ? {
              slabTop: top.spot
                ? { ...spotOut(top.spot), distance: mmToPt(top.distanceMm ?? 0) }
                : null,
              ...(top.nearestAcrossStep
                ? { nearestAcrossStep: spotOut(top.nearestAcrossStep) }
                : {}),
            }
          : {}),
      })
    },
  })

/** The drawing readers (IM-6 part B) over `reader`. */
export const createPdfDrawingTools = (reader: PdfDocumentReader): AnyAgentTool[] =>
  [
    readGridsTool(reader),
    readLevelsTool(reader),
    readDimensionsTool(reader),
    getPageGeometryTool(reader),
    locateMarksTool(reader),
    compareGridsTool(reader),
    readSpotElevationsTool(reader),
  ] as AnyAgentTool[]
