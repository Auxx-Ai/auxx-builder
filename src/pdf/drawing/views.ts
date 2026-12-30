/**
 * The drawings on a sheet (improvement plan IM-6) and the conversion of page points to real units
 * through one of them. Pure: takes the page's text runs, its straight lines and the title block
 * (`title-block.ts`), all in page mm on the unrotated page.
 *
 * A view title is a line of text clearly larger than the page's usual text with a detail number
 * just before it ("16" in its bubble) or a scale just under it ("1/4\" = 1'-0\""), as Revit and
 * AutoCAD place them (a title of the usual size counts with both); the title may run in any direction, and its direction is the view's rotation
 * on the sheet. Each view's box is the drawing above and after its title: every piece of text and
 * linework on the page (inside the sheet border, outside the title block) goes to the nearest title
 * below and before it. A sheet with no view title is one view: the sheet's title and scale over the
 * whole drawing area.
 *
 * `pageToReal` turns a page point into real millimetres in the view's own axes (x along its title,
 * y up from it) through its scale: real = paper mm × ratio from the view's origin, by default the
 * corner of its box that is lower left as the view reads.
 */
import { dot } from '../../geometry/vec2'
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'
import type { PdfTextLine } from '../jobs/text-lines'
import {
  boxCenter,
  boxContains,
  cleanText,
  type DrawingLine,
  type DrawingRotation,
  linesBySize,
  quarterTurnOf,
  rotationAxes,
  runDirection,
  runHeight,
  unionBox,
} from './frame'
import { type ScaleRead, scaleOfText } from './title-block'

/** Where a view's scale was read. */
export type ViewScaleSource = 'view' | 'sheet'

export interface ViewScale extends ScaleRead {
  source: ViewScaleSource
  /** Where the scale text stands, page mm (null when it is the sheet's and not on the page). */
  boxMm: PdfBox | null
}

export interface DrawingView {
  /** `v1`, `v2`, … in reading order of the titles. */
  id: string
  /** The detail number in the title's bubble ("16"), or null. */
  number: string | null
  /** The title ("SHEAR WALL SECTION - LEVEL B8"), or the sheet's title for a sheet of one view. */
  title: string | null
  titleBoxMm: PdfBox | null
  scale: ViewScale | null
  /** The drawing with its title, page mm. */
  boxMm: PdfBox
  /** The view's turn on the sheet, degrees counterclockwise (its title's direction). */
  rotation: DrawingRotation
  /** Found from a view title, or the whole sheet taken as one view. */
  source: 'title' | 'sheet'
  confidence: 'high' | 'medium' | 'low'
}

export interface ViewsInput {
  runs: readonly PdfTextRun[]
  widthMm: number
  heightMm: number
  /** The page's straight lines (`straightLines`); without them boxes come from the text alone. */
  lines?: readonly DrawingLine[]
  /** The title block, left out of every view. */
  titleBlockMm?: PdfBox | null
  /** The sheet's title and scale from its title block, for a sheet of one view. */
  sheet?: { title: string | null; scale: ScaleRead | null }
}

/** Tuning of the view search, in multiples of the title's height unless said otherwise. */
export const VIEW_SEARCH = {
  /** A title is at least this many times the page's median text height. */
  titleHeight: 1.4,
  /**
   * A title of at least this many times the median height but under `titleHeight` counts with a
   * detail number in its bubble and a scale under it, both.
   */
  plainTitleHeight: 0.9,
  /** The detail number ends at most this far before the title, and lies this close across. */
  numberGap: 2,
  numberAcross: 1.2,
  /** The scale's baseline lies this far under the title's (from, to). */
  scaleBelow: [0.3, 2.5],
  /** Texts longer than this are notes, not titles or scales (characters). */
  maxTitleLength: 100,
  maxScaleLength: 40,
  /** Border lines run at least this share of the page and lie within this share of its edge. */
  borderLength: 0.5,
  borderEdge: 0.1,
  /** A border's lines running this far past the line across them make it no border, mm. */
  borderCornerMm: 1,
  /** This many lines of the drawing running on past a title's underline make it no bound. */
  linesPastUnderline: 3,
  /** Titles whose baselines lie within this share of the page height are one row. */
  rowShare: 0.06,
} as const

