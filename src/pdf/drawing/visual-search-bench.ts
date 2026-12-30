/**
 * Visual Search measurement: the ground-truth format, the matcher interface the sample script
 * calls, scoring (precision, recall by band), the exact-shape baseline matcher and the coverage
 * score used to set P5's thresholds. Pure, page mm (origin lower left, the unrotated page, as
 * `readLinework` gives it).
 *
 * The script `scripts/visual-search-samples.mjs` reads the owner's sample sets (out of the
 * repository) and the truth file, runs a matcher over every sheet the truth lists and prints the
 * numbers. `SSR-1`'s `matchTemplate` plugs in as a `VisualSearchSampleMatcher`.
 *
 * Truth file (`version: 1`, JSON, pages from 1 in the PDF's page order):
 *
 * ```jsonc
 * {
 *   "version": 1,
 *   "checked": "agent",                     // 'agent' (provisional) | 'owner'
 *   "notes": "free text",
 *   "sets": [ { "name": "tower1-arch", "pdf": "/abs/path/BINDING 1A.pdf" } ],
 *   "symbols": [
 *     {
 *       "id": "door-tag", "name": "Door tag", "set": "tower1-arch",
 *       "template": { "page": 165, "boxMm": { "minX": 0, "minY": 0, "maxX": 6, "maxY": 6 } },
 *       "sheets": [165, { "set": "tower1-arch-2", "page": 12 }],   // complete pages (scored)
 *       "instances": [
 *         // x, y: where the template's length-weighted centroid lands; rotation and mirror from
 *         // the template; `where` the view kind it is in (a hit there is a true match, but only
 *         // plan and rcp count by default, P8); `tags` the hard cases (crossed, rotated, mirrored,
 *         // variant, legend, partial).
 *         { "page": 165, "x": 120.5, "y": 300.2, "rotationDeg": 90, "mirrored": false,
 *           "where": "plan", "tags": ["crossed"] },
 *         { "set": "tower1-arch-2", "page": 12, "x": 1, "y": 2 }        // on another set's sheet
 *       ],
 *       "lookalikes": [ { "page": 165, "x": 1, "y": 2, "note": "GFCI variant" } ]   // must not match
 *     }
 *   ]
 * }
 * ```
 *
 * A PDF is read from `pdf` (absolute, or relative to the truth file) or from
 * `AUXX_GOLDEN_PDF_<NAME>` (the set's name in capitals, `-` as `_`), as the golden-set labels.
 */
import type { PdfBox } from '../../integrations/pdf'
import { LINEWORK_FILLED, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfPageText } from '../../integrations/pdf/text'
import { shapeHash } from './edge-classes'
import { countBetween, distToSegment, makeTemplate, matchTemplate, sameWidth } from './visual-match'
import type { VisualTemplate } from '../visual-search/model'
import { type SegmentIndex, segmentIndex } from './segment-index'

export const VISUAL_SEARCH_TRUTH_VERSION = 1

/** The bands of P5, best first, and the near-miss group of P9. */
export type VisualSearchSampleBand = 'exact' | 'strong' | 'review' | 'similar'
export const VISUAL_SEARCH_SAMPLE_BANDS: readonly VisualSearchSampleBand[] = [
  'exact',
  'strong',
  'review',
  'similar',
]

/** The view kind an instance is in (`IndexedView.kind`, plus the title block). */
export type VisualSearchSampleWhere =
  | 'plan'
  | 'rcp'
  | 'elevation'
  | 'section'
  | 'detail'
  | 'schedule'
  | 'legend'
  | 'title'
  | 'other'

export interface VisualSearchTruthInstance {
  /** The set when not the symbol's own (the same sheet from another exporter). */
  set?: string
  page: number
  x: number
  y: number
  rotationDeg?: number
  mirrored?: boolean
  where?: VisualSearchSampleWhere
  tags?: readonly string[]
  note?: string
}

export interface VisualSearchTruthSymbol {
  id: string
  name: string
  set: string
  template: { page: number; boxMm: PdfBox }
  /**
   * Pages whose instances are all listed; only these are searched and scored. A number is a page
   * of the symbol's set, `{ set, page }` one of another set.
   */
  sheets: readonly (number | VisualSearchTruthSheet)[]
  instances: readonly VisualSearchTruthInstance[]
  /** Symbols that look alike and must not be found (a variant with an extra mark). */
  lookalikes?: readonly VisualSearchTruthInstance[]
  /** What the owner should check first. */
  spotCheck?: string
  notes?: string
}

export interface VisualSearchTruthSheet {
  set: string
  page: number
}

export interface VisualSearchTruthSet {
  name: string
  pdf: string
  notes?: string
}

export interface VisualSearchTruth {
  version: typeof VISUAL_SEARCH_TRUTH_VERSION
  checked: 'agent' | 'owner'
  notes?: string
  sets: readonly VisualSearchTruthSet[]
  symbols: readonly VisualSearchTruthSymbol[]
}

