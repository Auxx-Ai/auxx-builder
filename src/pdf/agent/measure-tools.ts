/**
 * W4 of the agent tools review ("Proposed takeoff tools"; follow-ups D5): two read-only scale
 * tools over the one scale resolver (`./scale-resolver.ts`, C5).
 *
 * - `measure_shape`: a polyline or an outline (points in PDF points, or an existing markup by id)
 *   measured in real mm at one scale: length, or perimeter and area, with the scale used
 *   (`scaleReport`) and a confidence (C3). The design's `measure` (point to point in a model) holds
 *   the plain name for every route, so the PDF's measure is `measure_shape`.
 * - `check_scale`: the scales of a page or a view side by side, the call's own, the user's
 *   calibration, the view's title and the sheet's title block, the scale the area's text names and
 *   the one its dimension strings agree on: `{ ratio, source, alternatives, agree }` with a note
 *   when they disagree and a confidence.
 *
 * Both read the page's text and linework (the dimension strings) and change nothing. The order is
 * the resolver's: the call's `scale`, the calibration, the view's title (then the title block's),
 * the area's scale text, the dimensions (`withDimensions`: they check, never override).
 *
 * Confidence of a scale (`scaleConfidence`): low without one or when a source disagrees, medium for
 * one source alone (nothing checks it), high when two or more sources agree.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { readDimensions } from '../drawing/dimensions'
import { boxCenter } from '../drawing/frame'
import { formatMeasureArea, formatMeasureLength } from '../measure/format'
import { chainLength, regionLoopLengths } from '../measure/quantities'
import { isMeasurementMarkup, measureValue, scaleAt } from '../measure/scale'
import type { PdfMeasureFormat } from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { regionFilledArea } from '../model/region'
import {
  boxHasArea,
  boxInput,
  boxMmOf,
  boxOut,
  type ResolvedView,
  resolvedOf,
  resolveViewRef,
  scaleInput,
  viewRef,
} from './area-input'
import { pointToMm, ptPoint, round } from './define'
import { defineReadTool, documentIdField } from './document-read-tools'
import type { PdfDocumentReader } from './document-reader-core'
import {
  type DrawingPageData,
  type DrawingPageInfo,
  type DrawingSource,
  drawingPageInput,
  drawingSource,
  pageOf,
  readDrawingPage,
  sheetOf,
  viewsOf,
} from './drawing-source'
import { lowerOf, type Reviewed, reviewed } from './review'
import {
  chooseScale,
  familyOfRatio,
  type ResolvedScale,
  type ScaleCandidate,
  scaleCandidates,
  scaleNote,
  scaleReport,
  scalesAgree,
  withDimensions,
} from './scale-resolver'

/** At most this many points per shape. */
export const MEASURE_MAX_POINTS = 2000

// ── The confidence of a scale (C3) ───────────────────────────────────────────────────────────

/**
 * How sure the scale is: low without one or when a source disagrees (reasons
 * `disagrees-with-<source>`), medium for one source alone (`not-corroborated`, plus
 * `dimensions-only` when the dimensions are that source), high when two or more agree.
 */
export function scaleConfidence(scale: ResolvedScale | null): Reviewed {
  if (!scale) return reviewed('low', ['no-scale'])
  const disagreeing = [
    ...new Set(
      scale.alternatives
        .filter((alternative) => !scalesAgree(alternative.ratio, scale.ratio))
        .map((alternative) => `disagrees-with-${alternative.source}`),
    ),
  ]
  if (disagreeing.length) return reviewed('low', disagreeing)
  if (!scale.alternatives.length)
    return reviewed('medium', [
      'not-corroborated',
      scale.source === 'dimensions' && 'dimensions-only',
    ])
  return reviewed('high')
}

// ── The scale of an area ─────────────────────────────────────────────────────────────────────

/** What the dimension strings of the area say of the scale. */
export interface DimensionCheck {
  /** Dimension strings read. */
  read: number
  /** Those with witness points found (their paper length is known). */
  measurable: number
  /** Those within 2 % of the chosen scale (null without a scale). */
  agreeing: number | null
  /** The scale most of them agree on, or null. */
  ratio: number | null
}

interface AreaScale {
  scale: ResolvedScale | null
  dimensions: DimensionCheck | null
  page: DrawingPageData
  notes: string[]
}

