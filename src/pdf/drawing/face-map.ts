/**
 * The face map of Fill area: every face of a view labelled once, so a hover or a click is a lookup.
 * Pure, page mm.
 *
 * - **Window:** the view holding the point (`viewWindow`, as Pick region takes it), else the page
 *   without its title block.
 * - **Edges:** the page's edges as `PageEdges` draws them for Pick region (walls, solid lines,
 *   match lines; thin halftone strokes, dashed lines and the page's excluded segments left out),
 *   the session's boundaries as lines, and chords over gaps up to the gap size (real mm at the
 *   window's scale; without one, at `PDF_FILL_AREA.unscaledRatio`; at most
 *   `PDF_FILL_AREA.maxGapPaperMm` on paper). The page's gridlines are not edges (`regionPage`
 *   leaves out those it is given).
 * - **Labels:** every free cell of the `RegionRaster` gets the label of its 4-connected face (−1 on
 *   edges); per face its cell count, box and whether it reaches the window's border (open: it leaks).
 * - **Necks** (with `maxDoorRealMm`): faces are then split where they narrow to a door's width
 *   between two wider bodies (`splitAtNecks`, `./room-split.ts`); each cut is a virtual door, drawn
 *   into the labels as a chord is and listed in `virtualDoors`. A piece of an open face that no
 *   longer reaches the border is a closed room; only the piece holding the leak stays open.
 *
 * The map is structured-cloneable (it comes back from the `pdf.face-map` worker job,
 * `../jobs/face-map.ts`). The session evaluates its operations into a cell mask over it
 * (`faceMask`, `faceAt`), and Finish traces the mask into rings with holes (`faceMapRings`).
 */
import { PDF_FILL_AREA } from '../../config/pdf-policy'
import { type Point2, unionExtents } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { EDGE_CLASS } from './edge-classes'
import { type CellGrid, type MaskPart, maskParts, maskRings, RegionRaster } from './region-raster'
import { EDGE_CODE, type RegionPage, viewWindow } from './regions'
import { splitAtNecks } from './room-split'

/** A straight edge or chord, page mm. */
export interface FaceSegment {
  a: Point2
  b: Point2
}

/** One face of a map: the cells with its label. */
export interface FaceInfo {
  /** Its cells. */
  cellCount: number
  /** The box of its cells, page mm. */
  box: PdfBox
  /** It reaches the window's border: it leaks out of the view (F2). */
  open: boolean
}

/** Every face of a window (see the file comment). */
export interface FaceMap extends CellGrid {
  /** `faceMapKey` of what it was built from. */
  key: string
  /** The window labelled (the view, or the page), page mm; the cells cover it from `box`'s corner. */
  window: PdfBox
  /** Per cell, row by row from the lower left: its face's label, −1 on an edge. */
  labels: Int32Array
  /** By label. */
  faces: FaceInfo[]
  /** The chords drawn over gaps, page mm. */
  chords: FaceSegment[]
  /** Lines that stopped, carried on to the next edge before any chord, page mm. */
  extensions: FaceSegment[]
  /** The cuts across necks, page mm; drawn like chords. Empty without neck splitting. */
  virtualDoors: FaceSegment[]
  /** Necks up to this were split, real mm; null: none. */
  maxDoorRealMm: number | null
  /** Real mm per paper mm in the window, null unknown. */
  ratio: number | null
  /** Gaps up to this were closed, paper mm; null: none. */
  gapMm: number | null
  /**
   * The ends of the window's annotation and symbol lines (`EDGE_CLASS.annotation` and `symbol`:
   * arrow shafts, leaders, dimension lines, label frames, floating symbols), x, y pairs in page mm:
   * an island they end at is an arrowhead or a callout's dot, filled rather than a hole
   * (`annotationIsland`, folded into the edge classes by `SYM-1`).
   */
  marks: Float64Array
}

export interface FaceMapInput {
  /** The page read for regions (`regionPage`). */
  read: RegionPage
  /** The view holding this point is the window; null: the page without its title block. */
  at: Point2 | null
  /** Close gaps up to this, real mm; null closes none. */
  gapRealMm: number | null
  /** The session's boundaries, drawn as edges. */
  boundaries?: readonly FaceSegment[]
  /** The smallest cell, paper mm (default `PDF_FILL_AREA.cellMm`). */
  cellMm?: number
  /** The page's key in the map's key (default empty). */
  pageKey?: string
  /** At most this many cells along the window's longer side (default `RASTER_MAX_SIDE`). */
  maxSide?: number
  /** Split faces at necks up to this wide, real mm; null, absent or 0 splits none. */
  maxDoorRealMm?: number | null
  /**
   * False: the page's own lines are no edges, only `boundaries` (the Paint bucket's Markups only);
   * no chords are drawn then. Default true.
   */
  drawing?: boolean
  /**
   * The page's own box, page mm: with no view holding `at`, the window reaches it as well as the
   * drawing's extent (the Paint bucket's markups may lie past the linework). Absent: the drawing's.
   */
  extent?: PdfBox | null
}

