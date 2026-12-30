/**
 * Labels resolved for a markup: lines, the references of every markup (subject, author, status,
 * layer, page, columns, takeoff fields with Repeat as ×N), zones, plain markups, a takeoff object's
 * quantities, and the badge catalogue per kind (LB12).
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, testRectangle, testZone } from '../commands/test-fixtures'
import {
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { createCalibration } from '../model/factory'
import type { PdfMeasurementMarkup, PdfZoneMarkup } from '../model/markup'
import { REPEAT_FIELD_ID } from '../model/field'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { conditionQuantityDefs } from './condition-quantities'
import {
  labelBadgeCatalogue,
  resolveLabel,
  resolvePlainMarkupLabel,
  resolveZoneLabel,
} from './label'
import { measureValue } from './scale'

const SQUARE = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]

function document(): PdfDocument {
  const doc = structuredClone(markupHistory().document)
  doc.pages[0].label = 'A-101'
  doc.records.fields = [
    { id: 'level', name: 'Level', kind: 'choice', order: 0, choices: [{ id: 'l3', name: 'L3' }] },
    { id: 'clear-height', name: 'Clear height', kind: 'length', order: 1 },
  ]
  doc.records.markupsList.customColumns = [
    { id: 'cost', name: 'Cost', kind: 'number', decimals: 2 },
    { id: 'note', name: 'Note', kind: 'text' },
  ]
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

const zone = (doc: PdfDocument, labelText?: string): PdfZoneMarkup => {
  const markup = testZone({ id: 'z1', setId: 'levels', name: 'L3', outline: SQUARE })
  markup.zoneFields = { level: 'L3', 'clear-height': 3048 }
  if (labelText !== undefined) markup.labelText = labelText
  doc.records.markups.push(markup)
  return markup
}

describe('resolveLabel', () => {
  it('writes each line, trims its ends, and draws nothing for empty references', () => {
    const resolved = resolveLabel(' A [x] \n[y]\n[value] B', (ref) =>
      ref.kind === 'value' ? '1' : ref.kind === 'unknown' && ref.key === 'x' ? 'X' : null,
    )
    expect(resolved).toEqual({ lines: ['A X', '', '1 B'], valueLine: 2, above: 3 })
    expect(resolveLabel('[y]\n[z]', () => null)).toEqual({ lines: [], valueLine: -1, above: 0 })
    expect(resolveLabel('', () => null).lines).toEqual([])
    // A dimension: lines up to the value above the dimension line (LB11).
    expect(resolveLabel('TYP\n[value]\nU.N.O.', () => 'V', true).above).toBe(2)
    expect(resolveLabel('EQ\nU.N.O.', () => 'V', true).above).toBe(1)
  })
})

describe('references of every markup (LB12)', () => {
  it('writes subject, author, status, layer, page and custom columns of a plain markup', () => {
    const doc = document()
    const rectangle = testRectangle('r1')
    rectangle.customValues = { cost: 12.5, note: 'see spec' }
    rectangle.labelText = '[subject] by [author] · [status] · [layer]\n[page] [col:cost] [col:note]'
    doc.records.markups.push(rectangle)
    expect(resolvePlainMarkupLabel(doc, rectangle).lines).toEqual([
      'Rectangle by Ann · None · Markups',
      'A-101 12.50 see spec',
    ])
    // A deleted column or an unknown key draws nothing.
    rectangle.labelText = '[col:gone][what] x'
    expect(resolvePlainMarkupLabel(doc, rectangle).lines).toEqual(['x'])
    delete rectangle.labelText
    expect(resolvePlainMarkupLabel(doc, rectangle).lines).toEqual([])
  })

  it('labels a zone with its name by default and the values it gives (LB15, F12)', () => {
    const doc = document()
    expect(resolveZoneLabel(doc, zone(doc)).lines).toEqual(['L3'])
    const doc2 = document()
    expect(resolveZoneLabel(doc2, zone(doc2, '[name] · [field:clear-height]')).lines).toEqual([
      'L3 · 10′-0″',
    ])
  })

  it('gives a takeoff object the values its zone gives, and its quantities', () => {
    const doc = document()
    zone(doc)
    const area = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: {
          loops: [
            [
              { x: 10, y: 10 },
              { x: 20, y: 10 },
              { x: 20, y: 20 },
              { x: 10, y: 20 },
            ],
          ],
        },
        author: 'Ann',
        label: '[field:level] [field:clear-height]\n[name]: [q:1] / [type]',
      },
      () => 'a1',
    ) as PdfMeasurementMarkup
    doc.records.markups.push(area)
    const value = measureValue(doc, area)
    expect(value.text.lines).toEqual(['L3 10′-0″', `Default: ${value.text.main} / Default`])
    expect(value.text.above).toBe(2)
    expect(value.text.label).toBe(`L3 10′-0″ Default: ${value.text.main} / Default`)
  })

  it('writes Repeat as ×N, nothing for 1, and nothing for a field that is gone (F18)', () => {
    const doc = document()
    const area = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [SQUARE] },
        author: 'Ann',
        label: `[field:${REPEAT_FIELD_ID}][field:gone]`,
      },
      () => 'a1',
    ) as PdfMeasurementMarkup
    doc.records.markups.push(area)
    expect(measureValue(doc, area).text.lines).toEqual([])
    area.fields = { [REPEAT_FIELD_ID]: 9 }
    expect(measureValue(doc, area).text.lines).toEqual(['×9'])
  })

  it('writes the Side slope a badge names (VF16)', () => {
    const doc = document()
    const area = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [SQUARE] },
        author: 'Ann',
        label: `[field:${SIDE_SLOPE_FIELD_ID}]`,
      },
      () => 'a1',
    ) as PdfMeasurementMarkup
    doc.records.markups.push(area)
    expect(measureValue(doc, area).text.lines).toEqual([])
    area.fields = { [SIDE_SLOPE_FIELD_ID]: 2 }
    expect(measureValue(doc, area).text.lines).toEqual(['2 run per rise'])
  })
})

describe('the badge catalogue (LB12)', () => {
  it('offers each kind its badges, with the columns and page label for all', () => {
    const doc = document()
    const keys = (kind: Parameters<typeof labelBadgeCatalogue>[1], options = {}) =>
      labelBadgeCatalogue(doc, kind, options).map((badge) => `${badge.group}:${badge.key}`)
    const all = ['All:col:cost', 'All:col:note', 'All:page']
    expect(keys('measure-length')).toEqual(['Dimension:value', 'Dimension:type', ...all])
    const type = doc.records.measurementTypes.find(
      (t) => t.id === defaultMeasurementTypeId('measure-area'),
    )!
    const area = labelBadgeCatalogue(doc, 'measure-area', { type })
    expect(area.filter((b) => b.group === 'Takeoff').map((b) => b.name)).toEqual([
      'Name',
      ...conditionQuantityDefs(type).map((def) => def.label),
    ])
    expect(area.filter((b) => b.group === 'Fields').map((b) => b.key)).toEqual([
      `field:${REPEAT_FIELD_ID}`,
      'field:level',
      'field:clear-height',
      // VF16: a system setting always exists on an area, so a label can name it.
      `field:${SIDE_SLOPE_FIELD_ID}`,
      `field:${PLACEMENT_FIELD_ID}`,
      `field:${OFFSET_FIELD_ID}`,
    ])
    expect(area.find((b) => b.key === `field:${SIDE_SLOPE_FIELD_ID}`)?.name).toBe('Side slope')
    expect(
      labelBadgeCatalogue(doc, 'measure-polylength').some(
        (b) => b.key === `field:${SIDE_SLOPE_FIELD_ID}`,
      ),
    ).toBe(false)
    expect(keys('zone', { zoneFieldIds: ['level', 'clear-height'] })).toEqual([
      'Zones:name',
      'Zones:field:level',
      'Zones:field:clear-height',
      ...all,
    ])
    expect(keys('rectangle')).toEqual([
      'Markup:subject',
      'Markup:author',
      'Markup:status',
      'Markup:layer',
      ...all,
    ])
    expect(keys('text-box')).toEqual([])
  })
})
