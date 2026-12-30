/**
 * The linework cache of one PDF document (PDF-3 plan; brief, P3-c): each page's drawing read once
 * by `readLinework` (through `PdfReader.linework`) when it is first asked for, then filtered per
 * layer visibility and indexed in a uniform grid in page mm (`PDF_CONTENT_SNAP.gridCellMm`) for
 * `nearestSegments`.
 *
 * - **Keys:** the page and the layer visibility (the tab's overrides over the file's defaults, as the
 *   tiles are keyed). A page is read once whatever the visibility; each visibility gets its own
 *   filtered index, built on first use.
 * - **Cancellation:** releasing a page, clearing the cache, or a page leaving it (more than
 *   `maxPages` pages, the one used longest ago first) aborts a reading still running.
 * - **Too dense:** a page above `PDF_CONTENT_SNAP.maxSegmentsPerPage` is `too-dense` with the
 *   plan's status message; snapping falls back to markups. The reader counts the cap after clipping
 *   and without hatch segments.
 * - **Joined lines**: the grid holds each shown joined line as an item of its own beside the
 *   segments (item ids `segmentCount + line`), over its whole extent, so `nearestLines` finds a
 *   dashed line with the cursor in a gap between two dashes. For one target per line, a caller asks
 *   `nearestLines` for the joined lines and `nearestSegments(point, r, { alone: true })` for the
 *   segments in no joined line (curve pieces included); `LineworkHit.line` names a segment's line.
 * - **Hatching**: an index built with `{ hatch: false }` leaves hatch segments and hatch lines
 *   (`LINEWORK_HATCH`) out of `visible`, the grid and every query; the default keeps them. `state`
 *   and `load` take the same option and key their indexes by it.
 * - **Hidden drawing items**: an index built with `{ hidden }` leaves the segments of the mask's
 *   paths out of `visible`, the grid and every query, and a joined line with a hidden piece stops
 *   being one target: its shown pieces answer as segments alone. Arcs go with their first piece.
 *   Without a mask, or with a reading that has no ordinals, the index is as ever. A page keeps one
 *   index per visibility for its latest mask.
 *
 * - **Snap classes**: with `classify`, `snapClasses` gives one `SNAP_CLASS` byte per segment of a
 *   page read, worked out on first ask (in a worker: `readerSnapClasses` of
 *   `../jobs/snap-classes.ts`) and kept beside the page's linework, keyed by the project's edge
 *   rules (`SnapClassesRequest.basis`, `regionEdgesBasis`). Null until they arrive (snapping as
 *   before); after a change of the rules the previous classes until the new ones arrive. They do
 *   not depend on the layer visibility: each segment keeps its class, and the visibility filters
 *   the index as before. The reader cache reads the pages with their paths (styles) when it
 *   classifies.
 *
 * Reading and the defaults are injected, so the cache is tested without pdf.js.
 *
 * After an import the document's reader is opened on the derived drawing copy
 * (`source.drawingAssetId`, `import/drawing-copy`), so linework leaves out the imported
 * annotations' appearances: snapping takes them as markups. A new copy is a new reader, hence a new
 * cache.
 */
import { PDF_CONTENT_SNAP } from '../../config/pdf-policy'
import { hiddenSegmentFlags, type PdfHiddenMask } from '../../integrations/pdf/hidden-ops'
import { layerVisibilityKey } from '../../integrations/pdf/layers'
import {
  LINEWORK_HATCH,
  type LineworkArc,
  type PageLinework,
  PDF_LINEWORK_TOO_DENSE_MESSAGE,
  lineworkGroupVisible,
} from '../../integrations/pdf/linework'
import type { PdfReader } from '../../integrations/pdf/reader'

export type {
  LineworkArc,
  LineworkGroup,
  LineworkSegment,
  PageLinework,
} from '../../integrations/pdf/linework'
export type { LineworkLine } from '../../integrations/pdf/linework'
export {
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_HATCH,
  LINEWORK_START_VERTEX,
  PDF_LINEWORK_TOO_DENSE_MESSAGE,
  lineworkLine,
  lineworkSegment,
  noJoinedLines,
} from '../../integrations/pdf/linework'