/**
 * The view whose box is the window for `at`: its index in `views` (the smallest holding it, as
 * `viewWindow` picks it), or −1 for the page.
 */
export function faceMapView(views: readonly { boxMm: PdfBox }[], at: Point2 | null): number {
  if (!at) return -1
  let best = -1
  let bestArea = Infinity
  views.forEach((view, i) => {
    const b = view.boxMm
    if (at.x < b.minX || at.x > b.maxX || at.y < b.minY || at.y > b.maxY) return
    const area = (b.maxX - b.minX) * (b.maxY - b.minY)
    if (area < bestArea) {
      bestArea = area
      best = i
    }
  })
  return best
}

/** A short hash of boundaries (FNV-1a over their ends at 0.01 mm), `-` for none. */
export function boundariesHash(boundaries: readonly FaceSegment[] | undefined): string {
  if (!boundaries?.length) return '-'
  let h = 0x811c9dc5
  const mix = (value: number) => {
    const v = Math.round(value * 100) | 0
    for (let k = 0; k < 4; k++) {
      h ^= (v >>> (8 * k)) & 0xff
      h = Math.imul(h, 0x01000193)
    }
  }
  for (const edge of boundaries) {
    mix(edge.a.x)
    mix(edge.a.y)
    mix(edge.b.x)
    mix(edge.b.y)
  }
  return `${boundaries.length}:${(h >>> 0).toString(16)}`
}

/**
 * The key of a face map: page, view (`faceMapView`), gap, boundaries, cell size and necks; then,
 * only when given, no drawing (`drawing: false`) and the extent (the Paint bucket's).
 */
export function faceMapKey(parts: {
  pageKey: string
  view: number
  gapRealMm: number | null
  boundaries?: readonly FaceSegment[]
  cellMm?: number
  maxDoorRealMm?: number | null
  drawing?: boolean
  extent?: PdfBox | null
}): string {
  const gap = parts.gapRealMm === null ? '-' : String(Math.round(parts.gapRealMm))
  const cell = parts.cellMm ?? PDF_FILL_AREA.cellMm
  const door =
    parts.maxDoorRealMm && parts.maxDoorRealMm > 0 ? String(Math.round(parts.maxDoorRealMm)) : '-'
  const drawing = parts.drawing === false ? '|d0' : ''
  const e = parts.extent
  const extent = e
    ? `|x${[e.minX, e.minY, e.maxX, e.maxY].map((v) => Math.round(v)).join(',')}`
    : ''
  return `${parts.pageKey}|v${parts.view}|g${gap}|b${boundariesHash(parts.boundaries)}|c${cell}|n${door}${drawing}${extent}`
}

/** The window of a face map for `at` (see the file comment); `extent` as `FaceMapInput`'s. */
export function faceMapWindow(read: RegionPage, at: Point2 | null, extent?: PdfBox | null): PdfBox {
  const page = extent ? unionExtents(read.page, extent) : read.page
  if (at) return viewWindow(at, read.input, page)
  // No point: the page without its title block, as for a point outside every view.
  return viewWindow({ x: Infinity, y: Infinity }, { ...read.input, views: [] }, page)
}