const DETAIL_NUMBER = /^(?:[A-Z]{0,2}\d{1,3}[A-Z]?|[A-Z])$/i
const PLAIN_NUMBER = /^\d{1,3}[A-Z]?$/i
/** A room's area ("615 SF", "57.1 m²"): never a title with a detail number before it. */
const AREA = /^[\d.,\s]*(?:S\.?\s?F\.?|SQ\.?\s?(?:FT|M)\.?|M2|M²|SQM)$/i
const LEADING_NUMBER = /^(\d{1,3}[A-Z]?)\s+(\S.*)$/i
const NOT_A_SCALE = /slope|ramp|grade|pitch|fall/i

interface Frame {
  line: PdfTextLine
  text: string
  height: number
  along: PdfPoint
  up: PdfPoint
  from: number
  to: number
  across: number
}

function frameOf(line: PdfTextLine): Frame {
  const along = runDirection(line)
  const up = { x: -along.y, y: along.x }
  return {
    line,
    text: cleanText(line.text),
    height: Math.max(runHeight(line), 1e-6),
    along,
    up,
    from: dot(line.startMm, along),
    to: dot(line.endMm, along),
    across: dot(line.startMm, up),
  }
}

const sameDirection = (a: Frame, b: Frame) => 1 - dot(a.along, b.along) < 1e-3

/** The scale a view's scale text names, or null (slopes are not scales). */
function viewScaleOf(text: string): ScaleRead | null {
  if (text.length > VIEW_SEARCH.maxScaleLength || NOT_A_SCALE.test(text)) return null
  return scaleOfText(text)
}

const median = (values: number[]) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** How far the lines of a border side reach along it: none yet (reaching past nothing). */
const noReach = () => ({ from: Number.POSITIVE_INFINITY, to: Number.NEGATIVE_INFINITY })
const extend = (reach: { from: number; to: number }, a: number, b: number) => {
  reach.from = Math.min(reach.from, a, b)
  reach.to = Math.max(reach.to, a, b)
}

/**
 * The sheet border: long lines near the page's edges (not on them, where a page's own outline
 * lies), and the box inside the outermost of them on each side (a wide view's title underline
 * lies further in); the page's edge on a side without one.
 *
 * A border closes at its corners. Where the outermost lines of a side are run past by the borders
 * on both sides across it, they are the drawing's own (a plan's title underline over half the page
 * wide, with its scale under it), and that side ends where those borders do (`border` still holds
 * the lines).
 */
