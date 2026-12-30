/**
 * What the PDF app wires between the measure packages (PDF-3 brief, P3-o), kept free of React so
 * it is unit-tested:
 *
 * - the measurement snap source (`PdfSnapContent.measurements`): the points, lines and arcs of the
 *   measurements on a page (and a Linear band's faces), so tools and grips snap to them as to
 *   markups (plan, "Snapping (M5)");
 * - a linework cache per open reader (`createReaderLineworkCache`), released with the document, and
 *   each page's through its content (`contentLinework`);
 * - the status bar's scale under the cursor ("Not calibrated", plan "Resolving a scale");
 * - Create Similar's tool for one run (plan, "Editing"): the measure tools take the type, own values
 *   and label; the PDF-2 tools take the style through the run's style defaults.
 */
import type { PdfReader } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import type { PdfCreateSimilarSource } from '../edit/create-similar'
import { bandFaceOffsets, paperBand } from '../measure/band'
import { formatScaleName } from '../measure/format'
import { pageScaleOf } from '../measure/regions'
import { scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type {
  PdfEndSize,
  PdfLineEnd,
  PdfLineEndSizes,
  PdfLineEnds,
  PdfMarkup,
  PdfMarkupKind,
  PdfMarkupStyle,
} from '../model/markup'
import { isMeasurementKind, type PdfMeasureVertex } from '../model/measurement'
import { bulgeArc } from '../model/polygon'
import type {
  PdfMeasurementSnapSource,
  PdfSnapGeometry,
  PdfSnapGeometryPoint,
  PdfSnapGeometrySegment,
} from '../snap/content'
import {
  type PdfHostedTool,
  type PdfMarkupStyleDefaults,
  toolLeaderEnd,
  toolLeaderEndSize,
  toolLineEndSizes,
  toolLineEnds,
} from '../tools/common'
import { createPdfChainMeasureTool, isPdfChainMeasureKind } from '../tools/measure/chain'
import { createPdfCountTool } from '../tools/measure/count'
import { createMeasureDimensionTool, isDimensionMeasureKind } from '../tools/measure/dimension'
import { readerSnapClasses } from '../jobs/snap-classes'
import { createReaderLineworkCache, type LineworkCache } from '../view/linework-cache'
import type { PageContentOf } from '../store/types'
import type { PdfToolId } from './actions'

// ── Measurement snap geometry ────────────────────────────────────────────────────────────────

/** Moved to `../model/polygon` (polylines and polygons have arcs too). */
export { bulgeArc }

const FULL_TURN = 2 * Math.PI
const toRad = (degrees: number) => (degrees * Math.PI) / 180

function addChain(
  out: { points: PdfSnapGeometryPoint[]; segments: PdfSnapGeometrySegment[] },
  id: string,
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
): void {
  vertices.forEach((v, i) => {
    out.points.push({ id: `${id}:v${i}`, point: { x: v.x, y: v.y } })
  })
  const count = closed ? vertices.length : vertices.length - 1
  for (let i = 0; i < count; i++) {
    const a = vertices[i]
    const b = vertices[(i + 1) % vertices.length]
    const start = { x: a.x, y: a.y }
    const end = { x: b.x, y: b.y }
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) continue
    out.segments.push(
      a.bulge
        ? { id: `${id}:s${i}`, start, end, arc: bulgeArc(a, b, a.bulge) }
        : { id: `${id}:s${i}`, start, end },
    )
  }
}

