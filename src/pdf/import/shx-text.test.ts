/**
 * AutoCAD's SHX text annotations: never imported as markups, left in the file by Export (once,
 * unchanged), and listed for the SHX text strokes.
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PDFDocument, PDFString } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { INTER_WOFF_FILES, type PdfFontSource } from '../../integrations/pdf/fonts'
import { exportPdfWithMarkups } from '../export/export-pdf'
import { importPdfAnnotations } from './index'
import { planPdfImport } from './import'
import { mapAnnotation } from './markups'
import { isShxTextAnnotation, shxTextBoxes, shxTextBoxesFromPdfJs } from './shx-text'
import { importDocument, MM, rawAnnotation, rawFile, rawPage, sequentialIds } from './test-fixtures'

const require = createRequire(import.meta.url)
const FONT_DIR = join(dirname(require.resolve('@fontsource/inter/package.json')), 'files')
const fonts: PdfFontSource = async (face) =>
  new Uint8Array(await readFile(join(FONT_DIR, INTER_WOFF_FILES[face])))

const box = { minX: 10, minY: 20, maxX: 40, maxY: 23 }
const shx = (fields = {}) =>
  rawAnnotation({
    subtype: 'Square',
    author: 'AutoCAD SHX Text',
    contents: '4" CW',
    flags: 64,
    rect: box,
    border: { width: 0, style: 'S', dash: null } as never,
    appearance: null,
    ...fields,
  })

describe('SHX text annotations at import', () => {
  it('keeps them as text, not rectangle markups', () => {
    expect(isShxTextAnnotation(shx())).toBe(true)
    expect(mapAnnotation(shx())).toEqual({ kept: 'text' })
    // Another rectangle, and a square that only shares the title's words, still import.
    expect(mapAnnotation(rawAnnotation({ subtype: 'Square', rect: box }))).toHaveProperty('mapped')
    expect(isShxTextAnnotation(shx({ subtype: 'FreeText' }))).toBe(false)
    expect(isShxTextAnnotation(shx({ author: 'AutoCAD SHX Text 2' }))).toBe(false)
  })

  it('plans no markup for them and counts them as kept text', () => {
    const plan = planPdfImport(
      importDocument(),
      rawFile([
        rawPage([shx(), shx({ contents: 'P-1' }), rawAnnotation({ subtype: 'Square', rect: box })]),
      ]),
      { newId: sequentialIds() },
    )
    expect(plan.markups.map((m) => m.kind)).toEqual(['rectangle'])
    expect(plan.summary.kept).toEqual([{ reason: 'text', subtype: 'Square', count: 2 }])
  })

  it('lists their boxes and strings from the import reader', () => {
    const page = rawPage([
      shx(),
      rawAnnotation({ subtype: 'Square', rect: box }),
      shx({ rect: null }),
    ])
    expect(shxTextBoxes(page)).toEqual([{ box, text: '4" CW' }])
  })

  it('lists their boxes and strings from pdf.js annotations, in page mm', () => {
    const frame = { view: [0, 0, 1224, 792], userUnit: 1 }
    const found = shxTextBoxesFromPdfJs(
      [
        {
          subtype: 'Square',
          rect: [72, 144, 216, 154],
          titleObj: { str: 'AutoCAD SHX Text' },
          contentsObj: { str: 'A1' },
        },
        { subtype: 'Square', rect: [0, 0, 10, 10], titleObj: { str: 'Bluebeam' } },
        { subtype: 'Link', rect: [0, 0, 10, 10], titleObj: { str: 'AutoCAD SHX Text' } },
        null,
      ],
      frame,
    )
    expect(found).toHaveLength(1)
    expect(found[0].text).toBe('A1')
    expect(found[0].box.minX).toBeCloseTo(72 * MM)
    expect(found[0].box.maxY).toBeCloseTo(154 * MM)
  })
})

/** A page with two AutoCAD SHX annotations (as 3A writes them) and one review rectangle. */
async function autocadSource(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const { context } = pdf
  const page = pdf.addPage([1224, 792])
  const add = (fields: Record<string, unknown>) =>
    page.node.addAnnot(
      context.register(context.obj({ Type: 'Annot', P: page.ref, ...fields } as never)),
    )
  for (const [rect, text] of [
    [[100, 100, 160, 108], '4" CW'],
    [[100, 120, 140, 128], 'P-1'],
  ] as const)
    add({
      Subtype: 'Square',
      Rect: [...rect],
      T: PDFString.of('AutoCAD SHX Text'),
      Contents: PDFString.of(text),
      F: 64,
      Border: [0, 0, 0],
    })
  add({
    Subtype: 'Square',
    Rect: [300, 300, 400, 360],
    NM: PDFString.of('sq-1'),
    T: PDFString.of('Reviewer'),
    F: 4,
    C: [1, 0, 0],
  })
  return pdf.save()
}

describe('SHX text annotations in a file', () => {
  it('imports only the review markup, and Export keeps the SHX annotations once, unchanged', async () => {
    const source = await autocadSource()
    const raw = await readPdfAnnotations(source)
    expect(shxTextBoxes(raw.pages[0]).map((b) => b.text)).toEqual(['4" CW', 'P-1'])
    const { document, summary } = await importPdfAnnotations(importDocument(), source, raw, {
      now: new Date('2026-10-23T10:00:00.000Z'),
      newId: sequentialIds('imp'),
    })
    expect(document.records.markups.map((m) => m.imported?.nm)).toEqual(['sq-1'])
    expect(summary.kept).toEqual([{ reason: 'text', subtype: 'Square', count: 2 }])

    const exported = await exportPdfWithMarkups(document, source, {
      mode: 'annotations',
      fonts,
      now: new Date('2026-10-23T12:00:00.000Z'),
    })
    const after = await readPdfAnnotations(exported)
    const shxBefore = raw.pages[0].annotations.filter(isShxTextAnnotation)
    const shxAfter = after.pages[0].annotations.filter(isShxTextAnnotation)
    expect(shxAfter.map((a) => a.serialized)).toEqual(shxBefore.map((a) => a.serialized))
    expect(after.pages[0].annotations.filter((a) => a.nm === 'sq-1')).toHaveLength(1)
    expect(after.pages[0].annotations).toHaveLength(3)
  })
})