export function drawingFrame(
  widthMm: number,
  heightMm: number,
  lines: readonly DrawingLine[],
): { boxMm: PdfBox; border: Set<DrawingLine> } {
  const border = new Set<DrawingLine>()
  const box = { minX: widthMm, minY: heightMm, maxX: 0, maxY: 0 }
  const onEdge = 1
  const reach = { left: noReach(), right: noReach(), bottom: noReach(), top: noReach() }
  const edgeX = VIEW_SEARCH.borderEdge * widthMm
  const edgeY = VIEW_SEARCH.borderEdge * heightMm
  for (const line of lines) {
    const dx = Math.abs(line.b.x - line.a.x)
    const dy = Math.abs(line.b.y - line.a.y)
    if (dy < 0.5 && dx >= VIEW_SEARCH.borderLength * widthMm) {
      const y = (line.a.y + line.b.y) / 2
      if (y > onEdge && y <= edgeY) {
        box.minY = Math.min(box.minY, y)
        extend(reach.bottom, line.a.x, line.b.x)
      } else if (y < heightMm - onEdge && y >= heightMm - edgeY) {
        box.maxY = Math.max(box.maxY, y)
        extend(reach.top, line.a.x, line.b.x)
      } else continue
      border.add(line)
    } else if (dx < 0.5 && dy >= VIEW_SEARCH.borderLength * heightMm) {
      const x = (line.a.x + line.b.x) / 2
      if (x > onEdge && x <= edgeX) {
        box.minX = Math.min(box.minX, x)
        extend(reach.left, line.a.y, line.b.y)
      } else if (x < widthMm - onEdge && x >= widthMm - edgeX) {
        box.maxX = Math.max(box.maxX, x)
        extend(reach.right, line.a.y, line.b.y)
      } else continue
      border.add(line)
    }
  }
  if (box.minX >= widthMm) box.minX = 0
  if (box.minY >= heightMm) box.minY = 0
  if (box.maxX <= 0) box.maxX = widthMm
  if (box.maxY <= 0) box.maxY = heightMm
  // The corners both borders across a side reach, where they lie on the page and past its lines.
  const minX = Math.max(reach.bottom.from, reach.top.from)
  const maxX = Math.min(reach.bottom.to, reach.top.to)
  const minY = Math.max(reach.left.from, reach.right.from)
  const maxY = Math.min(reach.left.to, reach.right.to)
  const past = VIEW_SEARCH.borderCornerMm
  if (minX > onEdge && minX < box.minX - past) box.minX = minX
  if (maxX < widthMm - onEdge && maxX > box.maxX + past) box.maxX = maxX
  if (minY > onEdge && minY < box.minY - past) box.minY = minY
  if (maxY < heightMm - onEdge && maxY > box.maxY + past) box.maxY = maxY
  return { boxMm: box, border }
}

const boxOfLine = (line: DrawingLine): PdfBox => ({
  minX: Math.min(line.a.x, line.b.x),
  minY: Math.min(line.a.y, line.b.y),
  maxX: Math.max(line.a.x, line.b.x),
  maxY: Math.max(line.a.y, line.b.y),
})

interface TitleFound {
  title: Frame
  /** The title's text without a leading detail number. */
  titleText: string
  number: { text: string; frame: Frame | null } | null
  scale: { read: ScaleRead; frame: Frame } | null
}

/** The view titles among `frames`, in reading order. */
function findTitles(frames: readonly Frame[]): TitleFound[] {
  const usual = median(frames.map((frame) => frame.height))
  const scales = frames.flatMap((frame) => {
    const read = viewScaleOf(frame.text)
    return read ? [{ read, frame }] : []
  })
  const found: TitleFound[] = []
  for (const title of frames) {
    // A title of the page's usual size counts only with both its bubble's number and a scale
    // under it (TOWER1's garage plans: "01 LEVEL B4" over "1/16\" = 1'-0\"" in the notes' size).
    const large = title.height >= VIEW_SEARCH.titleHeight * usual
    if (!large && title.height < VIEW_SEARCH.plainTitleHeight * usual) continue
    if (!/[A-Z]{2}/i.test(title.text) || title.text.length > VIEW_SEARCH.maxTitleLength) continue
    if (viewScaleOf(title.text) || DETAIL_NUMBER.test(title.text)) continue
    if (AREA.test(title.text.trim())) continue
    const h = title.height
    let number: TitleFound['number'] = null
    let titleText = title.text
    const leading = LEADING_NUMBER.exec(title.text)
    if (leading) {
      number = { text: leading[1], frame: null }
      titleText = leading[2]
    } else {
      let best: Frame | null = null
      for (const other of frames) {
        if (other === title || !sameDirection(other, title) || !DETAIL_NUMBER.test(other.text))
          continue
        if (other.height < 0.6 * h || other.height > 2.5 * h) continue
        const gap = title.from - other.to
        if (gap < -0.3 * h || gap > VIEW_SEARCH.numberGap * h) continue
        if (Math.abs(other.across - title.across) > VIEW_SEARCH.numberAcross * h) continue
        // A bubble holds the detail number over the sheet number ("1" over "A405"): a plain number
        // wins over one with letters, then the nearest.
        const rank = (frame: Frame) => (PLAIN_NUMBER.test(frame.text) ? 0 : 1)
        if (
          !best ||
          rank(other) < rank(best) ||
          (rank(other) === rank(best) && title.from - other.to < title.from - best.to)
        )
          best = other
      }
      if (best) number = { text: best.text, frame: best }
    }
    let scale: TitleFound['scale'] = null
    for (const candidate of scales) {
      const frame = candidate.frame
      if (!sameDirection(frame, title)) continue
      const below = title.across - frame.across
      if (below < VIEW_SEARCH.scaleBelow[0] * h || below > VIEW_SEARCH.scaleBelow[1] * h) continue
      if (frame.from < title.from - 2 * h || frame.from > title.to) continue
      if (!scale || below < title.across - scale.frame.across) scale = candidate
    }
    if (large ? number || scale : number?.frame && scale)
      found.push({ title, titleText, number, scale })
  }
  // Reading order: top to bottom in rows, then along.
  return found.sort((a, b) => {
    const ay = boxCenter(a.title.line.boxMm).y
    const by = boxCenter(b.title.line.boxMm).y
    return Math.abs(ay - by) > 2 * a.title.height ? by - ay : a.title.from - b.title.from
  })
}

