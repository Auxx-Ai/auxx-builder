/**
 * Tool assembly: which hosted tool the app runs for the `tool` state, and the wrappers that hand a
 * tool's requests to the app (Calibrate's and Scale region's dialog requests, Draw zone's zones,
 * Count's and Linear's mismatch prompts). Plain functions; the memos that call them are in
 * `use-tool-assembly.ts`, with the dependency arrays the root had.
 */
import { isPdfShapeKind, PDF_SHAPE_TOOLS } from '../../../../tools/shapes'
import {
  PDF_CALIBRATE_TOOL,
  PDF_SCALE_REGION_TOOL,
  seedCalibrate,
  withCalibrationRequests,
} from '../../../../tools/calibrate'
import type { PdfApplyTo } from '../../../../commands/calibrations'
import type { PdfHostedTool } from '../../../../tools/common'
import {
  PDF_GUIDE_LINE_TOOL,
  PDF_GUIDE_LINE_TOOL_ID,
} from '../../../../guide-lines/guide-line-tool'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { PDF_INSPECT_TOOL_ID, pdfInspectTool } from '../../../../tools/inspect/inspect-tool'
import { type PdfCountRequest, withCountRequests } from '../../../../tools/measure/count'
import {
  type PdfLinearRequest,
  withLinearRequests,
} from '../../../../tools/measure/chain/linear-detect'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text'
import {
  PDF_DRAW_ZONE_TOOL,
  PDF_DRAW_ZONE_TOOL_ID,
  type PdfZoneRequest,
  withZoneRequests,
} from '../../../../tools/zone/draw-zone-tool'
import type { DialogRequests } from '../../../dialog-requests'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import {
  PDF_TAG_EDGES_TOOL,
  PDF_TAG_EDGES_TOOL_ID,
} from '../../../../tools/edge-tags/tag-edges-tool'
import { PDF_CHAIN_MEASURE_TOOLS } from '../../../../tools/measure/chain'
import { PDF_COUNT_TOOL } from '../../../../tools/measure/count'
import {
  PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS,
  PDF_MEASURE_TEXT_TOOL,
  PDF_MEASURE_TEXT_TOOL_ID,
} from '../../../../tools/measure/dimension'

/** The measure tools of the Measure menu by id (plain runs; Create Similar makes its own). */
export const MEASURE_TOOLS = Object.freeze({
  ...Object.fromEntries(PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS.map((row) => [row.id, row.tool])),
  ...Object.fromEntries(Object.values(PDF_CHAIN_MEASURE_TOOLS).map((tool) => [tool.id, tool])),
  [PDF_COUNT_TOOL.id]: PDF_COUNT_TOOL,
  [PDF_TAG_EDGES_TOOL_ID]: PDF_TAG_EDGES_TOOL,
  [PDF_MEASURE_TEXT_TOOL_ID]: PDF_MEASURE_TEXT_TOOL,
}) as unknown as Readonly<Record<string, PdfHostedTool<unknown>>>

/** Calibrate started by the Calibrate dialog's Two points: the dialog's Apply to, for its run. */
export interface CalibrateSeed {
  applyTo: PdfApplyTo
  selectedPageIds: readonly string[] | null
}

/**
 * Calibrate and Scale region end with a request for the Calibrate dialog (P3-f); Draw zone hands
 * its zones and New set… to the app the same way. Built once (the requests are read when the tools
 * send them).
 */
export function createCalibrationTools(ports: {
  seed: () => CalibrateSeed | null
  setCalibrateRequest: (request: NonNullable<DialogRequests['calibrateRequest']>) => void
  zoneRequest: (request: PdfZoneRequest) => void
}): Readonly<Record<string, PdfHostedTool<unknown>>> {
  return Object.fromEntries([
    ...[
      {
        ...PDF_CALIBRATE_TOOL,
        begin: (context: Parameters<typeof PDF_CALIBRATE_TOOL.begin>[0]) => {
          const state = PDF_CALIBRATE_TOOL.begin(context)
          const seed = ports.seed()
          return seed ? seedCalibrate(state, seed.applyTo, seed.selectedPageIds) : state
        },
      },
      PDF_SCALE_REGION_TOOL,
    ].map((tool) => [
      tool.id,
      withCalibrationRequests(tool as never, (request) =>
        ports.setCalibrateRequest(request),
      ) as PdfHostedTool<unknown>,
    ]),
    [
      PDF_DRAW_ZONE_TOOL_ID,
      withZoneRequests(PDF_DRAW_ZONE_TOOL, (request) =>
        ports.zoneRequest(request),
      ) as unknown as PdfHostedTool<unknown>,
    ],
  ]) as Readonly<Record<string, PdfHostedTool<unknown>>>
}

export interface BaseHostedToolInput {
  tool: string
  hasActiveDocument: boolean
  oneOff: PdfOneOffRun | null
  selectTextTool: PdfHostedTool<unknown>
  hideSimilarTool: unknown
  textTools: readonly PdfHostedTool<unknown>[]
  calibrationTools: Readonly<Record<string, PdfHostedTool<unknown>>>
}

/** The hosted tool of the `tool` state (null: no markup tool; Select, Pan, no document). */
export function baseHostedToolOf(input: BaseHostedToolInput): PdfHostedTool<unknown> | null {
  const { tool, oneOff } = input
  if (tool === 'select' || tool === 'pan' || !input.hasActiveDocument) return null
  if (tool === PDF_SELECT_TEXT_TOOL_ID) return input.selectTextTool
  if (tool === PDF_INSPECT_TOOL_ID)
    return oneOff?.tool.id === tool
      ? oneOff.tool
      : (pdfInspectTool as unknown as PdfHostedTool<unknown>)
  if (tool === PDF_HIDE_SIMILAR_TOOL_ID) return input.hideSimilarTool as PdfHostedTool<unknown>
  if (tool === PDF_GUIDE_LINE_TOOL_ID) return PDF_GUIDE_LINE_TOOL as PdfHostedTool<unknown>
  if (oneOff && oneOff.tool.id === tool) return oneOff.tool
  const measure = MEASURE_TOOLS[tool] ?? input.calibrationTools[tool]
  if (measure) return measure
  const kind = tool.slice('pdf-'.length)
  if (isPdfShapeKind(kind)) return PDF_SHAPE_TOOLS[kind] as unknown as PdfHostedTool<unknown>
  return input.textTools.find((candidate) => candidate.id === tool) ?? null
}

/**
 * Count tools hand a detected size their condition lacks to the app, Linear's Detect a beam of
 * another width: one wrapper per tool in `cache`, so the run is not restarted. Any other tool as it
 * is.
 */
export function withMismatchRequests(
  base: PdfHostedTool<unknown> | null,
  cache: WeakMap<object, PdfHostedTool<unknown>>,
  requests: {
    count: (request: PdfCountRequest) => void
    linear: (request: PdfLinearRequest) => void
  },
): PdfHostedTool<unknown> | null {
  const kind = base?.kind
  if (!base || (kind !== 'measure-count' && kind !== 'measure-polylength')) return base
  let wrapped = cache.get(base)
  if (!wrapped) {
    wrapped =
      kind === 'measure-count'
        ? withCountRequests(base, (request) => requests.count(request))
        : withLinearRequests(base, (request) => requests.linear(request))
    cache.set(base, wrapped)
  }
  return wrapped
}