/** Checks a parsed truth file; throws with the first problem. */
export function parseVisualSearchTruth(value: unknown): VisualSearchTruth {
  const fail = (why: string): never => {
    throw new Error(`Visual Search truth: ${why}`)
  }
  if (!value || typeof value !== 'object') fail('not an object')
  const truth = value as VisualSearchTruth
  if (truth.version !== VISUAL_SEARCH_TRUTH_VERSION) fail(`version ${String(truth.version)}`)
  if (!Array.isArray(truth.sets) || !Array.isArray(truth.symbols)) fail('sets and symbols needed')
  const sets = new Set(truth.sets.map((set) => set.name))
  const ids = new Set<string>()
  const isBox = (b: PdfBox | undefined) =>
    !!b && [b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite) && b.maxX > b.minX
  for (const symbol of truth.symbols) {
    if (!symbol.id || ids.has(symbol.id)) fail(`symbol id ${symbol.id} missing or repeated`)
    ids.add(symbol.id)
    if (!sets.has(symbol.set)) fail(`${symbol.id}: no set ${symbol.set}`)
    if (!isBox(symbol.template?.boxMm)) fail(`${symbol.id}: template box`)
    if (!Array.isArray(symbol.sheets) || !Array.isArray(symbol.instances))
      fail(`${symbol.id}: sheets and instances needed`)
    for (const sheet of symbol.sheets)
      if (typeof sheet !== 'number' && !sets.has(sheet.set))
        fail(`${symbol.id}: a sheet of no set ${sheet.set}`)
    for (const at of [...symbol.instances, ...(symbol.lookalikes ?? [])]) {
      if (!Number.isInteger(at.page) || !Number.isFinite(at.x) || !Number.isFinite(at.y))
        fail(`${symbol.id}: an instance without page and position`)
      if (at.set !== undefined && !sets.has(at.set))
        fail(`${symbol.id}: an instance of no set ${at.set}`)
    }
  }
  return truth
}

/** A symbol's scored sheets with their sets. */
export function truthSheets(symbol: VisualSearchTruthSymbol): VisualSearchTruthSheet[] {
  return symbol.sheets.map((sheet) =>
    typeof sheet === 'number' ? { set: symbol.set, page: sheet } : sheet,
  )
}

/** The instances (or lookalikes) of a symbol on one sheet. */
export function truthOn(
  symbol: VisualSearchTruthSymbol,
  sheet: VisualSearchTruthSheet,
  list: 'instances' | 'lookalikes' = 'instances',
): VisualSearchTruthInstance[] {
  return (symbol[list] ?? []).filter(
    (at) => (at.set ?? symbol.set) === sheet.set && at.page === sheet.page,
  )
}

/** The name of the environment variable naming a set's PDF (`AUXX_GOLDEN_PDF_<NAME>`). */
export const samplePdfEnvName = (name: string) =>
  `AUXX_GOLDEN_PDF_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`

// ── The matcher interface ────────────────────────────────────────────────────────────────────

/** One sheet as the matcher sees it. */
export interface VisualSearchSamplePage {
  /** From 0. */
  pageIndex: number
  linework: PageLinework
  text: PdfPageText
}

/** One hit: where the template's centroid lands, its pose, score and band. */
export interface VisualSearchSampleHit {
  x: number
  y: number
  rotationDeg?: number
  mirrored?: boolean
  score?: number
  /** Absent: `exact`. */
  band?: VisualSearchSampleBand
}

export type VisualSearchSampleSettings = Readonly<Record<string, unknown>>

/**
 * A matcher under test: `template` normalizes the boxed symbol once (null when the box holds
 * nothing it can use), `match` finds it on one sheet. Both synchronous and pure, as
 * `matchTemplate` will be; the script times them.
 */
export interface VisualSearchSampleMatcher<T = unknown> {
  name: string
  template(
    page: VisualSearchSamplePage,
    boxMm: PdfBox,
    settings: VisualSearchSampleSettings,
  ): T | null
  match(
    page: VisualSearchSamplePage,
    template: T,
    settings: VisualSearchSampleSettings,
  ): VisualSearchSampleHit[]
}

// ── Scoring ──────────────────────────────────────────────────────────────────────────────────

export interface VisualSearchSampleScore {
  /** Hits paired with a truth instance (each instance once). */
  truePositives: number
  falsePositives: number
  falseNegatives: number
  /** Hits on instances in views that do not count by default (legends, schedules, details…). */
  notCounted: number
  /** Hits on listed lookalikes. */
  lookalikeHits: number
  missed: VisualSearchTruthInstance[]
  extra: VisualSearchSampleHit[]
}

export const precisionOf = (
  s: Pick<VisualSearchSampleScore, 'truePositives' | 'falsePositives'>,
) =>
  s.truePositives + s.falsePositives === 0
    ? 1
    : s.truePositives / (s.truePositives + s.falsePositives)
export const recallOf = (s: Pick<VisualSearchSampleScore, 'truePositives' | 'falseNegatives'>) =>
  s.truePositives + s.falseNegatives === 0
    ? 1
    : s.truePositives / (s.truePositives + s.falseNegatives)

/** The view kinds counted by default. */
export const COUNTED_WHERE: ReadonlySet<VisualSearchSampleWhere> = new Set(['plan', 'rcp'])

/**
 * Pairs hits with truth instances of one sheet, nearest first, within `toleranceMm`. Geometric
 * scoring: a hit on a legend instance is a true positive (the shape is right; leaving legends out
 * is scope) and is also counted in `notCounted`.
 */
