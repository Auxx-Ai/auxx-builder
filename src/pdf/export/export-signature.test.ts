/**
 * Export of placed signatures: a `/Stamp` annotation whose appearance stream draws the art's paths
 * (or the picture), `/Subj` Signature or Initials, never a signature field; flattened, the same
 * form drawn into the page; and an exported signature imports again as a custom stamp with its
 * appearance kept.
 */
import {
  decodePDFRawStream,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  type PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { exportTestFonts as fonts } from './test-fixtures'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { testMarkup } from '../commands/test-fixtures'
import { importPdfAnnotations } from '../import'
import { importDocument, sequentialIds } from '../import/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  type PdfSignatureMarkRole,
  type PdfSignatureStampSource,
  type PdfVectorArt,
  SIGNATURE_SUBJECTS,
} from '../model/stamp'
import { pdfDocumentErrors } from '../model/validation'
import { exportPdfWithMarkups } from './export-pdf'
import type { PdfMarkupExportOptions } from './options'

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

const DRAWN: PdfVectorArt = {
  paint: 'stroke',
  width: 100,
  height: 20,
  strokeWidth: 2,
  // The ink, with half the stroke width around it, lies inside the art's box.
  paths: [
    [5, 5, 50, 15, 95, 5],
    [50, 8, 50, 8],
  ],
}
/** An "o" with its counter and a bar. */
const TYPED: PdfVectorArt = {
  paint: 'fill',
  width: 100,
  height: 50,
  shapes: [
    [
      [0, 0, 0, 50, 40, 50, 40, 0],
      [10, 10, 30, 10, 30, 40, 10, 40],
    ],
    [[60, 0, 100, 0, 100, 10, 60, 10]],
  ],
}

const signature = (
  id: string,
  art: PdfSignatureStampSource['art'],
  mark: PdfSignatureMarkRole,
  x: number,
  pageId: string,
): PdfMarkup => {
  const markup = testMarkup(
    'stamp',
    {
      box: { center: { x, y: 100 }, widthMm: 50, heightMm: 20, rotationDeg: 15 },
      source: { kind: 'signature', name: 'Ann Lee', mark, art },
    },
    id,
    pageId,
  )
  return {
    ...markup,
    subject: SIGNATURE_SUBJECTS[mark],
    style: { ...markup.style, strokeColor: '#0000ff', opacity: 0.8 },
  }
}

async function fixture(): Promise<{ source: Uint8Array; document: PdfDocument }> {
  const target = await PDFDocument.create()
  target.addPage([1224, 792])
  const source = await target.save()
  const document = importDocument(1)
  const page = document.pages[0].id
  document.records.markups = [
    signature('drawn', DRAWN, 'signature', 80, page),
    signature('typed', TYPED, 'initials', 160, page),
    signature(
      'picture',
      { assetId: 'f'.repeat(64), mediaType: 'image/png' },
      'signature',
      240,
      page,
    ),
  ]
  return { source, document }
}

const options = (overrides: Partial<PdfMarkupExportOptions> = {}): PdfMarkupExportOptions => ({
  mode: 'annotations',
  fonts,
  now: new Date('2026-10-12T12:00:00.000Z'),
  assetBytes: async (id) => (id === 'f'.repeat(64) ? PNG : null),
  ...overrides,
})

const text = (dict: PDFDict, key: string) =>
  (dict.lookup(PDFName.of(key)) as PDFString | undefined)?.decodeText()

/** A stream's operators as text. */
const contentOf = (stream: PDFStream): string =>
  new TextDecoder('latin1').decode(
    stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents(),
  )

