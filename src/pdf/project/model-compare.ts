/**
 * The model on the sheet: a design level's plan cut (`AgentDesignPlanCut`, lent by the design side
 * through `AgentDesignSource.planCut`) brought onto a linked PDF page through the sheet link's
 * transform, as shapes to draw (`modelOverlayShapes`), and compared with what the drawing shows
 * (`compareModelToSheet`): per kind, model records with no drawing element at that place, drawing
 * elements with no model record, pairs whose place, size or mark differ ("column C3 drawn 14×24,
 * modelled 16×24").
 *
 * Compared in design mm: the drawing's elements are mapped through the link (sheet points to design
 * mm), so tolerances are real lengths whatever the drawing's scale. A kind the sheet shows none of
 * is not reported as missing on the sheet (a plan that draws walls as lines, not fills, would list
 * every wall); it gets a note instead. Pure.
 */
import type {
  AgentDesignPlanCut,
  AgentPlanItem,
  AgentPlanPoint,
} from '../../agent/core/design-plan'
import type { SetSheetLink } from '../../persistence/set-findings'
import { parseColumnSize } from '../drawing/column-schedule'
import { applySheetTransform, type Point } from './sheet-links'
import { clamp01, roundDecimals } from '../../units/numbers'

/** The review color the model is drawn in on a sheet (apart from the drawing index's orange). */
export const MODEL_ON_SHEET_COLOR = '#0b7285'

/** The kinds compared. */
export const COMPARE_KINDS = ['column', 'wall', 'door', 'window'] as const
export type CompareKind = (typeof COMPARE_KINDS)[number]

/** Default tolerances, design mm. */
export const MODEL_COMPARE_DEFAULTS = Object.freeze({
  /** Within this, a pair is at the same place. */
  toleranceMm: 50,
  /** Within this (and beyond the tolerance), a pair is the same element moved. */
  searchMm: 1500,
  /** Sides (and wall thicknesses) that differ by more than this differ in size. */
  sizeToleranceMm: 13,
})

/** A drawing element read on the sheet: from a finding, or from a filled shape. */
export interface SheetElement {
  kind: CompareKind
  /** Its place, sheet points; a wall's centre. */
  at: Point
  /** A wall's drawn centre line, sheet points. */
  line?: [Point, Point]
  mark?: string
  /** Real sides in mm (a column's two sides; a wall's thickness as `widthMm`), when known. */
  widthMm?: number
  depthMm?: number
  /** Where it was read. */
  from: 'finding' | 'shape'
  findingId?: string
  /** The shape's outline, sheet points. */
  outline?: Point[]
}

/** One place the model and the drawing disagree. */
export interface ModelSheetDifference {
  kind: CompareKind
  issue: 'missing-in-model' | 'missing-on-sheet' | 'moved' | 'size' | 'mark'
  /** Plain text: "column C3 drawn 356 × 610, modelled 406 × 610". */
  text: string
  model?: {
    id: string
    name: string
    mark?: string
    typeName?: string
    /** Design mm. */
    at: AgentPlanPoint
    /** Sheet points. */
    sheet: Point
    size?: string
  }
  drawing?: {
    from: SheetElement['from']
    findingId?: string
    mark?: string
    /** Sheet points. */
    at: Point
    /** Design mm. */
    design: Point
    size?: string
  }
  /** How far apart a pair is, mm. */
  offsetMm?: number
}

export interface ModelSheetComparison {
  /** Per kind: model records in the area, drawing elements, pairs found. */
  counts: Record<CompareKind, { model: number; drawing: number; matched: number }>
  differences: ModelSheetDifference[]
  /** Kinds the sheet shows none of: their model records are not reported missing. */
  notes: string[]
}

/** A model record, ready to compare. */
interface ModelElement {
  kind: CompareKind
  item: AgentPlanItem
  at: AgentPlanPoint
  line?: [AgentPlanPoint, AgentPlanPoint]
  widthMm?: number
  depthMm?: number
}

/** The inverse of a sheet link's transform: design mm to sheet points. */
export function inverseSheetTransform(
  transform: SetSheetLink['transform'],
): SetSheetLink['transform'] {
  const [a, b, c, d, e, f] = transform
  const det = a * d - b * c
  if (Math.abs(det) < 1e-12) throw new Error('The sheet link has no area.')
  const ia = d / det,
    ib = -b / det,
    ic = -c / det,
    id = a / det
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)]
}

