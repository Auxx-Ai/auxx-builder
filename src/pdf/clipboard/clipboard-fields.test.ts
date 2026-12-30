/**
 * Field values through the clipboard (stream F): the fields copied markups hold values of travel
 * with them, and a paste maps them onto the target's by id, then by name and kind, else adds them;
 * a same-named field of another kind drops the value.
 */
import { describe, expect, it, vi } from 'vitest'
import type { PdfDocument } from '../model/document'
import { REPEAT_FIELD_ID, type PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { adoptPastedFieldsMutation, usedFields } from './clipboard-fields'

vi.mock('../commands/field-list', () => ({
  addFieldMutation: (field: PdfField) => (candidate: PdfDocument) => {
    candidate.records.fields = [...(candidate.records.fields ?? []), field]
  },
}))

const PHASE: PdfField = { id: 'phase', name: 'Phase', kind: 'choice', order: 0 }
const DEPTH: PdfField = { id: 'depth', name: 'Edge depth', kind: 'length', order: 1 }
const ITEMS: PdfField = { id: 'bars', name: 'Bars', kind: 'number', order: 2 }

const docWith = (fields: PdfField[]) =>
  ({ records: { fields: structuredClone(fields) } }) as unknown as PdfDocument

const slab = (): PdfMarkup =>
  ({
    id: 's',
    kind: 'measure-area',
    fields: { phase: 'Podium', [REPEAT_FIELD_ID]: 2 },
    geometry: {
      loops: [
        [
          { x: 0, y: 0, fields: { depth: 300 } },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
      ],
    },
  }) as unknown as PdfMarkup
const count = (): PdfMarkup =>
  ({
    id: 'c',
    kind: 'measure-count',
    geometry: {
      points: [{ x: 0, y: 0 }],
      itemGroupIds: ['g'],
      itemGroups: [{ id: 'g', fields: { bars: 4 } }],
    },
  }) as unknown as PdfMarkup

describe('the clipboard carries fields', () => {
  it('lists the fields held by objects, edges and items, built-ins left out', () => {
    const fields = usedFields(docWith([PHASE, DEPTH, ITEMS]), [slab(), count()])
    expect(fields.map((field) => field.id)).toEqual(['phase', 'depth', 'bars'])
  })

  it('keeps ids the target has, maps by name, adds what it lacks, drops another kind', () => {
    const target = docWith([
      { id: 'phase-2', name: 'phase', kind: 'choice', order: 0 },
      { id: 'other', name: 'Edge depth', kind: 'number', order: 1 },
    ])
    const copies = [slab(), count()]
    adoptPastedFieldsMutation(copies, [PHASE, DEPTH, ITEMS])(target, target)
    const [area, items] = copies as unknown as [
      { fields: object; geometry: { loops: { fields?: object }[][] } },
      { geometry: { itemGroups: { fields: object }[] } },
    ]
    expect(area.fields).toEqual({ 'phase-2': 'Podium', [REPEAT_FIELD_ID]: 2 })
    expect(area.geometry.loops[0][0].fields).toBeUndefined()
    expect(items.geometry.itemGroups[0].fields).toEqual({ bars: 4 })
    expect(target.records.fields!.map((field) => field.id)).toEqual(['phase-2', 'other', 'bars'])
  })

  it('changes nothing pasted into the document it came from', () => {
    const target = docWith([PHASE, DEPTH, ITEMS])
    const copies = [slab()]
    adoptPastedFieldsMutation(copies, [PHASE, DEPTH])(target, target)
    expect(copies[0]).toEqual(slab())
  })
})