/** Nothing in the file is, or claims, a digital signature: no `/Sig`, no signature field. */
function expectNoDigitalSignature(bytes: Uint8Array, pdf: PDFDocument) {
  const raw = new TextDecoder('latin1').decode(bytes)
  expect(raw).not.toMatch(/\/Sig(?![A-Za-z])/)
  expect(raw).not.toMatch(/\/FT\s*\/Sig/)
  expect(raw).not.toContain('/ByteRange')
  // Dictionaries written into object streams do not show in the raw bytes: walk them too.
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    const dict =
      object instanceof PDFDict ? object : object instanceof PDFStream ? object.dict : null
    if (!dict) continue
    const names = ['FT', 'Type', 'Subtype'].map((key) => dict.get(PDFName.of(key)))
    expect(names).not.toContain(PDFName.of('Sig'))
    expect(names).not.toContain(PDFName.of('Widget'))
    expect(names).not.toContain(PDFName.of('DocTimeStamp'))
    expect(dict.has(PDFName.of('SigFlags'))).toBe(false)
    expect(dict.has(PDFName.of('ByteRange'))).toBe(false)
  }
  expect(pdf.catalog.has(PDFName.of('Perms'))).toBe(false)
}

describe('signatures exported as annotations', () => {
  it('writes a /Stamp with the art as paths, its subject and opacity, and no /Sig', async () => {
    const { source, document } = await fixture()
    expect(pdfDocumentErrors(document)).toEqual([])
    const bytes = await exportPdfWithMarkups(document, source, options())
    const pdf = await PDFDocument.load(bytes)
    expectNoDigitalSignature(bytes, pdf)
    const dicts = pdf
      .getPage(0)
      .node.Annots()
      ?.asArray()
      .map((ref) => pdf.context.lookup(ref, PDFDict)) as PDFDict[]
    expect(dicts).toHaveLength(3)
    const of = (nm: string) => dicts.find((d) => text(d, 'NM') === nm) as PDFDict
    const appearance = (nm: string) =>
      of(nm).lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'), PDFStream)
    for (const nm of ['drawn', 'typed', 'picture']) {
      const dict = of(nm)
      expect(dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Stamp'))
      // No standard stamp's name, no snapshot intent, no form field keys.
      expect(dict.has(PDFName.of('Name'))).toBe(false)
      expect(dict.has(PDFName.of('IT'))).toBe(false)
      expect(dict.has(PDFName.of('FT'))).toBe(false)
      expect(dict.has(PDFName.of('V'))).toBe(false)
      expect(text(dict, 'T')).toBe('Ann')
      expect(dict.lookup(PDFName.of('CA'), PDFNumber).asNumber()).toBe(0.8)
    }
    expect(text(of('drawn'), 'Subj')).toBe('Signature')
    expect(text(of('typed'), 'Subj')).toBe('Initials')

    // Drawn: two stroked open paths, round caps and joins, the scaled width (2 × 20 mm ÷ 20), blue.
    const drawn = contentOf(appearance('drawn'))
    expect(drawn).toContain('1 J')
    expect(drawn).toContain('1 j')
    expect(drawn).toContain('0 0 1 RG')
    expect(drawn).toMatch(/^5\.669\d* w$/m)
    expect(drawn.match(/ m$/gm)).toHaveLength(2)
    expect(drawn.match(/ l$/gm)).toHaveLength(3)
    expect(drawn.match(/^S$/gm)).toHaveLength(2)
    expect(drawn).not.toMatch(/^(f|f\*|h|Do)$/m)
    expect(drawn).toContain('/GS0 gs')

    // Typed: the "o" as one path of two closed rings, then the bar; nonzero `f`, never `f*`.
    const typed = contentOf(appearance('typed'))
    expect(typed).toContain('0 0 1 rg')
    expect(typed.match(/ m$/gm)).toHaveLength(3)
    expect(typed.match(/^h$/gm)).toHaveLength(3)
    expect(typed.match(/^f$/gm)).toHaveLength(2)
    expect(typed).not.toMatch(/^(f\*|S)$/m)
    expect(typed.replace(/[\d.\- ]+ [ml]\n/g, '').match(/^(h|f)$/gm)).toEqual([
      ...['h', 'h', 'f'],
      ...['h', 'f'],
    ])

    // A picture: the image drawn over the box, no paths.
    const picture = appearance('picture')
    const xobjects = picture.dict
      .lookup(PDFName.of('Resources'), PDFDict)
      .lookup(PDFName.of('XObject'), PDFDict)
    const image = xobjects.lookup(PDFName.of('Pic0'), PDFStream)
    expect(image.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Image'))
    expect(contentOf(picture)).toContain('/Pic0 Do')
    expect(contentOf(picture)).not.toMatch(/ [ml]$/m)
  })

  it('draws a vector signature without a stroke color in black', async () => {
    const { source, document } = await fixture()
    document.records.markups = document.records.markups
      .slice(0, 2)
      .map((m) => ({ ...m, style: { ...m.style, strokeColor: null } }))
    const pdf = await PDFDocument.load(await exportPdfWithMarkups(document, source, options()))
    const streams = pdf
      .getPage(0)
      .node.Annots()
      ?.asArray()
      .map((ref) =>
        contentOf(
          pdf.context
            .lookup(ref, PDFDict)
            .lookup(PDFName.of('AP'), PDFDict)
            .lookup(PDFName.of('N'), PDFStream),
        ),
      ) as string[]
    expect(streams[0]).toContain('0 0 0 RG')
    expect(streams[1]).toContain('0 0 0 rg')
  })

  it('comes back as a custom stamp with its appearance kept', async () => {
    const { source, document } = await fixture()
    const bytes = await exportPdfWithMarkups(document, source, options())
    const raw = await readPdfAnnotations(bytes)
    const again = await importPdfAnnotations(importDocument(1), bytes, raw, {
      newId: sequentialIds('again'),
    })
    expect(pdfDocumentErrors(again.document)).toEqual([])
    const markups = again.document.records.markups
    expect(markups.map((m) => [m.kind, m.subject, m.imported?.nm])).toEqual([
      ['stamp', 'Signature', 'drawn'],
      ['stamp', 'Initials', 'typed'],
      ['stamp', 'Signature', 'picture'],
    ])
    const stored = new Map(again.assets.map((asset) => [asset.assetId, asset]))
    for (const markup of markups) {
      if (markup.kind !== 'stamp') throw new Error(markup.kind)
      const { source: stampSource, box } = markup.geometry
      // Its color is fixed now: the look is the kept appearance, a one-page PDF.
      expect(stampSource).toMatchObject({
        kind: 'custom',
        name: markup.subject,
        mediaType: 'application/pdf',
      })
      if (stampSource.kind !== 'custom') continue
      const asset = stored.get(stampSource.assetId)
      expect(asset?.mediaType).toBe('application/pdf')
      expect((await PDFDocument.load(asset!.bytes)).getPageCount()).toBe(1)
      expect(markup.style.opacity).toBeCloseTo(0.8, 6)
      expect(box.center.y).toBeCloseTo(100, 0)
    }
  })
})

describe('signatures flattened', () => {
  it('draws each signature into the page as a form of paths and adds no annotation', async () => {
    const { source, document } = await fixture()
    const bytes = await exportPdfWithMarkups(document, source, options({ mode: 'flattened' }))
    const pdf = await PDFDocument.load(bytes)
    expectNoDigitalSignature(bytes, pdf)
    const page = pdf.getPage(0)
    expect(page.node.Annots()?.size() ?? 0).toBe(0)
    const xobjects = page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict)
    const forms = (xobjects?.keys() ?? []).map((key) => xobjects!.lookup(key, PDFStream))
    expect(forms).toHaveLength(3)
    const [drawn, typed, picture] = forms.map(contentOf)
    expect(drawn.match(/^S$/gm)).toHaveLength(2)
    expect(drawn).toContain('1 J')
    expect(typed.match(/^f$/gm)).toHaveLength(2)
    expect(typed.match(/^h$/gm)).toHaveLength(3)
    expect(picture).toContain('/Pic0 Do')
  })
})
