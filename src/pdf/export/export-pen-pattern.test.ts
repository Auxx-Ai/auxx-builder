/**
 * The pen's line pattern: the pen shows the pattern field in its tool bar, the Inspector, the
 * selection bar and the markup type editor, is drawn dashed per pattern and exports its `Ink` with
 * `/BS /S /D` and the dash, which imports back; the highlighter stays solid.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import { importPdfAnnotations } from '../import'
import { importDocument, sequentialIds } from '../import/test-fixtures'
import { LINE_PATTERN_MARKUP_KINDS, markupFieldStates } from '../inspector/markup-fields'
import { markupDrawing } from '../markups/geometry/drawing'
import type { PdfMarkup } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import { memoryMarkupStyleDefaults, type PdfToolContext } from '../tools/common'
import { PDF_SHAPE_TOOLS, shapeStatusRow } from '../tools/shapes'
import { stackPages } from '../view/page-layout'
import { exportPdfWithMarkups } from './export-pdf'

const STROKES = [
  [
    { x: 20, y: 20 },
    { x: 60, y: 40 },
    { x: 100, y: 20 },
  ],
]

const ink = (kind: 'pen' | 'highlighter', id: string, pageId = 'page-1'): PdfMarkup => {
  const markup = testMarkup(kind, { strokes: STROKES }, id, pageId)
  return { ...markup, style: { ...markup.style, lineWidthMm: 1, linePattern: 'dashed' } }
}

describe('the pen has a line pattern, the highlighter does not', () => {
  it('lists the pen, not the highlighter, among the kinds with a pattern', () => {
    expect(LINE_PATTERN_MARKUP_KINDS.has('pen')).toBe(true)
    expect(LINE_PATTERN_MARKUP_KINDS.has('highlighter')).toBe(false)
  })

  it('shows the pattern in the Inspector (and selection bar) for pens only', () => {
    expect(markupFieldStates([ink('pen', 'a')])!.linePattern).toMatchObject({
      value: 'dashed',
      mixed: false,
    })
    expect(markupFieldStates([ink('highlighter', 'b')])!.linePattern).toBeNull()
  })

  it('shows the pattern in the pen tool bar only', () => {
    const document = markupHistory().document
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
      newId: () => 'v1',
    }
    const lineField = (kind: 'pen' | 'highlighter') =>
      shapeStatusRow(PDF_SHAPE_TOOLS[kind].begin(context)).row?.fields.find(
        (field) => field.kind === 'line-style',
      ) as { pattern: unknown } | undefined
    expect(lineField('pen')?.pattern).not.toBeNull()
    expect(lineField('highlighter')?.pattern).toBeNull()
  })

  it('draws pen strokes patterned and highlighter strokes solid', () => {
    expect(markupDrawing(ink('pen', 'a')).strokes.map((s) => s.patterned)).toEqual([true])
    expect(markupDrawing(ink('highlighter', 'b')).strokes.map((s) => s.patterned)).toEqual([false])
  })
})

describe('export and import of a dashed pen', () => {
  it('writes /BS /S /D with the dash for the pen, solid for the highlighter, and reads it back', async () => {
    const target = await PDFDocument.create()
    target.addPage([612, 792])
    const source = await target.save()
    const document = importDocument(1)
    const page = document.pages[0].id
    document.records.markups = [ink('pen', 'pen', page), ink('highlighter', 'hl', page)]
    expect(pdfDocumentErrors(document)).toEqual([])

    const bytes = await exportPdfWithMarkups(document, source, {
      mode: 'annotations',
      // No text is drawn: no font is read.
      fonts: async () => new Uint8Array(),
      now: new Date('2026-10-26T12:00:00.000Z'),
    })
    const pdf = await PDFDocument.load(bytes)
    const dicts = pdf
      .getPage(0)
      .node.Annots()!
      .asArray()
      .map((ref) => pdf.context.lookup(ref, PDFDict))
    expect(dicts.map((d) => d.lookup(PDFName.of('Subtype')))).toEqual([
      PDFName.of('Ink'),
      PDFName.of('Ink'),
    ])
    const border = (d: PDFDict) => d.lookup(PDFName.of('BS'), PDFDict)
    const [pen, highlighter] = dicts.map(border)
    expect(pen.lookup(PDFName.of('S'))).toBe(PDFName.of('D'))
    const dash = pen.lookup(PDFName.of('D'), PDFArray).asArray() as PDFNumber[]
    expect(dash.length).toBeGreaterThan(0)
    expect(dash.every((v) => v.asNumber() > 0)).toBe(true)
    expect(highlighter.lookup(PDFName.of('S'))).toBe(PDFName.of('S'))
    expect(highlighter.has(PDFName.of('D'))).toBe(false)

    const raw = await readPdfAnnotations(bytes)
    const again = await importPdfAnnotations(importDocument(1), bytes, raw, {
      newId: sequentialIds('again'),
    })
    const byKind = Object.fromEntries(
      again.document.records.markups.map((m) => [m.kind, m.style.linePattern]),
    )
    expect(byKind).toEqual({ pen: 'dashed', highlighter: 'solid' })
  })
})
