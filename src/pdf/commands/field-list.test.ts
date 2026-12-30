/**
 * The field list's commands: add, edit, move, delete, a choice from a picker, defaults and
 * opt-outs, and the family's side of Used by. Each mutation is applied to a copy, as the history
 * does; a refusal throws its message. Made-up values.
 */
import { describe, expect, it } from 'vitest'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { type PdfField, REPEAT_FIELD_ID, MEASURE_FIELD_IDS } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import {
  addFieldChoiceMutation,
  addFieldMutation,
  CHOICE_COLOR_MESSAGE,
  deleteFieldMutation,
  editFieldMutation,
  FIELD_BUILT_IN_MESSAGE,
  fieldEditChangesZoneValue,
  fieldNameTakenMessage,
  fittedFieldValue,
  moveFieldMutation,
  setFieldDefaultMutation,
  setFieldUsedByFamilyMutation,
  setFieldZoneOptOutMutation,
} from './field-list'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { markupHistory, testZone } from './test-fixtures'

const SQUARE = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]

const PHASE: PdfField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 0,
  choices: [
    { id: 'c-podium', name: 'Podium', brings: { height: 6000 } },
    { id: 'c-tower', name: 'Tower' },
  ],
}
const HEIGHT: PdfField = { id: 'height', name: 'Height', kind: 'length', order: 1 }
const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 2,
  several: 'copies',
  choices: [
    { id: 'l1', name: 'L1' },
    { id: 'l2', name: 'L2' },
  ],
}