/** Layer visibility overrides by optional content group id (a tab's `layerVisibility`). */
export type LineworkVisibility = Readonly<Record<string, boolean>>

/** A segment near a point. */
export interface LineworkHit {
  /** Index into the page's `PageLinework` segments. */
  segment: number
  /** The closest point of the segment, page mm, and its parameter from the start (0 to 1). */
  point: { x: number; y: number }
  t: number
  distanceMm: number
  /** Index into `PageLinework.arcs` when the segment is a piece of a recognized arc, else -1. */
  arc: number
  /** Index into the page's joined lines when the segment is in one, else -1. */
  line: number
}

/** A joined line near a point (anywhere on it, its gaps included). */
export interface LineworkLineHit {
  /** Index into the page's joined lines (`PageLinework.lines`). */
  line: number
  /** The closest point of the line, page mm, and its parameter from the start (0 to 1). */
  point: { x: number; y: number }
  t: number
  distanceMm: number
}

export interface LineworkIndexOptions {
  /** Hatch segments and lines are shown and indexed (default true; false for snapping, L3). */
  hatch?: boolean
  /** The page's hidden drawing items: their segments are left out. Absent: none. */
  hidden?: PdfHiddenMask | null
}

export interface NearestSegmentsOptions {
  /** Only segments in no joined line (for one target per joined line with `nearestLines`). */
  alone?: boolean
}

/** A page's linework filtered for one layer visibility, with its grid. */
export interface LineworkIndex {
  pageIndex: number
  linework: PageLinework
  /** 1 per segment shown with this visibility (and hatch option). */
  visible: Uint8Array
  /** 1 per joined line shown. */
  visibleLines: Uint8Array
  /** Indices into `linework.arcs` of the arcs shown. */
  visibleArcs: readonly number[]
  /** Whether hatch is shown and indexed (`LineworkIndexOptions.hatch`). */
  hatch: boolean
  /** Shown segments within `radiusMm` of `point`, nearest first. */
  nearestSegments(
    point: { x: number; y: number },
    radiusMm: number,
    options?: NearestSegmentsOptions,
  ): LineworkHit[]
  /** Shown joined lines within `radiusMm` of `point`, nearest first. */
  nearestLines(point: { x: number; y: number }, radiusMm: number): LineworkLineHit[]
  /** Shown segments whose grid cells meet the box (a superset of those crossing it), ascending. */
  segmentsInBox(box: { minX: number; minY: number; maxX: number; maxY: number }): number[]
  /** Shown joined lines whose grid cells meet the box (a superset of those crossing it), ascending. */
  linesInBox(box: { minX: number; minY: number; maxX: number; maxY: number }): number[]
}

export type LineworkState =
  | { status: 'loading' }
  | { status: 'ready'; index: LineworkIndex }
  | { status: 'too-dense'; message: string }
  | { status: 'error' }

/**
 * What a page's snap classes depend on besides the page: the project's edge rules for it
 * (`regionEdgeInputFor` without the layer names, which the classifier reads from the file).
 */
export interface SnapClassesRequest {
  /** The rules' basis (`regionEdgesBasis`; '' without rules): another basis classifies again. */
  basis: string
  ignore?: { segments: number[]; signatures: string[] }
  annotationLayers?: string[]
  /** The set's sheet furniture (`SheetFurniture.keys`), its basis part of `basis`. */
  furniture?: Uint32Array
}

export interface LineworkCacheOptions {
  /** Reads a page's linework; rejects when `signal` aborts. */
  read(pageIndex: number, signal: AbortSignal): Promise<PageLinework>
  /**
   * Classifies a page's segments for snapping (one `SNAP_CLASS` per segment); rejects when `signal`
   * aborts. Absent: `snapClasses` is always null.
   */
  classify?(
    pageIndex: number,
    linework: PageLinework,
    request: SnapClassesRequest,
    signal: AbortSignal,
  ): Promise<Uint8Array>
  /** The file's default visibility per group id (`PdfLayer.visibleByDefault`); all shown if absent. */
  layerDefaults?(): Promise<LineworkVisibility>
  /** Pages kept at most; default 8. */
  maxPages?: number
  /** Grid cell side, mm (default `PDF_CONTENT_SNAP.gridCellMm`). */
  gridCellMm?: number
}

