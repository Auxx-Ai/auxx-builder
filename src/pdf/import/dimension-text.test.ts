/**
 * A dimension's label through export and import (labels as text since pdf-labels.md `LB-1`): the
 * export draws and writes the label as shown and keeps the measurement; reopened with the Auxx
 * data, every label comes back as it was; read from the annotations alone (as from another app),
 * contents that wrap the value become a label with the value, other contents a label without it
 * (with its stale reference), and a value written another way stays the value.
 */
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import type { PdfLabelReference } from '../model/label-text'
import { reopen, saveWithAuxx } from './auxx-test-fixtures'
import {
  contentsLabelText,
  CONTENTS_QUANTITY_NAMES,
  dimensionTextFromContents,
} from './dimension-text'
import { CONTENT_QUANTITY_NAMES, measurementContents } from '../export/measurements'
import { planPdfImport } from './import'
import { sequentialIds } from './test-fixtures'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48

async function sourcePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.addPage([792, 612])
  return pdf.save()
}

function documentOf(calibrated: boolean): PdfDocument {
  let n = 0
  const document = createPdfDocument(
    {
      assetId: 'a'.repeat(64),
      fileName: 'Plan.pdf',
      byteLength: 1,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 279.4, heightMm: 215.9, rotation: 0 }],
    },
    () => `id-${++n}`,
  )
  document.documentId = 'doc-dims'
  document.pages[0].id = 'page-1'
  if (calibrated)
    document.records.calibrations = [
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 48,
          source: { kind: 'preset', presetId: 'arch-48' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'cal-1',
      ),
    ]
  return document
}

function add<K extends PdfMeasurementKind>(
  document: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  id: string,
  label?: string,
  labelReference?: PdfLabelReference,
): void {
  const markup = createMeasurementMarkup(
    document,
    {
      kind,
      pageId: 'page-1',
      geometry,
      author: 'Ann',
      at: '2026-10-21T08:00:00.000Z',
      ...(label !== undefined ? { label } : {}),
    },
    () => id,
  )
  if (labelReference) (markup as PdfMeasurementMarkup).labelReference = labelReference
  document.records.markups.push(markup)
}

const line = (y: number) => ({ a: { x: 20, y }, b: { x: 20 + 12 * FT, y }, offsetMm: 4 })

/** Text around the value, a text alone, a plain Linear and a radius with a text before. */
function dimensions(): PdfDocument {
  const document = documentOf(true)
  add(document, 'measure-length', line(40), 'wrap', 'Wall [value] TYP')
  add(document, 'measure-length', line(80), 'eq', 'EQ', { measuredMm: 12 * 304.8 })
  add(document, 'measure-length', line(120), 'plain')
  add(
    document,
    'measure-radius',
    { center: { x: 200, y: 120 }, radiusMm: 2 * FT, angleDeg: 30 },
    'radius',
    'Max [value]',
  )
  // LB11, LB17: a label of three lines, moved off its place (kept through the Auxx data only).
  add(document, 'measure-length', line(160), 'lines', 'TYP\n[value]\nU.N.O.')
  const moved = document.records.markups.find((m) => m.id === 'lines')!
  moved.labelOffset = { alongMm: 6, acrossMm: -2 }
  return document
}

const labelsById = (markups: readonly { id: string }[]) =>
  Object.fromEntries(
    markups.map((m) => {
      const { labelText, labelReference, labelOffset } = m as PdfMeasurementMarkup
      return [m.id, { labelText, labelReference, labelOffset }]
    }),
  )

describe('dimension text from contents (DE14)', () => {
  it('reads Prefix and Suffix around the value, Replace otherwise, and the value as the value', () => {
    const main = '12′-6″'
    const value = { value: 12.5 * 304.8, angle: false }
    expect(dimensionTextFromContents('12′-6″', main, value)).toBeNull()
    expect(dimensionTextFromContents(`12'-6"`, main, value)).toBeNull()
    // Another rounding or spacing of the value is the value.
    expect(dimensionTextFromContents(`12' - 6 1/16"`, main, value)).toBeNull()
    expect(dimensionTextFromContents('3810 mm', main, value)).toBeNull()
    expect(dimensionTextFromContents(`Wall 12'-6" TYP`, main, value)).toEqual({
      label: 'Wall [value] TYP',
      replaced: false,
    })
    expect(dimensionTextFromContents('Wall: 12′-6″', main, value)).toEqual({
      label: 'Wall: [value]',
      replaced: false,
    })
    expect(dimensionTextFromContents('12′-6″ TYP', main, value)).toEqual({
      label: '[value] TYP',
      replaced: false,
    })
    expect(dimensionTextFromContents('EQ', main, value)).toEqual({ label: 'EQ', replaced: true })
    expect(dimensionTextFromContents(`13'-0"`, main, value)).toEqual({
      label: `13'-0"`,
      replaced: true,
    })
    // A bracket in the file's text stays literal.
    expect(dimensionTextFromContents('[A]', main, value)).toEqual({
      label: '\\[A]',
      replaced: true,
    })
    // Lines kept (LB11): text above the value and a line after it.
    expect(dimensionTextFromContents('TYP\n12′-6″\nU.N.O.', main, value)).toEqual({
      label: 'TYP\n[value]\nU.N.O.',
      replaced: false,
    })
    // Within tolerance it is the value (LB23).
    expect(dimensionTextFromContents(`12'-6 1/32"`, main, value)).toBeNull()
    expect(dimensionTextFromContents('90.0°', '90.0°', { value: 90.02, angle: true })).toBeNull()
    expect(dimensionTextFromContents('  ', main, value)).toBeNull()
  })
})

