/**
 * Synthetic text runs and linework for the drawing reader tests: runs placed as pdf.js gives them
 * (start, end, up vector, glyph box), straight lines for the sheet readers, and a page drawn by
 * hand in page millimetres, with circles as recognized arcs and painted paths with their styles.
 */
import {
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_HATCH,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  type LineworkPathStyle,
  type PageLinework,
} from '../../integrations/pdf/linework'
import { PAGE_TEXT_ASCENT, PAGE_TEXT_DESCENT, type PdfTextRun } from '../../integrations/pdf/text'
import type { DrawingLine } from './frame'

/** A run of `text` starting at (x, y) (baseline, page mm), `height` high, along `angleDeg`. */
export function run(text: string, x: number, y: number, height = 2.5, angleDeg = 0): PdfTextRun {
  const a = (angleDeg * Math.PI) / 180
  const width = text.length * height * 0.6
  const ux = Math.cos(a)
  const uy = Math.sin(a)
  const end = { x: x + ux * width, y: y + uy * width }
  const up = { x: -uy * height, y: ux * height }
  const xs = [x, end.x, x + up.x, end.x + up.x]
  const ys = [y, end.y, y + up.y, end.y + up.y]
  return {
    text,
    startMm: { x, y },
    endMm: end,
    upMm: up,
    boxMm: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
    endsLine: true,
  }
}

/** A run whose middle is at (x, y) (for labels centred in bubbles). */
export function centredRun(text: string, x: number, y: number, height = 2.5): PdfTextRun {
  const width = text.length * height * 0.6
  return run(text, x - width / 2, y - height * 0.35, height)
}

interface Path {
  segments: [number, number, number, number][]
  flags?: number
  arc?: { center: { x: number; y: number }; radiusMm: number; startAngle?: number; sweep?: number }
  style: LineworkPathStyle
}

const BLACK_LINE: LineworkPathStyle = {
  widthMm: 0.25,
  stroke: '#000000',
  fill: null,
  dashed: false,
}

/** A page drawn path by path, read into a `PageLinework` with paths. */
export class DrawnPage {
  private readonly paths: Path[] = []

  /** The segments drawn so far (the index of the next one). */
  get segmentCount(): number {
    return this.paths.reduce((sum, path) => sum + path.segments.length, 0)
  }

  /** A stroked polyline (closed when `closed`). */
  line(points: [number, number][], style: Partial<LineworkPathStyle> = {}, closed = false): this {
    const segments: [number, number, number, number][] = []
    const all = closed ? [...points, points[0]] : points
    for (let i = 1; i < all.length; i++)
      segments.push([all[i - 1][0], all[i - 1][1], all[i][0], all[i][1]])
    this.paths.push({ segments, style: { ...BLACK_LINE, ...style } })
    return this
  }

  /** One straight segment. */
  segment(ax: number, ay: number, bx: number, by: number, style: Partial<LineworkPathStyle> = {}) {
    return this.line(
      [
        [ax, ay],
        [bx, by],
      ],
      style,
    )
  }