/**
 * The scale of `area` on `page` through the one resolver, the sheet's title-block scale added
 * after the view's own title when they differ, and the dimension strings read to check it.
 */
async function areaScale(
  source: DrawingSource,
  info: DrawingPageInfo,
  query: {
    area: PdfBox | null
    at?: Point2
    view: ResolvedView | undefined
    input: number | string | undefined
  },
): Promise<AreaScale | string> {
  const notes: string[] = []
  let page = await readDrawingPage(source, info, 'segments')
  if (typeof page === 'string') {
    // Without the linework the dimensions go unchecked; the other sources still answer.
    const text = await readDrawingPage(source, info, false)
    if (typeof text === 'string') return text
    page = text
    notes.push('The linework could not be read: the dimension strings were not checked.')
  }
  const candidates = scaleCandidates({
    document: source.document,
    pageId: info.id,
    area: query.area,
    runs: page.text.runs,
    input: query.input,
    view: query.view?.scale,
    ...(query.at ? { at: query.at } : {}),
  })
  if (typeof candidates === 'string') return candidates
  const sheet = await sheetScaleOf(source, info, query.view)
  if (sheet) candidates.push(sheet)
  const chosen = chooseScale(candidates)
  let dimensions: DimensionCheck | null = null
  let ratioFromDimensions: number | null = null
  if (page.linework) {
    if (page.linework.tooDense)
      notes.push(
        'The page is too dense to read its linework: the dimension strings were not checked.',
      )
    else {
      const read = readDimensions({
        runs: page.text.runs,
        linework: page.linework,
        ...(query.area ? { box: query.area } : {}),
        ratio: chosen?.ratio ?? null,
      })
      ratioFromDimensions = read.ratioFromDimensions
      dimensions = {
        read: read.dimensions.length,
        measurable: read.dimensions.filter((d) => d.paperMm !== null).length,
        agreeing: chosen
          ? read.dimensions.filter((d) => d.measuredMm !== null && d.confidence === 'high').length
          : null,
        ratio: read.ratioFromDimensions ? round(read.ratioFromDimensions, 4) : null,
      }
    }
  }
  const scale = withDimensions(chosen, ratioFromDimensions)
  const note = scaleNote(scale)
  if (note) notes.push(note)
  return { scale, dimensions, page, notes }
}

/**
 * The sheet's title-block scale as a candidate after the view's title (`detail: 'sheet'`), when
 * the view's scale is its own title's: null when the view's scale is the sheet's already, or the
 * title block names none ("As indicated").
 */
async function sheetScaleOf(
  source: DrawingSource,
  info: DrawingPageInfo,
  view: ResolvedView | undefined,
): Promise<ScaleCandidate | null> {
  const own = view?.scale
  if (own && typeof own === 'object' && own.source === 'sheet') return null
  const sheet = await sheetOf(source, info).catch(() => null)
  const scale = sheet?.scale
  if (!scale?.ratio) return null
  return {
    ratio: scale.ratio,
    source: 'view',
    detail: 'sheet',
    ...(scale.label ? { name: scale.label } : {}),
    ...(scale.family ? { family: scale.family } : {}),
  }
}

/** The view of the page whose box holds `point` (the smallest), or undefined. */
async function viewAt(
  source: DrawingSource,
  info: DrawingPageInfo,
  point: Point2,
): Promise<ResolvedView | undefined> {
  const views = await viewsOf(source, info)
    .then((read) => read.views)
    .catch(() => [])
  const holding = views
    .filter(
      (view) =>
        point.x >= view.boxMm.minX &&
        point.x <= view.boxMm.maxX &&
        point.y >= view.boxMm.minY &&
        point.y <= view.boxMm.maxY,
    )
    .sort((a, b) => boxArea(a.boxMm) - boxArea(b.boxMm))
  return holding[0] ? resolvedOf(holding[0]) : undefined
}

const boxArea = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

const viewOut = (view: ResolvedView | undefined) =>
  view ? { id: view.id, number: view.number, title: view.title } : null

/** The format real values are written in: the calibration's, else the scale family's default. */
const formatOf = (scale: ResolvedScale): PdfMeasureFormat =>
  scale.calibration?.format ?? defaultMeasureFormat(scale.family ?? familyOfRatio(scale.ratio))

// ── measure_shape ────────────────────────────────────────────────────────────────────────────