/** Design mm per sheet point of a link (its uniform scale). */
export const linkScale = (transform: SetSheetLink['transform']): number =>
  Math.sqrt(Math.abs(transform[0] * transform[3] - transform[1] * transform[2]))

/** A shape of the model to draw on the sheet, sheet points. */
export interface ModelOverlayShape {
  kind: 'column' | 'wall' | 'slab' | 'opening'
  id: string
  label: string
  /** Rings (closed) or, for an opening, one open line between its jambs. */
  rings: Point[][]
  closed: boolean
}

const labelOf = (kind: string, item: AgentPlanItem) =>
  `${kind} ${item.mark ?? item.typeMark ?? item.name}`

/** The plan cut `cut` as shapes on the sheet of `link`. */
export function modelOverlayShapes(
  link: Pick<SetSheetLink, 'transform'>,
  cut: AgentDesignPlanCut,
): ModelOverlayShape[] {
  const toSheet = inverseSheetTransform(link.transform)
  const map = (p: AgentPlanPoint) => applySheetTransform(toSheet, p)
  return [
    ...cut.slabs.map((slab) => ({
      kind: 'slab' as const,
      id: slab.id,
      label: labelOf('slab', slab),
      rings: slab.loops.map((loop) => loop.map(map)),
      closed: true,
    })),
    ...cut.walls.map((wall) => ({
      kind: 'wall' as const,
      id: wall.id,
      label: labelOf('wall', wall),
      rings: [wall.outline.map(map)],
      closed: true,
    })),
    ...cut.columns.map((column) => ({
      kind: 'column' as const,
      id: column.id,
      label: labelOf('column', column),
      rings: [column.outline.map(map)],
      closed: true,
    })),
    ...cut.openings.map((opening) => ({
      kind: 'opening' as const,
      id: opening.id,
      label: labelOf(opening.kind, opening),
      rings: [opening.jambs.map(map)],
      closed: false,
    })),
  ]
}

const mm = (value: number) => Math.round(value)
const sizeText = (a?: number, b?: number) =>
  a === undefined ? undefined : b === undefined ? `${mm(a)}` : `${mm(a)} × ${mm(b)}`

/** Whether two sizes differ by more than `tolerance` (sides compared smaller to smaller). */
function sizesDiffer(
  a: { widthMm?: number; depthMm?: number },
  b: { widthMm?: number; depthMm?: number },
  tolerance: number,
): boolean | null {
  if (a.widthMm === undefined || b.widthMm === undefined) return null
  if (a.depthMm === undefined || b.depthMm === undefined)
    return Math.abs(a.widthMm - b.widthMm) > tolerance
  const [a1, a2] = [a.widthMm, a.depthMm].sort((x, y) => x - y)
  const [b1, b2] = [b.widthMm, b.depthMm].sort((x, y) => x - y)
  return Math.abs(a1 - b1) > tolerance || Math.abs(a2 - b2) > tolerance
}

const sameMark = (a: string, b: string) =>
  a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase()

/** The distance from `p` to segment `a`–`b`, and where along it `p` falls (0 to 1 inside). */
function toSegment(p: Point, a: Point, b: Point): { distance: number; along: number } {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const length2 = dx * dx + dy * dy
  const t = length2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2 : 0
  const c = clamp01(t)
  return { distance: Math.hypot(a.x + dx * c - p.x, a.y + dy * c - p.y), along: t }
}

/** How far a drawn wall line lies from a model wall: its middle's distance, when parallel and overlapping. */
function wallDistance(drawn: [Point, Point], model: [Point, Point]): number | null {
  const da = Math.atan2(drawn[1].y - drawn[0].y, drawn[1].x - drawn[0].x)
  const ma = Math.atan2(model[1].y - model[0].y, model[1].x - model[0].x)
  let turn = Math.abs(da - ma) % Math.PI
  if (turn > Math.PI / 2) turn = Math.PI - turn
  if (turn > (5 * Math.PI) / 180) return null
  const middle = { x: (drawn[0].x + drawn[1].x) / 2, y: (drawn[0].y + drawn[1].y) / 2 }
  const at = toSegment(middle, model[0], model[1])
  if (at.along < 0 || at.along > 1) return null
  return at.distance
}

