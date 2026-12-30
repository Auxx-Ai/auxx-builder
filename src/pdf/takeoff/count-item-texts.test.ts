/** An item's own values, written out. */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { countItemValueTexts } from './count-item-texts'

const FOOT = 304.8
const COUNT = defaultMeasurementTypeId('measure-count')

function job() {
  const document = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'scale',
    ),
  )
  document.records.fields = [
    ...(document.records.fields ?? []),
    { id: 'bars', name: 'Bars', kind: 'number', order: 100 },
    { id: 'cover', name: 'Cover', kind: 'length', order: 101 },
    { id: 'tied', name: 'Tied', kind: 'boolean', order: 102 },
    { id: 'phase', name: 'Phase', kind: 'choice', order: 103, several: 'tags' },
  ]
  const count = createMeasurementMarkup(
    document,
    {
      kind: 'measure-count',
      pageId: 'page-1',
      typeId: COUNT,
      author: 'Ann',
      at: T0,
      geometry: { points: [{ x: 1, y: 1 }] },
    },
    () => 'count',
  ) as PdfMeasurementMarkup
  return { document, count }
}

describe('countItemValueTexts', () => {
  it('writes Height, then the fields in the list’s order, in the count’s format', () => {
    const { document, count } = job()
    expect(
      countItemValueTexts(document, count, {
        quantities: { heightMm: 12 * FOOT },
        fields: { tied: true, cover: FOOT, bars: 8, phase: ['East', 'West'] },
      }),
    ).toEqual(['Height: 12′-0″', 'Bars: 8', 'Cover: 1′-0″', 'Tied: Yes', 'Phase: East, West'])
  })

  it('reads a Height held as the field once', () => {
    const { document, count } = job()
    expect(countItemValueTexts(document, count, { fields: { 'input-height': 12 * FOOT } })).toEqual(
      ['Height: 12′-0″'],
    )
  })

  it('leaves out what the document no longer has, and writes nothing for nothing', () => {
    const { document, count } = job()
    expect(countItemValueTexts(document, count, { fields: { gone: 1 } })).toEqual([])
    expect(countItemValueTexts(document, count, {})).toEqual([])
  })
})