/** A shape to measure, page mm: one open chain, or closed loops (holes by nesting, even-odd). */
export interface MeasuredShape {
  closed: boolean
  chains: PdfMeasureVertex[][]
}

/** A turned box's corners, counterclockwise. */
function boxCorners(box: {
  center: Point2
  widthMm: number
  heightMm: number
  rotationDeg: number
}): Point2[] {
  const t = (box.rotationDeg * Math.PI) / 180
  const cos = Math.cos(t)
  const sin = Math.sin(t)
  const w = box.widthMm / 2
  const h = box.heightMm / 2
  return [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ].map(([x, y]) => ({
    x: box.center.x + x * cos - y * sin,
    y: box.center.y + x * sin + y * cos,
  }))
}

/** The kinds `measure_shape { markupId }` reads, for its refusal. */
const SHAPE_KINDS =
  'lines, arrows, polylines, polygons, rectangles, clouds, zones and length, Linear, area and perimeter measurements'

/** A markup's shape, page mm, or the refusal for a kind with no outline or polyline. */
export function shapeOfMarkup(markup: PdfMarkup): MeasuredShape | string {
  switch (markup.kind) {
    case 'line':
    case 'arrow':
      return { closed: false, chains: [[markup.geometry.start, markup.geometry.end]] }
    case 'measure-length':
      return { closed: false, chains: [[markup.geometry.a, markup.geometry.b]] }
    case 'polyline':
    case 'measure-polylength':
      return { closed: false, chains: [markup.geometry.points] }
    case 'polygon':
      return { closed: true, chains: [markup.geometry.points] }
    case 'cloud':
      return { closed: true, chains: [markup.geometry.points] }
    case 'rectangle':
      return { closed: true, chains: [boxCorners(markup.geometry.box)] }
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return { closed: true, chains: markup.geometry.loops }
    default:
      return `Markup ${markup.id} is a ${markup.kind}; measure_shape reads ${SHAPE_KINDS}.`
  }
}

/** A shape's paper measure (page mm, mm²). */
export interface PaperShape {
  /** Open: the chain's length. */
  lengthMm?: number
  /** Closed: every loop's length, the outer loops' and the holes'. */
  perimeterMm?: number
  outerMm?: number
  innerMm?: number
  /** Closed: the filled area (holes out, even-odd). */
  areaMm2?: number
  /** Closed: loops inside another (holes and islands). */
  holes?: number
}

/** The paper measure of `shape` (bulges as arcs). */
export function paperOfShape(shape: MeasuredShape): PaperShape {
  if (!shape.closed)
    return { lengthMm: shape.chains.reduce((sum, chain) => sum + chainLength(chain, false), 0) }
  const lengths = regionLoopLengths(shape.chains)
  return {
    perimeterMm: lengths.totalMm,
    outerMm: lengths.outerMm,
    innerMm: lengths.innerMm,
    areaMm2: regionFilledArea(shape.chains),
    holes: Math.max(0, shape.chains.length - 1),
  }
}

/** `paper` at `ratio` real mm per paper mm. */
export const realOfShape = (paper: PaperShape, ratio: number): PaperShape => ({
  ...(paper.lengthMm !== undefined ? { lengthMm: paper.lengthMm * ratio } : {}),
  ...(paper.perimeterMm !== undefined ? { perimeterMm: paper.perimeterMm * ratio } : {}),
  ...(paper.outerMm !== undefined ? { outerMm: paper.outerMm * ratio } : {}),
  ...(paper.innerMm !== undefined ? { innerMm: paper.innerMm * ratio } : {}),
  ...(paper.areaMm2 !== undefined ? { areaMm2: paper.areaMm2 * ratio * ratio } : {}),
  ...(paper.holes !== undefined ? { holes: paper.holes } : {}),
})

/** `shape` rounded for an answer: lengths to 0.1 mm (paper 0.01), areas to 1 mm² (paper 0.01). */
function shapeOut(shape: PaperShape, paper: boolean) {
  const length = (mm: number | undefined) =>
    mm === undefined ? undefined : round(mm, paper ? 2 : 1)
  const area = (mm2: number | undefined) =>
    mm2 === undefined ? undefined : round(mm2, paper ? 2 : 0)
  const out: Record<string, number> = {}
  const put = (key: string, value: number | undefined) => {
    if (value !== undefined) out[key] = value
  }
  put('lengthMm', length(shape.lengthMm))
  put('perimeterMm', length(shape.perimeterMm))
  if (shape.innerMm) {
    put('outerPerimeterMm', length(shape.outerMm))
    put('holePerimeterMm', length(shape.innerMm))
  }
  put('areaMm2', area(shape.areaMm2))
  if (shape.holes) put('holes', shape.holes)
  return out
}

