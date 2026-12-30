/**
 * The per-list answers behind measuring an object (`fieldOfId`, `depthFieldCandidates`,
 * `repeatInSetup`): each kept for a list object, so they answer as a scan does, and an edit, which
 * makes a new list, is read at once.
 */
import { describe, expect, it } from 'vitest'
import { depthFieldCandidates, FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { type PdfField, REPEAT_FIELD_ID } from '../model/field'
import { conditionDefaultOf, defaultMeasurementType, fixedFieldId } from '../model/measurement-type'
import type { PdfDocument } from '../model/document'
import { repeatsAtAll } from './repeat'

const field = (id: string, more: Partial<PdfField> = {}): PdfField => ({
  id,
  name: id,
  kind: 'length',
  order: 0,
  ...more,
})
const constant = (value: number) => ({ kind: 'constant', value }) as const
const type = defaultMeasurementType('measure-area')

describe('a field by its id, kept per list', () => {
  it('answers the first of an id, and an edited list at once', () => {
    const list = [field('a', { default: constant(1) }), field('a', { default: constant(2) })]
    const setup = { fields: list, takeoffFolders: [] }
    expect(conditionDefaultOf(type, 'a', setup)?.default).toEqual(constant(1))
    expect(conditionDefaultOf(type, 'b', setup)).toBeUndefined()
    const edited = [field('a', { default: constant(3) })]
    expect(conditionDefaultOf(type, 'a', { fields: edited, takeoffFolders: [] })?.default).toEqual(
      constant(3),
    )
    expect(conditionDefaultOf(type, 'a', setup)?.default).toEqual(constant(1))
  })

  it('reads a field added to the same list', () => {
    const list = [field('other')]
    expect(fixedFieldId(list, 'depthMm')).toBeUndefined()
    list.push(field(FIXED_INPUT_IDS.depthMm))
    expect(fixedFieldId(list, 'depthMm')).toBe(FIXED_INPUT_IDS.depthMm)
    expect(fixedFieldId(undefined, 'depthMm')).toBeUndefined()
  })
})

describe('the Depth candidates, kept per list', () => {
  it('answers in order, and an edited list at once', () => {
    const fixed = field(FIXED_INPUT_IDS.depthMm)
    const named = field('mine', { name: 'Thickness' })
    expect(depthFieldCandidates([named, fixed]).map((each) => each.id)).toEqual([
      FIXED_INPUT_IDS.depthMm,
      'mine',
    ])
    const list = [named]
    expect(depthFieldCandidates(list).map((each) => each.id)).toEqual(['mine'])
    expect(depthFieldCandidates(list)).toEqual(depthFieldCandidates(list))
    expect(depthFieldCandidates([field('none')])).toEqual([])
    expect(depthFieldCandidates(undefined)).toEqual([])
  })
})

describe('Repeat in the setup, kept per lists', () => {
  const documentOf = (records: Partial<PdfDocument['records']>) =>
    ({
      records: { markups: [], measurementTypes: [type], takeoffFolders: [], ...records },
    }) as unknown as Pick<PdfDocument, 'records'>

  it('follows each of the lists when it is new', () => {
    const plain = documentOf({})
    expect(repeatsAtAll(plain)).toBe(false)
    // The same types with a new folder list: read again.
    const folders = [
      {
        id: 'f',
        name: 'F',
        parentId: null,
        order: 0,
        family: { fieldDefaults: { [REPEAT_FIELD_ID]: constant(2) } },
      },
    ] as unknown as PdfDocument['records']['takeoffFolders']
    expect(repeatsAtAll({ records: { ...plain.records, takeoffFolders: folders } })).toBe(true)
    expect(repeatsAtAll(plain)).toBe(false)
  })
})
