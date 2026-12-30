/**
 * Where a sheet's plan is, and what beside it is no drawing: the rooms pass reads rooms only from
 * the plan, not from the tables, notes, legends, key plan and title block around it. Pure, page mm.
 *
 * - **Asides** (every view): the drawing index's tables (`tables` pass boxes); the title block;
 *   **legends and key plans**: a heading phrase ("PLAN LEGEND", "GARAGE NOTES", "EV STALL SUMMARY",
 *   "KEY PLAN") and everything drawn or written joined to it (gaps up to `asideJoinMm` on paper; not
 *   lines longer than `asideMaxLineShare` of the window, a border or a column's rule),
 *   when that is a small part of the window (`asideMaxShare`); **notes**: a block of text lines
 *   stacked close (`notesLinkHeights` text heights apart) of at least `notesMinPhrases` phrases,
 *   `notesMinLong` of them sentences (`notesLongChars` characters).
 * - **The plan's extent** (a view the index could not bound: none, untitled, the sheet's own title,
 *   or one view over most of the drawing area): the gridlines' extent grown by `gridGrowShare` of
 *   its longer side; without gridlines (at least `minGridLines`), the largest connected cluster of
 *   structure linework (solid lines, wall fills, doors; gaps up to `structureJoinMm`), the asides
 *   left out first, grown by `structureGrowShare`. Null: nothing to bound it by (the window stays).
 */
import { PDF_PLAN_EXTENT } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { padBox } from './frame'
import { EDGE_CLASS } from './edge-classes'
import type { RegionPage } from './regions'
import { phraseCentre, type TextPhrase } from './text-phrases'

const P = PDF_PLAN_EXTENT

export type PageAsideKind = 'table' | 'notes' | 'legend' | 'key-plan' | 'title-block'

/** A part of the page beside the drawing, page mm. */
export interface PageAside {
  kind: PageAsideKind
  box: PdfBox
}

export interface PlanExtent {
  box: PdfBox
  /** What bounded it: the gridlines, or the largest cluster of linework. */
  source: 'grids' | 'linework'
}

/** A heading of a legend, notes, a schedule or a key plan ("PLAN LEGEND", "KEY PLAN:"). */
export const ASIDE_HEADING =
  /\b(?:LEGEND|NOTES?|KEYNOTES|SUMMARY|SCHEDULE|ABBREVIATIONS|SYMBOLS|KEY\s*PLAN)\s*:?\s*$/i
const KEY_PLAN = /\bKEY\s*PLAN\b/i

/** Whether a phrase is an aside's heading: short, ending in its word. */
export const isAsideHeading = (phrase: TextPhrase) =>
  phrase.text.length <= P.headingMaxChars && ASIDE_HEADING.test(phrase.text.trim())

const holds = (box: PdfBox, p: { x: number; y: number }) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY
const area = (b: PdfBox) => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY)
const clip = (b: PdfBox, to: PdfBox): PdfBox => ({
  minX: Math.max(b.minX, to.minX),
  minY: Math.max(b.minY, to.minY),
  maxX: Math.min(b.maxX, to.maxX),
  maxY: Math.min(b.maxY, to.maxY),
})
/** The share of `box`'s area inside `of`. */
export const shareInside = (box: PdfBox, of: PdfBox): number => {
  const a = area(box)
  if (a <= 0) return holds(of, { x: box.minX, y: box.minY }) ? 1 : 0
  return area(clip(box, of)) / a
}

