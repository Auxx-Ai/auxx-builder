/** What a condition's formula names read, by the fixed fields' ids. */
import { describe, expect, it } from 'vitest'
import type { PdfField } from '../model/field'
import {
  applyConditionFormulas,
  conditionFormulaFields,
  type FormulaScope,
  isSizeName,
} from './condition-formulas'
import type { RealQuantities } from './quantities'

const THICKNESS: PdfField = { id: 'input-depth', name: 'Thickness', kind: 'length', order: 0 }
const VOLUME: PdfField = {
  id: 'formula-volume',
  name: 'Volume',
  kind: 'number',
  order: 1,
  quantity: 'volume',
}

const volumeOf = (
  fields: readonly PdfField[],
  text: string,
  defaults: Readonly<Record<string, number>> = {},
  more: Partial<FormulaScope> & { type?: Partial<FormulaScope['type']> } = {},
) => {
  const { type, ...scope } = more
  const real = { lengthMm: 1000, areaMm2: 1000, solidAreaMm2: 1000 } as RealQuantities
  return applyConditionFormulas(real, {
    type: {
      kind: 'measure-area',
      fieldDefaults: {
        'formula-volume': { kind: 'formula', text },
        ...Object.fromEntries(
          Object.entries(defaults).map(([id, value]) => [id, { kind: 'constant', value }]),
        ),
      },
      ...type,
    },
    setup: {
      fields: [...fields, VOLUME],
      takeoffFolders: [
        { id: 'family', parentId: null, family: { guideEntryIds: [] } as never },
      ] as never,
    },
    ...scope,
  }).volumeMm3
}

describe('a preset formula (F61)', () => {
  it('reads the fixed field by its name and its old one, saved under either (PO13)', () => {
    const named = (name: string): PdfField => ({
      id: 'input-depth',
      name,
      kind: 'length',
      order: 0,
    })
    for (const field of [named('Thickness'), named('Depth')])
      for (const text of [
        '[Area] * [Depth]',
        '[Solid area] * [Depth]',
        '[Solid area] * [Thickness]',
        // Not a preset's text: no field may stand between it and the fixed one here either.
        '[Depth] * [Area]',
        '[Thickness] * [Area]',
      ])
        expect(volumeOf([field], text, { 'input-depth': 300 }), `${field.name}: ${text}`).toBe(
          300_000,
        )
  })

  it('reads the fixed field under another name', () => {
    expect(volumeOf([THICKNESS], '[Area] * [Depth]', { 'input-depth': 300 })).toBe(300_000)
  })

  it('reads the fixed field before a field that merely has the name', () => {
    const own: PdfField = { id: 'own', name: 'Depth', kind: 'length', order: 5 }
    expect(volumeOf([THICKNESS, own], '[Area] * [Depth]', { 'input-depth': 300, own: 900 })).toBe(
      300_000,
    )
  })

  it('falls to that field while the fixed one is blank', () => {
    const own: PdfField = { id: 'own', name: 'Depth', kind: 'length', order: 5 }
    expect(volumeOf([THICKNESS, own], '[Area] * [Depth]', { own: 900 })).toBe(900_000)
  })

  it('reads a book’s copy of the fixed field first', () => {
    const copy: PdfField = {
      id: 'copy',
      name: 'Slab',
      kind: 'length',
      order: 5,
      templateLink: { bookId: 'b', templateId: 'input-depth' },
    }
    const seeded: PdfField = { id: 'input-depth', name: 'Depth', kind: 'length', order: 6 }
    expect(volumeOf([seeded, copy], '[Area] * [Depth]', { copy: 300 })).toBe(300_000)
  })

  it('reads nothing for a required size left blank (WB77)', () => {
    const required = { ...THICKNESS, required: true as const }
    expect(volumeOf([required], '[Area] * [Depth]', {}, { depthMm: 700 })).toBeUndefined()
  })
})

describe('any other formula', () => {
  it('reads by name, the name of a field first', () => {
    const own: PdfField = { id: 'own', name: 'Depth', kind: 'length', order: 5 }
    expect(volumeOf([THICKNESS, own], '[Depth] * [Area]', { 'input-depth': 300, own: 900 })).toBe(
      900_000,
    )
  })

  it('reads the fixed field where no field has the name', () => {
    expect(volumeOf([THICKNESS], '[Depth] * [Area]', { 'input-depth': 300 })).toBe(300_000)
  })
})