export function scoreSheet(
  instances: readonly VisualSearchTruthInstance[],
  hits: readonly VisualSearchSampleHit[],
  toleranceMm: number,
  lookalikes: readonly VisualSearchTruthInstance[] = [],
): VisualSearchSampleScore {
  const pairs: { d: number; h: number; i: number }[] = []
  for (let h = 0; h < hits.length; h++)
    for (let i = 0; i < instances.length; i++) {
      const d = Math.hypot(hits[h].x - instances[i].x, hits[h].y - instances[i].y)
      if (d <= toleranceMm) pairs.push({ d, h, i })
    }
  pairs.sort((a, b) => a.d - b.d)
  const hitUsed = new Uint8Array(hits.length)
  const instanceUsed = new Uint8Array(instances.length)
  let truePositives = 0
  let notCounted = 0
  for (const { h, i } of pairs) {
    if (hitUsed[h] || instanceUsed[i]) continue
    hitUsed[h] = 1
    instanceUsed[i] = 1
    truePositives++
    if (!COUNTED_WHERE.has(instances[i].where ?? 'plan')) notCounted++
  }
  const extra = hits.filter((_, h) => !hitUsed[h])
  const lookalikeHits = extra.filter((hit) =>
    lookalikes.some((l) => Math.hypot(hit.x - l.x, hit.y - l.y) <= toleranceMm),
  ).length
  return {
    truePositives,
    falsePositives: extra.length,
    falseNegatives: instances.length - truePositives,
    notCounted,
    lookalikeHits,
    missed: instances.filter((_, i) => !instanceUsed[i]),
    extra,
  }
}

/** The hits in `band` or a better one (Exact, then Exact and Strong, …). */
export function hitsThrough(
  hits: readonly VisualSearchSampleHit[],
  band: VisualSearchSampleBand,
): VisualSearchSampleHit[] {
  const last = VISUAL_SEARCH_SAMPLE_BANDS.indexOf(band)
  return hits.filter((hit) => VISUAL_SEARCH_SAMPLE_BANDS.indexOf(hit.band ?? 'exact') <= last)
}

// ── Clusters and the exact-shape baseline ────────────────────────────────────────────────────

/** Segments joined where an end lies within `joinMm` of another segment. */
export interface SampleCluster {
  segments: number[]
  box: PdfBox
  /** Length-weighted centroid. */
  x: number
  y: number
  lengthMm: number
}

const span = (b: PdfBox) => Math.max(b.maxX - b.minX, b.maxY - b.minY)

/**
 * The clusters of a page's segments that are not hatch (curve pieces included): union of segments
 * whose end lies within `joinMm` of another segment. With `segments` only those are clustered
 * (a template's box). `index` is reused when given.
 */
export function sampleClusters(
  linework: PageLinework,
  joinMm: number,
  options: { segments?: readonly number[]; index?: SegmentIndex } = {},
): SampleCluster[] {
  const c = linework.coords
  const n = linework.segmentCount
  const chosen = options.segments ?? null
  const inSet = chosen ? new Uint8Array(n) : null
  if (chosen && inSet) for (const s of chosen) inSet[s] = 1
  const index = options.index ?? segmentIndex(linework, { curves: true })
  const parent = new Int32Array(n).map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const usable = (s: number) =>
    !(linework.segmentFlags[s] & LINEWORK_HATCH) && (!inSet || inSet[s] === 1)
  const list = chosen ?? Array.from({ length: n }, (_, i) => i)
  for (const s of list) {
    if (!usable(s)) continue
    for (const e of [0, 2]) {
      const px = c[4 * s + e]
      const py = c[4 * s + e + 1]
      for (const t of index.query({
        minX: px - joinMm,
        minY: py - joinMm,
        maxX: px + joinMm,
        maxY: py + joinMm,
      })) {
        if (t === s || !usable(t)) continue
        if (distToSegment(px, py, c, t) > joinMm) continue
        parent[root(t)] = root(s)
      }
    }
  }
  const byRoot = new Map<number, SampleCluster>()
  for (const s of list) {
    if (!usable(s)) continue
    const r = root(s)
    let cluster = byRoot.get(r)
    if (!cluster) {
      cluster = {
        segments: [],
        box: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
        x: 0,
        y: 0,
        lengthMm: 0,
      }
      byRoot.set(r, cluster)
    }
    cluster.segments.push(s)
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const l = Math.hypot(bx - ax, by - ay) + 1e-3
    cluster.x += ((ax + bx) / 2) * l
    cluster.y += ((ay + by) / 2) * l
    cluster.lengthMm += l
    const b = cluster.box
    b.minX = Math.min(b.minX, ax, bx)
    b.minY = Math.min(b.minY, ay, by)
    b.maxX = Math.max(b.maxX, ax, bx)
    b.maxY = Math.max(b.maxY, ay, by)
  }
  const out = [...byRoot.values()]
  for (const cluster of out) {
    cluster.x /= cluster.lengthMm
    cluster.y /= cluster.lengthMm
  }
  return out
}

/** The segments lying wholly inside `box`. */
export function segmentsInBox(linework: PageLinework, box: PdfBox, index?: SegmentIndex): number[] {
  const c = linework.coords
  const candidates = index
    ? index.query(box)
    : Array.from({ length: linework.segmentCount }, (_, i) => i)
  return candidates.filter(
    (s) =>
      Math.min(c[4 * s], c[4 * s + 2]) >= box.minX &&
      Math.max(c[4 * s], c[4 * s + 2]) <= box.maxX &&
      Math.min(c[4 * s + 1], c[4 * s + 3]) >= box.minY &&
      Math.max(c[4 * s + 1], c[4 * s + 3]) <= box.maxY,
  )
}

