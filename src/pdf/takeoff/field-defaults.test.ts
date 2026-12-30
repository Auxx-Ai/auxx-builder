/**
 * The condition dialog's default text and the family default a condition follows (F5 levels 5 and
 * 6, F9). Made-up fields.
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import type { PdfTakeoffFolder } from '../model/takeoff'
import {
  barFieldIdsOf,
  familyBarFields,
  familyFieldDefault,
  familyFieldOptOut,
  type FieldLengthText,
  fieldDefaultText,
  heldFormulaDefault,
  parseFieldDefaultText,
} from './field-defaults'

const MM: FieldLengthText = {
  format: (mm) => `${mm} mm`,
  parse: (text) => {
    const match = /^(\d+(?:\.\d+)?)\s*mm$/.exec(text)
    return match ? Number(match[1]) : null
  },
}
const HEIGHT: PdfField = { id: 'height', name: 'Height', kind: 'length', order: 0 }
const COUNT: PdfField = { id: 'n', name: 'Bars', kind: 'number', order: 1 }
const FLAG: PdfField = { id: 'flag', name: 'Exposed', kind: 'boolean', order: 2 }
const PHASE: PdfField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 3,
  choices: [
    { id: 'a', name: 'Podium' },
    { id: 'b', name: 'Tower' },
  ],
}
const LEVELS: PdfField = { ...PHASE, id: 'input-levels', name: 'Levels', several: 'copies' }

describe('parseFieldDefaultText', () => {
  it('reads blank as none and = as a formula', () => {
    expect(parseFieldDefaultText(HEIGHT, '  ', MM)).toEqual({ ok: true, value: null })
    expect(parseFieldDefaultText(COUNT, '= [Area] * 2', MM)).toEqual({
      ok: true,
      value: { kind: 'formula', text: '[Area] * 2' },
    })
    expect(parseFieldDefaultText(COUNT, '=', MM).ok).toBe(false)
  })

  it('reads a value of each kind', () => {
    expect(parseFieldDefaultText(HEIGHT, '3000 mm', MM)).toEqual({
      ok: true,
      value: { kind: 'constant', value: 3000 },
    })
    expect(parseFieldDefaultText(HEIGHT, 'tall', MM).ok).toBe(false)
    expect(parseFieldDefaultText(COUNT, '1,200', MM)).toEqual({
      ok: true,
      value: { kind: 'constant', value: 1200 },
    })
    expect(parseFieldDefaultText(FLAG, 'yes', MM)).toEqual({
      ok: true,
      value: { kind: 'constant', value: true },
    })
    expect(parseFieldDefaultText(PHASE, 'tower', MM)).toEqual({
      ok: true,
      value: { kind: 'constant', value: 'Tower' },
    })
    expect(parseFieldDefaultText(PHASE, 'Roof', MM).ok).toBe(false)
    expect(parseFieldDefaultText(LEVELS, 'Podium, tower', MM)).toEqual({
      ok: true,
      value: { kind: 'constant', value: ['Podium', 'Tower'] },
    })
    expect(parseFieldDefaultText(LEVELS, 'Podium, Roof', MM).ok).toBe(false)
  })

  it('shows what it reads back', () => {
    expect(fieldDefaultText(HEIGHT, { kind: 'constant', value: 3000 }, MM)).toBe('3000 mm')
    expect(fieldDefaultText(FLAG, { kind: 'constant', value: false }, MM)).toBe('No')
    expect(fieldDefaultText(LEVELS, { kind: 'constant', value: ['Podium', 'Tower'] }, MM)).toBe(
      'Podium, Tower',
    )
    expect(fieldDefaultText(COUNT, { kind: 'formula', text: '[Area]' }, MM)).toBe('=[Area]')
    expect(fieldDefaultText(COUNT, undefined, MM)).toBe('')
  })
})

describe('the family default a condition follows', () => {
  const folders = [
    {
      id: 'walls',
      name: 'Walls',
      parentId: null,
      order: 0,
      family: {
        fieldDefaults: { height: { kind: 'constant', value: 3000 } },
        fieldZoneOptOut: ['phase'],
      },
    },
    {
      id: 'cip',
      name: 'CIP',
      parentId: 'walls',
      order: 0,
      family: { fieldDefaults: { height: { kind: 'constant', value: 4000 } } },
    },
  ] as PdfTakeoffFolder[]

  it('is the nearest family’s', () => {
    expect(familyFieldDefault(folders, 'cip', 'height')?.folder.id).toBe('cip')
    expect(familyFieldDefault(folders, 'walls', 'height')?.value).toEqual({
      kind: 'constant',
      value: 3000,
    })
    expect(familyFieldDefault(folders, null, 'height')).toBeUndefined()
  })

  it('opts out where a family above does', () => {
    expect(familyFieldOptOut(folders, 'cip', 'phase')?.id).toBe('walls')
    expect(familyFieldOptOut(folders, 'cip', 'height')).toBeUndefined()
  })

  it('shows in the bar what the condition, else the nearest family, lists (F19)', () => {
    const listed = folders.map((folder) =>
      folder.id === 'walls'
        ? { ...folder, family: { ...folder.family, barFields: ['n'] } }
        : folder,
    )
    expect(familyBarFields(listed, 'cip')?.folder.id).toBe('walls')
    expect(barFieldIdsOf(listed, {}, 'cip')).toEqual(['n'])
    expect(barFieldIdsOf(listed, { barFields: [] }, 'cip')).toEqual([])
    expect(barFieldIdsOf(listed, { barFields: ['height'] }, 'cip')).toEqual(['height'])
  })

  it('shows the fields given a constant default while no list is set', () => {
    expect(familyBarFields(folders, 'cip')).toBeUndefined()
    expect(
      barFieldIdsOf(
        folders,
        {
          fieldDefaults: {
            n: { kind: 'constant', value: 4 },
            vol: { kind: 'formula', text: '[Area]' },
          },
        },
        'cip',
      ),
    ).toEqual(['n', 'height'])
  })
})

describe('heldFormulaDefault', () => {
  const records = (extra: object) =>
    ({
      records: { takeoffFolders: [], measurementTypes: [], ...extra },
    }) as unknown as Pick<PdfDocument, 'records'>
  const formula = { kind: 'formula', text: '1 + 1' } as const

  it('finds a formula on the field, a family or a condition', () => {
    expect(heldFormulaDefault(records({}), { id: 'f', default: formula })).toBe('its Default')
    expect(
      heldFormulaDefault(
        records({ takeoffFolders: [{ name: 'Walls', family: { fieldDefaults: { f: formula } } }] }),
        { id: 'f' },
      ),
    ).toBe('Walls')
    expect(
      heldFormulaDefault(
        records({ measurementTypes: [{ name: 'Slab', fieldDefaults: { f: formula } }] }),
        { id: 'f' },
      ),
    ).toBe('Slab')
  })

  it('is null for values and for other fields', () => {
    expect(
      heldFormulaDefault(
        records({ measurementTypes: [{ name: 'Slab', fieldDefaults: { g: formula } }] }),
        {
          id: 'f',
          default: { kind: 'constant', value: 1 },
        },
      ),
    ).toBeNull()
  })
})
