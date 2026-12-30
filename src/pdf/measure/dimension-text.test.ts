/**
 * A dimension's label (replacing pdf-dimension-edit.md's Prefix, Suffix and Replace): the label on
 * each `DI` kind with the value's kind mark, the type's label, the commands with their undo steps
 * and refusals, the stale guard (LB4, DE12) after a grip edit, a moved end, a typed value and a
 * scale change, Keep text and Add value, the Inspector's state, and the Markups List's label,
 * warning and Overridden text filter (DE11).
 */
import { describe, expect, it } from 'vitest'
import {
  addDimensionValueMutation,
  keepDimensionTextMutation,
  resetMeasurementLabelMutation,
  setMeasurementLabelMutation,
} from '../commands/dimension-text'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { measurementFieldStates } from '../inspector/measurement-fields'
import { matchesMarkupsListFilter } from '../list/entries'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import { emptyMarkupsListFilter } from '../model/markups-list'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import type { PdfMeasurementOverrides } from '../model/measurement-type'
import { measureDimensionGripEdit } from '../tools/measure/dimension/grips'
import {
  type DimensionMarkup,
  dimensionValue,
  dimensionValueEdit,
} from '../tools/measure/dimension/value-edit'
import { measureValue } from './scale'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48
const AT = { now: '2026-10-21T12:00:00.000Z' }

function fixture(calibrated = true): PdfDocument {
  let n = 0
  const doc = createPdfDocument(
    {
      assetId: 'd'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    },
    () => `id-${++n}`,
  )
  doc.pages[0].id = 'page-1'
  if (calibrated)
    doc.records.calibrations = [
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
  return doc
}

function add<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  id: string,
  extra: { overrides?: PdfMeasurementOverrides; label?: string } = {},
): PdfMeasurementMarkup {
  const markup = createMeasurementMarkup(
    doc,
    { kind, pageId: 'page-1', geometry, author: 'Test', at: AT.now, ...extra },
    () => id,
  ) as PdfMeasurementMarkup
  doc.records.markups.push(markup)
  return markup
}

const LENGTH = { a: { x: 10, y: 10 }, b: { x: 10 + 12 * FT, y: 10 }, offsetMm: 5 }
const find = (doc: PdfDocument, id: string) =>
  doc.records.markups.find((m) => m.id === id) as PdfMeasurementMarkup
const labelOf = (doc: PdfDocument, id: string) => measureValue(doc, find(doc, id)).text.label