  /** A filled polygon; extra rings (holes) follow the outline in the same path. */
  fill(rings: [number, number][][], fill = '#808080'): this {
    const segments: [number, number, number, number][] = []
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]
        const b = ring[(i + 1) % ring.length]
        segments.push([a[0], a[1], b[0], b[1]])
      }
    this.paths.push({ segments, style: { widthMm: 0, stroke: null, fill, dashed: false } })
    return this
  }

  /** A circle, recognized as one arc, flattened into 24 pieces. */
  circle(cx: number, cy: number, r: number): this {
    const segments: [number, number, number, number][] = []
    for (let k = 0; k < 24; k++) {
      const a0 = (2 * Math.PI * k) / 24
      const a1 = (2 * Math.PI * (k + 1)) / 24
      segments.push([
        cx + r * Math.cos(a0),
        cy + r * Math.sin(a0),
        cx + r * Math.cos(a1),
        cy + r * Math.sin(a1),
      ])
    }
    this.paths.push({ segments, arc: { center: { x: cx, y: cy }, radiusMm: r }, style: BLACK_LINE })
    return this
  }

  /**
   * An arc from `startDeg` sweeping `sweepDeg` (counterclockwise positive) in `pieces` straight
   * pieces: a polyline, as Revit prints a door swing, or with `recognised` an arc of the reader.
   */
  arc(
    cx: number,
    cy: number,
    r: number,
    startDeg: number,
    sweepDeg: number,
    options: { pieces?: number; recognised?: boolean; style?: Partial<LineworkPathStyle> } = {},
  ): this {
    const pieces = options.pieces ?? 11
    const a0 = (startDeg * Math.PI) / 180
    const sweep = (sweepDeg * Math.PI) / 180
    const segments: [number, number, number, number][] = []
    for (let k = 0; k < pieces; k++) {
      const p = a0 + (sweep * k) / pieces
      const q = a0 + (sweep * (k + 1)) / pieces
      segments.push([
        cx + r * Math.cos(p),
        cy + r * Math.sin(p),
        cx + r * Math.cos(q),
        cy + r * Math.sin(q),
      ])
    }
    this.paths.push({
      segments,
      ...(options.recognised
        ? { arc: { center: { x: cx, y: cy }, radiusMm: r, startAngle: a0, sweep } }
        : {}),
      style: { ...BLACK_LINE, ...options.style },
    })
    return this
  }

  /** Parallel hatch lines, `count` of them `spacing` apart, flagged as hatch. */
  hatch(x: number, y: number, length: number, count: number, spacing: number): this {
    const segments: [number, number, number, number][] = []
    for (let k = 0; k < count; k++)
      segments.push([x + k * spacing, y, x + k * spacing + length, y + length])
    this.paths.push({ segments, flags: LINEWORK_HATCH, style: { ...BLACK_LINE, widthMm: 0.1 } })
    return this
  }

  /** The page's linework: segments, arcs, paths and styles; no joined lines unless `lines`. */
  linework(lines: [number, number, number, number, number[]][] = []): PageLinework {
    const coords: number[] = []
    const flags: number[] = []
    const segmentArcs: number[] = []
    const arcs: LineworkArc[] = []
    const styles: LineworkPathStyle[] = []
    const styleOf: number[] = []
    const firstSegment: number[] = []
    const segmentCount: number[] = []
    for (const path of this.paths) {
      firstSegment.push(coords.length / 4)
      segmentCount.push(path.segments.length)
      let style = styles.findIndex((s) => JSON.stringify(s) === JSON.stringify(path.style))
      if (style < 0) style = styles.push(path.style) - 1
      styleOf.push(style)
      const arc = path.arc ? arcs.length : -1
      if (path.arc)
        arcs.push({
          center: path.arc.center,
          radiusMm: path.arc.radiusMm,
          startAngle: path.arc.startAngle ?? 0,
          sweep: path.arc.sweep ?? 2 * Math.PI,
          group: -1,
          firstSegment: coords.length / 4,
          segmentCount: path.segments.length,
        })
      for (const s of path.segments) {
        coords.push(...s)
        flags.push(
          (path.flags ?? 0) |
            (path.arc ? LINEWORK_CURVE : LINEWORK_START_VERTEX | LINEWORK_END_VERTEX),
        )
        segmentArcs.push(arc)
      }
    }
    const n = coords.length / 4
    const segmentLines = new Int32Array(n).fill(-1)
    lines.forEach(([, , , , members], l) => {
      for (const m of members) segmentLines[m] = l
    })
    return {
      pageIndex: 0,
      segmentCount: n,
      coords: Float64Array.from(coords),
      segmentGroups: new Int32Array(n).fill(-1),
      segmentArcs: Int32Array.from(segmentArcs),
      segmentFlags: Uint8Array.from(flags),
      arcs,
      groups: [],
      lineCount: lines.length,
      lines: Float64Array.from(lines.flatMap(([ax, ay, bx, by]) => [ax, ay, bx, by])),
      lineGroups: new Int32Array(lines.length).fill(-1),
      lineFlags: new Uint8Array(lines.length),
      segmentLines,
      tooDense: false,
      paths: {
        count: this.paths.length,
        firstSegment: Int32Array.from(firstSegment),
        segmentCount: Int32Array.from(segmentCount),
        style: Int32Array.from(styleOf),
        styles,
      },
    }
  }
}