/** Whether sheet point `p` lies in `box` (sheet points). */
export const inBox = (
  p: Point,
  box: { minX: number; minY: number; maxX: number; maxY: number },
): boolean => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/** The model records of `cut` to compare, by kind. */
function modelElements(cut: AgentDesignPlanCut): ModelElement[] {
  return [
    ...cut.columns.map((column) => ({
      kind: 'column' as const,
      item: column,
      at: column.center,
      ...(column.widthMm !== undefined ? { widthMm: column.widthMm } : {}),
      ...(column.depthMm !== undefined ? { depthMm: column.depthMm } : {}),
    })),
    ...cut.walls.map((wall) => ({
      kind: 'wall' as const,
      item: wall,
      at: { x: (wall.start.x + wall.end.x) / 2, y: (wall.start.y + wall.end.y) / 2 },
      line: [wall.start, wall.end] as [AgentPlanPoint, AgentPlanPoint],
      widthMm: wall.thicknessMm,
    })),
    ...cut.openings.map((opening) => ({
      kind: opening.kind,
      item: opening,
      at: opening.center,
      widthMm: opening.widthMm,
    })),
  ]
}

export interface CompareOptions {
  toleranceMm?: number
  searchMm?: number
  sizeToleranceMm?: number
  kinds?: readonly CompareKind[]
  /** Only model records and drawing elements inside this box of the sheet (the link's view), points. */
  area?: { minX: number; minY: number; maxX: number; maxY: number } | null
}