/** A document with Phase, Height and Levels, a condition in family Walls, an object and a zone. */
function sample() {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = structuredClone([PHASE, HEIGHT, LEVELS])
  document.records.takeoffFolders.push(
    ...([
      { id: 'walls', name: 'Walls', parentId: null, order: 0, family: { hiddenQuantities: [2] } },
      { id: 'cip', name: 'CIP', parentId: 'walls', order: 0, family: {} },
      { id: 'decks', name: 'Decks', parentId: null, order: 1, family: { hiddenQuantities: [2] } },
    ] as PdfTakeoffFolder[]),
  )
  const type = { ...defaultMeasurementType('measure-area'), id: 'type-wall', name: 'Wall' }
  type.folderId = 'cip'
  type.fieldDefaults = { phase: { kind: 'constant', value: 'Tower' } }
  document.records.measurementTypes.push(type)
  const object = {
    id: 'object',
    kind: 'measure-area',
    typeId: 'type-wall',
    fields: { phase: 'Podium', height: 3000, 'input-levels': ['L1', 'L2'] },
    geometry: {
      loops: [
        [
          { x: 0, y: 0, fields: { phase: 'Tower' } },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
    },
  } as unknown as PdfMarkup
  const zone = testZone({ setId: 'unused', name: 'Podium', outline: SQUARE }) as PdfZoneMarkup
  zone.zoneFields = { phase: 'Podium' }
  const both = testZone({ setId: 'unused', name: 'Both', outline: SQUARE }) as PdfZoneMarkup
  both.id = 'zone-both'
  both.zoneFields = { phase: 'Tower', height: 6000 }
  document.records.markups.push(object, zone, both)
  return { document, zoneId: zone.id }
}

/** `mutate` applied to a copy of `document`, as a commit would. */
function apply(document: PdfDocument, mutate: HistoryMutation<PdfDocument>): PdfDocument {
  const candidate = structuredClone(document)
  mutate(candidate, document)
  return candidate
}

const fieldIn = (document: PdfDocument, id: string) =>
  document.records.fields!.find((field) => field.id === id)!
const objectIn = (document: PdfDocument) =>
  document.records.markups.find((markup) => markup.id === 'object') as unknown as {
    fields?: Record<string, unknown>
    geometry: { loops: { fields?: Record<string, unknown> }[][] }
  }

describe('addFieldMutation', () => {
  it('adds a field last, with a new id, tidy', () => {
    const { document } = sample()
    let added = ''
    const after = apply(
      document,
      addFieldMutation(
        { name: '  Depth ', kind: 'length', usedBy: [], splitRows: true },
        { onAdded: (id) => (added = id) },
      ),
    )
    const depth = fieldIn(after, added)
    expect(depth).toMatchObject({ name: 'Depth', kind: 'length', order: 3 })
    expect(depth.usedBy).toBeUndefined()
    // F21: number fields never split rows.
    expect(depth.splitRows).toBeUndefined()
  })

  it('refuses a blank name, a taken one, and a measure’s or Repeat’s', () => {
    const { document } = sample()
    expect(() => apply(document, addFieldMutation({ name: ' ', kind: 'number' }))).toThrow()
    expect(() => apply(document, addFieldMutation({ name: 'height', kind: 'number' }))).toThrow(
      fieldNameTakenMessage('height'),
    )
    expect(() => apply(document, addFieldMutation({ name: 'Area', kind: 'number' }))).toThrow()
    expect(() => apply(document, addFieldMutation({ name: 'Repeat', kind: 'number' }))).toThrow()
  })

  it('makes the list when the document has none yet', () => {
    const { document } = sample()
    document.records.fields = []
    const after = apply(document, addFieldMutation({ name: 'Mix', kind: 'choice', choices: [] }))
    expect(after.records.fields).toHaveLength(1)
  })

  it('takes Used by from the picker’s families (F16)', () => {
    const { document } = sample()
    const after = apply(
      document,
      addFieldMutation({ id: 'mix', name: 'Mix', kind: 'choice', usedBy: ['walls'] }),
    )
    expect(fieldIn(after, 'mix').usedBy).toEqual(['walls'])
  })
})

describe('editFieldMutation', () => {
  it('renames a choice everywhere it is held', () => {
    const { document, zoneId } = sample()
    const choices = structuredClone(PHASE.choices!)
    choices[0].name = 'Base'
    const after = apply(document, editFieldMutation('phase', { choices }))
    expect(objectIn(after).fields?.phase).toBe('Base')
    const zone = after.records.markups.find((m) => m.id === zoneId) as PdfZoneMarkup
    expect(zone.zoneFields?.phase).toBe('Base')
  })

  it('deletes the values of a removed choice, and a zone left setting nothing', () => {
    const { document, zoneId } = sample()
    const after = apply(
      document,
      editFieldMutation('phase', { choices: [structuredClone(PHASE.choices![1])] }),
    )
    expect(objectIn(after).fields?.phase).toBeUndefined()
    expect(after.records.markups.some((m) => m.id === zoneId)).toBe(false)
    expect(after.records.markups.some((m) => m.id === 'zone-both')).toBe(true)
    // The condition's default (Tower) stays.
    expect(
      after.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldDefaults?.phase,
    ).toEqual({ kind: 'constant', value: 'Tower' })
  })

  it('refuses repeated or blank choice names', () => {
    const { document } = sample()
    expect(() =>
      apply(
        document,
        editFieldMutation('phase', {
          choices: [
            { id: 'a', name: 'X' },
            { id: 'b', name: ' x ' },
          ],
        }),
      ),
    ).toThrow()
    expect(() =>
      apply(document, editFieldMutation('phase', { choices: [{ id: 'a', name: ' ' }] })),
    ).toThrow()
  })

  it('keeps what fits a new kind and drops the rest', () => {
    const { document } = sample()
    const after = apply(document, editFieldMutation('height', { kind: 'boolean' }))
    expect(objectIn(after).fields?.height).toBeUndefined()
    // What Podium brought goes too (F7).
    expect(fieldIn(after, 'phase').choices![0].brings).toBeUndefined()
  })

  it('turns a list into one value and back (F11)', () => {
    const { document } = sample()
    // PLV1: the system Levels field stays copies, whatever an edit asks.
    const kept = apply(document, editFieldMutation('input-levels', { several: undefined }))
    expect(kept.records.fields?.find((field) => field.id === 'input-levels')?.several).toBe(
      'copies',
    )
    expect(objectIn(kept).fields?.['input-levels']).toEqual(['L1', 'L2'])
  })

  it('refuses making a field edges-only while zones set it, naming the zones', () => {
    const { document } = sample()
    expect(() => apply(document, editFieldMutation('phase', { appliesTo: 'edges' }))).toThrow(
      /Phase is set by the zones "Podium" and "Tower", which give values to objects/,
    )
    // A field no zone sets may be.
    expect(() =>
      apply(document, editFieldMutation('input-levels', { appliesTo: 'edges' })),
    ).not.toThrow()
  })

  it('drops objects’ values of a field made edges-only, and edges’ of one made objects-only', () => {
    const { document } = sample()
    document.records.markups = document.records.markups.filter((m) => m.kind !== 'zone')
    const both = apply(document, editFieldMutation('phase', { appliesTo: 'both' }))
    expect(objectIn(both).geometry.loops[0][0].fields?.phase).toBe('Tower')
    const edges = apply(both, editFieldMutation('phase', { appliesTo: 'edges' }))
    expect(objectIn(edges).fields?.phase).toBeUndefined()
    expect(objectIn(edges).geometry.loops[0][0].fields?.phase).toBe('Tower')
    const objects = apply(both, editFieldMutation('phase', { appliesTo: undefined }))
    expect(objectIn(objects).geometry.loops[0][0].fields).toBeUndefined()
  })

  it('drops zones’ values of a field the drawing reads (F8)', () => {
    const { document } = sample()
    const after = apply(document, editFieldMutation('height', { drawingReads: true }))
    const both = after.records.markups.find((m) => m.id === 'zone-both') as PdfZoneMarkup
    expect(both.zoneFields).toEqual({ phase: 'Tower' })
    expect(objectIn(after).fields?.height).toBe(3000)
  })

  it('renames the field in formulas that read it', () => {
    const { document } = sample()
    document.records.fields!.push({
      id: 'volume',
      name: 'Volume',
      kind: 'number',
      order: 3,
      default: { kind: 'formula', text: '[Area] * [ height ]' },
    })
    const after = apply(document, editFieldMutation('height', { name: 'Clear height' }))
    expect(fieldIn(after, 'volume').default).toEqual({
      kind: 'formula',
      text: '[Area] * [Clear height]',
    })
  })

  it('refuses a built-in field', () => {
    const { document } = sample()
    expect(() => apply(document, editFieldMutation(REPEAT_FIELD_ID, { name: 'Times' }))).toThrow(
      FIELD_BUILT_IN_MESSAGE,
    )
  })

  it('edits Used by, an empty list meaning every family', () => {
    const { document } = sample()
    const after = apply(document, editFieldMutation('height', { usedBy: ['walls', 'walls'] }))
    expect(fieldIn(after, 'height').usedBy).toEqual(['walls'])
    const every = apply(after, editFieldMutation('height', { usedBy: [] }))
    expect(fieldIn(every, 'height').usedBy).toBeUndefined()
  })
})

describe('moveFieldMutation', () => {
  it('moves a field in the list', () => {
    const { document } = sample()
    const after = apply(document, moveFieldMutation('input-levels', 0))
    expect(
      [...after.records.fields!].sort((a, b) => a.order - b.order).map((field) => field.id),
    ).toEqual(['input-levels', 'phase', 'height'])
  })
})

describe('deleteFieldMutation', () => {
  it('deletes the field and every value of it, a zone left empty with it', () => {
    const { document, zoneId } = sample()
    document.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldZoneOptOut = [
      'phase',
    ]
    const after = apply(document, deleteFieldMutation('phase'))
    expect(after.records.fields!.map((field) => field.id)).toEqual(['height', 'input-levels'])
    expect(objectIn(after).fields).toEqual({ height: 3000, 'input-levels': ['L1', 'L2'] })
    expect(objectIn(after).geometry.loops[0][0].fields).toBeUndefined()
    expect(after.records.markups.some((m) => m.id === zoneId)).toBe(false)
    const both = after.records.markups.find((m) => m.id === 'zone-both') as PdfZoneMarkup
    expect(both.zoneFields).toEqual({ height: 6000 })
    expect(
      after.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldDefaults,
    ).toBeUndefined()
    expect(
      after.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldZoneOptOut,
    ).toBeUndefined()
  })

  it('removes what choices bring of it', () => {
    const { document } = sample()
    const after = apply(document, deleteFieldMutation('height'))
    expect(fieldIn(after, 'phase').choices![0].brings).toBeUndefined()
  })

  it('refuses while another field’s formula reads it', () => {
    const { document } = sample()
    document.records.fields!.push({
      id: 'volume',
      name: 'Volume',
      kind: 'number',
      order: 3,
      default: { kind: 'formula', text: '[Area] * [Height]' },
    })
    expect(() => apply(document, deleteFieldMutation('height'))).toThrow(/Volume reads Height/)
  })
})

describe('addFieldChoiceMutation (F16)', () => {
  it('adds a choice with no Used by of its own', () => {
    const { document } = sample()
    let name = ''
    const after = apply(
      document,
      addFieldChoiceMutation('phase', ' Roof ', { onAdded: (added) => (name = added) }),
    )
    const roof = fieldIn(after, 'phase').choices!.at(-1)!
    expect(roof.name).toBe('Roof')
    expect(roof.usedBy).toBeUndefined()
    expect(name).toBe('Roof')
  })

  it('does nothing for a name the field has, and refuses a number field', () => {
    const { document } = sample()
    let name = ''
    const after = apply(
      document,
      addFieldChoiceMutation('phase', 'podium', { onAdded: (added) => (name = added) }),
    )
    expect(fieldIn(after, 'phase').choices).toHaveLength(2)
    expect(name).toBe('Podium')
    expect(() => apply(document, addFieldChoiceMutation('height', 'Tall'))).toThrow()
  })

  it('saves its swatch as every other is, and refuses one that is no color', () => {
    const { document } = sample()
    const after = apply(document, addFieldChoiceMutation('phase', 'Roof', { color: ' #AABBCC ' }))
    expect(fieldIn(after, 'phase').choices!.at(-1)!.color).toBe('#aabbcc')
    expect(() =>
      apply(document, addFieldChoiceMutation('phase', 'Roof', { color: 'red' })),
    ).toThrow(CHOICE_COLOR_MESSAGE)
  })
})

describe('a locked zone (owner decision 5, as the category cascades did)', () => {
  const locked = () => {
    const { document, zoneId } = sample()
    document.records.markups.find((m) => m.id === zoneId)!.locked = true
    return { document, choices: fieldIn(document, 'phase').choices! }
  }

  it('refuses removing or renaming the choice it holds', () => {
    const { document, choices } = locked()
    const without = choices.filter((choice) => choice.name !== 'Podium')
    expect(() => apply(document, editFieldMutation('phase', { choices: without }))).toThrow(
      LOCKED_MARKUP_MESSAGE,
    )
    const renamed = choices.map((c) => (c.name === 'Podium' ? { ...c, name: 'Base' } : c))
    expect(() => apply(document, editFieldMutation('phase', { choices: renamed }))).toThrow(
      LOCKED_MARKUP_MESSAGE,
    )
    expect(() => apply(document, editFieldMutation('phase', { appliesTo: 'edges' }))).toThrow(
      LOCKED_MARKUP_MESSAGE,
    )
  })

  it('lets an edit through that leaves its value as it is', () => {
    const { document, choices } = locked()
    const renamed = choices.map((c) => (c.name === 'Tower' ? { ...c, name: 'Upper' } : c))
    const after = apply(document, editFieldMutation('phase', { choices: renamed }))
    expect(fieldIn(after, 'phase').choices!.map((c) => c.name)).toEqual(['Podium', 'Upper'])
    expect(
      apply(document, editFieldMutation('phase', { name: 'Stage' })).records.fields![0].name,
    ).toBe('Stage')
  })

  it('a refusal the stores can ask of a sheet not loaded', () => {
    const field = structuredClone(PHASE)
    const rename = field.choices!.map((c) => (c.name === 'Podium' ? { ...c, name: 'Base' } : c))
    expect(fieldEditChangesZoneValue(field, { choices: rename }, 'Podium')).toBe(true)
    expect(fieldEditChangesZoneValue(field, { choices: rename }, 'Tower')).toBe(false)
    expect(fieldEditChangesZoneValue(field, { name: 'Stage' }, 'Podium')).toBe(false)
  })
})

describe('setFieldDefaultMutation', () => {
  it('sets and clears a constant on a condition', () => {
    const { document } = sample()
    const set = apply(
      document,
      setFieldDefaultMutation({ typeId: 'type-wall' }, 'height', { kind: 'constant', value: 3200 }),
    )
    expect(
      set.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldDefaults?.height,
    ).toEqual({ kind: 'constant', value: 3200 })
    const cleared = apply(set, setFieldDefaultMutation({ typeId: 'type-wall' }, 'height', null))
    expect(
      cleared.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldDefaults
        ?.height,
    ).toBeUndefined()
  })

  it('sets a family’s, the family made when the folder gives nothing yet', () => {
    const { document } = sample()
    delete document.records.takeoffFolders[1].family
    const after = apply(
      document,
      setFieldDefaultMutation({ folderId: 'cip' }, 'phase', { kind: 'constant', value: 'tower' }),
    )
    expect(after.records.takeoffFolders[1].family?.fieldDefaults?.phase).toEqual({
      kind: 'constant',
      value: 'Tower',
    })
  })

  it('refuses a value that does not fit, a measure, and a field that is gone', () => {
    const { document } = sample()
    const wall = { typeId: 'type-wall' }
    expect(() =>
      apply(document, setFieldDefaultMutation(wall, 'phase', { kind: 'constant', value: 'Roof' })),
    ).toThrow()
    expect(() =>
      apply(document, setFieldDefaultMutation(wall, 'height', { kind: 'constant', value: 'x' })),
    ).toThrow()
    expect(() =>
      apply(
        document,
        setFieldDefaultMutation(wall, MEASURE_FIELD_IDS.area, { kind: 'constant', value: 1 }),
      ),
    ).toThrow(FIELD_BUILT_IN_MESSAGE)
    expect(() =>
      apply(document, setFieldDefaultMutation(wall, 'gone', { kind: 'constant', value: 1 })),
    ).toThrow()
  })

  it('takes a Repeat default (F18)', () => {
    const { document } = sample()
    const after = apply(
      document,
      setFieldDefaultMutation({ typeId: 'type-wall' }, REPEAT_FIELD_ID, {
        kind: 'constant',
        value: 9,
      }),
    )
    expect(
      after.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldDefaults?.[
        REPEAT_FIELD_ID
      ],
    ).toEqual({ kind: 'constant', value: 9 })
  })

  it('fits several values to a list (F11)', () => {
    expect(fittedFieldValue(LEVELS, 'l2')).toEqual(['L2'])
    expect(fittedFieldValue(LEVELS, ['L1', 'Lx', 'l1'])).toEqual(['L1'])
    expect(fittedFieldValue(PHASE, ['tower', 'Podium'])).toBe('Tower')
  })
})

describe('setFieldZoneOptOutMutation (F9)', () => {
  it('opts a condition out and back in', () => {
    const { document } = sample()
    const out = apply(document, setFieldZoneOptOutMutation({ typeId: 'type-wall' }, 'height', true))
    expect(
      out.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldZoneOptOut,
    ).toEqual(['height'])
    const back = apply(out, setFieldZoneOptOutMutation({ typeId: 'type-wall' }, 'height', false))
    expect(
      back.records.measurementTypes.find((type) => type.id === 'type-wall')!.fieldZoneOptOut,
    ).toBeUndefined()
  })
})

describe('setFieldUsedByFamilyMutation (U1 from the family)', () => {
  it('adds the family to a field’s list, a field of no list reaching it already', () => {
    const { document } = sample()
    document.records.fields![1].usedBy = ['decks']
    const on = apply(document, setFieldUsedByFamilyMutation('height', 'walls', true))
    expect(fieldIn(on, 'height').usedBy).toEqual(['decks', 'walls'])
    const none = apply(document, setFieldUsedByFamilyMutation('phase', 'walls', true))
    expect(fieldIn(none, 'phase').usedBy).toBeUndefined()
  })

  it('takes the family off: a field of no list then names every other family', () => {
    const { document } = sample()
    const off = apply(document, setFieldUsedByFamilyMutation('phase', 'walls', false))
    expect(fieldIn(off, 'phase').usedBy).toEqual(['decks'])
  })

  it('refuses taking off a family the field reaches through one above, or its only family', () => {
    const { document } = sample()
    document.records.fields![1].usedBy = ['walls']
    expect(() => apply(document, setFieldUsedByFamilyMutation('height', 'cip', false))).toThrow(
      /through Walls/,
    )
    expect(() => apply(document, setFieldUsedByFamilyMutation('height', 'walls', false))).toThrow(
      /Walls only/,
    )
  })
})
