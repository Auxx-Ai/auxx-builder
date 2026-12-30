/** What a saved condition and object become, rule by rule; the numbers stay in */
import { describe, expect, it } from 'vitest'
import {
  measureQuantity,
  type ProjectHandRow,
  sameMeasureName,
  setHandMeasure,
} from './takeoff-rows'
import {
  convertObject,
  BUILT_IN_FIELD_IDS,
  depthFieldCandidates,
  fieldCanVary,
  isDepthField,
  fixedFieldOfName,
  isPresetFormulaText,
  thicknessAlias,
} from './fixed-fields'

describe('the names a preset calls the fixed fields (F61)', () => {
  const list = [
    { id: 'input-depth', name: 'Depth' },
    { id: 'own', name: 'Thickness', templateLink: { templateId: 'input-depth' } },
    { id: 'input-waste', name: 'Allowance' },
  ]

  it('finds a book’s copy first, then the fixed id, whatever the field is called', () => {
    expect(fixedFieldOfName(list, ' thickness ')?.id).toBe('own')
    expect(fixedFieldOfName(list.slice(0, 1), 'Thickness')?.id).toBe('input-depth')
    expect(fixedFieldOfName(list, 'Waste')?.id).toBe('input-waste')
  })

  it('reads [Depth] as Thickness’s old name, the same field by the same rule (PO13)', () => {
    expect(fixedFieldOfName(list, ' depth ')?.id).toBe('own')
    expect(fixedFieldOfName(list.slice(0, 1), 'Depth')?.id).toBe('input-depth')
    expect(thicknessAlias('Depth')).toBe('Thickness')
    expect(thicknessAlias(' thickness ')).toBe('Depth')
    expect(thicknessAlias('Height')).toBeUndefined()
  })

  it('stands for nothing else', () => {
    expect(fixedFieldOfName(list, 'Height')).toBeUndefined()
    expect(fixedFieldOfName(undefined, 'Thickness')).toBeUndefined()
    expect(fixedFieldOfName(undefined, 'Depth')).toBeUndefined()
  })

  it('knows a preset by its text and its field by its id', () => {
    expect(isPresetFormulaText('[Area] * [Depth]')).toBe(true)
    expect(isPresetFormulaText('[Solid area] * [Depth]')).toBe(true)
    expect(isPresetFormulaText('[Solid area] * [Thickness]')).toBe(true)
    expect(isPresetFormulaText('[Depth] * [Area]')).toBe(false)
    for (const id of ['input-depth', 'input-waste', 'formula-volume', 'formula-wall-area'])
      expect(BUILT_IN_FIELD_IDS.has(id), id).toBe(true)
  })
})

describe('an object', () => {
  const markup = (quantities: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
    kind: 'measure-area',
    typeId: 't',
    overrides: { quantities, subject: 'S' },
    ...more,
  })

  it('moves its own values to the fixed inputs, keeping Slope and Perimeter from', () => {
    expect(
      convertObject(
        markup(
          { depthMm: 200, wastePercent: 0, slopeRad: 0.2, perimeterFrom: 'total' },
          { inputValues: { mix: 'A' } },
        ),
      ),
    ).toMatchObject({
      overrides: { subject: 'S', quantities: { slopeRad: 0.2, perimeterFrom: 'total' } },
      inputValues: { mix: 'A', 'input-depth': 200, 'input-waste': 0 },
    })
  })

  it('leaves a dimension, and an object with none', () => {
    const dimension = { kind: 'measure-length', overrides: { quantities: { heightMm: 1 } } }
    expect(convertObject(dimension)).toBe(dimension)
    const plain = markup({ slopeRad: 0.2 })
    expect(convertObject(plain)).toBe(plain)
  })
})

describe('which fields are set up to vary (VF1, November 4)', () => {
  const length = (id: string, name: string, more: object = {}) => ({
    id,
    name,
    kind: 'length',
    ...more,
  })
  const link = (templateId: string) => ({ templateLink: { templateId } })

  it('the system Thickness, by id, by a copy’s link or by a length field’s name', () => {
    const fixed = length('input-depth', 'Thickness')
    expect(isDepthField([fixed], fixed)).toBe(true)
    const copy = length('uuid', 'Slab', link('input-depth'))
    expect(isDepthField([copy], copy)).toBe(true)
    const named = length('uuid', 'depth ', link('book-field'))
    expect(isDepthField([named], named)).toBe(true)
    // PO13: an own-id field under either word, the saved Depth first.
    const thick = length('uuid-3', 'Thickness', link('book-field'))
    expect(isDepthField([thick], thick)).toBe(true)
    expect(depthFieldCandidates([thick, named])).toEqual([named, thick])
    expect(fieldCanVary([thick], thick)).toBe(true)
    const beside = length('uuid-2', 'Slab', link('input-depth'))
    expect(isDepthField([fixed, copy, beside], beside)).toBe(true)
    const other = length('beam', 'Beam depth')
    expect(isDepthField([fixed, other], other)).toBe(false)
  })

  it('a length field that is Depth or has the setting, and no other kind', () => {
    const list = [length('input-depth', 'Depth'), length('foam', 'Foam', { canVary: true })]
    expect(fieldCanVary(list, list[0]!)).toBe(true)
    expect(fieldCanVary(list, list[1]!)).toBe(true)
    expect(fieldCanVary(list, length('beam', 'Beam depth'))).toBe(false)
    const number = { id: 'input-depth', name: 'Depth', kind: 'number' }
    expect(fieldCanVary([number], number)).toBe(false)
  })
})

describe('a hand row’s saved Depth (PO13)', () => {
  it('is one measure with Thickness: a new value lands on it, under the name it was saved', () => {
    expect(sameMeasureName('Depth', 'thickness')).toBe(true)
    expect(sameMeasureName('Thickness', 'depth')).toBe(true)
    expect(sameMeasureName('Depth', 'Height')).toBe(false)
    const row = {
      id: 'r',
      conditionId: 'c',
      order: 1,
      createdAt: 't',
      measures: { Depth: { quantity: 'length', value: 100 } },
    } as unknown as ProjectHandRow
    setHandMeasure(row, 'Thickness', 200)
    expect(row.measures).toEqual({ Depth: { quantity: 'length', value: 200 } })
    expect(measureQuantity('Thickness')).toBe('length')
  })
})