/** The plan cut `cut` against `drawing` on the sheet of `link` (see the module comment). */
export function compareModelToSheet(
  link: Pick<SetSheetLink, 'transform'>,
  cut: AgentDesignPlanCut,
  drawing: readonly SheetElement[],
  options: CompareOptions = {},
): ModelSheetComparison {
  const tolerance = options.toleranceMm ?? MODEL_COMPARE_DEFAULTS.toleranceMm
  const search = Math.max(tolerance, options.searchMm ?? MODEL_COMPARE_DEFAULTS.searchMm)
  const sizeTolerance = options.sizeToleranceMm ?? MODEL_COMPARE_DEFAULTS.sizeToleranceMm
  const kinds = new Set(options.kinds ?? COMPARE_KINDS)
  const toSheet = inverseSheetTransform(link.transform)
  const toDesign = (p: Point) => applySheetTransform(link.transform, p)
  const sheetOf = (p: AgentPlanPoint) => applySheetTransform(toSheet, p)
  const round2 = (p: Point) => ({ x: roundDecimals(p.x, 2), y: roundDecimals(p.y, 2) })
  const round0 = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y) })
  const area = options.area ?? null
  const counts = Object.fromEntries(
    COMPARE_KINDS.map((kind) => [kind, { model: 0, drawing: 0, matched: 0 }]),
  ) as ModelSheetComparison['counts']
  const differences: ModelSheetDifference[] = []
  const notes: string[] = []

  const model = modelElements(cut).filter(
    (element) => kinds.has(element.kind) && (!area || inBox(sheetOf(element.at), area)),
  )
  const drawn = drawing.filter(
    (element) => kinds.has(element.kind) && (!area || inBox(element.at, area)),
  )
  const modelOut = (element: ModelElement): NonNullable<ModelSheetDifference['model']> => ({
    id: element.item.id,
    name: element.item.name,
    ...(element.item.mark ? { mark: element.item.mark } : {}),
    ...(element.item.typeName ? { typeName: element.item.typeName } : {}),
    at: round0(element.at),
    sheet: round2(sheetOf(element.at)),
    ...(sizeText(element.widthMm, element.depthMm)
      ? { size: sizeText(element.widthMm, element.depthMm) }
      : {}),
  })
  const drawingOut = (element: SheetElement): NonNullable<ModelSheetDifference['drawing']> => ({
    from: element.from,
    ...(element.findingId ? { findingId: element.findingId } : {}),
    ...(element.mark ? { mark: element.mark } : {}),
    at: round2(element.at),
    design: round0(toDesign(element.at)),
    ...(sizeText(element.widthMm, element.depthMm)
      ? { size: sizeText(element.widthMm, element.depthMm) }
      : {}),
  })
  const nameOf = (kind: CompareKind, mark: string | undefined, fallback: string) =>
    `${kind} ${mark ?? fallback}`

  for (const kind of COMPARE_KINDS) {
    if (!kinds.has(kind)) continue
    const models = model.filter((element) => element.kind === kind)
    const drawings = drawn.filter((element) => element.kind === kind)
    counts[kind].model = models.length
    counts[kind].drawing = drawings.length
    // Every pair within the search distance, nearest first; each side taken once.
    const pairs: { m: number; s: number; distance: number }[] = []
    drawings.forEach((element, s) => {
      const at = toDesign(element.at)
      models.forEach((candidate, m) => {
        let distance: number | null
        if (kind === 'wall' && candidate.line) {
          const line = element.line
            ? ([toDesign(element.line[0]), toDesign(element.line[1])] as [Point, Point])
            : null
          distance = line
            ? wallDistance(line, candidate.line)
            : toSegment(at, candidate.line[0], candidate.line[1]).distance
        } else distance = Math.hypot(at.x - candidate.at.x, at.y - candidate.at.y)
        if (distance !== null && distance <= search) pairs.push({ m, s, distance })
      })
    })
    pairs.sort((a, b) => a.distance - b.distance)
    const takenModel = new Set<number>()
    const takenSheet = new Set<number>()
    for (const pair of pairs) {
      if (takenModel.has(pair.m) || takenSheet.has(pair.s)) continue
      takenModel.add(pair.m)
      takenSheet.add(pair.s)
      counts[kind].matched++
      const m = models[pair.m]
      const s = drawings[pair.s]
      const name = nameOf(kind, s.mark ?? m.item.mark ?? m.item.typeMark, m.item.name)
      const both = { model: modelOut(m), drawing: drawingOut(s) }
      if (pair.distance > tolerance)
        differences.push({
          kind,
          issue: 'moved',
          text: `${name} is ${mm(pair.distance)} mm from where the sheet draws it`,
          ...both,
          offsetMm: mm(pair.distance),
        })
      const differ = sizesDiffer(s, m, sizeTolerance)
      if (differ)
        differences.push({
          kind,
          issue: 'size',
          text: `${name} drawn ${sizeText(s.widthMm, s.depthMm)}, modeled ${sizeText(m.widthMm, m.depthMm)}`,
          ...both,
        })
      const modelMarks = [m.item.mark, m.item.typeMark].filter((mark): mark is string => !!mark)
      if (s.mark && modelMarks.length && !modelMarks.some((mark) => sameMark(mark, s.mark!)))
        differences.push({
          kind,
          issue: 'mark',
          text: `${kind} drawn ${s.mark}, modeled ${modelMarks.join(' / ')} (${m.item.name})`,
          ...both,
        })
    }
    drawings.forEach((element, s) => {
      if (takenSheet.has(s)) return
      differences.push({
        kind,
        issue: 'missing-in-model',
        text: `${nameOf(kind, element.mark, 'drawn')} has no ${kind} in the model there`,
        drawing: drawingOut(element),
      })
    })
    const unmatched = models.filter((_, m) => !takenModel.has(m))
    if (!drawings.length) {
      if (models.length)
        notes.push(
          `No ${kind}s were read on the sheet (as findings or filled shapes); its ${models.length} model ${kind}s are not reported missing.`,
        )
      continue
    }
    for (const element of unmatched)
      differences.push({
        kind,
        issue: 'missing-on-sheet',
        text: `${nameOf(kind, element.item.mark ?? element.item.typeMark, element.item.name)} is not drawn on the sheet`,
        model: modelOut(element),
      })
  }
  return { counts, differences, notes }
}

// ── The drawing's elements ─────────────────────────────────────────────────────────────────

/** Column and wall sizes a filled shape may have, real mm. */
export const DRAWN_SHAPE_LIMITS = Object.freeze({
  columnMinMm: 100,
  columnMaxMm: 2500,
  /** A column's long side at most this many times its short side. */
  columnAspect: 3,
  wallMinMm: 50,
  wallMaxMm: 1200,
  /** A wall at least this long, and this many times its thickness. */
  wallMinLengthMm: 600,
  wallAspect: 4,
})