/** The page's views: from their titles, or the whole drawing area as one. */
export function findViews(input: ViewsInput): DrawingView[] {
  const { widthMm, heightMm } = input
  const lines = input.lines ?? []
  const frame = drawingFrame(widthMm, heightMm, lines)
  const outside = (p: PdfPoint) =>
    !boxContains(frame.boxMm, p) || (!!input.titleBlockMm && boxContains(input.titleBlockMm, p))
  const runs = input.runs.filter((run) => run.text.trim() && !outside(boxCenter(run.boxMm)))
  const frames = linesBySize(runs)
    .map(frameOf)
    .filter((item) => item.text)
  const titles = findTitles(frames)

  // What the views are made of: text and lines inside the border, outside the title block.
  const items: PdfBox[] = runs.map((run) => run.boxMm)
  const titleBlock = input.titleBlockMm
  for (const line of lines) {
    if (frame.border.has(line)) continue
    const box = boxOfLine(line)
    if (outside(boxCenter(box))) continue
    // Lines on the page's edge or into the title block are the sheet's, not a view's.
    if (
      box.maxX <= 1 ||
      box.minX >= widthMm - 1 ||
      box.maxY <= 1 ||
      box.minY >= heightMm - 1 ||
      (titleBlock &&
        box.minX < titleBlock.maxX &&
        box.maxX > titleBlock.minX &&
        box.minY < titleBlock.maxY &&
        box.maxY > titleBlock.minY)
    )
      continue
    items.push(box)
  }

  if (!titles.length) {
    const box = unionBox(items) ?? frame.boxMm
    const sheetScale = input.sheet?.scale ?? null
    return [
      {
        id: 'v1',
        number: null,
        title: input.sheet?.title ?? null,
        titleBoxMm: null,
        scale: sheetScale ? { ...sheetScale, source: 'sheet', boxMm: null } : null,
        boxMm: box,
        rotation: dominantRotation(runs),
        source: 'sheet',
        confidence: 'medium',
      },
    ]
  }

  const inner = lines.filter((line) => !frame.border.has(line))
  const anchors = titles.map((found) => {
    const { title, number, scale } = found
    const start = Math.min(title.from, number?.frame?.from ?? title.from) - 0.5 * title.height
    const base = Math.min(title.across, scale?.frame.across ?? title.across) - 0.5 * title.height
    const own = [title.line.boxMm]
    if (number?.frame) own.push(number.frame.line.boxMm)
    if (scale) own.push(scale.frame.line.boxMm)
    const underline = underlineOf(title, start, inner)
    if (underline) own.push(boxOfLine(underline.line))
    // An underline that only underlines the title's text (AutoCAD) does not bound the view.
    // Nor does one the drawing runs on past (`runsPastUnderline`).
    const bounding =
      underline &&
      underline.end > title.to + 2 * title.height &&
      !runsPastUnderline(title, start, base, underline.end, titles, inner)
    const end = bounding ? underline.end + 0.5 * title.height : Number.POSITIVE_INFINITY
    return { found, start, end, base, boxes: [...own] as PdfBox[] }
  })
  const rowTolerance = VIEW_SEARCH.rowShare * heightMm
  /** The box's extent along `axis` (a unit vector). */
  const extentAlong = (box: PdfBox, axis: PdfPoint): [number, number] => {
    const xs = [box.minX * axis.x, box.maxX * axis.x]
    const ys = [box.minY * axis.y, box.maxY * axis.y]
    return [Math.min(...xs) + Math.min(...ys), Math.max(...xs) + Math.max(...ys)]
  }
  for (const box of items) {
    const p = boxCenter(box)
    let candidates: { index: number; up: number; along: number }[] = []
    anchors.forEach((anchor, index) => {
      const { along, up } = anchor.found.title
      const a = dot(p, along) - anchor.start
      const u = dot(p, up) - anchor.base
      if (u >= 0 && a <= anchor.end - anchor.start) candidates.push({ index, up: u, along: a })
    })
    // The nearest title below and before it wins; titles about one row high are told apart along
    // the row. With none before it, the drawing reaches back past its title: the first title of
    // the nearest row below.
    const after = candidates.filter((item) => item.along >= 0)
    if (after.length) candidates = after
    if (!candidates.length) continue
    const lowest = Math.min(...candidates.map((item) => item.up))
    candidates = candidates.filter((item) => item.up <= lowest + rowTolerance)
    const best = after.length
      ? candidates.reduce((x, y) => (y.along < x.along ? y : x))
      : candidates.reduce((x, y) => (y.along > x.along ? y : x))
    // A line across the start of another title of its row, or reaching well under its title (a
    // ground line, a long grid line), is no one view's.
    const chosen = anchors[best.index]
    const { along, up, height: h } = chosen.found.title
    const [from, to] = extentAlong(box, along)
    const crosses = anchors.some(
      (other) =>
        other !== chosen &&
        1 - dot(other.found.title.along, along) < 1e-3 &&
        Math.abs(other.base - chosen.base) <= rowTolerance &&
        other.start > from + h &&
        other.start < to - h,
    )
    if (crosses || extentAlong(box, up)[0] < chosen.base - 2 * h) continue
    chosen.boxes.push(box)
  }

  const sheetScale = input.sheet?.scale ?? null
  return anchors.map((anchor, index): DrawingView => {
    const { title, titleText, number, scale } = anchor.found
    const viewScale: ViewScale | null = scale
      ? { ...scale.read, source: 'view', boxMm: scale.frame.line.boxMm }
      : sheetScale?.ratio
        ? { ...sheetScale, source: 'sheet', boxMm: null }
        : null
    return {
      id: `v${index + 1}`,
      number: number?.text ?? null,
      title: titleText,
      titleBoxMm: title.line.boxMm,
      scale: viewScale,
      boxMm: unionBox(anchor.boxes) ?? title.line.boxMm,
      rotation: quarterTurnOf(title.along),
      source: 'title',
      confidence: number && scale ? 'high' : 'medium',
    }
  })
}

