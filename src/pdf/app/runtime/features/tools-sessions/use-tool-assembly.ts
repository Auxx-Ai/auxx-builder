/**
 * Tool assembly's hooks, each called where its block stood in the root, with the root's dependency
 * arrays:
 * - `useTextTools` (at `runOffsets`): the measured character offsets, the text tools and Select
 *   text;
 * - `useCalibrationTools` (at `calibrateSeed`): Calibrate's seed, cleared when another tool is
 *   chosen, and the calibration and Draw zone tools, built once;
 * - `useHostedTool` (at `baseHostedTool`): the hosted tool of the `tool` state and its mismatch
 *   wrapper. The wrappers send their requests to the command port (`showCountMismatch`,
 *   `showLinearMismatch`, bound by `useMismatchPrompts` below), where the root used two refs.
 */
import { useEffect, useMemo, useRef } from 'react'
import type { PdfHostedTool } from '../../../../tools/common'
import { PDF_CALIBRATE_TOOL_ID } from '../../../../tools/calibrate'
import type { PdfZoneRequest } from '../../../../tools/zone/draw-zone-tool'
import {
  createCanvasTextMeasurer,
  createPdfSelectTextTool,
  createPdfTextTools,
  createRunOffsets,
} from '../../../../tools/text'
import type { DialogRequests } from '../../../dialog-requests'
import type { PdfAppRuntime } from '../../core'
import {
  type BaseHostedToolInput,
  type CalibrateSeed,
  baseHostedToolOf,
  createCalibrationTools,
  withMismatchRequests,
} from './tool-assembly'

type PageText = Parameters<typeof createPdfTextTools>[0]

/**
 * One set of measured character offsets (canvas `measureText`) for the tools, the selection's
 * drawing and its commands, so carets, quads and highlights agree; the text tools and Select text
 * over the active tab's page text (rebuilt with it: a page edit clears the text selection).
 */
export function useTextTools(pageText: PageText | null) {
  const runOffsets = useMemo(() => createRunOffsets(createCanvasTextMeasurer()), [])
  const textTools = useMemo(
    () => createPdfTextTools(pageText ?? { runs: () => null }, runOffsets),
    [pageText, runOffsets],
  )
  const selectTextTool = useMemo(
    () =>
      createPdfSelectTextTool(
        pageText ?? { runs: () => null },
        runOffsets,
      ) as unknown as PdfHostedTool<unknown>,
    [pageText, runOffsets],
  )
  return { runOffsets, textTools, selectTextTool }
}

export function useCalibrationTools(input: {
  tool: string
  setCalibrateRequest: (request: NonNullable<DialogRequests['calibrateRequest']>) => void
  zoneRequest: { readonly current: (request: PdfZoneRequest) => void }
}) {
  const { tool, setCalibrateRequest, zoneRequest } = input
  /** Calibrate started by the Calibrate dialog's Two points: the dialog's Apply to, for its run. */
  const calibrateSeed = useRef<CalibrateSeed | null>(null)
  useEffect(() => {
    if (tool !== PDF_CALIBRATE_TOOL_ID) calibrateSeed.current = null
  }, [tool])
  // Built once, as in the root: the first render's setter (a dialog request's, stable) and the ref.
  const calibrationTools = useMemo(
    () =>
      createCalibrationTools({
        seed: () => calibrateSeed.current,
        setCalibrateRequest: (request) => setCalibrateRequest(request),
        zoneRequest: (request) => zoneRequest.current(request),
      }),
    [],
  )
  return { calibrateSeed, calibrationTools }
}

export function useHostedTool(runtime: PdfAppRuntime, input: BaseHostedToolInput) {
  const { tool, textTools, selectTextTool, hasActiveDocument, oneOff, calibrationTools } = input
  const baseHostedTool = useMemo(
    () => baseHostedToolOf(input),
    [tool, textTools, selectTextTool, hasActiveDocument, oneOff, calibrationTools],
  )
  const countRequestTools = useRef(new WeakMap<object, PdfHostedTool<unknown>>()).current
  const hostedTool = useMemo(
    () =>
      withMismatchRequests(baseHostedTool, countRequestTools, {
        count: (request) => runtime.commands.showCountMismatch(request),
        linear: (request) => runtime.commands.showLinearMismatch(request),
      }),
    [baseHostedTool, countRequestTools, runtime],
  )
  return { baseHostedTool, hostedTool }
}