/** A filled shape of the page, sheet points (as `pageGeometry` reads them, converted). */
export interface SheetFilledShape {
  points: Point[]
  box: { minX: number; minY: number; maxX: number; maxY: number }
  /** A four-cornered shape with right angles: its shorter and longer sides in points. */
  rectangle: { widthPt: number; lengthPt: number } | null
}

/** The direction of the longest side of `shape`'s outline (of its box without one), radians. */
function longestSideTurn(shape: SheetFilledShape): number {
  let best = -1
  let turn = 0
  const points = shape.points
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length > best) {
      best = length
      turn = Math.atan2(b.y - a.y, b.x - a.x)
    }
  }
  if (best > 0) return turn
  return shape.box.maxX - shape.box.minX >= shape.box.maxY - shape.box.minY ? 0 : Math.PI / 2
}

/**
 * The columns and walls drawn as filled shapes, at the link's scale (`scale`, design mm per point):
 * rectangles of a column's size, and long narrow rectangles of a wall's.
 */
export function shapeElements(shapes: readonly SheetFilledShape[], scale: number): SheetElement[] {
  const limits = DRAWN_SHAPE_LIMITS
  const out: SheetElement[] = []
  for (const shape of shapes) {
    const centre = {
      x: (shape.box.minX + shape.box.maxX) / 2,
      y: (shape.box.minY + shape.box.maxY) / 2,
    }
    const rectangle = shape.rectangle
    if (!rectangle) continue
    const a = rectangle.widthPt * scale
    const b = rectangle.lengthPt * scale
    const short = Math.min(a, b)
    const long = Math.max(a, b)
    if (
      short >= limits.columnMinMm &&
      long <= limits.columnMaxMm &&
      long <= short * limits.columnAspect
    ) {
      out.push({
        kind: 'column',
        at: centre,
        widthMm: a,
        depthMm: b,
        from: 'shape',
        outline: shape.points,
      })
      continue
    }
    if (
      short >= limits.wallMinMm &&
      short <= limits.wallMaxMm &&
      long >= limits.wallMinLengthMm &&
      long >= short * limits.wallAspect
    ) {
      // The centre line along the long side.
      // Along the longest side of the outline (the rectangle's turn is a quarter turn's rest).
      const turn = longestSideTurn(shape)
      const half = Math.max(rectangle.widthPt, rectangle.lengthPt) / 2
      const ux = Math.cos(turn) * half,
        uy = Math.sin(turn) * half
      out.push({
        kind: 'wall',
        at: centre,
        line: [
          { x: centre.x - ux, y: centre.y - uy },
          { x: centre.x + ux, y: centre.y + uy },
        ],
        widthMm: short,
        from: 'shape',
        outline: shape.points,
      })
    }
  }
  return out
}

/** A side of a size property read as mm: "16x24", "16\" x 24\"", "406 x 610", a number in mm. */
export function findingSize(properties: Record<string, string | number> | undefined): {
  widthMm?: number
  depthMm?: number
} {
  if (!properties) return {}
  const entries = Object.entries(properties)
  const sized = entries.find(([key]) => /^size$/i.test(key.trim()))
  if (sized && typeof sized[1] === 'string') {
    const parsed = parseSize(sized[1])
    if (parsed) return parsed
  }
  const number = (pattern: RegExp) => {
    const found = entries.find(([key]) => pattern.test(key.trim()))
    return found && typeof found[1] === 'number' && found[1] > 0 ? found[1] : undefined
  }
  const widthMm = number(/^(width|widthMm|thickness|thicknessMm)$/i)
  const depthMm = number(/^(depth|depthMm)$/i)
  return {
    ...(widthMm !== undefined ? { widthMm } : {}),
    ...(widthMm !== undefined && depthMm !== undefined ? { depthMm } : {}),
  }
}

/** A size cell read as mm: a diameter as one side. */
function parseSize(text: string): { widthMm?: number; depthMm?: number } | null {
  const read = parseColumnSize(text)
  if (!read || read.widthMm === null) return null
  if (read.diameterMm !== undefined) return { widthMm: read.diameterMm }
  return { widthMm: read.widthMm, ...(read.depthMm !== null ? { depthMm: read.depthMm } : {}) }
}
