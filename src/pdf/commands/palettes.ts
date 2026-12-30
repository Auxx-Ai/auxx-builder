/**
 * The document's color palettes: every change (new, rename, delete, add, remove, rename or move a
 * color) is one atomic `PdfHistory` command through `applyDocumentPaletteCommand`, autosaved like
 * any other edit.
 */
import { applyDocumentPaletteCommand, type PaletteCommand } from '../../config/color-palette'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'

export function paletteMutation(command: PaletteCommand): HistoryMutation<PdfDocument> {
  return (candidate) => applyDocumentPaletteCommand(candidate, command)
}

export function runPdfPaletteCommand(
  history: PdfHistory,
  command: PaletteCommand,
): PdfCommandResult {
  return runPdfCommand(history, paletteMutation(command))
}