describe('dimension labels (LB11, LB14)', () => {
  it('keeps the kind mark of the value on each DI kind and writes the text around it', () => {
    const doc = fixture()
    add(doc, 'measure-length', LENGTH, 'len', { label: 'Wall [value] TYP' })
    add(
      doc,
      'measure-radius',
      { center: { x: 200, y: 200 }, radiusMm: 2 * FT, angleDeg: 0 },
      'rad',
      { label: 'Max [value] TYP' },
    )
    add(doc, 'measure-diameter', { center: { x: 300, y: 200 }, radiusMm: FT, angleDeg: 0 }, 'dia', {
      label: '[value] HOLE',
    })
    add(
      doc,
      'measure-angle',
      { vertex: { x: 100, y: 300 }, a: { x: 150, y: 300 }, b: { x: 100, y: 350 }, radiusMm: 20 },
      'ang',
      { label: 'Turn [value]' },
    )
    add(
      doc,
      'measure-arc-length',
      { center: { x: 400, y: 300 }, radiusMm: 10 * FT, startDeg: 0, sweepDeg: 90, offsetMm: 5 },
      'arc',
      { label: 'EQ' },
    )
    expect(labelOf(doc, 'len')).toBe('Wall 12′-0″ TYP')
    expect(labelOf(doc, 'rad')).toBe('Max R 2′-0″ TYP')
    expect(labelOf(doc, 'dia')).toBe('⌀ 2′-0″ HOLE')
    expect(labelOf(doc, 'ang')).toBe('Turn 90.0°')
    expect(labelOf(doc, 'arc')).toBe('EQ')
  })

  it('splits the lines above and below the dimension line at the value (LB11)', () => {
    const doc = fixture()
    add(doc, 'measure-length', LENGTH, 'a', { label: 'TYP\n[value]\nU.N.O.' })
    add(doc, 'measure-length', LENGTH, 'b', { label: 'EQ\nU.N.O.' })
    const a = measureValue(doc, find(doc, 'a')).text
    expect(a.lines).toEqual(['TYP', '12′-0″', 'U.N.O.'])
    expect(a.above).toBe(2)
    expect(a.valueLine).toBe(1)
    const b = measureValue(doc, find(doc, 'b')).text
    expect(b.above).toBe(1)
    expect(b.valueLine).toBe(-1)
  })

  it('follows the type’s label until the dimension has its own; empty is no label', () => {
    const doc = fixture()
    doc.records.measurementTypes.find((t) => t.kind === 'measure-length')!.labelText =
      'Wall: [value]'
    add(doc, 'measure-length', LENGTH, 'a')
    add(doc, 'measure-length', LENGTH, 'b', { label: '[value]' })
    add(doc, 'measure-length', LENGTH, 'c', { label: '' })
    expect(labelOf(doc, 'a')).toBe('Wall: 12′-0″')
    expect(labelOf(doc, 'b')).toBe('12′-0″')
    // No label draws nothing; the list keeps the value.
    expect(measureValue(doc, find(doc, 'c')).text.lines).toEqual([])
    expect(labelOf(doc, 'c')).toBe('12′-0″')
  })

  it('writes a text without a scale (DE7), flagged with the value', () => {
    const doc = fixture(false)
    add(doc, 'measure-length', LENGTH, 'on', { label: 'EQ' })
    expect(labelOf(doc, 'on')).toBe('EQ')
    expect(measureValue(doc, find(doc, 'on')).dimensionText?.flagged).toBe(
      'EQ (measured Not calibrated)',
    )
  })
})

describe('label commands', () => {
  it('sets the label in one undo step, keeps the reference without the value, resets', () => {
    const doc = fixture()
    add(doc, 'measure-length', LENGTH, 'a')
    const history = new PdfHistory(doc)
    runPdfCommand(history, setMeasurementLabelMutation(['a'], 'Wall [value] TYP', AT))
    expect(labelOf(history.document, 'a')).toBe('Wall 12′-0″ TYP')
    expect(find(history.document, 'a').labelReference).toBeUndefined()
    runPdfCommand(history, setMeasurementLabelMutation(['a'], 'EQ', AT))
    expect(labelOf(history.document, 'a')).toBe('EQ')
    expect(find(history.document, 'a').labelReference).toEqual({ measuredMm: 12 * 304.8 })
    expect(measureValue(history.document, find(history.document, 'a')).dimensionText).toEqual({
      replaced: true,
      flagged: 'EQ (measured 12′-0″)',
      stale: null,
    })
    history.undo()
    expect(labelOf(history.document, 'a')).toBe('Wall 12′-0″ TYP')
    history.redo()
    runPdfCommand(history, resetMeasurementLabelMutation(['a'], AT))
    expect(find(history.document, 'a').labelText).toBeUndefined()
    expect(find(history.document, 'a').labelReference).toBeUndefined()
    expect(labelOf(history.document, 'a')).toBe('12′-0″')
  })

  it('writes the label from the Inspector and the bar (`setMeasurementOverridesMutation`)', () => {
    const doc = fixture()
    add(doc, 'measure-length', LENGTH, 'a')
    const history = new PdfHistory(doc)
    runPdfCommand(history, setMeasurementOverridesMutation(['a'], { label: 'Wall [value]' }, AT))
    expect(find(history.document, 'a').labelText).toBe('Wall [value]')
    expect(labelOf(history.document, 'a')).toBe('Wall 12′-0″')
  })

  it('refuses locked markups, and Keep text and Add value on markups that are not dimensions', () => {
    const doc = fixture()
    add(doc, 'measure-polylength', { points: [LENGTH.a, LENGTH.b] }, 'p')
    add(doc, 'measure-length', LENGTH, 'locked').locked = true
    const history = new PdfHistory(doc)
    expect(runPdfCommand(history, setMeasurementLabelMutation(['p'], '[name]')).status).toBe(
      'committed',
    )
    expect(find(history.document, 'p').labelReference).toBeUndefined()
    expect(runPdfCommand(history, addDimensionValueMutation(['p'])).status).toBe('rejected')
    expect(runPdfCommand(history, setMeasurementLabelMutation(['locked'], 'x')).status).toBe(
      'rejected',
    )
  })
})