export interface LineworkCache {
  /** The page's state now; asks for the reading when not started. */
  state(
    pageIndex: number,
    visibility?: LineworkVisibility,
    options?: LineworkIndexOptions,
  ): LineworkState
  /** The page's index, or null when the page is too dense. Rejects on a failed read or abort. */
  load(
    pageIndex: number,
    visibility?: LineworkVisibility,
    options?: LineworkIndexOptions,
  ): Promise<LineworkIndex | null>
  /**
   * The page's index when it is read and not too dense, else null; never starts a reading nor
   * counts as a use (the Markups List's off-shape flag, checks only pages already read).
   */
  peek(
    pageIndex: number,
    visibility?: LineworkVisibility,
    options?: LineworkIndexOptions,
  ): LineworkIndex | null
  /**
   * The page's reading itself, read when it is not yet: a page too dense or without ordinals comes
   * back as read. Rejects on a failed read or abort. What hiding drawing items works from.
   */
  linework(pageIndex: number): Promise<PageLinework>
  /**
   * The page's reading when it is read (too dense or not), else null; never starts a reading nor
   * counts as a use: why a menu's entry is off, without reading the page for it.
   */
  peekLinework(pageIndex: number): PageLinework | null
  /**
   * The page's snap classes for `request` (default: no rules), or null while they are not worked
   * out: asks for them once the page is read (never starts the reading itself nor counts as a use).
   * After a change of `request.basis`, the previous classes until the new ones arrive.
   */
  snapClasses(pageIndex: number, request?: SnapClassesRequest): Uint8Array | null
  /**
   * `snapClasses` that reads the page if need be and waits for the classes: null without them
   * (no classifier, a page too dense, classifying failed, the page left the cache).
   */
  loadSnapClasses(pageIndex: number, request?: SnapClassesRequest): Promise<Uint8Array | null>
  /** Forgets a page and aborts its reading. */
  release(pageIndex: number): void
  /** Called whenever a page's state changes. */
  subscribe(listener: () => void): () => void
  /** Aborts everything and forgets every page. */
  clear(): void
}

/** The grid of one index: compressed rows of item ids per cell (segments, then joined lines). */
interface Grid {
  minX: number
  minY: number
  cell: number
  nx: number
  ny: number
  /** Cell `c` holds `items[starts[c]]` to `items[starts[c + 1] - 1]`. */
  starts: Int32Array
  items: Int32Array
}

/** Calls `visit(cell)` for each grid cell the segment passes through (column by column). */
function forEachCell(
  grid: Pick<Grid, 'minX' | 'minY' | 'cell' | 'nx' | 'ny'>,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  visit: (cell: number) => void,
): void {
  const { minX, minY, cell, nx, ny } = grid
  const clampX = (v: number) => Math.min(nx - 1, Math.max(0, Math.floor((v - minX) / cell)))
  const clampY = (v: number) => Math.min(ny - 1, Math.max(0, Math.floor((v - minY) / cell)))
  const lowX = Math.min(ax, bx)
  const highX = Math.max(ax, bx)
  const dx = bx - ax
  const dy = by - ay
  const cx0 = clampX(lowX)
  const cx1 = clampX(highX)
  for (let cx = cx0; cx <= cx1; cx++) {
    let ya: number
    let yb: number
    if (dx === 0 || cx0 === cx1) {
      ya = ay
      yb = by
    } else {
      const xa = Math.max(lowX, minX + cx * cell)
      const xb = Math.min(highX, minX + (cx + 1) * cell)
      ya = ay + ((xa - ax) / dx) * dy
      yb = ay + ((xb - ax) / dx) * dy
    }
    const cy0 = clampY(Math.min(ya, yb))
    const cy1 = clampY(Math.max(ya, yb))
    for (let cy = cy0; cy <= cy1; cy++) visit(cy * nx + cx)
  }
}

/**
 * The grid over the shown segments of `linework` (ids `0` to `segmentCount - 1`) and, with
 * `visibleLines`, its shown joined lines (ids `segmentCount + line`).
 */
