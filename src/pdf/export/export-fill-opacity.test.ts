/**
 * The line's and the fill's opacity in the export: `CA` the line's and `ca` the fill's in the
 * stream, as `/CA` and `/FillOpacity` on the annotation; what `f` paints in the line color, and a
 * pattern's lines, in states of their own.
 */
import {
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFNumber,
  type PDFRef,
  StandardFonts,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import {
  testMarkup,
  testRectangle,
  testTextBox,
  markupHistory,
  T0,
} from '../commands/test-fixtures'
import { mapAnnotation } from '../import/markups'
import { importDocument } from '../import/test-fixtures'
import { type PdfFillPattern, type PdfMarkup, defaultMarkupStyle } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import { markupAppearance, measureDrawingAppearance } from './appearance'
import { exportPdfWithMarkups } from './export-pdf'
import { countSymbolDrawing, type MeasureDrawing } from './measurement-drawing'
import { pageSpace } from './page-space'
import type { PdfCustomColumn } from '../model/markups-list'
import { customColumnDict } from './columns'
import { exportTestFonts as fonts } from './test-fixtures'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { seamCutMutation } from '../commands/seam-items'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'

const N = PDFName.of
const A4 = { view: [0, 0, 595.28, 841.89], userUnit: 1 } as const
const noFonts = () => Promise.reject(new Error('No text expected'))
const FADE = { opacity: 0.8, fillOpacity: 0.4 }
const HATCH: PdfFillPattern = {
  pattern: 'diagonal',
  color: '#0000ff',
  spacingMm: 2,
  angleDeg: 0,
  units: 'paper',
}

function formOf(doc: PDFDocument, ref: PDFRef) {
  const stream = doc.context.lookup(ref) as PDFContentStream
  const content = new TextDecoder('latin1').decode(stream.getUnencodedContents())
  const states = stream.dict.lookup(N('Resources'), PDFDict).lookupMaybe(N('ExtGState'), PDFDict)
  const value = (name: string, key: string) =>
    (states?.lookupMaybe(N(name), PDFDict)?.lookup(N(key)) as PDFNumber | undefined)?.asNumber()
  return { content, value, state: (name: string) => states?.lookupMaybe(N(name), PDFDict) }
}

async function appearanceOf(markup: PdfMarkup) {
  const doc = await PDFDocument.create()
  const { ref } = await markupAppearance(doc, markup, pageSpace(A4), noFonts)
  return formOf(doc, ref)
}

const faded = (markup: PdfMarkup, style: Partial<PdfMarkup['style']> = {}): PdfMarkup =>
  ({ ...markup, style: { ...markup.style, ...FADE, ...style } }) as PdfMarkup

const arrow = (fillColor: string | null) =>
  faded(
    testMarkup('arrow', {
      start: { x: 20, y: 20 },
      end: { x: 80, y: 20 },
      lineEnds: ['none', 'closed'],
    }),
    { strokeColor: '#ff0000', fillColor },
  )

describe('opacity states of a markup’s appearance', () => {
  it('sets CA to the line’s and ca to the fill’s', async () => {
    const markup = faded(testRectangle('r'), { strokeColor: '#ff0000', fillColor: '#00ff00' })
    const { value, content } = await appearanceOf(markup)
    expect(value('GS0', 'CA')).toBe(0.8)
    expect(value('GS0', 'ca')).toBe(0.4)
    expect(content.indexOf('/GS0 gs')).toBeLessThan(content.indexOf('0 1 0 rg'))
  })

  it('writes one state, the same as before, while the two are equal', async () => {
    const { value, state, content } = await appearanceOf(
      faded(testRectangle('r'), { fillColor: '#00ff00', opacity: 0.5, fillOpacity: 0.5 }),
    )
    expect(value('GS0', 'CA')).toBe(0.5)
    expect(value('GS0', 'ca')).toBe(0.5)
    expect(state('GS1')).toBeUndefined()
    expect(state('GS2')).toBeUndefined()
    expect(content.match(/ gs/g)).toHaveLength(1)
  })

  it('needs a state for a faded fill under a solid line', async () => {
    const markup = { ...testRectangle('r') }
    markup.style = { ...markup.style, fillColor: '#00ff00', opacity: 1, fillOpacity: 0.3 }
    const { value } = await appearanceOf(markup)
    expect(value('GS0', 'CA')).toBe(1)
    expect(value('GS0', 'ca')).toBe(0.3)
  })

  it('writes no state for a solid markup', async () => {
    const markup = { ...testRectangle('r') }
    markup.style = { ...markup.style, fillColor: '#00ff00', opacity: 1, fillOpacity: 1 }
    expect((await appearanceOf(markup)).content).not.toContain(' gs')
  })

  it('paints a fill in the line color with ca the line’s', async () => {
    const { value, content } = await appearanceOf(arrow(null))
    expect(value('GS1', 'ca')).toBe(0.8)
    expect(value('GS1', 'CA')).toBe(0.8)
    const head = content.indexOf('1 0 0 rg')
    expect(content.lastIndexOf('/GS1 gs', head)).toBeGreaterThan(-1)
  })

  it('paints an arrowhead in the fill color with ca the line’s: an arrow has no Fill row', async () => {
    const { value, content } = await appearanceOf(arrow('#00ff00'))
    expect(value('GS1', 'ca')).toBe(0.8)
    expect(content.lastIndexOf('/GS1 gs', content.indexOf('0 1 0 rg'))).toBeGreaterThan(-1)
  })

  it('strokes a fill pattern at the fill’s opacity, the line after it at the line’s', async () => {
    const markup = faded(testRectangle('r'), {
      strokeColor: '#ff0000',
      fillColor: '#00ff00',
      fillPattern: HATCH,
    })
    const { value, content } = await appearanceOf(markup)
    expect(value('GS2', 'CA')).toBe(0.4)
    expect(value('GS2', 'ca')).toBe(0.4)
    const hatch = content.indexOf('0 0 1 RG')
    const border = content.indexOf('1 0 0 RG')
    expect(content.lastIndexOf('/GS2 gs', hatch)).toBeGreaterThan(-1)
    expect(content.slice(hatch, border)).toContain('/GS1 gs')
  })

  it('draws a text box’s text in the full state, its box in the markup’s (LB27)', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const box = faded(testTextBox('t'), { fillColor: '#00ff00' })
    const { ref } = await markupAppearance(doc, box, pageSpace(A4), async () => font)
    const { value, content } = formOf(doc, ref)
    expect(value('GS0', 'ca')).toBe(0.4)
    expect(value('GSL', 'ca')).toBe(1)
    expect(value('GSL', 'CA')).toBe(1)
    expect(content.indexOf('/GSL gs')).toBeLessThan(content.indexOf('BT'))
    expect(content.indexOf('0 1 0 rg')).toBeLessThan(content.indexOf('/GSL gs'))
  })

  it('keeps multiply in each state of a highlight', async () => {
    const quad = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 40, y: 14 },
      { x: 10, y: 14 },
    ]
    const highlight = faded(
      testMarkup('text-markup', { variant: 'highlight', quads: [quad], text: 'x' } as never),
    )
    const { state, value } = await appearanceOf(highlight)
    expect(value('GS1', 'ca')).toBe(0.8)
    expect(state('GS0')?.lookup(N('BM'))).toBe(N('Multiply'))
    expect(state('GS1')?.lookup(N('BM'))).toBe(N('Multiply'))
  })
})

