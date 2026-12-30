/** A label ignores its markup's opacity in the export's appearances. */
import {
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFNumber,
  type PDFRef,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { testLine } from '../commands/test-fixtures'
import { defaultMarkupStyle, type PdfMarkup } from '../model/markup'
import { markupAppearance, measureDrawingAppearance } from './appearance'
import type { MeasureDrawing } from './measurement-drawing'
import { pageSpace } from './page-space'

const N = PDFName.of
const A4 = { view: [0, 0, 595.28, 841.89], userUnit: 1 } as const
const noFonts = () => Promise.reject(new Error('No text expected'))
const square = (x: number) => [
  { x, y: 0 },
  { x: x + 10, y: 0 },
  { x: x + 10, y: 10 },
  { x, y: 10 },
]

/** What a form draws, and the `ca` of a graphics state of it. */
function formOf(doc: PDFDocument, ref: PDFRef) {
  const stream = doc.context.lookup(ref) as PDFContentStream
  const content = new TextDecoder('latin1').decode(stream.getUnencodedContents())
  const states = stream.dict.lookup(N('Resources'), PDFDict).lookupMaybe(N('ExtGState'), PDFDict)
  const state = (name: string) => states?.lookupMaybe(N(name), PDFDict)
  return { content, state }
}
const ca = (state: PDFDict | undefined) => (state!.lookup(N('ca')) as PDFNumber).asNumber()

const drawing: MeasureDrawing = {
  fills: [
    { rings: [square(0)], color: '#ff0000' },
    { rings: [square(20)], color: '#00ff00', label: true },
  ],
  strokes: [
    {
      points: square(0),
      closed: true,
      widthMm: 1,
      patterned: false,
      color: '#ff0000',
    },
    {
      points: square(20).slice(0, 2),
      closed: false,
      widthMm: 1,
      patterned: false,
      color: '#00ff00',
      label: true,
    },
  ],
  texts: [],
}

describe('labels at full opacity in the export (LB27)', () => {
  it('draws a measurement’s shape faded and its label over it, solid', async () => {
    const doc = await PDFDocument.create()
    const look = { opacity: 0.5, fillOpacity: 0.5, linePattern: 'solid' as const }
    const { ref } = await measureDrawingAppearance(doc, drawing, look, pageSpace(A4), noFonts)
    const { content, state } = formOf(doc, ref)
    expect(ca(state('GS0'))).toBe(0.5)
    expect(ca(state('GSL'))).toBe(1)
    const shape = content.indexOf('1 0 0 RG')
    const reset = content.indexOf('/GSL gs')
    const label = content.indexOf('0 1 0 rg')
    expect(content.indexOf('/GS0 gs')).toBeLessThan(shape)
    expect(shape).toBeLessThan(reset)
    expect(reset).toBeLessThan(label)
  })

  it('needs no second state for a solid measurement', async () => {
    const doc = await PDFDocument.create()
    const look = { opacity: 1, fillOpacity: 1, linePattern: 'solid' as const }
    const { ref } = await measureDrawingAppearance(doc, drawing, look, pageSpace(A4), noFonts)
    const { content, state } = formOf(doc, ref)
    expect(content).not.toContain(' gs')
    expect(state('GSL')).toBeUndefined()
  })

  it('leaves a plain markup’s faded state before its label’s form', async () => {
    const doc = await PDFDocument.create()
    const markup = {
      ...testLine('l'),
      style: { ...defaultMarkupStyle('line'), opacity: 0.4, fillOpacity: 0.4 },
    } as PdfMarkup
    const { ref } = await markupAppearance(doc, markup, pageSpace(A4), noFonts, null, {
      fills: [{ rings: [square(20)], color: '#00ff00', label: true }],
      strokes: [],
      texts: [],
    })
    const { content, state } = formOf(doc, ref)
    expect(ca(state('GS0'))).toBe(0.4)
    expect(ca(state('GSL'))).toBe(1)
    expect(state('GSL')?.lookup(N('BM'))).toBe(N('Normal'))
    expect(content.indexOf('/GSL gs')).toBeLessThan(content.indexOf('/Lbl0 Do'))
  })
})