/**
 * The line under a view title (Revit and AutoCAD draw it from the bubble to the view's right
 * edge): along the title, just under its baseline, starting near the title's start and running at
 * least to its end. Its end bounds the view along the title, unless the drawing runs on past it.
 */
function underlineOf(
  title: Frame,
  start: number,
  lines: readonly DrawingLine[],
): { line: DrawingLine; end: number } | null {
  const h = title.height
  let best: { line: DrawingLine; end: number; length: number } | null = null
  for (const line of lines) {
    const d = { x: line.b.x - line.a.x, y: line.b.y - line.a.y }
    const length = Math.hypot(d.x, d.y)
    if (length < 1e-6 || Math.abs(dot(d, title.up)) > 0.01 * length) continue
    const across = dot(line.a, title.up)
    if (across > title.across || across < title.across - h) continue
    const from = Math.min(dot(line.a, title.along), dot(line.b, title.along))
    const to = Math.max(dot(line.a, title.along), dot(line.b, title.along))
    if (from < start - 2 * h || from > title.from + 2 * h || to < title.to - h) continue
    if (!best || length > best.length) best = { line, end: to, length }
  }
  return best ? { line: best.line, end: best.end } : null
}

/**
 * Whether the drawing above `title` goes on past its underline's end: Revit's title line is as long
 * as someone left it, often shorter than a plan. True where no other title of the row lies after it
 * and enough lines along the title start over it and lie mostly past its end (the grid lines and
 * slab edges of one wide plan; a sheet's notes and tables beside a view cross nothing).
 */