describe('the stale guard (LB4, DE12)', () => {
  const withText = () => {
    const doc = fixture()
    add(doc, 'measure-length', LENGTH, 'a')
    const history = new PdfHistory(doc)
    runPdfCommand(history, setMeasurementLabelMutation(['a'], 'EQ', AT))
    return history
  }
  const staleOf = (doc: PdfDocument) => measureValue(doc, find(doc, 'a')).dimensionText?.stale

  it('warns after a grip edit, and Keep text takes the new value as the reference', () => {
    const history = withText()
    expect(staleOf(history.document)).toBeNull()
    const edit = measureDimensionGripEdit(
      history.document,
      find(history.document, 'a'),
      'witness-1',
      { x: 10 + 13 * FT, y: 10 },
    )!
    runPdfCommand(
      history,
      setMarkupGeometriesMutation(
        edit.map((m) => ({ id: m.id, geometry: m.geometry })),
        AT,
      ),
    )
    expect(labelOf(history.document, 'a')).toBe('EQ')
    expect(staleOf(history.document)).toBe('13′-0″')
    runPdfCommand(history, keepDimensionTextMutation(['a'], AT))
    expect(staleOf(history.document)).toBeNull()
    expect(find(history.document, 'a').labelReference?.measuredMm).toBeCloseTo(13 * 304.8)
  })

  it('warns after a moved end; Add value shows the value and drops the reference', () => {
    const history = withText()
    runPdfCommand(
      history,
      setMarkupGeometriesMutation(
        [{ id: 'a', geometry: { ...LENGTH, b: { x: 10 + 6 * FT, y: 10 } } }],
        AT,
      ),
    )
    expect(staleOf(history.document)).toBe('6′-0″')
    runPdfCommand(history, addDimensionValueMutation(['a'], AT))
    expect(staleOf(history.document)).toBeNull()
    expect(find(history.document, 'a').labelText).toBe('EQ [value]')
    expect(find(history.document, 'a').labelReference).toBeUndefined()
    expect(labelOf(history.document, 'a')).toBe('EQ 6′-0″')
  })

  it('warns after a typed value (DE-1) changes it; the editor still shows the value', () => {
    const history = withText()
    // The value editor opens on the measured value, not the text (DE2).
    const before = find(history.document, 'a') as DimensionMarkup
    expect(dimensionValue(history.document, before).text).toBe('12′-0″')
    const typed = (mm: number) => {
      const edit = dimensionValueEdit(history.document, 'a', mm, 'end')
      if ('refusal' in edit) throw new Error(edit.refusal)
      runPdfCommand(
        history,
        setMarkupGeometriesMutation(
          edit.markups.map((m) => ({ id: m.id, geometry: m.geometry })),
          AT,
        ),
      )
    }
    typed(15 * 304.8)
    expect(labelOf(history.document, 'a')).toBe('EQ')
    expect(staleOf(history.document)).toBe('15′-0″')
    // Typing the value it was written at again clears the warning.
    typed(12 * 304.8)
    expect(staleOf(history.document)).toBeNull()
  })

  it('warns after a scale change, and when the page loses or gains its scale', () => {
    const history = withText()
    const rescaled = structuredClone(history.document)
    rescaled.records.calibrations[0].ratio = 96
    expect(staleOf(rescaled)).toBe('24′-0″')
    const uncalibrated = structuredClone(history.document)
    uncalibrated.records.calibrations = []
    expect(staleOf(uncalibrated)).toBe('Not calibrated')
    // Written without a scale: calibrating the page later is a change too.
    const bare = fixture(false)
    add(bare, 'measure-length', LENGTH, 'a')
    const late = new PdfHistory(bare)
    runPdfCommand(late, setMeasurementLabelMutation(['a'], 'EQ', AT))
    expect(find(late.document, 'a').labelReference).toEqual({})
    expect(staleOf(late.document)).toBeNull()
    const calibrated = structuredClone(late.document)
    calibrated.records.calibrations = fixture().records.calibrations
    expect(staleOf(calibrated)).toBe('12′-0″')
  })

  it('keeps the reference while a text without the value changes; the Angle saves degrees', () => {
    const history = withText()
    runPdfCommand(
      history,
      setMarkupGeometriesMutation(
        [{ id: 'a', geometry: { ...LENGTH, b: { x: 10 + 6 * FT, y: 10 } } }],
        AT,
      ),
    )
    runPdfCommand(history, setMeasurementLabelMutation(['a'], 'EQ.', AT))
    expect(find(history.document, 'a').labelReference?.measuredMm).toBe(12 * 304.8)
    const doc = fixture()
    add(
      doc,
      'measure-angle',
      { vertex: { x: 0, y: 0 }, a: { x: 50, y: 0 }, b: { x: 0, y: 50 }, radiusMm: 20 },
      'ang',
    )
    const angles = new PdfHistory(doc)
    runPdfCommand(angles, setMeasurementLabelMutation(['ang'], 'R', AT))
    expect(find(angles.document, 'ang').labelReference?.measuredMm).toBeCloseTo(90)
  })
})

