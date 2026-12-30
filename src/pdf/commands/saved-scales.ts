/**
 * Saved scales as commands (`TPL-S`): Calibrate's dialog saves the scale it shows (Save this scale)
 * and the Scale list's Saved group removes one. Each is one `PdfHistory` command (one undo step).
 * Saving a scale changes no page: it only lists it.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { isCalibrationRatio } from '../model/measure-validation'
import { isSameSavedScale, type PdfSavedScale } from '../model/saved-scale'
import { RATIO_RANGE_MESSAGE } from './calibrations'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { type MarkupCommandOptions, markupCommandId, refuse } from './markups'

export const SCALE_ALREADY_SAVED_MESSAGE = 'This scale is already saved.'
export const SAVED_SCALE_GONE_MESSAGE = 'The saved scale no longer exists.'

export interface SavedScaleInput {
  ratio: number
  format: PdfMeasureFormat
  /** Trimmed; blank or absent: none (the list shows the scale's label). */
  name?: string
}

/** The saved scale of `document` with this ratio and these units, or undefined. */
export const savedScaleMatching = (
  document: PdfDocument,
  scale: Pick<PdfSavedScale, 'ratio' | 'format'>,
): PdfSavedScale | undefined =>
  document.records.savedScales.find((saved) => isSameSavedScale(saved, scale))

/**
 * Adds a saved scale at the end of the list; refuses a ratio out of range and a scale already
 * saved (same ratio and units).
 */
export function saveScaleMutation(
  input: SavedScaleInput,
  options?: MarkupCommandOptions & { onSaved?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!isCalibrationRatio(input.ratio)) refuse(RATIO_RANGE_MESSAGE)
    if (savedScaleMatching(candidate, input)) refuse(SCALE_ALREADY_SAVED_MESSAGE)
    const name = input.name?.trim()
    const saved: PdfSavedScale = {
      id: markupCommandId(options),
      ...(name ? { name } : {}),
      ratio: input.ratio,
      format: structuredClone(input.format),
    }
    candidate.records.savedScales.push(saved)
    options?.onSaved?.(saved.id)
  }
}

export function savePdfScale(
  history: PdfHistory,
  input: SavedScaleInput,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, saveScaleMutation(input, options))
}

/** Removes saved scales; the pages' scales stay as they are. */
export function removeSavedScalesMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const doomed = new Set(ids)
    if (!doomed.size) refuse(SAVED_SCALE_GONE_MESSAGE)
    for (const id of doomed)
      if (!candidate.records.savedScales.some((saved) => saved.id === id))
        refuse(SAVED_SCALE_GONE_MESSAGE)
    candidate.records.savedScales = candidate.records.savedScales.filter(
      (saved) => !doomed.has(saved.id),
    )
  }
}

export function removePdfSavedScales(
  history: PdfHistory,
  ids: readonly string[],
): PdfCommandResult {
  return runPdfCommand(history, removeSavedScalesMutation(ids))
}
