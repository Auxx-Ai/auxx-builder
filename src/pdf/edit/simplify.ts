/**
 * Simplify in the PDF app: the safe cleanup of the shared core (`simplifyChain`) over every chain
 * of the node kinds (`PDF_NODE_KINDS`), with the PDF's keep rules. A node stays when its two edges
 * carry different data: edge tags and fields, a Linear's justification and segment values, a seam's
 * cut or hole. A node with varying values of a sloped area (`varying`) is pinned: it shapes the
 * surface. Arcs (`bulge`) are curved, so their ends stay. Tolerances in page mm (`PDF_SIMPLIFY`,
 * G3). Pure.
 *
 * The selection's plan (`pdfSimplifyPlan`) is what the bar's count, the hover preview, the toast
 * and the click read; the click saves it as one `setMarkupGeometriesMutation` (one undo step, an
 * ordinary geometry edit for live editing).
 */
import { PDF_SIMPLIFY } from '../../config/pdf-policy'
import {
  runSimplifyTool,
  type SimplifyKeptReason,
  type SimplifyToolRun,
} from '../../geometry/sketch/simplify'
import {
  type SimplifyToolKey,
  type SimplifyToolSummary,
  type SimplifyChangePart,
  simplifySpikesToast,
  simplifyToolLead,
} from '../../editor/sketch/core/simplify-meta'
import type { Point2 } from '../../geometry/vec2'
import { setMarkupGeometriesMutation } from '../commands/markups'
import type { HistoryMutation } from '../../shell/history/document-history'
import { formatMeasureArea, formatMeasureLength } from '../measure/format'
import { chainLength, loopSignedArea } from '../measure/quantities'
import { isMeasurementMarkup, measurementScale, scaleAt } from '../measure/scale'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { edgeValuesOf, sameEdgeValues } from '../model/edge-tags'
import { defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMarkupGeometry } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { regionFilledArea } from '../model/region'
import { hasNodes, nodeChainsOf, type PdfNodeMarkup, withChain } from './nodes'

export {
  PDF_SIMPLIFY_ACTION_ID,
  PDF_SIMPLIFY_CHORD,
  PDF_SIMPLIFY_NOTHING_MESSAGE,
  PDF_SIMPLIFY_UNAVAILABLE,
} from './simplify-meta'

/** A node of a markup as the input had it: its chain (`loop`), index and place, page mm. */
export interface PdfSimplifyNode {
  loop: number
  index: number
  x: number
  y: number
}

/** The safe cleanup of one markup. */
export interface PdfMarkupSimplify {
  markupId: string
  pageId: string
  /** The markup's whole new geometry. */
  geometry: PdfMarkupGeometry
  /** The nodes that go. */
  removed: PdfSimplifyNode[]
  /** How many of `removed` were doubled nodes (within the merge distance of a neighbour). */
  doubled: number
  /** Nodes that would have gone but stay (G4): their edges' data differ, or they are pinned. */
  kept: (PdfSimplifyNode & { reason: Exclude<SimplifyKeptReason, 'refused'> })[]
  /** Nodes a special tool moves, with where to. */
  moved: (PdfSimplifyNode & { to: Point2 })[]
  /** A special tool's own count (steps, corners, spikes). */
  changes: number
  /** The markup's nodes before. */
  nodes: number
  /** Every line and loop as it would be (the special tools' preview). */
  outlines: { points: Point2[]; closed: boolean }[]
  /** Filled area (0 for a line) and length (perimeter of every loop), page mm² and mm. */
  areaBefore: number
  areaAfter: number
  lengthBefore: number
  lengthAfter: number
}