/** A coarse occupancy grid over a window, with connected parts after closing gaps. */
class Grid {
  readonly cols: number
  readonly rows: number
  readonly mask: Uint8Array
  constructor(
    readonly window: PdfBox,
    readonly cell: number,
  ) {
    this.cols = Math.max(1, Math.ceil((window.maxX - window.minX) / cell))
    this.rows = Math.max(1, Math.ceil((window.maxY - window.minY) / cell))
    this.mask = new Uint8Array(this.cols * this.rows)
  }
  at(x: number, y: number): number {
    const c = Math.floor((x - this.window.minX) / this.cell)
    const r = Math.floor((y - this.window.minY) / this.cell)
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c
  }
  segment(ax: number, ay: number, bx: number, by: number) {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (this.cell / 2)) + 1
    for (let k = 0; k <= steps; k++) {
      const i = this.at(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps)
      if (i >= 0) this.mask[i] = 1
    }
  }
  box(b: PdfBox) {
    const c0 = Math.max(0, Math.floor((b.minX - this.window.minX) / this.cell))
    const r0 = Math.max(0, Math.floor((b.minY - this.window.minY) / this.cell))
    const c1 = Math.min(this.cols - 1, Math.floor((b.maxX - this.window.minX) / this.cell))
    const r1 = Math.min(this.rows - 1, Math.floor((b.maxY - this.window.minY) / this.cell))
    for (let r = r0; r <= r1; r++) this.mask.fill(1, r * this.cols + c0, r * this.cols + c1 + 1)
  }
  clear(b: PdfBox) {
    const c0 = Math.max(0, Math.floor((b.minX - this.window.minX) / this.cell))
    const r0 = Math.max(0, Math.floor((b.minY - this.window.minY) / this.cell))
    const c1 = Math.min(this.cols - 1, Math.floor((b.maxX - this.window.minX) / this.cell))
    const r1 = Math.min(this.rows - 1, Math.floor((b.maxY - this.window.minY) / this.cell))
    for (let r = r0; r <= r1; r++) this.mask.fill(0, r * this.cols + c0, r * this.cols + c1 + 1)
  }
  /**
   * The parts of the mask joined across gaps up to `joinMm`: per cell its part (−1 empty), and
   * each part's box of its own (undilated) cells.
   */
  parts(joinMm: number): { label: Int32Array; boxes: PdfBox[] } {
    const { cols, rows, mask, cell } = this
    const r = Math.max(0, Math.ceil(joinMm / (2 * cell)))
    // Dilate by r (a square), separably.
    const across = new Uint8Array(mask.length)
    for (let y = 0; y < rows; y++) {
      let last = -Infinity
      for (let x = 0; x < cols; x++) {
        if (mask[y * cols + x]) last = x
        if (x - last <= r) across[y * cols + x] = 1
      }
      last = Infinity
      for (let x = cols - 1; x >= 0; x--) {
        if (mask[y * cols + x]) last = x
        if (last - x <= r) across[y * cols + x] = 1
      }
    }
    const grown = new Uint8Array(mask.length)
    for (let x = 0; x < cols; x++) {
      let last = -Infinity
      for (let y = 0; y < rows; y++) {
        if (across[y * cols + x]) last = y
        if (y - last <= r) grown[y * cols + x] = 1
      }
      last = Infinity
      for (let y = rows - 1; y >= 0; y--) {
        if (across[y * cols + x]) last = y
        if (last - y <= r) grown[y * cols + x] = 1
      }
    }
    const label = new Int32Array(mask.length).fill(-1)
    const boxes: PdfBox[] = []
    const stack: number[] = []
    for (let start = 0; start < mask.length; start++) {
      if (!grown[start] || label[start] >= 0) continue
      const id = boxes.length
      const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
      label[start] = id
      stack.push(start)
      while (stack.length) {
        const i = stack.pop()!
        const x = i % cols
        const y = (i - x) / cols
        if (mask[i]) {
          box.minX = Math.min(box.minX, this.window.minX + x * cell)
          box.minY = Math.min(box.minY, this.window.minY + y * cell)
          box.maxX = Math.max(box.maxX, this.window.minX + (x + 1) * cell)
          box.maxY = Math.max(box.maxY, this.window.minY + (y + 1) * cell)
        }
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
            const j = ny * cols + nx
            if (grown[j] && label[j] < 0) {
              label[j] = id
              stack.push(j)
            }
          }
      }
      boxes.push(box)
    }
    return { label, boxes }
  }
}

/** Classes drawn as structure (the plan's own lines). */
const STRUCTURE = new Set<number>([
  EDGE_CLASS.line,
  EDGE_CLASS.wall,
  EDGE_CLASS.structuralDashed,
  EDGE_CLASS.step,
  EDGE_CLASS.door,
])
/** Classes not drawn at all for the asides' grid. */
const UNDRAWN = new Set<number>([EDGE_CLASS.none, EDGE_CLASS.ignored, EDGE_CLASS.hatch])

export interface PageLayoutInput {
  read: RegionPage
  /** The window looked at (the view's box, or the page). */
  window: PdfBox
  /** The page's phrases (`textPhrases`). */
  phrases: readonly TextPhrase[]
  /** The drawing index's tables on the page, page mm. */
  tables?: readonly PdfBox[]
  /** Find the plan's extent (a view the index could not bound). */
  extent: boolean
}