/** The snap geometry of one measurement markup (its saved points, lines and arcs). */
export function measurementSnapGeometry(markup: PdfMarkup): PdfSnapGeometry {
  const out = { points: [] as PdfSnapGeometryPoint[], segments: [] as PdfSnapGeometrySegment[] }
  const id = markup.id
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b } = markup.geometry
      out.points.push({ id: `${id}:a`, point: { ...a } }, { id: `${id}:b`, point: { ...b } })
      out.segments.push({ id: `${id}:ab`, start: { ...a }, end: { ...b } })
      break
    }
    case 'measure-polylength':
      addChain(out, id, markup.geometry.points, false)
      break
    case 'measure-area':
    case 'measure-perimeter':
      markup.geometry.loops.forEach((loop, l) => {
        addChain(out, `${id}:l${l}`, loop, true)
      })
      break
    case 'measure-count':
      markup.geometry.points.forEach((p, i) => {
        out.points.push({ id: `${id}:p${i}`, point: { ...p } })
      })
      break
    case 'measure-angle': {
      const { vertex, a, b } = markup.geometry
      out.points.push(
        { id: `${id}:vertex`, point: { ...vertex } },
        { id: `${id}:a`, point: { ...a } },
        { id: `${id}:b`, point: { ...b } },
      )
      out.segments.push(
        { id: `${id}:va`, start: { ...vertex }, end: { ...a } },
        { id: `${id}:vb`, start: { ...vertex }, end: { ...b } },
      )
      break
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm } = markup.geometry
      const at = { x: center.x + radiusMm, y: center.y }
      out.points.push({ id: `${id}:center`, point: { ...center }, kind: 'center' })
      out.segments.push({
        id: `${id}:circle`,
        start: at,
        end: { ...at },
        arc: { center: { ...center }, radiusMm, startAngle: 0, sweep: FULL_TURN },
        midpoint: false,
      })
      break
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg } = markup.geometry
      const startAngle = toRad(startDeg)
      const sweep = toRad(sweepDeg)
      const polar = (t: number) => ({
        x: center.x + radiusMm * Math.cos(t),
        y: center.y + radiusMm * Math.sin(t),
      })
      out.points.push({ id: `${id}:center`, point: { ...center }, kind: 'center' })
      out.segments.push({
        id: `${id}:arc`,
        start: polar(startAngle),
        end: polar(startAngle + sweep),
        arc: { center: { ...center }, radiusMm, startAngle, sweep },
      })
      break
    }
  }
  return out
}

const pageCache = new WeakMap<PdfDocument, Map<string, PdfSnapGeometry>>()

/**
 * The measurements of a page as snap geometry (`PdfSnapContent.measurements`): measurements of
 * hidden layers and those being edited (`exceptIds`) offer nothing. Cached per document, page and
 * hidden layers when nothing is excepted.
 */
export const measurementSnapSource: PdfMeasurementSnapSource = (query) => {
  const key = `${query.pageId}\u0000${[...query.hiddenLayerIds].sort().join('\u0000')}`
  const cacheable = query.exceptIds.size === 0
  const cached = cacheable ? pageCache.get(query.document)?.get(key) : undefined
  if (cached) return cached
  const out = { points: [] as PdfSnapGeometryPoint[], segments: [] as PdfSnapGeometrySegment[] }
  for (const markup of query.document.records.markups) {
    if (markup.pageId !== query.pageId || !isMeasurementKind(markup.kind)) continue
    if (query.hiddenLayerIds.has(markup.layerId) || query.exceptIds.has(markup.id)) continue
    const geometry = measurementSnapGeometry(markup)
    out.points.push(...geometry.points)
    out.segments.push(...geometry.segments)
    // A Linear band offers both faces as well as its path.
    if (markup.kind === 'measure-polylength') {
      const band = paperBand(query.document, markup)
      if (band) {
        // A face on the path is the path; segments of mixed justification leave neither on it.
        const offsets = bandFaceOffsets(band.widthMm, band.justification)
        if (band.mixed || offsets.left) addChain(out, `${markup.id}:fl`, band.leftFace, false)
        if (band.mixed || offsets.right) addChain(out, `${markup.id}:fr`, band.rightFace, false)
      }
    }
  }
  if (cacheable) {
    const pages = pageCache.get(query.document) ?? new Map<string, PdfSnapGeometry>()
    pages.set(key, out)
    pageCache.set(query.document, pages)
  }
  return out
}

// ── Linework per reader ──────────────────────────────────────────────────────────────────────

const lineworkCaches = new WeakMap<object, LineworkCache>()

type LineworkReader = Pick<PdfReader, 'linework' | 'layers'> &
  Partial<Pick<PdfReader, 'pageText' | 'pageAnnotations'>>

/**
 * The linework cache of an open reader, made on first use (one per document); with `pageText` it
 * works out the pages' snap classes too (the `pdf.snap-classes` job). Pages are read with their
 * ordinals: snapping's reading is the one hiding drawing items works from.
 */