export interface PdfSimplifyTolerances {
  safeDeviationMm: number
  mergeDistanceMm: number
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Whether the edges starting at `a` and `b` carry the same data, so that they may become one. */
export function pdfEdgesMerge(a: PdfMeasureVertex, b: PdfMeasureVertex): boolean {
  return (
    sameEdgeValues(edgeValuesOf(a), edgeValuesOf(b)) &&
    !!a.segment === !!b.segment &&
    (a.justification ?? null) === (b.justification ?? null) &&
    !!a.seamEdge === !!b.seamEdge &&
    sameJson(a.seamHole ?? null, b.seamHole ?? null)
  )
}

const closedArea = (markup: PdfNodeMarkup, geometry: PdfMarkupGeometry): number => {
  switch (markup.kind) {
    case 'polyline':
    case 'measure-polylength':
      return 0
    case 'polygon':
    case 'cloud':
      return Math.abs(loopSignedArea((geometry as { points: PdfMeasureVertex[] }).points))
    default:
      return regionFilledArea((geometry as { loops: PdfMeasureVertex[][] }).loops)
  }
}

const totalLength = (markup: PdfNodeMarkup) =>
  nodeChainsOf(markup).reduce((sum, chain) => sum + chainLength(chain.vertices, chain.closed), 0)

/**
 * The safe cleanup of `markup` (G2, G4): every line and loop simplified, the rest of the geometry
 * kept. Null when nothing would change.
 */
export function simplifyPdfMarkup(
  markup: PdfNodeMarkup,
  tolerances: PdfSimplifyTolerances = PDF_SIMPLIFY,
  /** A special tool, its length in page mm; absent: the safe cleanup. */
  tool: SimplifyToolRun | null = null,
): PdfMarkupSimplify | null {
  const options = {
    deviationMm: tolerances.safeDeviationMm,
    mergeDistanceMm: tolerances.mergeDistanceMm,
  }
  let current: PdfNodeMarkup = markup
  const removed: PdfSimplifyNode[] = []
  const kept: PdfMarkupSimplify['kept'] = []
  const moved: PdfMarkupSimplify['moved'] = []
  let doubled = 0
  let changes = 0
  let nodes = 0
  let changed = false
  nodeChainsOf(markup).forEach(({ vertices, closed }, loop) => {
    nodes += vertices.length
    const result = runSimplifyTool(
      tool,
      { vertices, closed },
      {
        ...options,
        canMerge: (before, node) => pdfEdgesMerge(vertices[before], vertices[node]),
        pinned: (node) => !!vertices[node].varying,
        // A cloud's points are straight whatever they hold.
        isCurved: (vertex) => markup.kind !== 'cloud' && !!vertex.bulge,
      },
    )
    const { report } = result
    for (const index of report.removed) {
      const vertex = vertices[index]
      removed.push({ loop, index, x: vertex.x, y: vertex.y })
      const count = vertices.length
      const neighbours = [index - 1, index + 1]
        .map((at) => (closed ? (at + count) % count : at))
        .filter((at) => at >= 0 && at < count)
      if (
        neighbours.some(
          (at) =>
            Math.hypot(vertices[at].x - vertex.x, vertices[at].y - vertex.y) <=
            tolerances.mergeDistanceMm,
        )
      )
        doubled += 1
    }
    for (const { index, reason } of report.kept)
      if (reason !== 'refused')
        kept.push({ loop, index, x: vertices[index].x, y: vertices[index].y, reason })
    if (!report.removed.length && !report.moved.length) return
    changes += report.changes
    report.moved.forEach((index) => {
      const at = result.indices.indexOf(index)
      const to = result.chain.vertices[at]
      if (to)
        moved.push({
          loop,
          index,
          x: vertices[index].x,
          y: vertices[index].y,
          to: { x: to.x, y: to.y },
        })
    })
    changed = true
    current = { ...current, geometry: withChain(current, loop, result.chain.vertices) } as never
  })
  if (!changed) return null
  return {
    markupId: markup.id,
    pageId: markup.pageId,
    geometry: current.geometry,
    removed,
    doubled,
    kept,
    moved,
    changes,
    nodes,
    outlines: nodeChainsOf(current).map((chain) => ({
      points: chain.vertices.map(({ x, y }) => ({ x, y })),
      closed: chain.closed,
    })),
    areaBefore: closedArea(markup, markup.geometry),
    areaAfter: closedArea(markup, current.geometry),
    lengthBefore: totalLength(markup),
    lengthAfter: totalLength(current),
  }
}

/** The safe cleanup of a selection: what the bar counts, previews and applies. */
export interface PdfSimplifyPlan {
  /** Whether the selection holds a node kind that is not locked (the command is offered). */
  offered: boolean
  /** The markups that change, in selection order. */
  results: PdfMarkupSimplify[]
  /** Nodes that go, over the selection (the bar's count). */
  removed: number
  /** Of `removed`, doubled nodes; the rest lie on straight edges. */
  doubled: number
  /** Nodes kept by G4 over the selection. */
  kept: number
  /** Of `kept`, kept because their edges carry different data (the rest are pinned). */
  keptForEdgeData: number
  /** Whether the selection holds an outline (area and perimeter) or only lines (length). */
  outlines: boolean
  /** Nodes a special tool moves, over the selection. */
  moved: number
  /** A special tool's own count over the selection. */
  changes: number
  /** Nodes of the selected markups before. */
  nodes: number
}

const NO_PLAN: PdfSimplifyPlan = {
  offered: false,
  results: [],
  removed: 0,
  doubled: 0,
  kept: 0,
  keptForEdgeData: 0,
  outlines: false,
  moved: 0,
  changes: 0,
  nodes: 0,
}

/** The selected node markups of `ids` that are not locked, in selection order. */
function nodeMarkupsOf(document: PdfDocument, ids: readonly string[]): PdfNodeMarkup[] {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  return ids.flatMap((id) => {
    const markup = byId.get(id)
    return markup && hasNodes(markup.kind) && !markup.locked ? [markup as PdfNodeMarkup] : []
  })
}

/** A special tool's run as the bar gives it: `paper`, its lengths are page mm already. */
export type PdfSimplifyToolRun = SimplifyToolRun & { paper?: boolean }

/**
 * A special tool's value in a markup's page mm: Straighten steps' and Sharpen corners' lengths are
 * real (through the markup's scale; page mm when uncalibrated), or page mm already with `paper`
 * (the bar opened on an uncalibrated page, at `stepsUnderPageMm` / `sharpenUnderPageMm`); Fewer
 * nodes' is page mm already.
 */
export function pdfSimplifyToolAt(
  document: PdfDocument,
  markup: PdfMarkup,
  run: PdfSimplifyToolRun,
): SimplifyToolRun {
  const tool: SimplifyToolRun = { tool: run.tool, value: run.value }
  if (run.paper || (tool.tool !== 'steps' && tool.tool !== 'sharpen')) return tool
  const ratio = scaleOf(document, markup)?.ratio ?? 1
  return { ...tool, value: tool.value / ratio }
}

/**
 * The safe cleanup of the selected markups `ids` (locked ones and other kinds are left out), or a
 * special tool's (its lengths as `pdfSimplifyToolAt` reads them).
 */
export function pdfSimplifyPlan(
  document: PdfDocument,
  ids: readonly string[],
  tolerances: PdfSimplifyTolerances = PDF_SIMPLIFY,
  tool: PdfSimplifyToolRun | null = null,
): PdfSimplifyPlan {
  const markups = nodeMarkupsOf(document, ids)
  if (!markups.length) return NO_PLAN
  const results = markups.flatMap(
    (markup) =>
      simplifyPdfMarkup(markup, tolerances, tool && pdfSimplifyToolAt(document, markup, tool)) ??
      [],
  )
  const sum = (of: (result: PdfMarkupSimplify) => number) =>
    results.reduce((total, result) => total + of(result), 0)
  return {
    offered: true,
    results,
    removed: sum((result) => result.removed.length),
    doubled: sum((result) => result.doubled),
    kept: sum((result) => result.kept.length),
    keptForEdgeData: sum(
      (result) => result.kept.filter((node) => node.reason === 'edge-data').length,
    ),
    outlines: markups.some(
      (markup) => markup.kind !== 'polyline' && markup.kind !== 'measure-polylength',
    ),
    moved: sum((result) => result.moved.length),
    changes: sum((result) => result.changes),
    nodes: markups.reduce(
      (total, markup) =>
        total + nodeChainsOf(markup).reduce((count, chain) => count + chain.vertices.length, 0),
      0,
    ),
  }
}

/** The plan saved: every changed markup's geometry, one undo step. */
export const pdfSimplifyMutation = (plan: PdfSimplifyPlan): HistoryMutation<PdfDocument> =>
  setMarkupGeometriesMutation(
    plan.results.map((result) => ({ id: result.markupId, geometry: result.geometry })),
  )

const MINUS = '−'

/** The real-mm per page-mm ratio and format a markup's change is written in. */
function scaleOf(
  document: PdfDocument,
  markup: PdfMarkup | undefined,
): { ratio: number; format: PdfMeasureFormat } | null {
  if (!markup || !hasNodes(markup.kind)) return null
  const first = nodeChainsOf(markup as PdfNodeMarkup)[0]?.vertices[0]
  const scale = isMeasurementMarkup(markup)
    ? measurementScale(document, markup)
    : first
      ? scaleAt(document, markup.pageId, first)
      : null
  return scale ? { ratio: scale.ratio, format: scale.format } : null
}

/** The change of the plan's area and length, as the toast and the hint write it. */
export interface PdfSimplifyChange {
  /** Area and length round to the same displayed values on every markup. */
  unchanged: boolean
  /** "area unchanged", or the changes ("area −0.40 ft² · perimeter −0'-0 1/4""). */
  text: string
  /** The special tools' bar: "Area −106 SF", "Perimeter −19′-4″" (or "… unchanged"), each flagged. */
  parts: SimplifyChangePart[]
}

const signed = (delta: number, written: (value: number) => string) =>
  `${delta < 0 ? MINUS : '+'}${written(Math.abs(delta))}`

/**
 * The plan's change in real units through each markup's scale (the page's calibration, or a
 * measurement's own); uncalibrated, in page mm. "Unchanged" only when every markup's area and length
 * write the same before and after (G5).
 */
export function pdfSimplifyChange(document: PdfDocument, plan: PdfSimplifyPlan): PdfSimplifyChange {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const paper = defaultMeasureFormat('metric')
  let areaChanged = false
  let lengthChanged = false
  let areaDelta = 0
  let lengthDelta = 0
  let format: PdfMeasureFormat | null = null
  for (const result of plan.results) {
    const scale = scaleOf(document, byId.get(result.markupId)) ?? { ratio: 1, format: paper }
    format ??= scale.format
    const area = (value: number) => value * scale.ratio * scale.ratio
    const length = (value: number) => value * scale.ratio
    if (
      formatMeasureArea(area(result.areaBefore), scale.format) !==
      formatMeasureArea(area(result.areaAfter), scale.format)
    )
      areaChanged = true
    if (
      formatMeasureLength(length(result.lengthBefore), scale.format) !==
      formatMeasureLength(length(result.lengthAfter), scale.format)
    )
      lengthChanged = true
    areaDelta += area(result.areaAfter - result.areaBefore)
    lengthDelta += length(result.lengthAfter - result.lengthBefore)
  }
  const lengthName = plan.outlines ? 'perimeter' : 'length'
  const shown = format ?? paper
  const parts: SimplifyChangePart[] = [
    ...(plan.outlines
      ? [
          {
            text: areaChanged
              ? `Area ${signed(areaDelta, (v) => formatMeasureArea(v, shown))}`
              : 'Area unchanged',
            changed: areaChanged,
          },
        ]
      : []),
    {
      text: lengthChanged
        ? `${plan.outlines ? 'Perimeter' : 'Length'} ${signed(lengthDelta, (v) => formatMeasureLength(v, shown))}`
        : `${plan.outlines ? 'Perimeter' : 'Length'} unchanged`,
      changed: lengthChanged,
    },
  ]
  if (!areaChanged && !lengthChanged)
    return { unchanged: true, text: plan.outlines ? 'area unchanged' : 'length unchanged', parts }
  const texts = [
    ...(areaChanged ? [`area ${signed(areaDelta, (v) => formatMeasureArea(v, shown))}`] : []),
    ...(lengthChanged
      ? [`${lengthName} ${signed(lengthDelta, (v) => formatMeasureLength(v, shown))}`]
      : []),
  ]
  return { unchanged: false, text: texts.join(' · '), parts }
}

const nodes = (count: number) => `${count} ${count === 1 ? 'node' : 'nodes'}`

/** The toast after the click (G5): "Simplified: removed 10 nodes · area unchanged". */
export function pdfSimplifyToastText(document: PdfDocument, plan: PdfSimplifyPlan): string {
  const kept = plan.kept ? ` · ${nodes(plan.kept)} kept` : ''
  return `Simplified: removed ${nodes(plan.removed)} · ${pdfSimplifyChange(document, plan).text}${kept}`
}

/** The hint card's lines while the pointer is on the command (G6). */
export interface PdfSimplifyHint {
  /** "7 nodes on straight edges", "3 doubled nodes" (only those not zero). */
  counts: string[]
  /** "Area and perimeter unchanged", or the change. */
  change: string
  /** "1 node kept: its edges carry different tags", or null. */
  kept: string | null
}

export function pdfSimplifyHint(document: PdfDocument, plan: PdfSimplifyPlan): PdfSimplifyHint {
  const straight = plan.removed - plan.doubled
  const change = pdfSimplifyChange(document, plan)
  const pinned = plan.kept - plan.keptForEdgeData
  const keptParts = [
    ...(plan.keptForEdgeData
      ? [
          plan.keptForEdgeData === 1
            ? '1 node kept: its edges carry different tags'
            : `${plan.keptForEdgeData} nodes kept: their edges carry different tags`,
        ]
      : []),
    ...(pinned
      ? [
          pinned === 1
            ? '1 node kept: it holds varying values'
            : `${pinned} nodes kept: they hold varying values`,
        ]
      : []),
  ]
  return {
    counts: [
      ...(straight ? [`${nodes(straight)} on straight edges`] : []),
      ...(plan.doubled ? [`${plan.doubled} doubled ${plan.doubled === 1 ? 'node' : 'nodes'}`] : []),
    ],
    change: change.unchanged
      ? plan.outlines
        ? 'Area and perimeter unchanged'
        : 'Length unchanged'
      : change.text.charAt(0).toUpperCase() + change.text.slice(1),
    kept: keptParts.length ? keptParts.join('; ') : null,
  }
}

/** What the page overlay draws while the pointer is on the command: per markup, page mm. */
export interface PdfSimplifyPreview {
  /**
   * `session`: the points of a sketch session's chains (Edit sketch), drawn whatever the markup's
   * state; `markupId` then names nothing.
   */
  markups: {
    markupId: string
    pageId: string
    removed: readonly Point2[]
    kept: readonly Point2[]
    /** A special tool's: the nodes' new places and the lines and loops as they would be. */
    moved?: readonly Point2[]
    outlines?: readonly { points: readonly Point2[]; closed: boolean }[]
    session?: true
  }[]
}

export const pdfSimplifyPreviewOf = (
  plan: PdfSimplifyPlan,
  /** A special tool's preview: the moved nodes and the new outlines too. */
  shape = false,
): PdfSimplifyPreview | null =>
  plan.results.length
    ? {
        markups: plan.results.map((result) => ({
          markupId: result.markupId,
          pageId: result.pageId,
          removed: result.removed.map(({ x, y }) => ({ x, y })),
          kept: result.kept.map(({ x, y }) => ({ x, y })),
          ...(shape
            ? { moved: result.moved.map(({ to }) => ({ ...to })), outlines: result.outlines }
            : {}),
        })),
      }
    : null

/** A special tool's short bar texts for the selection's plan. */
export function pdfSimplifyToolSummary(
  document: PdfDocument,
  plan: PdfSimplifyPlan,
  tool: SimplifyToolKey,
): SimplifyToolSummary {
  return {
    lead: simplifyToolLead(tool, {
      changes: plan.changes,
      removed: plan.removed,
      moved: plan.moved,
      nodes: plan.nodes,
    }),
    parts: pdfSimplifyChange(document, plan).parts,
    kept: pdfSimplifyHint(document, plan).kept,
    count: plan.removed + plan.moved,
  }
}

/** Remove spikes' toast: "Removed 2 spikes: 4 nodes · area unchanged". */
export const pdfSimplifySpikesToast = (document: PdfDocument, plan: PdfSimplifyPlan): string =>
  simplifySpikesToast(
    { changes: plan.changes, removed: plan.removed, moved: plan.moved, nodes: plan.nodes },
    pdfSimplifyChange(document, plan).text,
  )