export function buildLineworkGrid(
  linework: PageLinework,
  visible: Uint8Array,
  cellMm: number = PDF_CONTENT_SNAP.gridCellMm,
  visibleLines?: Uint8Array,
): Grid {
  const n = linework.segmentCount
  const lineCount = visibleLines ? linework.lineCount : 0
  /** The coordinates and offset of item `id`, or -1 when it is not shown. */
  const at = (id: number): [Float64Array, number] | null => {
    if (id < n) return visible[id] ? [linework.coords, 4 * id] : null
    const l = id - n
    return visibleLines?.[l] ? [linework.lines, 4 * l] : null
  }
  const items = n + lineCount
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (let i = 0; i < items; i++) {
    const item = at(i)
    if (!item) continue
    const [c, k] = item
    minX = Math.min(minX, c[k], c[k + 2])
    maxX = Math.max(maxX, c[k], c[k + 2])
    minY = Math.min(minY, c[k + 1], c[k + 3])
    maxY = Math.max(maxY, c[k + 1], c[k + 3])
  }
  if (!(maxX >= minX)) {
    return {
      minX: 0,
      minY: 0,
      cell: cellMm,
      nx: 1,
      ny: 1,
      starts: new Int32Array(2),
      items: new Int32Array(0),
    }
  }
  let cell = cellMm
  const w = maxX - minX
  const h = maxY - minY
  const cells = () => (Math.floor(w / cell) + 1) * (Math.floor(h / cell) + 1)
  if (cells() > PDF_CONTENT_SNAP.maxGridCells) {
    cell = Math.max(cell, Math.sqrt(((w + cell) * (h + cell)) / PDF_CONTENT_SNAP.maxGridCells))
    while (cells() > PDF_CONTENT_SNAP.maxGridCells) cell *= 1.25
  }
  const shape = { minX, minY, cell, nx: Math.floor(w / cell) + 1, ny: Math.floor(h / cell) + 1 }
  const counts = new Int32Array(shape.nx * shape.ny + 1)
  for (let i = 0; i < items; i++) {
    const item = at(i)
    if (!item) continue
    const [c, k] = item
    forEachCell(shape, c[k], c[k + 1], c[k + 2], c[k + 3], (cellIndex) => {
      counts[cellIndex + 1]++
    })
  }
  for (let k = 1; k < counts.length; k++) counts[k] += counts[k - 1]
  const starts = counts
  const ids = new Int32Array(starts[starts.length - 1])
  const fill = starts.slice(0, starts.length - 1)
  for (let i = 0; i < items; i++) {
    const item = at(i)
    if (!item) continue
    const [c, k] = item
    forEachCell(shape, c[k], c[k + 1], c[k + 2], c[k + 3], (cellIndex) => {
      ids[fill[cellIndex]++] = i
    })
  }
  return { ...shape, starts, items: ids }
}

/** The closest point of segment a→b to `point`: its parameter, the point and the distance. */
function closest(c: Float64Array, k: number, point: { x: number; y: number }) {
  const ax = c[k]
  const ay = c[k + 1]
  const dx = c[k + 2] - ax
  const dy = c[k + 3] - ay
  const length2 = dx * dx + dy * dy
  const t =
    length2 > 0
      ? Math.min(1, Math.max(0, ((point.x - ax) * dx + (point.y - ay) * dy) / length2))
      : 0
  const x = ax + t * dx
  const y = ay + t * dy
  return { t, point: { x, y }, distanceMm: Math.hypot(point.x - x, point.y - y) }
}