export interface PageLayout {
  asides: PageAside[]
  extent: PlanExtent | null
}

/** The asides of a window, and the plan's extent in it when asked (see the file comment). */
export function pageLayout(input: PageLayoutInput): PageLayout {
  const { read, window } = input
  const asides: PageAside[] = []
  const meets = (b: PdfBox) =>
    b.maxX > window.minX && b.minX < window.maxX && b.maxY > window.minY && b.minY < window.maxY
  for (const table of input.tables ?? [])
    if (meets(table)) asides.push({ kind: 'table', box: table })
  const titleBlock = read.input.titleBlockMm ?? null
  if (titleBlock && meets(titleBlock)) asides.push({ kind: 'title-block', box: titleBlock })
  const phrases = input.phrases.filter((phrase) => holds(window, phraseCentre(phrase)))
  const edges = read.edges
  const c = edges.linework.coords
  const segments = edges.index.query(window)
  const cell = cellOf(window)

  // Legends and key plans: a heading and what is joined to it.
  // Not the long lines (the sheet's border, a column's rule): they join everything.
  const longest =
    P.asideMaxLineShare * Math.min(window.maxX - window.minX, window.maxY - window.minY)
  asides.push(
    ...headedAsides(window, phrases, cell, (grid) => {
      for (const s of segments) {
        if (UNDRAWN.has(edges.classes[s])) continue
        if (Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) > longest) continue
        grid.segment(c[4 * s], c[4 * s + 1], c[4 * s + 2], c[4 * s + 3])
      }
    }),
    ...noteAsides(phrases),
  )

  if (!input.extent) return { asides, extent: null }
  // The gridlines' extent.
  const grids = (read.input.gridLines ?? []).filter((line) =>
    holds(window, { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }),
  )
  if (grids.length >= P.minGridLines) {
    const xs = grids.flatMap((line) => [line.a.x, line.b.x])
    const ys = grids.flatMap((line) => [line.a.y, line.b.y])
    const box = {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    }
    const by = P.gridGrowShare * Math.max(box.maxX - box.minX, box.maxY - box.minY)
    return { asides, extent: { box: clip(padBox(box, by), window), source: 'grids' } }
  }
  // The largest cluster of structure linework, the asides left out.
  const grid = new Grid(window, cell)
  for (const s of segments)
    if (STRUCTURE.has(edges.classes[s]))
      grid.segment(c[4 * s], c[4 * s + 1], c[4 * s + 2], c[4 * s + 3])
  for (const aside of asides) grid.clear(aside.box)
  const { label, boxes } = grid.parts(P.structureJoinMm)
  if (!boxes.length) return { asides, extent: null }
  const weight = new Float64Array(boxes.length)
  for (const s of segments) {
    if (!STRUCTURE.has(edges.classes[s])) continue
    const i = grid.at((c[4 * s] + c[4 * s + 2]) / 2, (c[4 * s + 1] + c[4 * s + 3]) / 2)
    if (i >= 0 && grid.mask[i] && label[i] >= 0)
      weight[label[i]] += Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
  }
  let best = 0
  for (let k = 1; k < boxes.length; k++) if (weight[k] > weight[best]) best = k
  if (!(weight[best] > 0)) return { asides, extent: null }
  const box = boxes[best]
  const by = P.structureGrowShare * Math.max(box.maxX - box.minX, box.maxY - box.minY)
  return { asides, extent: { box: clip(padBox(box, by), window), source: 'linework' } }
}

/** A window's coarse grid cell. */
const cellOf = (window: PdfBox) =>
  Math.max(P.cellMm, Math.max(window.maxX - window.minX, window.maxY - window.minY) / P.maxCells)

/** Legends and key plans: a heading and what is joined to it, on the grid `draw` marks. */
function headedAsides(
  window: PdfBox,
  phrases: readonly TextPhrase[],
  cell: number,
  draw?: (grid: Grid) => void,
): PageAside[] {
  const headings = phrases.filter(isAsideHeading)
  if (!headings.length) return []
  const grid = new Grid(window, cell)
  draw?.(grid)
  for (const phrase of phrases) grid.box(phrase.box)
  const { label, boxes } = grid.parts(P.asideJoinMm)
  const taken = new Set<number>()
  const asides: PageAside[] = []
  for (const heading of headings) {
    const centre = phraseCentre(heading)
    const i = grid.at(centre.x, centre.y)
    const part = i >= 0 ? label[i] : -1
    if (part < 0 || taken.has(part)) continue
    taken.add(part)
    if (area(boxes[part]) > P.asideMaxShare * area(window)) continue
    asides.push({ kind: KEY_PLAN.test(heading.text) ? 'key-plan' : 'legend', box: boxes[part] })
  }
  return asides
}