describe('the label part of /Contents (LB22, LB23)', () => {
  it('names the quantities as the export writes them', () => {
    expect(CONTENTS_QUANTITY_NAMES).toEqual(CONTENT_QUANTITY_NAMES)
  })

  it('takes the lines before the quantities, scale and mark', () => {
    expect(contentsLabelText('Wall 12′\nTYP\nLength: 12′\nScale: 1/4″ = 1′-0″')).toBe(
      'Wall 12′\nTYP',
    )
    expect(contentsLabelText('12′-0″')).toBe('12′-0″')
    // A label line named like a quantity stays the label's (each name once, in order).
    expect(contentsLabelText('Length: 12′\nLength: 12′\nScale: x')).toBe('Length: 12′')
    expect(contentsLabelText('3\nCount: 3\nScale: x\nMark: C1')).toBe('3')
  })

  it('writes the label’s lines before the quantities', () => {
    const document = dimensions()
    const lines = document.records.markups.find((m) => m.id === 'lines') as PdfMeasurementMarkup
    expect(measurementContents(measureValue(document, lines)).split('\n')).toEqual([
      'TYP',
      '12′-0″',
      'U.N.O.',
      'Length: 12′-0″',
      expect.stringMatching(/^Scale: /),
    ])
  })
})

describe('dimension text: export and re-import (DE14)', () => {
  it('writes the text as shown in /Contents, the measured value in the quantities', async () => {
    const document = dimensions()
    const bytes = await saveWithAuxx(document, await sourcePdf(), { includeAuxxData: false })
    const raw = await readPdfAnnotations(bytes)
    const contents = raw.pages[0].annotations.map((a) => a.contents?.split('\n') ?? [])
    expect(contents).toContainEqual(expect.arrayContaining(['Wall 12′-0″ TYP', 'Length: 12′-0″']))
    expect(contents).toContainEqual(expect.arrayContaining(['EQ', 'Length: 12′-0″']))
    // The measurement stays one: its scale is written.
    expect(raw.pages[0].annotations.every((a) => a.measure)).toBe(true)
  })

  it('keeps the labels and their references through the Auxx data', async () => {
    const document = dimensions()
    const outcome = await reopen(await saveWithAuxx(document, await sourcePdf()))
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(labelsById(outcome.document.records.markups)).toEqual(
      labelsById(document.records.markups),
    )
  })

  it('reads the labels back from the annotations alone (another app’s file)', async () => {
    const document = dimensions()
    const bytes = await saveWithAuxx(document, await sourcePdf(), { includeAuxxData: false })
    const raw = await readPdfAnnotations(bytes)
    // An uncalibrated copy of the plan: each dimension keeps the file's scale as its own.
    const target = documentOf(false)
    const plan = planPdfImport(target, raw, {
      now: new Date('2026-10-21T09:00:00.000Z'),
      newId: sequentialIds(),
    })
    // A radius is read back as a Linear without the Auxx data (as before DE-4): left out here.
    const markups = plan.markups as PdfMeasurementMarkup[]
    const read = markups.slice(0, 3)
    expect(read.map((m) => m.kind)).toEqual(['measure-length', 'measure-length', 'measure-length'])
    const [wrap, eq, plain] = read
    // Several lines come back as lines; the offset is not read (LB23: default places).
    const lines = markups.find((m) => m.labelText?.includes('U.N.O.'))!
    expect(lines.labelText).toBe('TYP\n[value]\nU.N.O.')
    expect(lines.labelOffset).toBeUndefined()
    expect(wrap.labelText).toBe('Wall [value] TYP')
    expect(wrap.labelReference).toBeUndefined()
    expect(eq.labelText).toBe('EQ')
    expect(eq.labelReference?.measuredMm).toBeCloseTo(12 * 304.8, 0)
    expect(plain.labelText).toBeUndefined()
    expect(plain.labelReference).toBeUndefined()
    // They read as they were exported, against the imported scales.
    const after: PdfDocument = {
      ...target,
      records: {
        ...target.records,
        markups: read,
        calibrations: [...target.records.calibrations, ...plan.calibrations],
      },
    }
    expect(read.map((m) => measureValue(after, m).text.label)).toEqual([
      'Wall 12′-0″ TYP',
      'EQ',
      '12′-0″',
    ])
    expect(measureValue(after, eq).dimensionText?.stale).toBeNull()
  })
})