/** `shapeHash` of the segments mirrored across the y axis (a mirrored copy hashes the same). */
export function mirroredShapeHash(linework: PageLinework, segments: readonly number[]): string {
  const c = linework.coords
  const coords = new Float64Array(4 * segments.length)
  segments.forEach((s, k) => {
    coords[4 * k] = -c[4 * s]
    coords[4 * k + 1] = c[4 * s + 1]
    coords[4 * k + 2] = -c[4 * s + 2]
    coords[4 * k + 3] = c[4 * s + 3]
  })
  return shapeHash(
    { coords } as PageLinework,
    segments.map((_, k) => k),
  )
}

interface ExactTemplate {
  hashes: ReadonlySet<string>
  mirrorHash: string
  segmentCount: number
}

/**
 * The baseline: a template is the largest cluster of the segments inside the box; a hit is any
 * page cluster with its `shapeHash` (or the mirror's). What exists today (S7, Ignore similar):
 * exact after quantizing, so a symbol touching a wall or crossed by a leader is missed.
 * Settings: `joinMm` (0.05), `maxSpanMm` (`symbolMaxPaperMm`, 20), `mirror` (true).
 */
export const exactShapeMatcher: VisualSearchSampleMatcher<ExactTemplate> & {
  clusterCache: WeakMap<
    PageLinework,
    { joinMm: number; clusters: SampleCluster[]; hashes: (string | null)[] }
  >
} = {
  name: 'exact-shape',
  clusterCache: new WeakMap(),
  template(page, boxMm, settings) {
    const joinMm = Number(settings.joinMm ?? 0.05)
    const inside = segmentsInBox(page.linework, boxMm)
    if (inside.length === 0) return null
    const clusters = sampleClusters(page.linework, joinMm, { segments: inside })
    const main = clusters.reduce((a, b) => (b.lengthMm > a.lengthMm ? b : a))
    const hash = shapeHash(page.linework, main.segments)
    const mirrorHash = mirroredShapeHash(page.linework, main.segments)
    const hashes = new Set([hash])
    if (settings.mirror !== false) hashes.add(mirrorHash)
    return { hashes, mirrorHash, segmentCount: main.segments.length }
  },
  match(page, template, settings) {
    const joinMm = Number(settings.joinMm ?? 0.05)
    const maxSpanMm = Number(settings.maxSpanMm ?? 20)
    let cached = this.clusterCache.get(page.linework)
    if (!cached || cached.joinMm !== joinMm) {
      const clusters = sampleClusters(page.linework, joinMm)
      const hashes = clusters.map((cluster) =>
        span(cluster.box) <= maxSpanMm ? shapeHash(page.linework, cluster.segments) : null,
      )
      cached = { joinMm, clusters, hashes }
      this.clusterCache.set(page.linework, cached)
    }
    const hits: VisualSearchSampleHit[] = []
    cached.clusters.forEach((cluster, k) => {
      const hash = cached.hashes[k]
      if (!hash || !template.hashes.has(hash)) return
      hits.push({
        x: cluster.x,
        y: cluster.y,
        mirrored: hash === template.mirrorHash && template.hashes.size > 1,
        score: 1,
        band: 'exact',
      })
    })
    return hits
  },
}

// ── Coverage (P4) ────────────────────────────────────────────────────────────────────────────

/** A template's segments relative to its length-weighted centroid, paper mm. */
export interface CoverageTemplate {
  /** `[ax, ay, bx, by]` per segment, centred. */
  coords: Float64Array
  /** Stroke width per segment (paper mm), NaN when the paths are not known. */
  widths: Float32Array
  lengthMm: number
  /** Radius of the bounding circle about the centroid. */
  radiusMm: number
}

export function coverageTemplate(
  linework: PageLinework,
  segments: readonly number[],
): CoverageTemplate {
  const c = linework.coords
  let sx = 0
  let sy = 0
  let sw = 0
  for (const s of segments) {
    const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) + 1e-3
    sx += ((c[4 * s] + c[4 * s + 2]) / 2) * l
    sy += ((c[4 * s + 1] + c[4 * s + 3]) / 2) * l
    sw += l
  }
  const mx = sx / sw
  const my = sy / sw
  const coords = new Float64Array(4 * segments.length)
  const pageWidths = strokeWidths(linework)
  const widths = new Float32Array(segments.map((s) => pageWidths[s]))
  let radiusMm = 0
  segments.forEach((s, k) => {
    for (let j = 0; j < 4; j++) coords[4 * k + j] = c[4 * s + j] - (j % 2 === 0 ? mx : my)
    radiusMm = Math.max(
      radiusMm,
      Math.hypot(coords[4 * k], coords[4 * k + 1]),
      Math.hypot(coords[4 * k + 2], coords[4 * k + 3]),
    )
  })
  return { coords, widths, lengthMm: sw, radiusMm }
}

export interface CoveragePose {
  x: number
  y: number
  rotationDeg: number
  mirrored: boolean
  /** 1 for paper-size symbols (P2). */
  scale?: number
}

export interface CoverageResult {
  /** Share of the template's length found on the page under the pose (0 to 1). */
  coverage: number
  /**
   * Length of the page's ink lying wholly inside the posed template's box (grown by the
   * tolerance) that no part of the template explains, over the template's length. Lines that only
   * pass through (a wall, a leader, a gridline, also as dashes joined into one line) are not extra
   * ink.
   */
  extraInk: number
  /**
   * All unexplained ink inside the posed box, lines passing through included (their part inside),
   * over the template's length: a symbol in a busy drawing (a range's grate) has much, one
   * crossed by a wall or two little.
   */
  clutter: number
  /** A filled path has an edge's middle inside the posed box (fill as a property, P1). */
  filled: boolean
}