/** Whether the shape's points lie under more than one calibration (scale regions, or none). */
function crossesScales(source: DrawingSource, pageId: string, shape: MeasuredShape): boolean {
  const seen = new Set<string>()
  for (const chain of shape.chains)
    for (const point of flattenVertices(chain, shape.closed)) {
      seen.add(scaleAt(source.document, pageId, point)?.id ?? 'none')
      if (seen.size > 1) return true
    }
  return false
}

/** The bounding box of a shape, page mm. */
function shapeBox(shape: MeasuredShape): PdfBox {
  const points = shape.chains.flat()
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  }
}

const shapeInput = z.strictObject({
  documentId: documentIdField,
  // C1: the shared page resolver (id, number or sheet number; a project's register sheet).
  pageId: drawingPageInput
    .optional()
    .describe(
      "The page: its id, its number from 1 or its sheet number (S2.09); with a project's id as documentId, a sheet of its register. Default the markup's page, else the page on screen (else the first).",
    ),
  points: z
    .array(ptPoint)
    .min(2)
    .max(MEASURE_MAX_POINTS)
    .optional()
    .describe('The shape in PDF points; give points or markupId.'),
  closed: z
    .boolean()
    .optional()
    .describe(
      'With points: true measures an outline (perimeter and area), false a polyline (length; default).',
    ),
  markupId: z
    .string()
    .min(1)
    .optional()
    .describe(`An existing markup measured as drawn: ${SHAPE_KINDS}.`),
  view: viewRef.optional(),
  scale: scaleInput.optional(),
})

const measureShapeTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'measure_shape',
    title: 'Measure a shape',
    description:
      'Measures a polyline (length) or an outline (perimeter and area, holes taken out) in real mm without drawing anything: points in PDF points (closed: true for an outline), or an existing markup by markupId (a line, polyline, polygon, rectangle, cloud, zone or measurement). One scale for the whole shape, as every reader takes it: "scale" if given, else the user\'s calibration under the shape\'s first point (a scale region, else the page scale), else the scale of the view holding it (its title, then the title block), else the scale its text names; the dimension strings check it. "scale" says the scale used, its source, the other sources and whether they agree; confidence is high when two sources agree, medium for one alone, low without a scale or when they disagree. A measurement markup also gives "recorded", the value the app measures (per scale region), for comparison. Paper values in "paper". check_scale compares the scales alone.',
    effect: 'read',
    input: shapeInput,
    async run(target, input) {
      if ((input.points === undefined) === (input.markupId === undefined))
        return agentRefusal('Give points (PDF points) or markupId, one of them.')
      const source = drawingSource(target)
      let markup: PdfMarkup | undefined
      let shape: MeasuredShape
      if (input.markupId !== undefined) {
        markup = source.document.records.markups.find((each) => each.id === input.markupId)
        if (!markup)
          return agentRefusal(
            `There is no markup "${input.markupId}". List them with list_markups.`,
          )
        const read = shapeOfMarkup(markup)
        if (typeof read === 'string') return agentRefusal(read)
        shape = read
      } else {
        const points = input.points!.map(pointToMm)
        if (input.closed && points.length < 3)
          return agentRefusal('An outline needs at least 3 points.')
        shape = { closed: !!input.closed, chains: [points] }
      }
      const info = await pageOf(source, input.pageId ?? markup?.pageId)
      if (typeof info === 'string') return agentRefusal(info)
      if (markup && markup.pageId !== info.id)
        return agentRefusal(
          `Markup ${markup.id} is on page ${source.pages.find((page) => page.id === markup.pageId)?.number ?? markup.pageId}, not on page ${info.number}; leave pageId out.`,
        )
      const first = shape.chains[0]?.[0]
      if (!first) return agentRefusal(`Markup ${markup?.id} has no points.`)
      const named = await resolveViewRef(source, info, input.view)
      if (typeof named === 'string') return agentRefusal(named)
      const view = named ?? (await viewAt(source, info, first))
      const read = await areaScale(source, info, {
        area: view?.boxMm ?? shapeBox(shape),
        at: { x: first.x, y: first.y },
        view,
        input: input.scale,
      })
      if (typeof read === 'string') return agentRefusal(read)
      const { scale } = read
      const notes = [...read.notes]
      const paper = paperOfShape(shape)
      let review = scaleConfidence(scale)
      if (crossesScales(source, info.id, shape)) {
        review = reviewed(lowerOf(review.confidence, 'medium'), [
          ...review.reasons,
          'crosses-scale-regions',
        ])
        notes.push(
          'The shape crosses scale regions (or leaves one): this measure uses one scale; a measurement markup is measured at the scale under each part (recorded).',
        )
      }
      if (!scale)
        notes.push(
          'No scale: real values are null. Give "scale", or set the page scale (set_page_scales, a PDF tool: on a project it needs the Sheets tab of the project); paper values are in "paper".',
        )
      const real = scale ? realOfShape(paper, scale.ratio) : null
      const format = scale ? formatOf(scale) : null
      const recorded = markup && isMeasurementMarkup(markup) ? recordedOf(source, markup) : null
      if (recorded && real) {
        const mine = shape.closed ? real.areaMm2 : real.lengthMm
        const theirs = shape.closed ? recorded.areaMm2 : recorded.lengthMm
        if (
          mine !== undefined &&
          theirs !== undefined &&
          !scalesAgree(mine || 1e-9, theirs || 1e-9)
        )
          notes.push(
            `The markup's own value (${recorded.scale}) differs from this measure: it is measured per scale region, its own scale or without its step segments.`,
          )
      }
      return agentOk({
        pageId: info.id,
        ...(markup ? { markupId: markup.id, markupKind: markup.kind } : {}),
        shape: shape.closed ? 'outline' : 'polyline',
        view: viewOut(view),
        ...(real ? shapeOut(real, false) : nullValues(shape.closed)),
        ...(real && format ? { text: textOf(real, format) } : {}),
        paper: shapeOut(paper, true),
        scale: scaleReport(scale),
        ...review,
        needsReview: review.confidence === 'low' ? 1 : 0,
        ...(recorded ? { recorded } : {}),
        ...(read.dimensions ? { dimensions: read.dimensions } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/** The real fields as null when there is no scale. */
const nullValues = (closed: boolean) =>
  closed ? { perimeterMm: null, areaMm2: null } : { lengthMm: null }

/** The real values as the scale's format writes them. */
function textOf(real: PaperShape, format: PdfMeasureFormat) {
  return {
    ...(real.lengthMm !== undefined ? { length: formatMeasureLength(real.lengthMm, format) } : {}),
    ...(real.perimeterMm !== undefined
      ? { perimeter: formatMeasureLength(real.perimeterMm, format) }
      : {}),
    ...(real.areaMm2 !== undefined ? { area: formatMeasureArea(real.areaMm2, format) } : {}),
  }
}

/** A measurement markup's value as the app measures it (scales applied, before slope and waste). */
function recordedOf(source: DrawingSource, markup: Parameters<typeof measureValue>[1]) {
  const value = measureValue(source.document, markup)
  if (!value.scale) return { scale: value.text.scale }
  const { measured } = value
  return {
    scale: value.text.scale,
    ...(measured.lengthMm !== undefined ? { lengthMm: round(measured.lengthMm, 1) } : {}),
    ...(measured.perimeterMm !== undefined ? { perimeterMm: round(measured.perimeterMm, 1) } : {}),
    ...(measured.areaMm2 !== undefined ? { areaMm2: round(measured.areaMm2, 0) } : {}),
    ...(measured.enclosedAreaMm2 !== undefined
      ? { areaMm2: round(measured.enclosedAreaMm2, 0) }
      : {}),
  }
}

// ── check_scale ──────────────────────────────────────────────────────────────────────────────

const checkInput = z.strictObject({
  documentId: documentIdField,
  // C1: the shared page resolver (id, number or sheet number; a project's register sheet).
  pageId: drawingPageInput
    .optional()
    .describe(
      "The page: its id, its number from 1 or its sheet number (S2.09); with a project's id as documentId, a sheet of its register. Default the page on screen (else the first).",
    ),
  view: viewRef.optional(),
  region: boxInput.optional().describe('Check only this part of the page (PDF points).'),
  scale: scaleInput
    .optional()
    .describe(
      'A scale to check against the drawing (it is then the one chosen, the others compared with it).',
    ),
})

/** One view's scale, for a sheet of several views checked whole. */
function viewScaleOf(
  source: DrawingSource,
  info: DrawingPageInfo,
  page: DrawingPageData,
  view: ResolvedView,
) {
  const candidates = scaleCandidates({
    document: source.document,
    pageId: info.id,
    area: view.boxMm,
    at: boxCenter(view.boxMm),
    runs: page.text.runs,
    view: view.scale,
  })
  const scale = typeof candidates === 'string' ? null : chooseScale(candidates)
  const review = scaleConfidence(scale)
  return {
    ...viewOut(view),
    box: boxOut(view.boxMm),
    scale: scaleReport(scale),
    ...review,
  }
}

const checkScaleTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'check_scale',
    title: 'Check a scale',
    description:
      "Compares the scales of a page or a view without changing anything: the user's calibration there (a scale region, else the page scale), the scale in the view's title and in the sheet's title block, the one scale the area's text names, and the scale its dimension strings agree on (each dimension's witness length against its value). Answers the scale the readers use (ratio: real mm per paper mm, name, source, in the order \"scale\" given, calibration, view, scale-text, dimensions), the other sources as alternatives, and agree (every source within 1 %), with a note when they disagree, the dimensions read and how many agree, and a confidence: high when two sources agree, medium for one alone, low without a scale or when they disagree. Without view or region, a sheet of one view checks that view; a sheet of several checks the page and lists each view's scale under views. Fix a wrong scale with set_page_scales (a PDF tool: on a project it needs the Sheets tab of the project).",
    effect: 'read',
    input: checkInput,
    async run(target, input) {
      const source = drawingSource(target)
      const info = await pageOf(source, input.pageId)
      if (typeof info === 'string') return agentRefusal(info)
      const named = await resolveViewRef(source, info, input.view)
      if (typeof named === 'string') return agentRefusal(named)
      const region = input.region ? boxMmOf(input.region) : null
      if (region && !boxHasArea(region)) return agentRefusal('The region has no area.')
      let view = named
      let others: ResolvedView[] = []
      if (!view && region) view = await viewAt(source, info, boxCenter(region))
      else if (!view) {
        const views = await viewsOf(source, info)
          .then((read) => read.views)
          .catch(() => [])
        if (views.length === 1) view = resolvedOf(views[0]!)
        else others = views.map(resolvedOf)
      }
      const area = region ?? view?.boxMm ?? null
      const read = await areaScale(source, info, {
        area,
        ...(area ? { at: boxCenter(area) } : {}),
        view,
        input: input.scale,
      })
      if (typeof read === 'string') return agentRefusal(read)
      const { scale } = read
      const report = scaleReport(scale)
      const review = scaleConfidence(scale)
      const notes = [...read.notes]
      if (!scale)
        notes.push(
          'No scale found: no calibration, no scale in the titles or the text, and the dimension strings agree on none. Set one with set_page_scales (a PDF tool: on a project it needs the Sheets tab of the project).',
        )
      const views = others.map((each) => viewScaleOf(source, info, read.page, each))
      const differing = views.filter(
        (each) => each.scale && scale && !scalesAgree(each.scale.ratio, scale.ratio),
      )
      if (others.length)
        notes.push(
          `The sheet has ${others.length} views${differing.length ? `, ${differing.length} at another scale than the page's` : ''}: pass view to check one (each view's scale is under views).`,
        )
      return agentOk({
        pageId: info.id,
        view: viewOut(view),
        ...(region ? { region: boxOut(region) } : {}),
        ratio: report?.ratio ?? null,
        name: report?.name ?? null,
        source: report?.source ?? null,
        ...(report?.detail ? { detail: report.detail } : {}),
        alternatives: report?.alternatives ?? [],
        agree: report?.agree ?? false,
        dimensions: read.dimensions,
        ...review,
        needsReview:
          (review.confidence === 'low' ? 1 : 0) +
          views.filter((each) => each.confidence === 'low').length,
        ...(views.length ? { views } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/** `measure_shape` and `check_scale` (W4) over `reader`. */
export const createMeasureTools = (reader: PdfDocumentReader): AnyAgentTool[] =>
  [measureShapeTool(reader), checkScaleTool(reader)] as AnyAgentTool[]