describe('Used by (U5)', () => {
  const footingWidth: PdfField = {
    id: 'width',
    name: 'Width',
    kind: 'length',
    order: 3,
    required: true,
    usedBy: ['other-family'],
  }
  const inFamily = { kind: 'measure-area' as const, folderId: 'family' }

  it('a required field of another family does not blank the name; the band reads', () => {
    expect(
      volumeOf(
        [footingWidth],
        '[Length] * [Width]',
        {},
        {
          type: inFamily,
          band: { thicknessMm: 40 },
        },
      ),
    ).toBe(40_000)
  })

  it('a Width drawn as a line reads the field a band of it would', () => {
    expect(
      volumeOf(
        [footingWidth, THICKNESS],
        '[Length] * [Width]',
        { 'input-depth': 50 },
        {
          type: { ...inFamily, drawFrom: { band: 'input-depth' } },
        },
      ),
    ).toBe(50_000)
  })

  it('a required field of this family stops it, band or no band', () => {
    const own = { ...footingWidth, usedBy: ['family'] }
    expect(
      volumeOf([own], '[Length] * [Width]', {}, { type: inFamily, band: { thicknessMm: 40 } }),
    ).toBeUndefined()
  })
})

it('knows the names a formula may read with no field of the name', () => {
  for (const name of ['Thickness', 'Depth', 'waste', 'Width', 'Section area'])
    expect(isSizeName(name)).toBe(true)
  expect(isSizeName('Rebar')).toBe(false)
})

describe('conditionFormulaFields reads the levels as they are now', () => {
  const formula = (text: string) => ({ kind: 'formula', text }) as const
  const field = (id: string, more: Partial<PdfField> = {}): PdfField => ({
    id,
    name: id,
    kind: 'number',
    order: 0,
    ...more,
  })
  const texts = (out: ReturnType<typeof conditionFormulaFields>) =>
    out.map((each) => `${each.id}=${each.text}`)

  it('takes the condition over its family over the field, the first of an id', () => {
    const fields = [
      field('a', { default: formula('1') }),
      field('b', { default: formula('2') }),
      field('c', { default: formula('3') }),
      field('c', { default: formula('other') }),
    ]
    const takeoffFolders = [
      { id: 'f', name: 'F', family: { fieldDefaults: { b: formula('family') } } },
    ] as never
    const type = { fieldDefaults: { a: formula('own') }, folderId: 'f' } as never
    expect(texts(conditionFormulaFields(type, { fields, takeoffFolders }))).toEqual([
      'a=own',
      'b=family',
      'c=3',
      'c=3',
    ])
  })

  it('answers from the list given, with no earlier answer kept', () => {
    const type = {} as never
    const list = [field('a', { default: formula('1') }), field('b')]
    expect(texts(conditionFormulaFields(type, { fields: list }))).toEqual(['a=1'])
    list[0] = field('a', { default: formula('2') })
    list[1] = field('b', { default: formula('3') })
    expect(texts(conditionFormulaFields(type, { fields: list }))).toEqual(['a=2', 'b=3'])
    expect(texts(conditionFormulaFields(type, { fields: [field('a')] }))).toEqual([])
  })
})