/** The template's box in its own frame. */
function templateBox(template: CoverageTemplate): PdfBox {
  const t = template.coords
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (let i = 0; i < t.length; i += 2) {
    box.minX = Math.min(box.minX, t[i])
    box.maxX = Math.max(box.maxX, t[i])
    box.minY = Math.min(box.minY, t[i + 1])
    box.maxY = Math.max(box.maxY, t[i + 1])
  }
  return box
}

const widthCache = new WeakMap<PageLinework, Float32Array>()

/** Each segment's stroke width in paper mm (NaN without the painted paths, 0 for a fill). */
export function strokeWidths(linework: PageLinework): Float32Array {
  let widths = widthCache.get(linework)
  if (widths) return widths
  widths = new Float32Array(linework.segmentCount).fill(Number.NaN)
  const paths = linework.paths
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      const width = paths.styles[paths.style[p]]?.widthMm ?? Number.NaN
      for (let k = 0; k < paths.segmentCount[p]; k++) widths[paths.firstSegment[p] + k] = width
    }
  widthCache.set(linework, widths)
  return widths
}

const inkMasks = new WeakMap<PageLinework, Uint8Array>()

/**
 * Per segment, 1 when it is ink a template can be matched on: not hatch, and stroked when the
 * painted paths are known. Fill-only paths are left out: their outline is the path before any
 * clip (`readLinework` keeps a clip's box only), so a round column filled through a circular
 * clip reads as a filled square (Mission Bay 12E); the fill is kept as a property instead.
 */
export function inkMask(linework: PageLinework): Uint8Array {
  let mask = inkMasks.get(linework)
  if (mask) return mask
  mask = new Uint8Array(linework.segmentCount)
  for (let s = 0; s < linework.segmentCount; s++)
    mask[s] = linework.segmentFlags[s] & LINEWORK_HATCH ? 0 : 1
  const paths = linework.paths
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      if (paths.styles[paths.style[p]]?.stroke) continue
      for (let k = 0; k < paths.segmentCount[p]; k++) mask[paths.firstSegment[p] + k] = 0
    }
  inkMasks.set(linework, mask)
  return mask
}

/**
 * P4's verification for one pose: points every `sampleMm` along the template's segments, moved by
 * the pose, are covered when a page segment that is not hatch lies within `toleranceMm`; extra ink
 * per `CoverageResult`. With `quick`, only about that many samples are tried first and a pose
 * covering less than `quickMin` of them returns at once (coverage of the quick samples, no extra ink).
 * Only ink (`inkMask`) is read.
 */
export function coverageAt(
  template: CoverageTemplate,
  page: PageLinework,
  index: SegmentIndex,
  pose: CoveragePose,
  options: {
    sampleMm?: number
    toleranceMm?: number
    quick?: number
    quickMin?: number
    /** Only page ink of the template segment's stroke width covers it (`sameWidth`). */
    matchWidth?: boolean
    /** Count segments crossing the whole box in `clutter` (true) or leave them out. */
    clutterCrossing?: boolean
  } = {},
): CoverageResult {
  const sample = options.sampleMm ?? 0.2
  const tol = options.toleranceMm ?? 0.15
  const scale = pose.scale ?? 1
  const cos = Math.cos((pose.rotationDeg * Math.PI) / 180)
  const sin = Math.sin((pose.rotationDeg * Math.PI) / 180)
  const m = pose.mirrored ? -1 : 1
  const t = template.coords
  const n = t.length / 4
  const posed = new Float64Array(t.length)
  for (let k = 0; k < n; k++)
    for (const e of [0, 2]) {
      const x = m * t[4 * k + e] * scale
      const y = t[4 * k + e + 1] * scale
      posed[4 * k + e] = pose.x + x * cos - y * sin
      posed[4 * k + e + 1] = pose.y + x * sin + y * cos
    }
  const r = template.radiusMm * scale + tol
  const c = page.coords
  const ink = inkMask(page)
  const near = index
    .query({ minX: pose.x - r, minY: pose.y - r, maxX: pose.x + r, maxY: pose.y + r })
    .filter((s) => ink[s] === 1)
  const pageWidths = strokeWidths(page)
  const matchWidth = options.matchWidth ?? false
  const coveredAt = (px: number, py: number, k: number) => {
    const want = template.widths[k]
    for (const s of near)
      if (distToSegment(px, py, c, s) <= tol && (!matchWidth || sameWidth(want, pageWidths[s])))
        return true
    return false
  }
  if (options.quick) {
    let tried = 0
    let hit = 0
    const every = Math.max(1, Math.floor(n / options.quick))
    for (let k = 0; k < n; k += every) {
      tried++
      if (
        coveredAt(
          (posed[4 * k] + posed[4 * k + 2]) / 2,
          (posed[4 * k + 1] + posed[4 * k + 3]) / 2,
          k,
        )
      )
        hit++
    }
    if (tried > 0 && hit / tried < (options.quickMin ?? 0.5))
      return { coverage: hit / tried, extraInk: 0, clutter: 0, filled: false }
  }
  let covered = 0
  let total = 0
  for (let k = 0; k < n; k++) {
    const ax = posed[4 * k]
    const ay = posed[4 * k + 1]
    const dx = posed[4 * k + 2] - ax
    const dy = posed[4 * k + 3] - ay
    const l = Math.hypot(dx, dy)
    const steps = Math.max(1, Math.round(l / sample))
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps
      total += l / steps
      if (coveredAt(ax + f * dx, ay + f * dy, k)) covered += l / steps
    }
  }
  // Extra ink: page segments wholly inside the template's own box (grown by the tolerance).
  const box = templateBox(template)
  const local = (x: number, y: number) => {
    const dx = (x - pose.x) / scale
    const dy = (y - pose.y) / scale
    return { x: m * (dx * cos + dy * sin), y: -dx * sin + dy * cos }
  }
  const inside = (p: { x: number; y: number }) =>
    p.x >= box.minX - tol && p.x <= box.maxX + tol && p.y >= box.minY - tol && p.y <= box.maxY + tol
  let extra = 0
  let clutter = 0
  const countCrossing = options.clutterCrossing ?? true
  const lines = page.lines
  let filled = false
  const flags = page.segmentFlags
  for (const s of index.query({
    minX: pose.x - r,
    minY: pose.y - r,
    maxX: pose.x + r,
    maxY: pose.y + r,
  }))
    if (
      flags[s] & LINEWORK_FILLED &&
      inside(local((c[4 * s] + c[4 * s + 2]) / 2, (c[4 * s + 1] + c[4 * s + 3]) / 2))
    ) {
      filled = true
      break
    }
  for (const s of near) {
    const a = local(c[4 * s], c[4 * s + 1])
    const b = local(c[4 * s + 2], c[4 * s + 3])
    // A piece of a joined line running on out of the box (a gridline's dash) passes through.
    const line = page.segmentLines?.[s] ?? -1
    const passes =
      !inside(a) ||
      !inside(b) ||
      (line >= 0 &&
        (!inside(local(lines[4 * line], lines[4 * line + 1])) ||
          !inside(local(lines[4 * line + 2], lines[4 * line + 3]))))
    // A segment with both ends outside the box crosses it (a wall, a tendon, a gridline).
    if (!countCrossing && !inside(a) && !inside(b)) continue
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const dx = c[4 * s + 2] - ax
    const dy = c[4 * s + 3] - ay
    const l = Math.hypot(dx, dy)
    const steps = Math.max(1, Math.round(l / sample))
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps
      const px = ax + f * dx
      const py = ay + f * dy
      if (passes && !inside(local(px, py))) continue
      let explained = false
      for (let k = 0; k < n && !explained; k++) explained = distToSegment(px, py, posed, k) <= tol
      if (explained) continue
      clutter += l / steps
      if (!passes) extra += l / steps
    }
  }
  return {
    coverage: total > 0 ? covered / total : 0,
    extraInk: template.lengthMm > 0 ? extra / template.lengthMm : 0,
    clutter: template.lengthMm > 0 ? clutter / template.lengthMm : 0,
    filled,
  }
}