describe('opacity states of a measurement’s appearance', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ]
  const drawing: MeasureDrawing = {
    fills: [
      { rings: [square], color: '#00ff00' },
      { rings: [square], color: '#ff0000', line: true },
    ],
    patterns: [{ rings: [square], pattern: HATCH }],
    strokes: [{ points: square, closed: true, widthMm: 1, patterned: false, color: '#ff0000' }],
    texts: [],
  }

  it('paints the fill at ca, an end mark at the line’s, the pattern at the fill’s', async () => {
    const doc = await PDFDocument.create()
    const look = { ...FADE, linePattern: 'solid' as const }
    const { ref } = await measureDrawingAppearance(doc, drawing, look, pageSpace(A4), noFonts)
    const { value, content } = formOf(doc, ref)
    expect(value('GS0', 'CA')).toBe(0.8)
    expect(value('GS0', 'ca')).toBe(0.4)
    expect(value('GS1', 'ca')).toBe(0.8)
    expect(value('GS2', 'CA')).toBe(0.4)
    const order = ['/GS0 gs', '0 1 0 rg', '/GS1 gs', '1 0 0 rg', '/GS2 gs', '0 0 1 RG']
    const at = order.map((text) => content.indexOf(text))
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})

describe('a count symbol’s export (FO3)', () => {
  it('paints the symbol at the line’s opacity whatever its fill, as the canvas', async () => {
    const style = { ...defaultMarkupStyle('rectangle'), ...FADE, fillColor: '#00ff00' }
    const drawing = countSymbolDrawing({ x: 20, y: 20 }, 'square', 4, style)
    expect(drawing.fills.every((fill) => fill.line)).toBe(true)
    const doc = await PDFDocument.create()
    const look = { ...FADE, linePattern: 'solid' as const }
    const { ref } = await measureDrawingAppearance(doc, drawing, look, pageSpace(A4), noFonts)
    const { value, content } = formOf(doc, ref)
    expect(value('GS1', 'ca')).toBe(0.8)
    expect(content.lastIndexOf('/GS1 gs', content.indexOf('0 1 0 rg'))).toBeGreaterThan(-1)
  })
})