describe('the answers kept per frozen list and condition (FCP-2)', () => {
  const deepFrozen = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
      Object.freeze(value)
      for (const each of Object.values(value)) deepFrozen(each)
    }
    return value
  }
  /** The same content, in new objects that are not frozen: read afresh, as before the cache. */
  const afresh = <T>(value: T): T => structuredClone(value)
  const fieldsOf = (...names: string[]): PdfField[] =>
    names.map((name, order) => ({ id: name, name, kind: 'number', order }))

  it('keeps an answer for the same frozen objects, and only those', () => {
    const fields = deepFrozen(fieldsOf('A', 'B'))
    const type = deepFrozen({
      kind: 'measure-area' as const,
      fieldDefaults: { A: { kind: 'formula' as const, text: 'B * 2' } },
    })
    const first = conditionFormulaFields(type, { fields })
    expect(conditionFormulaFields(type, { fields })).toBe(first)
    expect(conditionFormulaFields(type, { fields: deepFrozen([...fields]) })).not.toBe(first)
    expect(conditionFormulaFields(deepFrozen({ ...type }), { fields })).not.toBe(first)
    expect(conditionFormulaFields(type, { fields, takeoffFolders: deepFrozen([]) })).not.toBe(first)
    // Not frozen: read afresh each time, so an edit in place is seen at once.
    const open = fieldsOf('A', 'B')
    expect(conditionFormulaFields({ ...type }, { fields: open })).not.toBe(
      conditionFormulaFields({ ...type }, { fields: open }),
    )
  })

  it('sees a change to the list, the condition or a family at once', () => {
    const fields = deepFrozen(fieldsOf('A', 'B'))
    const type = deepFrozen({ kind: 'measure-area' as const, folderId: 'family' })
    const names = (asked: Parameters<typeof conditionFormulaFields>[1], kind = type) =>
      conditionFormulaFields(kind, asked).map((formula) => `${formula.name}=${formula.text}`)
    const family = (text: string) =>
      deepFrozen([
        {
          id: 'family',
          name: 'Family',
          order: 0,
          parentId: null,
          family: { fieldDefaults: { A: { kind: 'formula' as const, text } } },
        },
      ])
    expect(names({ fields })).toEqual([])
    expect(names({ fields, takeoffFolders: family('B') })).toEqual(['A=B'])
    expect(names({ fields, takeoffFolders: family('B + 1') })).toEqual(['A=B + 1'])
    const withDefault = deepFrozen([
      { ...fields[0], default: { kind: 'formula' as const, text: '7' } },
      fields[1],
    ])
    expect(names({ fields: withDefault })).toEqual(['A=7'])
    const own = deepFrozen({
      ...type,
      fieldDefaults: { B: { kind: 'formula' as const, text: '9' } },
    })
    expect(names({ fields }, own)).toEqual(['B=9'])
  })

  it('equals the answer read afresh over a run of random edits', () => {
    // A small seeded generator, so a failure repeats.
    let seed = 20261106
    const random = (below: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed % below
    }
    let fields: PdfField[] = fieldsOf('Depth', 'Height', 'Volume', 'Extra')
    let type: FormulaScope['type'] = { kind: 'measure-area', folderId: 'one' }
    let folders: NonNullable<FormulaScope['setup']>['takeoffFolders'] = [
      { id: 'one', name: 'One', order: 0, parentId: 'two' } as never,
      { id: 'two', name: 'Two', order: 1, parentId: null } as never,
    ]
    const texts = ['Depth * 2', 'Height + Depth', 'Area * Depth', '1 / 0', 'Volume + 1', 'Extra']
    const someId = () => fields[random(fields.length)].id
    const someText = () => texts[random(texts.length)]
    for (let step = 0; step < 300; step++) {
      switch (random(7)) {
        case 0:
          fields = [...fields, ...fieldsOf(`Added ${step}`).map((f) => ({ ...f, order: step }))]
          break
        case 1:
          if (fields.length > 2) fields = fields.filter((field) => field.id !== someId())
          break
        case 2: {
          const id = someId()
          fields = fields.map((field) =>
            field.id === id ? { ...field, default: { kind: 'formula', text: someText() } } : field,
          )
          break
        }
        case 3:
          type = {
            ...type,
            fieldDefaults: {
              ...type.fieldDefaults,
              [someId()]: { kind: 'formula', text: someText() },
            },
          }
          break
        case 4:
          folders = folders?.map((folder) =>
            folder.id === (random(2) ? 'one' : 'two')
              ? {
                  ...folder,
                  family: { fieldDefaults: { [someId()]: { kind: 'formula', text: someText() } } },
                }
              : folder,
          )
          break
        case 5: {
          const id = someId()
          fields = fields.map((field) =>
            field.id === id ? { ...field, order: random(20) } : field,
          )
          break
        }
        default:
          break // An edit to an object's value: every list stays the same object.
      }
      deepFrozen(fields)
      deepFrozen(type)
      deepFrozen(folders)
      const setup = { fields, takeoffFolders: folders }
      expect(conditionFormulaFields(type, setup)).toEqual(
        conditionFormulaFields(afresh(type), afresh(setup)),
      )
      const real = () => ({ lengthMm: 2000, areaMm2: 3000, solidAreaMm2: 3000 }) as RealQuantities
      const own = { [someId()]: random(50) }
      expect(applyConditionFormulas(real(), { type, setup, own })).toEqual(
        applyConditionFormulas(real(), { type: afresh(type), setup: afresh(setup), own }),
      )
    }
  })
})