/** The face map of `input` (see the file comment). */
export function buildFaceMap(input: FaceMapInput): FaceMap {
  const { read, at } = input
  const drawing = input.drawing !== false
  const window = faceMapWindow(read, at, input.extent)
  const cellMm = input.cellMm ?? PDF_FILL_AREA.cellMm
  const raster = new RegionRaster(window, cellMm, input.maxSide)
  if (drawing) read.edges.draw(raster, { dashed: false, skip: read.excluded })
  for (const edge of input.boundaries ?? []) raster.segment(edge.a, edge.b, EDGE_CODE.line)
  const centre = { x: (window.minX + window.maxX) / 2, y: (window.minY + window.maxY) / 2 }
  const ratio = read.input.ratioAt?.(at ?? centre) ?? null
  let gapMm: number | null = null
  let chords: FaceSegment[] = []
  let extensions: FaceSegment[] = []
  if (drawing && input.gapRealMm !== null && input.gapRealMm > 0) {
    // At most `maxGapPaperMm` on paper, however large the scale.
    gapMm = Math.min(
      input.gapRealMm / (ratio && ratio > 0 ? ratio : PDF_FILL_AREA.unscaledRatio),
      PDF_FILL_AREA.maxGapPaperMm,
    )
    // The same rules as region detection: extensions first, then strict chords.
    const extended = read.edges.extensions(window, gapMm, { dashed: false, skip: read.excluded })
    extensions = extended.map((line) => ({ a: line.a, b: line.b }))
    for (const line of extensions) raster.segment(line.a, line.b, EDGE_CODE.chord)
    chords = read.edges.chords(window, gapMm, {
      dashed: false,
      skip: read.excluded,
      skipEnds: new Set(extended.map((line) => line.end)),
    })
    for (const chord of chords) raster.segment(chord.a, chord.b, EDGE_CODE.chord)
  }
  const labelled = labelFaces(raster)
  const maxDoorRealMm = input.maxDoorRealMm && input.maxDoorRealMm > 0 ? input.maxDoorRealMm : null
  const grid = { box: raster.box, cell: raster.cell, cols: raster.cols, rows: raster.rows }
  const { labels, faces, virtualDoors } = maxDoorRealMm
    ? splitAtNecks({ ...grid, ...labelled }, { maxDoorRealMm, ratio })
    : { ...labelled, virtualDoors: [] }
  const marks: number[] = []
  const c = read.edges.linework.coords
  const mark = (s: number) => {
    for (const k of [0, 2]) {
      const x = c[4 * s + k]
      const y = c[4 * s + k + 1]
      if (x >= window.minX && x <= window.maxX && y >= window.minY && y <= window.maxY)
        marks.push(x, y)
    }
  }
  for (const s of drawing ? read.edges.index.query(window) : []) {
    const cls = read.edges.classes[s]
    if (cls === EDGE_CLASS.annotation || cls === EDGE_CLASS.symbol) mark(s)
    else if (read.excluded.has(s)) mark(s)
  }
  return {
    key: faceMapKey({
      pageKey: input.pageKey ?? '',
      view: faceMapView(read.input.views ?? [], at),
      gapRealMm: input.gapRealMm,
      ...(input.boundaries ? { boundaries: input.boundaries } : {}),
      cellMm,
      maxDoorRealMm,
      ...(drawing ? {} : { drawing: false }),
      ...(input.extent ? { extent: input.extent } : {}),
    }),
    window,
    box: raster.box,
    cell: raster.cell,
    cols: raster.cols,
    rows: raster.rows,
    labels,
    faces,
    chords,
    extensions,
    virtualDoors,
    maxDoorRealMm,
    ratio,
    gapMm,
    marks: Float64Array.from(marks),
  }
}

/** The 4-connected faces of a raster's free cells (one pass, a flood per face). */
export function labelFaces(raster: RegionRaster): { labels: Int32Array; faces: FaceInfo[] } {
  const { cols, rows, walls, cell, box } = raster
  const n = cols * rows
  const labels = new Int32Array(n).fill(-1)
  const stack = new Int32Array(n)
  const faces: FaceInfo[] = []
  for (let i = 0; i < n; i++) {
    if (walls[i] || labels[i] >= 0) continue
    const label = faces.length
    let top = 0
    let count = 0
    let open = false
    let minC = cols
    let minR = rows
    let maxC = -1
    let maxR = -1
    labels[i] = label
    stack[top++] = i
    while (top) {
      const k = stack[--top]
      count++
      const c = k % cols
      const r = (k - c) / cols
      if (c < minC) minC = c
      if (c > maxC) maxC = c
      if (r < minR) minR = r
      if (r > maxR) maxR = r
      if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) open = true
      if (c > 0 && !walls[k - 1] && labels[k - 1] < 0) {
        labels[k - 1] = label
        stack[top++] = k - 1
      }
      if (c < cols - 1 && !walls[k + 1] && labels[k + 1] < 0) {
        labels[k + 1] = label
        stack[top++] = k + 1
      }
      if (r > 0 && !walls[k - cols] && labels[k - cols] < 0) {
        labels[k - cols] = label
        stack[top++] = k - cols
      }
      if (r < rows - 1 && !walls[k + cols] && labels[k + cols] < 0) {
        labels[k + cols] = label
        stack[top++] = k + cols
      }
    }
    faces.push({
      cellCount: count,
      box: {
        minX: box.minX + minC * cell,
        minY: box.minY + minR * cell,
        maxX: box.minX + (maxC + 1) * cell,
        maxY: box.minY + (maxR + 1) * cell,
      },
      open,
    })
  }
  return { labels, faces }
}