// ── A coverage prototype (P2 to P5), for the thresholds ──────────────────────────────────────

/** P5's thresholds as `SSR-0` proposes them; the script's settings override them. */
export const VISUAL_SEARCH_SAMPLE_DEFAULTS = Object.freeze({
  /** Exact: score at least this, and extra ink at most `exactExtraInk`. */
  exactScore: 0.98,
  exactExtraInk: 0.02,
  strongScore: 0.9,
  reviewScore: 0.75,
  /** Similar, not the same (P9): coverage at least this under the bands. */
  similarCoverage: 0.6,
  /** Score = coverage − `extraInkWeight` × extra ink. */
  extraInkWeight: 1,
  /**
   * Above this clutter (`CoverageResult.clutter`) Strong needs a coverage of `exactScore`: water
   * closets cut by a wall reach 0.22, a smoke alarm template over a range's grate 0.29.
   */
  strongClutter: 0.25,
  /** Segments crossing the whole box count as clutter (1) or not (0). */
  clutterCrossing: 0,
  sampleMm: 0.2,
  coverToleranceMm: 0.1,
  /** Only ink of the template's stroke width covers it (1) or any ink (0). */
  matchWidth: 1,
  /** An anchor's length (or an arc's radius) matches within this share… */
  anchorTolerance: 0.03,
  /** …or this many mm, whichever is larger. */
  anchorToleranceMm: 0.1,
})

interface AnchorTemplate {
  shape: CoverageTemplate
  /** The box holds a filled shape (P1 template: fill is a property). */
  filled: boolean
  /** The anchor in the template's frame: a straight segment, or a circle's centre and radius. */
  anchor:
    | { kind: 'segment'; ax: number; ay: number; bx: number; by: number; lengthMm: number }
    | { kind: 'arc'; cx: number; cy: number; radiusMm: number }
}

const settingOf = (
  settings: VisualSearchSampleSettings,
  key: keyof typeof VISUAL_SEARCH_SAMPLE_DEFAULTS,
) => Number(settings[key] ?? VISUAL_SEARCH_SAMPLE_DEFAULTS[key])

/** The band of a score (P5) with these settings, or null under every band and the Similar group. */
export function bandOf(
  coverage: number,
  extraInk: number,
  settings: VisualSearchSampleSettings = {},
  clutter = 0,
): VisualSearchSampleBand | null {
  const score = coverage - settingOf(settings, 'extraInkWeight') * extraInk
  const exact = settingOf(settings, 'exactScore')
  if (score >= exact && extraInk <= settingOf(settings, 'exactExtraInk')) return 'exact'
  // In a busy spot (a range's grate under a small alarm) only a near-whole cover is Strong.
  if (
    score >= settingOf(settings, 'strongScore') &&
    (clutter <= settingOf(settings, 'strongClutter') || coverage >= exact)
  )
    return 'strong'
  if (score >= settingOf(settings, 'reviewScore')) return 'review'
  if (coverage >= settingOf(settings, 'similarCoverage')) return 'similar'
  return null
}