/** A text item of `withOrdinals`: its run, and where it lies among the paths. */
export interface OrdinalText {
  run: PdfTextRun
  /** Drawn right after this path; absent: after every path. */
  after?: number
  /** Flows on from the item before it (`LineworkTexts.chain`). */
  chained?: boolean
  /** Cannot be hidden (text that also clips: ordinal -1). */
  clips?: boolean
  /** Layer: an index into `linework.groups`. */
  group?: number
  fill?: string
}

/**
 * `linework` as read with `ordinals: true`: every path and text item takes the next ordinal, in
 * drawing order. Paths in `clips` cannot be hidden (ordinal -1), as a path that also clips.
 */
export function withOrdinals(
  linework: PageLinework,
  items: readonly OrdinalText[] = [],
  clips: readonly number[] = [],
): PageLinework {
  const paths = linework.paths!
  const ordinal = new Int32Array(paths.count)
  const order = items
    .map((_, i) => i)
    .sort((a, b) => (items[a].after ?? paths.count) - (items[b].after ?? paths.count))
  const textOrdinal = new Int32Array(items.length)
  let next = 0
  let at = 0
  const textsTo = (p: number) => {
    while (at < order.length && (items[order[at]].after ?? paths.count) <= p)
      textOrdinal[order[at++]] = next++
  }
  for (let p = 0; p < paths.count; p++) {
    ordinal[p] = clips.includes(p) ? -1 : next
    next++
    textsTo(p)
  }
  textsTo(paths.count)
  const styles: { font: string; sizeMm: number; fill: string | null }[] = []
  const style = items.map((item) => {
    const sizeMm = Math.hypot(item.run.upMm.x, item.run.upMm.y)
    const fill = item.fill ?? '#000000'
    let k = styles.findIndex((s) => s.sizeMm === sizeMm && s.fill === fill)
    if (k < 0) k = styles.push({ font: 'f1', sizeMm, fill }) - 1
    return k
  })
  const chain = new Int32Array(items.length)
  items.forEach((item, i) => {
    chain[i] = item.chained && i > 0 ? chain[i - 1] : i
  })
  return {
    ...linework,
    paths: { ...paths, ordinal },
    ordinalCount: next,
    texts: {
      count: items.length,
      ordinal: Int32Array.from(items, (item, i) => (item.clips ? -1 : textOrdinal[i])),
      strings: items.map((item) => item.run.text),
      boxes: Float64Array.from(
        items.flatMap(({ run }) => [
          run.boxMm.minX,
          run.boxMm.minY,
          run.boxMm.maxX,
          run.boxMm.maxY,
        ]),
      ),
      style: Int32Array.from(style),
      styles,
      groups: Int32Array.from(items, (item) => item.group ?? -1),
      chain,
    },
  }
}

/**
 * A small framing plan at 1/8" = 1'-0" (96): gridlines 1, 2, 3 (vertical, bubbles at the top) and
 * A, B (horizontal, bubbles at the left), dimension strings over 1-2 and 2-3 and beside A-B, a view
 * title marker and a detail mark that are no gridlines. `extra` draws more on the same page.
 */