/** The index of `linework` for a visibility: `isGroupVisible` answers per group id. */
export function createLineworkIndex(
  linework: PageLinework,
  isGroupVisible: (id: string) => boolean | undefined,
  cellMm: number = PDF_CONTENT_SNAP.gridCellMm,
  options: LineworkIndexOptions = {},
): LineworkIndex {
  const hatch = options.hatch ?? true
  const n = linework.segmentCount
  const groupShown = linework.groups.map((g) => lineworkGroupVisible(g, isGroupVisible))
  const shown = (group: number, flags: number) =>
    (group < 0 || groupShown[group]) && (hatch || !(flags & LINEWORK_HATCH)) ? 1 : 0
  const hiddenSegments = hiddenSegmentFlags(linework, options.hidden)
  const visible = new Uint8Array(n)
  for (let i = 0; i < n; i++)
    visible[i] = hiddenSegments?.[i]
      ? 0
      : shown(linework.segmentGroups[i], linework.segmentFlags[i])
  const visibleLines = new Uint8Array(linework.lineCount)
  for (let l = 0; l < linework.lineCount; l++) {
    visibleLines[l] = shown(linework.lineGroups[l], linework.lineFlags[l])
  }
  /** 1 per joined line with a hidden piece: its other pieces answer alone. */
  const brokenLines = hiddenSegments ? new Uint8Array(linework.lineCount) : null
  if (hiddenSegments && brokenLines)
    for (let i = 0; i < n; i++) {
      const line = linework.segmentLines[i]
      if (hiddenSegments[i] && line >= 0) {
        visibleLines[line] = 0
        brokenLines[line] = 1
      }
    }
  const visibleArcs: number[] = []
  linework.arcs.forEach((arc: LineworkArc, i) => {
    if ((arc.group < 0 || groupShown[arc.group]) && !hiddenSegments?.[arc.firstSegment])
      visibleArcs.push(i)
  })
  const grid = buildLineworkGrid(linework, visible, cellMm, visibleLines)
  const stamps = new Uint32Array(n + linework.lineCount)
  let generation = 0

  /** Item ids (segments, then `n + line`) in the grid cells meeting the box, each once. */
  const candidates = (box: { minX: number; minY: number; maxX: number; maxY: number }) => {
    const out: number[] = []
    if (grid.items.length === 0) return out
    const fx = (v: number) => Math.floor((v - grid.minX) / grid.cell)
    const fy = (v: number) => Math.floor((v - grid.minY) / grid.cell)
    const cx0 = Math.max(0, fx(box.minX))
    const cx1 = Math.min(grid.nx - 1, fx(box.maxX))
    const cy0 = Math.max(0, fy(box.minY))
    const cy1 = Math.min(grid.ny - 1, fy(box.maxY))
    if (cx0 > cx1 || cy0 > cy1) return out
    generation = (generation + 1) >>> 0
    if (generation === 0) {
      stamps.fill(0)
      generation = 1
    }
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = cy * grid.nx + cx
        for (let j = grid.starts[k]; j < grid.starts[k + 1]; j++) {
          const s = grid.items[j]
          if (stamps[s] === generation) continue
          stamps[s] = generation
          out.push(s)
        }
      }
    }
    return out
  }
  const around = (point: { x: number; y: number }, r: number) => ({
    minX: point.x - r,
    minY: point.y - r,
    maxX: point.x + r,
    maxY: point.y + r,
  })

  return {
    pageIndex: linework.pageIndex,
    linework,
    visible,
    visibleLines,
    visibleArcs,
    hatch,
    nearestSegments(point, radiusMm, query = {}) {
      const r = Math.max(0, radiusMm)
      const hits: LineworkHit[] = []
      for (const s of candidates(around(point, r))) {
        if (s >= n) continue
        const line = linework.segmentLines[s]
        if (query.alone && line >= 0 && !brokenLines?.[line]) continue
        const near = closest(linework.coords, 4 * s, point)
        if (near.distanceMm <= r) {
          hits.push({ segment: s, ...near, arc: linework.segmentArcs[s], line })
        }
      }
      return hits.sort((a, b) => a.distanceMm - b.distanceMm || a.segment - b.segment)
    },
    nearestLines(point, radiusMm) {
      const r = Math.max(0, radiusMm)
      const hits: LineworkLineHit[] = []
      for (const id of candidates(around(point, r))) {
        if (id < n) continue
        const near = closest(linework.lines, 4 * (id - n), point)
        if (near.distanceMm <= r) hits.push({ line: id - n, ...near })
      }
      return hits.sort((a, b) => a.distanceMm - b.distanceMm || a.line - b.line)
    },
    segmentsInBox(box) {
      return candidates(box)
        .filter((id) => id < n)
        .sort((a, b) => a - b)
    },
    linesInBox(box) {
      return candidates(box)
        .filter((id) => id >= n)
        .map((id) => id - n)
        .sort((a, b) => a - b)
    },
  }
}