const indexCache = new WeakMap<PageLinework, SegmentIndex>()
const pageIndexOf = (linework: PageLinework) => {
  let index = indexCache.get(linework)
  if (!index) {
    index = segmentIndex(linework, { curves: true, cellMm: 2 })
    indexCache.set(linework, index)
  }
  return index
}

const anchorTolerance = (settings: VisualSearchSampleSettings, size: number) =>
  Math.max(settingOf(settings, 'anchorToleranceMm'), settingOf(settings, 'anchorTolerance') * size)

const lengthCache = new WeakMap<PageLinework, Float64Array>()

/** The sorted lengths of a page's straight ink segments. */
function straightLengths(lw: PageLinework): Float64Array {
  let lengths = lengthCache.get(lw)
  if (lengths) return lengths
  const ink = inkMask(lw)
  const c = lw.coords
  const out: number[] = []
  for (let s = 0; s < lw.segmentCount; s++)
    if (ink[s] && lw.segmentArcs[s] < 0)
      out.push(Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]))
  lengths = Float64Array.from(out).sort()
  lengthCache.set(lw, lengths)
  return lengths
}

/**
 * A measurement prototype of P2 to P5 (not `SSR-1`'s matcher): the template is the ink
 * (`inkMask`) wholly inside the box, less pieces of joined lines that run on out of it, its fill a
 * property; the anchor its largest circle (an arc sweeping at least half
 * a turn) or else its longest straight segment; poses from every page primitive of the anchor's
 * size (both directions, mirrored and not; a circle at the template's own rotation and turned by
 * 90°, 180° and 270°); each pose scored by `coverageAt`, the best per place kept, banded by
 * `bandOf`. Settings: `VISUAL_SEARCH_SAMPLE_DEFAULTS`, plus `mirror` (true).
 */