describe('annotation keys and the round trip (Bluebeam’s)', () => {
  const source = async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage([1224, 792])
    return pdf.save()
  }

  it('writes /CA and /FillOpacity, and reads both back', async () => {
    const filled = faded(testRectangle('f'), { fillColor: '#00ff00' })
    const open = faded(testRectangle('o'), { fillColor: null })
    const document = importDocument(1)
    document.records.markups = [filled, open].map((m) => ({ ...m, pageId: document.pages[0].id }))
    expect(pdfDocumentErrors(document)).toEqual([])
    const bytes = await exportPdfWithMarkups(document, await source(), {
      mode: 'annotations',
      fonts: async () => new Uint8Array(),
      now: new Date('2026-10-30T12:00:00.000Z'),
    })
    const pdf = await PDFDocument.load(bytes)
    const dicts = pdf
      .getPage(0)
      .node.Annots()!
      .asArray()
      .map((ref) => pdf.context.lookup(ref, PDFDict))
    const number = (dict: PDFDict, key: string) =>
      (dict.lookup(N(key)) as PDFNumber | undefined)?.asNumber()
    expect(number(dicts[0], 'CA')).toBe(0.8)
    expect(number(dicts[0], 'FillOpacity')).toBe(0.4)
    expect(number(dicts[1], 'CA')).toBe(0.8)
    expect(dicts[1].has(N('FillOpacity'))).toBe(false)

    const read = await readPdfAnnotations(bytes)
    const raw = read.pages[0].annotations[0]
    expect(mapAnnotation(raw)).toMatchObject({ mapped: { style: FADE } })
  })

  it('writes an arrow’s /FillOpacity as its head is drawn, at the line’s', async () => {
    const document = importDocument(1)
    document.records.markups = [{ ...arrow('#00ff00'), pageId: document.pages[0].id } as PdfMarkup]
    expect(pdfDocumentErrors(document)).toEqual([])
    const bytes = await exportPdfWithMarkups(document, await source(), {
      mode: 'annotations',
      fonts: async () => new Uint8Array(),
      now: new Date('2026-10-30T12:00:00.000Z'),
    })
    const pdf = await PDFDocument.load(bytes)
    const [ref] = pdf.getPage(0).node.Annots()!.asArray()
    const dict = pdf.context.lookup(ref, PDFDict)
    expect((dict.lookup(N('FillOpacity')) as PDFNumber).asNumber()).toBe(0.8)
    expect((dict.lookup(N('CA')) as PDFNumber).asNumber()).toBe(0.8)
  })

  it('takes a default style’s two values as equal', () => {
    const { opacity, fillOpacity } = defaultMarkupStyle('rectangle')
    expect(fillOpacity).toBe(opacity)
  })
})

