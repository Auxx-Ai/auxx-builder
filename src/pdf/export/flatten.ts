/**
 * Flattened export (PDF-2 brief, P2-l; decision 12): each markup's appearance stream drawn into the
 * page content as a form XObject, so the flattened file looks like the one with annotations. No
 * annotation is added; the page's own annotations stay as they are (decision 16).
 *
 * The page's existing content is wrapped in `q … Q` (pdf-lib's page normalization) so a graphics
 * state it leaves behind (an unbalanced `cm`) cannot move the markups; the forms are drawn after it
 * in user space.
 *
 * Measurements are drawn with their values (`measurement-drawing.ts`, a count as one form with
 * every symbol); the page gets no `/VP` and no annotation.
 *
 * Open note popups are drawn over the page's markups when asked (`FlattenSources.notePopups`, the
 * dialog's Flatten open note popups).
 */
import {
  PDFName,
  PDFNumber,
  PDFOperator,
  type PDFDocument,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { countPointOutlines } from '../measure/count-outlines'
import { isMeasurementMarkup, measureValue } from '../measure/scale'
import {
  type ExportFontOf,
  type ExportPicture,
  markupAppearance,
  measureDrawingAppearance,
} from './appearance'
import {
  loadedPlainLabelDrawing,
  loadMeasurementLabelFont,
  measurementDrawing,
} from './measurement-drawing'
import { notePopupAppearance } from './note-popups'
import type { PageSpace } from './page-space'

/** A measurement as the flattened page draws it: a sized count's footprints at their scale. */
async function flattenedMeasurementDrawing(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const value = measureValue(document, markup)
  await loadMeasurementLabelFont(value)
  return measurementDrawing(
    markup,
    value,
    countPointOutlines(document, markup, value.settings.countSizeMm),
  )
}

const op = (name: string, ...args: (PDFName | PDFNumber)[]) => PDFOperator.of(name as never, args)

/** What a flattened export draws instead of our appearance. */
export interface FlattenSources {
  /** A stamp's or image's file. */
  pictureOf?: (markup: PdfMarkup) => Promise<ExportPicture | null>
  /**
   * An untouched imported markup's own appearance and its matrix onto `/Rect`; `hidden` draws
   * nothing; null or absent: our appearance.
   */
  originalAppearance?: (
    markup: PdfMarkup,
  ) => { ref: PDFRef; matrix: [number, number, number, number, number, number] } | 'hidden' | null
  /**
   * Draw the open popups of notes and of text markups' notes (Flatten open note popups), over every
   * markup of the page; absent or false: only the icons and badges.
   */
  notePopups?: boolean
}

/** Draws `markups` (in drawing order) into `page`'s content. */
export async function flattenMarkups(
  doc: PDFDocument,
  page: PDFPage,
  markups: readonly PdfMarkup[],
  space: PageSpace,
  fontOf: ExportFontOf,
  document: PdfDocument,
  sources: FlattenSources = {},
): Promise<void> {
  if (!markups.length) return
  const ops = await flattenedMarkupOperators(doc, page, markups, space, fontOf, document, sources)
  // `newXObject` normalized the page: pdf-lib wrapped its existing content in `q … Q` then.
  page.node.addContentStream(doc.context.register(doc.context.contentStream(ops)))
}

/**
 * The operators that draw `markups` (in drawing order) in `space`'s user space, each appearance a
 * form XObject named in `page`'s resources; the caller places them (the flattened page's content,
 * or a board clip's page under its own matrix, `board-export-pdf.ts`).
 */
export async function flattenedMarkupOperators(
  doc: PDFDocument,
  page: PDFPage,
  markups: readonly PdfMarkup[],
  space: PageSpace,
  fontOf: ExportFontOf,
  document: PdfDocument,
  sources: FlattenSources = {},
): Promise<PDFOperator[]> {
  const ops: PDFOperator[] = []
  const shown: PdfMarkup[] = []
  for (const markup of markups) {
    const original = sources.originalAppearance?.(markup) ?? null
    if (original === 'hidden') continue
    shown.push(markup)
    if (original) {
      const name = page.node.newXObject('Markup', original.ref)
      ops.push(
        op('q'),
        op('cm', ...original.matrix.map((v) => PDFNumber.of(v))),
        op('Do', name),
        op('Q'),
      )
      continue
    }
    const { ref } = isMeasurementMarkup(markup)
      ? await measureDrawingAppearance(
          doc,
          await flattenedMeasurementDrawing(document, markup),
          markup.style,
          space,
          fontOf,
        )
      : await markupAppearance(
          doc,
          markup,
          space,
          fontOf,
          (await sources.pictureOf?.(markup)) ?? null,
          await loadedPlainLabelDrawing(document, markup),
        )
    const name = page.node.newXObject('Markup', ref)
    ops.push(op('q'), op('Do', name), op('Q'))
  }
  // Open note popups above the page's markups, as the page draws them (N15).
  if (sources.notePopups)
    for (const markup of shown) {
      const popup = await notePopupAppearance(doc, markup, space, fontOf)
      if (!popup) continue
      const name = page.node.newXObject('NotePopup', popup.ref)
      ops.push(op('q'), op('Do', name), op('Q'))
    }
  return ops
}