export function framingPlan(
  options: { wrongSpacing?: boolean; extra?: (page: DrawnPage, runs: PdfTextRun[]) => void } = {},
) {
  const page = new DrawnPage()
  const runs: PdfTextRun[] = []
  const r = 4
  // Vertical gridlines at x = 50, 100, 160; bubbles at y = 200.
  for (const [name, x] of [
    ['1', 50],
    ['2', 100],
    ['3', 160],
  ] as const) {
    page.circle(x, 200, r)
    page.segment(x, 196, x, 40)
    runs.push(centredRun(name, x, 200))
  }
  // Horizontal gridlines at y = 150, 100; bubbles at x = 20.
  for (const [name, y] of [
    ['A', 150],
    ['B', 100],
  ] as const) {
    page.circle(20, y, r)
    page.segment(24, y, 190, y)
    runs.push(centredRun(name, 20, y))
  }
  // Dimension line at y = 185 with ticks at the gridlines; text above it.
  page.segment(50, 185, 160, 185)
  for (const x of [50, 100, 160]) page.segment(x - 1, 184, x + 1, 186)
  runs.push(run('15\' - 9"', 70, 185.8)) // 50 mm × 96 = 4800 mm ≈ 15'-9"
  runs.push(run(options.wrongSpacing ? '25\' - 0"' : '18\' - 11"', 122, 185.8)) // 60 mm × 96 = 5760 mm ≈ 18'-11"
  // Vertical dimension A-B at x = 30, text turned 90°.
  page.segment(30, 100, 30, 150)
  for (const y of [100, 150]) page.segment(29, y - 1, 31, y + 1)
  runs.push(run('15\' - 9"', 29.2, 118, 2.5, 90))
  // A tendon note "7"" over a long line with no ticks: no dimension.
  page.segment(60, 120, 150, 120)
  runs.push(run('7"', 100, 120.8))
  // A view title: a numbered circle whose underline carries the title.
  page.circle(40, 20, r)
  page.segment(44, 20, 150, 20)
  runs.push(centredRun('16', 40, 20))
  runs.push(run('FRAMING PLAN', 47, 21, 3))
  // A detail mark: a circle with two lines of text.
  page.circle(180, 60, r)
  runs.push(centredRun('3', 180, 61.8, 2))
  runs.push(centredRun('S3.01', 180, 58, 2))
  options.extra?.(page, runs)
  return { linework: page.linework(), runs, ratio: 96 }
}

// ── Sheet readers (part A) ──

/** Width of a character as a share of the text height (a narrow CAD font, as drawings use). */
const CHAR_WIDTH = 0.45

/**
 * A run of `text` starting at (`x`, `y`) on its baseline, `height` mm tall, turned `angle` degrees
 * counterclockwise.
 */
export function textRun(
  text: string,
  x: number,
  y: number,
  height = 3,
  angle = 0,
  endsLine = true,
): PdfTextRun {
  const radians = (angle * Math.PI) / 180
  const along = { x: Math.cos(radians), y: Math.sin(radians) }
  const up = { x: -along.y * height, y: along.x * height }
  const width = text.length * CHAR_WIDTH * height
  const start = { x, y }
  const end = { x: x + along.x * width, y: y + along.y * width }
  const xs: number[] = []
  const ys: number[] = []
  for (const base of [start, end])
    for (const k of [-PAGE_TEXT_DESCENT, PAGE_TEXT_ASCENT]) {
      xs.push(base.x + up.x * k)
      ys.push(base.y + up.y * k)
    }
  return {
    text,
    startMm: start,
    endMm: end,
    upMm: up,
    boxMm: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
    endsLine,
  }
}

export const line = (ax: number, ay: number, bx: number, by: number): DrawingLine => ({
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
})

/** The four sides of a rectangle. */
export const rectangle = (x0: number, y0: number, x1: number, y1: number): DrawingLine[] => [
  line(x0, y0, x1, y0),
  line(x1, y0, x1, y1),
  line(x1, y1, x0, y1),
  line(x0, y1, x0, y0),
]

/** An ARCH D-like sheet (914 × 610 mm) with a title block strip on the right. */
export const SHEET = { widthMm: 914, heightMm: 610 } as const

/** The title block text of one sheet: repeated labels, then the sheet's own fields. */
export function titleBlockRuns(fields: {
  number: string
  title: string[]
  scale?: string
}): PdfTextRun[] {
  const runs = [
    textRun('ACME ENGINEERS', 830, 560, 4),
    textRun('PROJECT', 830, 120, 2.5),
    textRun('2015-010', 830, 115, 2.5),
    textRun('SCALE', 830, 100, 2.5),
    textRun('SHEET NUMBER', 860, 120, 2.5),
    textRun('100 N. 1ST STREET', 830, 200, 5),
  ]
  fields.title.forEach((text, i) => runs.push(textRun(text, 830, 160 - i * 9, 7)))
  if (fields.scale) runs.push(textRun(fields.scale, 830, 94, 3))
  runs.push(textRun(fields.number, 862, 100, 12))
  return runs
}