/** The cell index of `p` in a map, or −1 outside it. */
export function cellAt(map: CellGrid, p: Point2): number {
  const c = Math.floor((p.x - map.box.minX) / map.cell)
  const r = Math.floor((p.y - map.box.minY) / map.cell)
  return c >= 0 && r >= 0 && c < map.cols && r < map.rows ? r * map.cols + c : -1
}

/** The centre of cell `i`, page mm. */
export function cellCentre(map: CellGrid, i: number): Point2 {
  const c = i % map.cols
  const r = (i - c) / map.cols
  return { x: map.box.minX + (c + 0.5) * map.cell, y: map.box.minY + (r + 0.5) * map.cell }
}

/**
 * The label of the face under `p`, or −1 (outside the map, or on an edge with no face within
 * `slackCells`; nearest ring of cells first).
 */
export function faceAt(map: FaceMap, p: Point2, slackCells = 0): number {
  const i = cellAt(map, p)
  if (i >= 0 && map.labels[i] >= 0) return map.labels[i]
  const c0 = Math.floor((p.x - map.box.minX) / map.cell)
  const r0 = Math.floor((p.y - map.box.minY) / map.cell)
  for (let radius = 1; radius <= slackCells; radius++)
    for (let dr = -radius; dr <= radius; dr++)
      for (let dc = -radius; dc <= radius; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== radius) continue
        const c = c0 + dc
        const r = r0 + dr
        if (c < 0 || r < 0 || c >= map.cols || r >= map.rows) continue
        const label = map.labels[r * map.cols + c]
        if (label >= 0) return label
      }
  return -1
}

/** A cell mask (1 in, 0 out) of the faces with `labels`. */
export function faceMask(map: FaceMap, labels: number | Iterable<number>): Uint8Array {
  const wanted = new Set(typeof labels === 'number' ? [labels] : labels)
  const mask = new Uint8Array(map.labels.length)
  if (wanted.size === 1) {
    const [only] = wanted
    for (let i = 0; i < mask.length; i++) if (map.labels[i] === only) mask[i] = 1
    return mask
  }
  for (let i = 0; i < mask.length; i++) if (wanted.has(map.labels[i])) mask[i] = 1
  return mask
}

/**
 * Where an open face reaches the window's border, up to `max` points spread along it (the leak
 * shown for an open face, F2); none for a closed face.
 */
export function faceLeaks(map: FaceMap, label: number, max: number = PDF_FILL_AREA.leakPoints) {
  const out: Point2[] = []
  if (!map.faces[label]?.open) return out
  const { cols, rows, labels } = map
  const border: number[] = []
  for (let c = 0; c < cols; c++) border.push(c)
  for (let r = 1; r < rows; r++) border.push(r * cols + cols - 1)
  for (let c = cols - 2; c >= 0; c--) border.push((rows - 1) * cols + c)
  for (let r = rows - 2; r >= 1; r--) border.push(r * cols)
  // Runs of the face along the border; the middle of each, longest first.
  const runs: { start: number; length: number }[] = []
  let start = -1
  for (let k = 0; k <= border.length; k++) {
    const inside = k < border.length && labels[border[k]] === label
    if (inside && start < 0) start = k
    if (!inside && start >= 0) {
      runs.push({ start, length: k - start })
      start = -1
    }
  }
  runs.sort((a, b) => b.length - a.length)
  for (const run of runs.slice(0, max))
    out.push(cellCentre(map, border[run.start + Math.floor(run.length / 2)]))
  return out
}

/**
 * A mask over a map (a session's selection) as rings: every 4-connected part with its outer
 * outline and its holes (`maskRings`), simplified within `toleranceCells`; page mm.
 */
export function faceMapRings(map: CellGrid, mask: Uint8Array, toleranceCells = 1.2): MaskPart[] {
  return maskRings(map, mask, toleranceCells)
}

/** The outline of one face of a map (the hover preview), cropped to its box. */
export function faceParts(map: FaceMap, label: number, toleranceCells = 1.2): MaskPart[] {
  const face = map.faces[label]
  if (!face) return []
  const box = {
    c0: Math.max(0, Math.floor((face.box.minX - map.box.minX) / map.cell + 1e-6)),
    r0: Math.max(0, Math.floor((face.box.minY - map.box.minY) / map.cell + 1e-6)),
    c1: Math.min(map.cols - 1, Math.round((face.box.maxX - map.box.minX) / map.cell) - 1),
    r1: Math.min(map.rows - 1, Math.round((face.box.maxY - map.box.minY) / map.cell) - 1),
  }
  const labels = map.labels
  return maskParts(map, (i) => labels[i] === label, toleranceCells, box)
}