describe('export-formula-columns', () => {
  describe('formula columns on export (pdf-zone-properties-and-rules.md, Q6)', () => {
    it('writes plain arithmetic as a Bluebeam formula and other formulas as numbers', async () => {
      const doc = await PDFDocument.create()
      const columns: PdfCustomColumn[] = [
        { id: 'a', name: 'Forms', kind: 'formula', expression: '[Length] * 2', decimals: 1 },
        { id: 'b', name: 'Band', kind: 'formula', expression: "if([Length] > 10', 1, 2)" },
      ]
      const [plain, conditional] = columns.map((column, i) =>
        customColumnDict(doc, column, i, columns),
      )
      expect(plain.get(PDFName.of('Subtype'))).toBe(PDFName.of('Formula'))
      expect((plain.get(PDFName.of('Expression')) as PDFString).decodeText()).toBe('[Length] * 2')
      expect(conditional.get(PDFName.of('Subtype'))).toBe(PDFName.of('Number'))
      expect(conditional.get(PDFName.of('Expression'))).toBeUndefined()
    })
  })
})

describe('export-seam-items', () => {
  const cell = (key: string, pageId: string, minX: number, shift: number): SeamCell => ({
    key,
    documentId: 'doc-1',
    pageId,
    sheetNumber: pageId,
    polygon: [
      { x: minX, y: 0 },
      { x: minX + 100, y: 0 },
      { x: minX + 100, y: 100 },
      { x: minX, y: 100 },
    ],
    holes: [],
    toGrid: (p) => ({ x: p.x + shift, y: p.y }),
    toPage: (p) => ({ x: p.x - shift, y: p.y }),
  })

  const frame: SeamFrame = {
    groupId: 'g',
    activeKey: 'a',
    cells: [cell('a', 'page-1', 0, 0), cell('b', 'page-2', 100, 100)],
  }

  describe('a linked item in an export', () => {
    it('is an ordinary measured polygon on each page', async () => {
      const start = structuredClone(markupHistory().document)
      for (const pageId of ['page-1', 'page-2'])
        start.records.calibrations.push(
          createCalibration(
            {
              pageId,
              ratio: 100,
              source: { kind: 'preset', presetId: 'one' },
              format: defaultMeasureFormat('metric'),
            },
            () => `scale-${pageId}`,
          ),
        )
      const history = new PdfHistory(start)
      const area = createMeasurementMarkup(
        start,
        {
          kind: 'measure-area',
          pageId: 'page-1',
          author: 'Ann',
          at: T0,
          geometry: {
            loops: [
              [
                { x: 60, y: 10 },
                { x: 150, y: 10 },
                { x: 150, y: 50 },
                { x: 60, y: 50 },
              ],
            ],
          },
        },
        () => 'drawn',
      ) as PdfMarkup
      const result = runPdfCommand(history, seamCutMutation(addMarkupsMutation([area]), frame))
      expect(result.status).toBe('committed')

      const pdf = await PDFDocument.create()
      pdf.addPage([595, 842])
      pdf.addPage([283, 283])
      const bytes = await pdf.save()
      const out = await exportPdfWithMarkups(history.document, bytes, {
        mode: 'annotations',
        fonts,
      })
      expect((await PDFDocument.load(out)).getPageCount()).toBe(2)
      const file = await readPdfAnnotations(out)
      const polygons = file.pages.map((page) =>
        page.annotations.filter((each) => each.subtype === 'Polygon'),
      )
      expect(polygons.map((list) => list.length)).toEqual([1, 1])
    }, 30_000)
  })
})