export const anchorCoverageMatcher: VisualSearchSampleMatcher<AnchorTemplate> = {
  name: 'anchor-coverage',
  template(page, boxMm, settings) {
    const lw = page.linework
    const all = segmentsInBox(lw, boxMm)
    const ink = inkMask(lw)
    // A piece of a joined line (a dash of a gridline, a piece of a dashed beam) that runs on out of
    // the box is the line crossing the symbol, not the symbol.
    const lineInside = (s: number) => {
      const l = lw.segmentLines[s]
      if (l === undefined || l < 0) return true
      const x = [lw.lines[4 * l], lw.lines[4 * l + 2]]
      const y = [lw.lines[4 * l + 1], lw.lines[4 * l + 3]]
      return (
        Math.min(...x) >= boxMm.minX &&
        Math.max(...x) <= boxMm.maxX &&
        Math.min(...y) >= boxMm.minY &&
        Math.max(...y) <= boxMm.maxY
      )
    }
    const inside = all.filter((s) => ink[s] === 1 && lineInside(s))
    if (inside.length === 0) return null
    const filled = all.some((s) => lw.segmentFlags[s] & LINEWORK_FILLED)
    const shape = coverageTemplate(lw, inside)
    const c = lw.coords
    // The centroid the shape was moved by (to put the anchor in the template's frame).
    let sx = 0
    let sy = 0
    let sw = 0
    for (const s of inside) {
      const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) + 1e-3
      sx += ((c[4 * s] + c[4 * s + 2]) / 2) * l
      sy += ((c[4 * s + 1] + c[4 * s + 3]) / 2) * l
      sw += l
    }
    const mx = sx / sw
    const my = sy / sw
    const arcs = new Set(inside.map((s) => lw.segmentArcs[s]).filter((a) => a >= 0))
    let best: AnchorTemplate['anchor'] | null = null
    for (const a of arcs) {
      const arc = lw.arcs[a]
      if (Math.abs(arc.sweep) < Math.PI) continue
      if (!best || (best.kind === 'arc' && arc.radiusMm > best.radiusMm))
        best = { kind: 'arc', cx: arc.center.x - mx, cy: arc.center.y - my, radiusMm: arc.radiusMm }
    }
    if (!best) {
      // The rarest of the longest straight segments on the template's own sheet (a proxy for
      // the sheets searched): fewer poses to verify than the longest alone (a WC's 3 mm tank
      // line has thousands of twins on a plan).
      const lengths = straightLengths(lw)
      const candidates = inside
        .filter((s) => lw.segmentArcs[s] < 0)
        .map((s) => ({ s, l: Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) }))
        .sort((a, b) => b.l - a.l)
        .filter(({ l }, k) => k === 0 || l >= 0.5)
        .slice(0, 6)
      let fewest = Infinity
      for (const { s, l } of candidates) {
        const tol = anchorTolerance(settings, l)
        const count = countBetween(lengths, l - tol, l + tol)
        if (count >= fewest) continue
        fewest = count
        best = {
          kind: 'segment',
          ax: c[4 * s] - mx,
          ay: c[4 * s + 1] - my,
          bx: c[4 * s + 2] - mx,
          by: c[4 * s + 3] - my,
          lengthMm: l,
        }
      }
    }
    return best ? { shape, filled, anchor: best } : null
  },
  match(page, template, settings) {
    const lw = page.linework
    const c = lw.coords
    const index = pageIndexOf(lw)
    const tolerance = (size: number) => anchorTolerance(settings, size)
    const options = {
      sampleMm: settingOf(settings, 'sampleMm'),
      toleranceMm: settingOf(settings, 'coverToleranceMm'),
      quick: 12,
      quickMin: settingOf(settings, 'similarCoverage') * 0.8,
      matchWidth: settingOf(settings, 'matchWidth') > 0,
      clutterCrossing: settingOf(settings, 'clutterCrossing') > 0,
    }
    const mirrors = settings.mirror === false ? [false] : [false, true]
    const poses: CoveragePose[] = []
    const anchor = template.anchor
    if (anchor.kind === 'arc') {
      for (const arc of lw.arcs) {
        if (Math.abs(arc.sweep) < Math.PI / 2) continue
        if (Math.abs(arc.radiusMm - anchor.radiusMm) > tolerance(anchor.radiusMm)) continue
        for (const mirrored of mirrors)
          for (const rotationDeg of [0, 90, 180, 270]) {
            const a = (rotationDeg * Math.PI) / 180
            const ox = (mirrored ? -anchor.cx : anchor.cx) * Math.cos(a) - anchor.cy * Math.sin(a)
            const oy = (mirrored ? -anchor.cx : anchor.cx) * Math.sin(a) + anchor.cy * Math.cos(a)
            poses.push({ x: arc.center.x - ox, y: arc.center.y - oy, rotationDeg, mirrored })
          }
      }
    } else {
      const want = anchor.lengthMm
      const tol = tolerance(want)
      const tAngle = Math.atan2(anchor.by - anchor.ay, anchor.bx - anchor.ax)
      const tMid = { x: (anchor.ax + anchor.bx) / 2, y: (anchor.ay + anchor.by) / 2 }
      const ink = inkMask(lw)
      for (let s = 0; s < lw.segmentCount; s++) {
        if (!ink[s] || lw.segmentArcs[s] >= 0) continue
        const dx = c[4 * s + 2] - c[4 * s]
        const dy = c[4 * s + 3] - c[4 * s + 1]
        if (Math.abs(Math.hypot(dx, dy) - want) > tol) continue
        const mid = { x: (c[4 * s] + c[4 * s + 2]) / 2, y: (c[4 * s + 1] + c[4 * s + 3]) / 2 }
        const pAngle = Math.atan2(dy, dx)
        for (const mirrored of mirrors)
          for (const flip of [0, Math.PI]) {
            // Mirroring first (x → −x) turns the anchor's angle to π − angle.
            const from = mirrored ? Math.PI - tAngle : tAngle
            const a = pAngle + flip - from
            const lx = mirrored ? -tMid.x : tMid.x
            const ox = lx * Math.cos(a) - tMid.y * Math.sin(a)
            const oy = lx * Math.sin(a) + tMid.y * Math.cos(a)
            poses.push({
              x: mid.x - ox,
              y: mid.y - oy,
              rotationDeg: ((((a * 180) / Math.PI) % 360) + 360) % 360,
              mirrored,
            })
          }
      }
    }
    const found: (VisualSearchSampleHit & CoverageResult)[] = []
    for (const pose of poses) {
      const result = coverageAt(template.shape, lw, index, pose, options)
      let band = bandOf(result.coverage, result.extraInk, settings, result.clutter)
      if (!band) continue
      // Fill is a property: a filled template and an outline (or the other way) are only similar.
      if (band !== 'similar' && result.filled !== template.filled) band = 'similar'

      found.push({
        x: pose.x,
        y: pose.y,
        rotationDeg: pose.rotationDeg,
        mirrored: pose.mirrored,
        score: result.coverage - settingOf(settings, 'extraInkWeight') * result.extraInk,
        band,
        ...result,
      })
    }
    // Suppression: the best hit per place (P1 step 5; centres closer than the template's radius
    // are one symbol, a pose half off a better one included).
    found.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    const kept: typeof found = []
    const near = template.shape.radiusMm
    for (const hit of found)
      if (!kept.some((k) => Math.hypot(k.x - hit.x, k.y - hit.y) < near)) kept.push(hit)
    return kept
  },
}

// ── SSR-1's matcher ──────────────────────────────────────────────────────────────────────────

/**
 * `makeTemplate` and `matchTemplate` (`./visual-match.ts`) as a sample matcher; settings
 * `anySize` and `sameRotation` (false). Near-miss groups are reported as `similar` hits.
 */
export const visualMatchMatcher: VisualSearchSampleMatcher<VisualTemplate> = {
  name: 'visual-match',
  template(page, boxMm) {
    return makeTemplate(page, boxMm, null, page.pageIndex)
  },
  match(page, template, settings) {
    // `{"tags": false}`: geometry alone, the template's tag left out (no Different tag).
    const matched = settings.tags === false ? { ...template, tag: null } : template
    const result = matchTemplate({ ...page, documentId: 'sample' }, matched, {
      anySize: settings.anySize === true,
      sameRotation: settings.sameRotation === true,
      scope: { kind: 'page' },
      countedViewKinds: ['plan', 'rcp'],
    })
    const hit = (h: (typeof result.hits)[number], band: VisualSearchSampleBand) => ({
      x: h.pose.x,
      y: h.pose.y,
      rotationDeg: (h.pose.rotation * 180) / Math.PI,
      mirrored: h.pose.mirrored,
      score: h.score,
      band,
      ...h.metrics,
      ...(h.mark ? { mark: h.mark } : {}),
      ...(h.notes?.length ? { notes: h.notes } : {}),
    })
    return [
      ...result.hits.map((h) => hit(h, h.band)),
      ...result.similar.flatMap((g) => g.hits.map((h) => hit(h, 'similar'))),
    ]
  },
}