describe('Properties and the Markups List (DE11)', () => {
  const stale = (doc: PdfDocument, id: string) => {
    const markup = add(doc, 'measure-length', LENGTH, id, { label: 'EQ' })
    markup.labelReference = { measuredMm: 11 * 304.8 }
  }

  it('shows the flagged label and the stale warning', () => {
    const doc = fixture()
    stale(doc, 'a')
    add(doc, 'measure-length', LENGTH, 'b', { label: '[value] TYP' })
    const one = measurementFieldStates(doc, [find(doc, 'a')])!
    expect(one.labelText.value).toBe('EQ (measured 12′-0″)')
    expect(one.label).toMatchObject({ value: 'EQ', overridden: 'all' })
    expect(one.dimensionText).toEqual({
      ids: ['a'],
      stale: 'Measured 12′-0″ since the text was set',
    })
    const both = measurementFieldStates(doc, [find(doc, 'a'), find(doc, 'b')])!
    expect(both.label.mixed).toBe(true)
    expect(both.dimensionText?.stale).toBe(
      '1 of 2 dimensions measure another value since their text was set',
    )
  })

  it('lists the flagged label and the warning, and filters by Overridden text', () => {
    const doc = fixture()
    stale(doc, 'a')
    add(doc, 'measure-length', LENGTH, 'b', { label: 'Wall: [value]' })
    const entries = markupsListEntriesInDocument(doc)
    const a = entries.find((e) => e.markup.id === 'a')!
    const b = entries.find((e) => e.markup.id === 'b')!
    expect(a.text.label).toBe('EQ (measured 12′-0″)')
    expect(a.text.warning).toBe('Measured 12′-0″ since the text was set')
    // The label as shown; the cell's editor starts from its saved text.
    expect(b.text.label).toBe('Wall: 12′-0″')
    const filter = { ...emptyMarkupsListFilter(), overriddenText: true as const }
    expect(
      entries.filter((e) => matchesMarkupsListFilter(e, filter)).map((e) => e.markup.id),
    ).toEqual(['a'])
  })
})