export function readerLineworkCache(
  reader: LineworkReader,
  { kept = lineworkCaches, maxPages }: { kept?: typeof lineworkCaches; maxPages?: number } = {},
): LineworkCache {
  let cache = kept.get(reader)
  if (!cache) {
    const { pageText, pageAnnotations } = reader
    cache = createReaderLineworkCache(reader, {
      ordinals: true,
      ...(maxPages ? { maxPages } : {}),
      ...(pageText
        ? {
            classify: readerSnapClasses({
              pageText: (pageIndex) => pageText.call(reader, pageIndex),
              layers: () => reader.layers(),
              ...(pageAnnotations
                ? {
                    pageAnnotations: (pageIndex: number) => pageAnnotations.call(reader, pageIndex),
                  }
                : {}),
            }),
          }
        : {}),
    })
    kept.set(reader, cache)
  }
  return cache
}

const sweepCaches: typeof lineworkCaches = new WeakMap()

/**
 * A reader's second cache, one page, for going through its sheets: the tab's cache keeps few pages,
 * and a sweep would push out the ones in use and abort what they are reading.
 */
export const sweepLineworkCache = (reader: LineworkReader) =>
  readerLineworkCache(reader, { kept: sweepCaches, maxPages: 1 })

/**
 * Each page's linework through its content (Seam 2): the linework cache of the page's reader (one
 * per reader, hence per file: `fileKey`) and the page in its file (`sourceIndex`); null for a page
 * without content.
 */
export const contentLinework =
  (contentOf: PageContentOf) =>
  (pageId: string): { cache: LineworkCache; pageIndex: number } | null => {
    const content = contentOf(pageId)
    return content
      ? { cache: readerLineworkCache(content.reader), pageIndex: content.sourceIndex }
      : null
  }

/** Linework caches a `watchedContentLinework` stays subscribed to (the most recently met). */
const WATCHED_LINEWORK_CACHES = 16

/**
 * `contentLinework` that subscribes `onChange` to the linework cache of each file it hands out (a
 * project tab has one per sheet file, not one per tab), so what shows a page's linework state draws
 * again when it arrives; only the most recently met caches stay subscribed. `stop` unsubscribes
 * from all.
 */
export function watchedContentLinework(onChange: () => void): {
  linework: typeof contentLinework
  stop(): void
} {
  const watched = new Map<LineworkCache, () => void>()
  const watch = (cache: LineworkCache) => {
    const off = watched.get(cache)
    if (off) {
      watched.delete(cache)
      watched.set(cache, off)
      return
    }
    watched.set(cache, cache.subscribe(onChange))
    for (const [old, stop] of watched) {
      if (watched.size <= WATCHED_LINEWORK_CACHES) break
      watched.delete(old)
      stop()
    }
  }
  return {
    linework: (contentOf) => {
      const read = contentLinework(contentOf)
      return (pageId) => {
        const page = read(pageId)
        if (page) watch(page.cache)
        return page
      }
    },
    stop() {
      for (const stop of watched.values()) stop()
      watched.clear()
    },
  }
}

/** Aborts the reader's linework readings and forgets its pages (the document closed). */
export function releaseReaderLinework(reader: object): void {
  lineworkCaches.get(reader)?.clear()
  lineworkCaches.delete(reader)
}

// ── Status bar scale ─────────────────────────────────────────────────────────────────────────

/**
 * The status bar's scale (plan, "Resolving a scale"): the scale under the cursor ("1/4″ = 1′-0″ ·
 * Detail 5"), or with the cursor off the pages the current page's page scale; "Not calibrated"
 * without one. Null without a page.
 */
export function statusScaleText(
  document: PdfDocument,
  at: { pageId: string; point?: Point2 } | null,
): string | null {
  if (!at) return null
  return formatScaleName(
    at.point ? scaleAt(document, at.pageId, at.point) : pageScaleOf(document, at.pageId),
  )
}

// ── Create Similar ───────────────────────────────────────────────────────────────────────────

/** The tool Create Similar starts: its action id, and for this run the tool and style defaults. */
export interface PdfSimilarRun {
  /** The id the app's tool state takes (the toolbar button that shows pressed). */
  toolId: PdfToolId
  tool: PdfHostedTool<unknown> | null
  /** The PDF-2 tools: the run's style and line ends read for its kind, nothing remembered. */
  styles?: PdfMarkupStyleDefaults
  /** Text markups: the variant to start in. */
  variant?: PdfCreateSimilarSource['variant']
  /** Labelled plain kinds: the label the run's markups take. */
  labelText?: string
  /** Labelled plain kinds: the label font they take. */
  labelFont?: PdfCreateSimilarSource['labelFont']
}