function runsPastUnderline(
  title: Frame,
  start: number,
  base: number,
  end: number,
  titles: readonly TitleFound[],
  lines: readonly DrawingLine[],
): boolean {
  const rowMm = 2 * title.height
  if (
    titles.some(
      ({ title: other }) =>
        other !== title &&
        sameDirection(other, title) &&
        other.from > title.to &&
        Math.abs(other.across - title.across) <= rowMm,
    )
  )
    return false
  let past = 0
  for (const line of lines) {
    const a = dot(line.a, title.along)
    const b = dot(line.b, title.along)
    if (Math.abs(dot(line.b, title.up) - dot(line.a, title.up)) > 0.01 * Math.abs(b - a)) continue
    if (dot(line.a, title.up) < title.across + title.height || dot(line.a, title.up) < base)
      continue
    const from = Math.min(a, b)
    if (from >= start && from < end && (a + b) / 2 > end) past++
    if (past >= VIEW_SEARCH.linesPastUnderline) return true
  }
  return false
}

/** The direction most of the text runs in (by characters), as a quarter turn. */
export function dominantRotation(runs: readonly PdfTextRun[]): DrawingRotation {
  const weights = new Map<DrawingRotation, number>()
  for (const run of runs) {
    const turn = quarterTurnOf(runDirection(run))
    weights.set(turn, (weights.get(turn) ?? 0) + run.text.trim().length)
  }
  let best: DrawingRotation = 0
  let weight = 0
  for (const [turn, value] of weights)
    if (value > weight) {
      best = turn
      weight = value
    }
  return best
}

/** What converts page points to real units through a view. */
/**
 * A view as the page-to-real conversion takes it (the one conversion of the drawing readers, parts
 * A and B of IM-6): its box, its turn on the sheet in degrees counterclockwise (a quarter turn for
 * the views `findViews` reads; any angle when given by hand) and its scale.
 */
export interface ViewFrame {
  boxMm: PdfBox
  rotation: number
  /** Real mm per paper mm. */
  ratio: number
}

/** The corner of `box` that is lower left as a view turned by `rotation` (degrees) reads. */
export function viewOrigin(box: PdfBox, rotation: number): PdfPoint {
  const { along, up } = rotationAxes(rotation)
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ]
  const reach = (c: PdfPoint) => dot(c, along) + dot(c, up)
  return corners.reduce((best, c) => (reach(c) < reach(best) - 1e-9 ? c : best))
}

/**
 * A page point (page mm) in real mm in the view's axes: x along its title, y up from it, from
 * `origin` (page mm; default `viewOrigin`).
 */
export function pageToReal(view: ViewFrame, point: PdfPoint, origin?: PdfPoint): PdfPoint {
  const o = origin ?? viewOrigin(view.boxMm, view.rotation)
  const { along, up } = rotationAxes(view.rotation)
  const d = { x: point.x - o.x, y: point.y - o.y }
  return { x: dot(d, along) * view.ratio, y: dot(d, up) * view.ratio }
}

/** The inverse of `pageToReal`: real mm in the view's axes back to page mm. */
export function realToPage(view: ViewFrame, real: PdfPoint, origin?: PdfPoint): PdfPoint {
  const o = origin ?? viewOrigin(view.boxMm, view.rotation)
  const { along, up } = rotationAxes(view.rotation)
  const x = real.x / view.ratio
  const y = real.y / view.ratio
  return { x: o.x + along.x * x + up.x * y, y: o.y + along.y * x + up.y * y }
}