function abortError(): Error {
  return new DOMException('The page left the linework cache.', 'AbortError')
}

interface PageEntry {
  controller: AbortController
  promise: Promise<PageLinework>
  linework?: PageLinework
  failed?: boolean
  indexes: Map<string, LineworkIndex>
  /** The snap classes worked out (null: classifying failed for that basis). */
  classes?: { basis: string; value: Uint8Array | null }
  /** The classifying running; `done` settles with it, on a new one or a drop as well. */
  classing?: { basis: string; controller: AbortController; done: Promise<Uint8Array | null> }
}

export function createLineworkCache(options: LineworkCacheOptions): LineworkCache {
  const maxPages = Math.max(1, options.maxPages ?? 8)
  const cellMm = options.gridCellMm ?? PDF_CONTENT_SNAP.gridCellMm
  const pages = new Map<number, PageEntry>()
  const listeners = new Set<() => void>()
  let defaults: LineworkVisibility | undefined
  let defaultsPromise: Promise<LineworkVisibility> | undefined

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  const loadDefaults = () => {
    defaultsPromise ??= (options.layerDefaults?.() ?? Promise.resolve({}))
      .catch(() => ({}))
      .then((d) => {
        defaults = d
        return d
      })
    return defaultsPromise
  }

  // Aborting is enough to free pdf.js's page: the reader frees a page it read once the read ends
  // (`createPdfReader`), an aborted one included.
  const drop = (pageIndex: number) => {
    const entry = pages.get(pageIndex)
    if (!entry) return
    pages.delete(pageIndex)
    entry.controller.abort()
    entry.classing?.controller.abort()
  }

  const startClassifying = (
    pageIndex: number,
    entry: PageEntry,
    linework: PageLinework,
    request: SnapClassesRequest,
  ) => {
    entry.classing?.controller.abort()
    const controller = new AbortController()
    let finish!: (value: Uint8Array | null) => void
    const done = new Promise<Uint8Array | null>((resolve) => {
      finish = resolve
    })
    const classing = { basis: request.basis, controller, done }
    entry.classing = classing
    const settle = (value: Uint8Array | null) => {
      if (entry.classing !== classing) return
      entry.classing = undefined
      entry.classes = { basis: request.basis, value }
      if (pages.get(pageIndex) === entry) notify()
    }
    options.classify!(pageIndex, linework, request, controller.signal)
      .then(
        (value) => {
          if (controller.signal.aborted) return
          const classes = value.length === linework.segmentCount ? value : null
          settle(classes)
          finish(classes)
        },
        () => {
          // A failed classifying leaves snapping as before (no retry for the same rules).
          if (!controller.signal.aborted) settle(null)
        },
      )
      .finally(() => finish(null))
    return done
  }

  const entryFor = (pageIndex: number): PageEntry => {
    let entry = pages.get(pageIndex)
    if (entry) {
      // Most recently used last.
      pages.delete(pageIndex)
      pages.set(pageIndex, entry)
      return entry
    }
    const controller = new AbortController()
    const created: PageEntry = {
      controller,
      indexes: new Map(),
      promise: Promise.all([options.read(pageIndex, controller.signal), loadDefaults()]).then(
        ([linework]) => {
          if (controller.signal.aborted) throw abortError()
          created.linework = linework
          if (pages.get(pageIndex) === created) notify()
          return linework
        },
        (error: unknown) => {
          created.failed = true
          if (pages.get(pageIndex) === created && !controller.signal.aborted) notify()
          throw controller.signal.aborted ? abortError() : error
        },
      ),
    }
    // A rejection is reported through `state`; `load` callers see it themselves.
    created.promise.catch(() => {})
    entry = created
    pages.set(pageIndex, entry)
    while (pages.size > maxPages) drop(pages.keys().next().value as number)
    return entry
  }

  const indexFor = (
    entry: PageEntry,
    linework: PageLinework,
    visibility?: LineworkVisibility,
    indexOptions: LineworkIndexOptions = {},
  ) => {
    const hatch = indexOptions.hatch ?? true
    const hidden = indexOptions.hidden ?? null
    const shownKey = `${layerVisibilityKey(visibility)}${hatch ? '' : '|no-hatch'}`
    const key = hidden ? `${shownKey}|hidden:${hidden.key}` : shownKey
    let index = entry.indexes.get(key)
    if (!index) {
      // One index per visibility for the latest mask: a sheet hidden in steps keeps no old grids.
      if (hidden)
        for (const old of entry.indexes.keys())
          if (old.startsWith(`${shownKey}|hidden:`)) entry.indexes.delete(old)
      const base = defaults ?? {}
      index = createLineworkIndex(linework, (id) => visibility?.[id] ?? base[id], cellMm, {
        hatch,
        ...(hidden ? { hidden } : {}),
      })
      entry.indexes.set(key, index)
    }
    return index
  }

  return {
    state(pageIndex, visibility, indexOptions) {
      const entry = entryFor(pageIndex)
      if (entry.failed) return { status: 'error' }
      const linework = entry.linework
      if (!linework) return { status: 'loading' }
      if (linework.tooDense) return { status: 'too-dense', message: PDF_LINEWORK_TOO_DENSE_MESSAGE }
      return { status: 'ready', index: indexFor(entry, linework, visibility, indexOptions) }
    },
    async load(pageIndex, visibility, indexOptions) {
      const entry = entryFor(pageIndex)
      const linework = await entry.promise
      if (linework.tooDense) return null
      return indexFor(entry, linework, visibility, indexOptions)
    },
    peek(pageIndex, visibility, indexOptions) {
      const entry = pages.get(pageIndex)
      const linework = entry && !entry.failed ? entry.linework : undefined
      if (!entry || !linework || linework.tooDense) return null
      return indexFor(entry, linework, visibility, indexOptions)
    },
    linework: (pageIndex) => entryFor(pageIndex).promise,
    peekLinework(pageIndex) {
      const entry = pages.get(pageIndex)
      return (entry && !entry.failed && entry.linework) || null
    },
    snapClasses(pageIndex, request = { basis: '' }) {
      if (!options.classify) return null
      const entry = pages.get(pageIndex)
      const linework = entry && !entry.failed ? entry.linework : undefined
      if (!entry || !linework || linework.tooDense) return null
      const known = entry.classes
      if (known?.basis === request.basis) return known.value
      if (entry.classing?.basis !== request.basis)
        startClassifying(pageIndex, entry, linework, request)
      return known?.value ?? null
    },
    async loadSnapClasses(pageIndex, request = { basis: '' }) {
      const entry = entryFor(pageIndex)
      const linework = await entry.promise
      if (!options.classify || linework.tooDense || pages.get(pageIndex) !== entry) return null
      if (entry.classes?.basis === request.basis) return entry.classes.value
      return entry.classing?.basis === request.basis
        ? entry.classing.done
        : startClassifying(pageIndex, entry, linework, request)
    },
    release: drop,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    clear() {
      for (const pageIndex of [...pages.keys()]) drop(pageIndex)
    },
  }
}

/**
 * The cache over an open document's reader: pages read by `linework` (with their paths when
 * `classify` is given), defaults from `layers`. With `ordinals`, with what hiding drawing items
 * needs too (`ordinals: true`: the tab's cache, so one reading serves snapping, the mask's page and
 * the matcher; that reading costs about 1 % more, see the plan).
 */
export function createReaderLineworkCache(
  reader: Pick<PdfReader, 'linework' | 'layers'>,
  {
    ordinals,
    ...options
  }: Omit<LineworkCacheOptions, 'read' | 'layerDefaults'> & {
    ordinals?: boolean
  } = {},
): LineworkCache {
  const paths = !!options.classify
  return createLineworkCache({
    ...options,
    read: (pageIndex, signal) =>
      ordinals
        ? reader.linework(pageIndex, signal, { ordinals: true })
        : paths
          ? reader.linework(pageIndex, signal, { paths: true })
          : reader.linework(pageIndex, signal),
    layerDefaults: async () =>
      Object.fromEntries((await reader.layers()).map((l) => [l.id, l.visibleByDefault])),
  })
}