/** Notes: text lines stacked close, several of them sentences. */
function noteAsides(phrases: readonly TextPhrase[]): PageAside[] {
  const asides: PageAside[] = []
  for (const block of textBlocks(phrases)) {
    if (block.length < P.notesMinPhrases) continue
    if (block.filter((phrase) => phrase.text.length >= P.notesLongChars).length < P.notesMinLong)
      continue
    const h = Math.max(...block.map((phrase) => phrase.height))
    const box = block.reduce(
      (b, phrase) => ({
        minX: Math.min(b.minX, phrase.box.minX),
        minY: Math.min(b.minY, phrase.box.minY),
        maxX: Math.max(b.maxX, phrase.box.maxX),
        maxY: Math.max(b.maxY, phrase.box.maxY),
      }),
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
    )
    asides.push({ kind: 'notes', box: padBox(box, h) })
  }
  return asides
}

/**
 * The asides `pageLayout` finds with no linework: a heading and the text joined to it, notes, and
 * the index's tables. For a caller that has a page's text and no reason to read its drawing (Stitch
 * view): a legend drawn more than written is found only in part, and the title block not at all.
 */
export function pageTextAsides(input: {
  window: PdfBox
  phrases: readonly TextPhrase[]
  tables?: readonly PdfBox[]
}): PageAside[] {
  const { window } = input
  const phrases = input.phrases.filter((phrase) => holds(window, phraseCentre(phrase)))
  const tables = (input.tables ?? []).filter(
    (b) =>
      b.maxX > window.minX && b.minX < window.maxX && b.maxY > window.minY && b.minY < window.maxY,
  )
  return [
    ...tables.map((box): PageAside => ({ kind: 'table', box })),
    ...headedAsides(window, phrases, cellOf(window)),
    ...noteAsides(phrases),
  ]
}

/** Phrases joined into blocks where they lie within `notesLinkHeights` text heights of another. */
function textBlocks(phrases: readonly TextPhrase[]): TextPhrase[][] {
  const n = phrases.length
  const parent = Int32Array.from({ length: n }, (_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  // Buckets on a grid of the largest reach so each phrase looks at its neighbours only.
  const reach = Math.max(1, ...phrases.map((phrase) => phrase.height)) * P.notesLinkHeights
  const buckets = new Map<string, number[]>()
  phrases.forEach((phrase, i) => {
    const b = phrase.box
    for (let x = Math.floor(b.minX / reach); x <= Math.floor(b.maxX / reach); x++)
      for (let y = Math.floor(b.minY / reach); y <= Math.floor(b.maxY / reach); y++) {
        const k = `${x},${y}`
        const list = buckets.get(k)
        if (list) list.push(i)
        else buckets.set(k, [i])
      }
  })
  phrases.forEach((phrase, i) => {
    const b = phrase.box
    const near = new Set<number>()
    for (let x = Math.floor(b.minX / reach) - 1; x <= Math.floor(b.maxX / reach) + 1; x++)
      for (let y = Math.floor(b.minY / reach) - 1; y <= Math.floor(b.maxY / reach) + 1; y++)
        for (const j of buckets.get(`${x},${y}`) ?? []) if (j > i) near.add(j)
    for (const j of near) {
      const o = phrases[j]
      const h = Math.min(phrase.height, o.height)
      if (Math.max(phrase.height, o.height) > 2 * h) continue
      const gap = Math.max(
        o.box.minX - b.maxX,
        b.minX - o.box.maxX,
        o.box.minY - b.maxY,
        b.minY - o.box.maxY,
      )
      if (gap <= P.notesLinkHeights * h) parent[find(i)] = find(j)
    }
  })
  const blocks = new Map<number, TextPhrase[]>()
  phrases.forEach((phrase, i) => {
    const root = find(i)
    const list = blocks.get(root)
    if (list) list.push(phrase)
    else blocks.set(root, [phrase])
  })
  return [...blocks.values()]
}