/**
 * Style defaults for one run: `kind` reads `style`, `lineEnds` and `leaderEnd` (Create Similar
 * keeps a line's or a callout's ends) and their sizes (`sizes`, ES10), the rest the app's; writes
 * are dropped.
 */
export function runStyleDefaults(
  kind: PdfMarkupKind,
  style: PdfMarkupStyle,
  fallback: PdfMarkupStyleDefaults,
  lineEnds?: PdfLineEnds,
  leaderEnd?: PdfLineEnd,
  sizes: { endSizesMm?: PdfLineEndSizes; leaderEndSizeMm?: PdfEndSize } = {},
): PdfMarkupStyleDefaults {
  const { endSizesMm, leaderEndSizeMm } = sizes
  return {
    read: (k) => (k === kind ? structuredClone(style) : fallback.read(k)),
    write: () => {},
    readLineEnds: (k) => (k === kind && lineEnds ? [...lineEnds] : toolLineEnds(fallback, k)),
    readLeaderEnd: (k) => (k === kind && leaderEnd ? leaderEnd : toolLeaderEnd(fallback, k)),
    readLineEndSizes: (k) =>
      k === kind && endSizesMm ? [endSizesMm[0], endSizesMm[1]] : toolLineEndSizes(fallback, k),
    readLeaderEndSize: (k) =>
      k === kind && leaderEndSizeMm !== undefined
        ? leaderEndSizeMm
        : toolLeaderEndSize(fallback, k),
  }
}

/** The PDF-2 kinds' tool ids (`PDF_MARKUP_TOOLS`), by kind. */
const PDF2_TOOL_IDS: Partial<Record<PdfMarkupKind, PdfToolId>> = {
  pen: 'pdf-pen',
  highlighter: 'pdf-highlighter',
  'text-markup': 'pdf-text-markup',
  'text-box': 'pdf-text-box',
  callout: 'pdf-callout',
  cloud: 'pdf-cloud',
  line: 'pdf-line',
  arrow: 'pdf-arrow',
  polyline: 'pdf-polyline',
  polygon: 'pdf-polygon',
  rectangle: 'pdf-rectangle',
  ellipse: 'pdf-ellipse',
  note: 'pdf-note',
}

/**
 * The run Create Similar starts for `source` (`createSimilarSource`): a measure tool for the run's
 * type, own values and label (remembered values untouched), or a PDF-2 kind's tool with the source
 * style (`tool` null: the app takes its own tool for `toolId` and wraps it for the run). Null for a
 * kind without a tool.
 */
export function createSimilarRun(
  source: PdfCreateSimilarSource,
  fallbackStyles: PdfMarkupStyleDefaults,
): PdfSimilarRun | null {
  const seed = {
    ...(source.typeId !== undefined ? { typeId: source.typeId } : {}),
    ...(source.overrides ? { overrides: source.overrides } : {}),
    ...(source.label !== undefined ? { label: source.label } : {}),
  }
  const kind = source.kind
  if (isDimensionMeasureKind(kind)) {
    const tool = createMeasureDimensionTool({ kind, ...seed, remember: false })
    return { toolId: tool.id, tool: tool as unknown as PdfHostedTool<unknown> }
  }
  if (isPdfChainMeasureKind(kind)) {
    const tool = createPdfChainMeasureTool(kind, { seed })
    return { toolId: tool.id, tool: tool as unknown as PdfHostedTool<unknown> }
  }
  if (kind === 'measure-count') {
    const tool = createPdfCountTool({ seed })
    return { toolId: tool.id, tool: tool as unknown as PdfHostedTool<unknown> }
  }
  const toolId = PDF2_TOOL_IDS[kind]
  if (!toolId) return null
  return {
    toolId,
    tool: null,
    styles: runStyleDefaults(
      kind,
      source.style,
      fallbackStyles,
      source.lineEnds,
      source.leaderEnd,
      {
        ...(source.endSizesMm ? { endSizesMm: source.endSizesMm } : {}),
        ...(source.leaderEndSizeMm !== undefined
          ? { leaderEndSizeMm: source.leaderEndSizeMm }
          : {}),
      },
    ),
    ...(source.variant ? { variant: source.variant } : {}),
    ...(source.label ? { labelText: source.label } : {}),
    ...(source.labelFont ? { labelFont: source.labelFont } : {}),
  }
}
