/**
 * The Smoothing of selected pen and highlighter strokes: a saved property of the markup, set by the
 * selection bar's and the Inspector's Smoothing slider and by the agent's `set_markup_properties {
 * smoothing }`. A new value re-smooths each stroke from its points as drawn
 * (`inkGeometryWithSmoothing`), never from the smoothed ones, so a value is the same whatever was
 * set before; every markup in one undo step.
 *
 * - Other kinds among `ids` are left; the command is refused when none is a pen or highlighter, and
 *   when one of them is locked (as every markup edit is).
 * - A markup already at the value keeps its `modifiedAt`.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { inkDrawn, inkGeometryWithSmoothing } from '../markups/geometry/ink'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfBarValue } from '../tools/common'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  type MarkupCommandOptions,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
} from './markups'

export const SMOOTHING_NOTHING = 'Only pen and highlighter markups have a smoothing.'

export type PdfFreehandMarkup = Extract<PdfMarkup, { kind: 'pen' | 'highlighter' }>

export const isFreehandMarkup = (markup: PdfMarkup): markup is PdfFreehandMarkup =>
  markup.kind === 'pen' || markup.kind === 'highlighter'

/** A freehand markup's Smoothing, 0 to 100 (0 for strokes without their drawn points). */
export const strokeSmoothing = (markup: PdfFreehandMarkup): number =>
  inkDrawn(markup.geometry).smoothing

/**
 * The Smoothing slider's value over the pen and highlighter markups among `markups`: the value, or
 * Mixed when they differ; null when there is none.
 */
export function strokeSmoothingState(markups: readonly PdfMarkup[]): PdfBarValue<number> | null {
  const values = markups.filter(isFreehandMarkup).map(strokeSmoothing)
  if (!values.length) return null
  const mixed = values.some((value) => value !== values[0])
  return { value: mixed ? undefined : values[0], mixed }
}

export function setStrokeSmoothingMutation(
  ids: readonly string[],
  smoothing: number,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const selected = new Set(ids)
    const strokes = candidate.records.markups.filter(
      (markup): markup is PdfFreehandMarkup => selected.has(markup.id) && isFreehandMarkup(markup),
    )
    if (!strokes.length) refuse(SMOOTHING_NOTHING)
    refuseLocked(strokes)
    const value = Math.round(Math.min(100, Math.max(0, smoothing)))
    const edits = strokes.flatMap((markup) =>
      strokeSmoothing(markup) === value
        ? []
        : [{ id: markup.id, geometry: inkGeometryWithSmoothing(markup.geometry, value) }],
    )
    if (edits.length) setMarkupGeometriesMutation(edits, options)(candidate, base)
  }
}

export function setPdfStrokeSmoothing(
  history: PdfHistory,
  ids: readonly string[],
  smoothing: number,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, setStrokeSmoothingMutation(ids, smoothing, options))
}
