/**
 * A condition's sizes in a family with blank, required fields: what is blank, what its name reads,
 * confirming it and Reset to family, through the PDF history as the workbook's write runs them.
 */
import { describe, expect, it } from 'vitest'
import { type PdfHistory, runPdfCommand } from '../commands/history'
import { editMeasurementTypeMutation } from '../commands/measurement-types'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  moveConditionsToFamilyMutation,
  setTakeoffFamilyMutation,
} from '../commands/takeoff'
import { addFamilySizesMutation, sizeInName } from '../commands/family-sizes'
import { markupHistory, T0, testId } from '../commands/test-fixtures'
import {
  createProjectDocument,
  type ProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { blankConditionSizes, nameSizeFill, requiredSizeBlank } from '../model/condition-inputs'
import {
  conditionDefaultOf,
  conditionSizes,
  defaultMeasurementType,
  type PdfMeasurementType,
} from '../model/measurement-type'
import type { PdfField, PdfFieldDefault } from '../model/field'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { acceptNameSizesMutation, resetConditionInputMutation } from './condition-sizes'
import { projectTakeoffOf } from '../project/takeoff-setup'
import { sizeMeasures } from './measures'
import { createWorkbookSizes } from './workbook-family-moves'

const opts = { newId: testId, now: T0 }
const IN = 25.4
const c = (value: number): PdfFieldDefault => ({ kind: 'constant', value })

const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  if (result.status !== 'committed')
    throw new Error(result.status === 'rejected' ? result.errors[0] : result.status)
}

/** A field a family uses, with the family's default of it (F5 level 6). */
interface FamilyField {
  id: string
  name: string
  kind: 'length' | 'number'
  required?: true
  default?: number
}

const BEAM_FIELDS: FamilyField[] = [
  { id: 'beam-width', name: 'Width', kind: 'length', required: true },
  { id: 'input-height', name: 'Depth', kind: 'length', required: true },
]
const COLUMN_FIELDS: FamilyField[] = [
  { id: 'input-height', name: 'Height', kind: 'length', required: true },
]
const DECK_FIELDS: FamilyField[] = [
  { id: 'input-depth', name: 'Thickness', kind: 'length', required: true },
  { id: 'rebar', name: 'Rebar density', kind: 'number', default: 150 },
]

/** The project's fields of `list`, used by family `folder` (U1); the band is drawn from Width (F8). */
const projectFields = (list: readonly FamilyField[], folder: string): PdfField[] =>
  list.map(({ id, name, kind, required }, order) => ({
    id,
    name,
    kind,
    order,
    usedBy: [folder],
    ...(required ? { required } : {}),
    ...(id === 'beam-width' ? { drawingReads: true as const } : {}),
  }))

/** The family's defaults of `list`. */
const familyDefaults = (list: readonly FamilyField[]) =>
  Object.fromEntries(list.flatMap((f) => (f.default === undefined ? [] : [[f.id, c(f.default)]])))

function job(fields: FamilyField[], band = false) {
  const history = markupHistory()
  let folder = ''
  run(
    history,
    addTakeoffFolderMutation('Family', null, { ...opts, onAdded: (id) => (folder = id) }),
  )
  // A new document's list holds the fixed sizes already (`builtInSizeFields`): these take their place.
  run(history, (candidate) => {
    const given = projectFields(fields, folder)
    const ids = new Set(given.map((field) => field.id))
    const names = new Set(given.map((field) => field.name))
    candidate.records.fields = [
      ...candidate.records.fields.filter((field) => !ids.has(field.id) && !names.has(field.name)),
      ...given,
    ]
  })
  const family = {
    fieldDefaults: familyDefaults(fields),
    ...(band ? { drawFrom: { band: 'beam-width' } } : {}),
  }
  if (band || Object.keys(family.fieldDefaults).length)
    run(history, setTakeoffFamilyMutation(folder, family))
  const add = (kind: PdfMeasurementType['kind'], name: string, values = {}) => {
    let id = ''
    run(
      history,
      addConditionMutation({ kind, name, folderId: folder, values } as never, {
        ...opts,
        onAdded: (added) => (id = added),
      }),
    )
    return id
  }
  const type = (id: string) => history.document.records.measurementTypes.find((t) => t.id === id)!
  const records = () => history.document.records
  return { history, folder, add, type, records }
}

describe('a condition with no size (WB77)', () => {
  it('lists its blank required fields', () => {
    const { add, type, records } = job(BEAM_FIELDS, true)
    expect(blankConditionSizes(records(), type(add('measure-polylength', 'Beam B14')))).toEqual([
      { name: 'Width', fieldId: 'beam-width' },
      { name: 'Depth', fieldId: 'input-height' },
    ])
  })

  it('asks a count of such a family for its footprint, which no field holds', () => {
    const { add, type, records } = job(COLUMN_FIELDS)
    expect(blankConditionSizes(records(), type(add('measure-count', 'Column C4')))).toEqual([
      { name: 'Height', fieldId: 'input-height' },
      { name: 'Width × Length' },
    ])
    const sized = add('measure-count', 'Column C5', {
      countShape: 'rectangular',
      countWidthMm: 600,
      countLengthMm: 600,
    })
    expect(blankConditionSizes(records(), type(sized))).toEqual([
      { name: 'Height', fieldId: 'input-height' },
    ])
  })

  it('asks nothing of a family with no required field, so a saved book stays as it is', () => {
    const { add, type, records } = job([{ id: 'input-height', name: 'Height', kind: 'length' }])
    expect(blankConditionSizes(records(), type(add('measure-count', 'Stair')))).toEqual([])
  })
})

describe('sizes given as a condition is made (WB77)', () => {
  it('New sizes… fills the family’s blank fields, so nothing needs attention', () => {
    const { history, folder, type, records } = job(BEAM_FIELDS, true)
    const made: string[] = []
    run(
      history,
      addFamilySizesMutation(folder, 'measure-polylength', [{ name: 'B1', sides: [609.6, 762] }], {
        ...opts,
        onAdded: (id) => made.push(id),
      }),
    )
    const held = type(made[0]!)
    expect(blankConditionSizes(records(), held)).toEqual([])
    expect(held.fieldDefaults).toEqual({ 'beam-width': c(609.6), 'input-height': c(762) })
    expect(held.quantities.heightMm).toBeUndefined()
    expect(conditionSizes(held, records()).heightMm).toBe(762)
  })

  it('a move into a blank family keeps the sizes the condition has (WB69)', () => {
    const { history, folder, type, records } = job(BEAM_FIELDS, true)
    let id = ''
    run(
      history,
      addConditionMutation(
        {
          kind: 'measure-polylength',
          name: 'Beam 24×38',
          folderId: null,
          values: { drawAs: 'band', thicknessMm: 609.6, quantities: { heightMm: 965.2 } },
        },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    run(history, moveConditionsToFamilyMutation([id], folder))
    const held = type(id)
    expect(held.thicknessMm).toBe(609.6)
    expect(conditionSizes(held, records()).heightMm).toBe(965.2)
    expect(blankConditionSizes(records(), held)).toEqual([])
  })
})

describe('a size in the name, suggested (WB80)', () => {
  const fillOf = (records: Parameters<typeof nameSizeFill>[0], type: PdfMeasurementType) =>
    nameSizeFill(records, type, sizeInName(type.name))

  it('reads a Linear’s first side as Width and its second as Depth', () => {
    const { add, type, records } = job(BEAM_FIELDS, true)
    expect(fillOf(records(), type(add('measure-polylength', 'Beam B14 12×24')))).toEqual({
      text: '12×24',
      sizes: [
        { name: 'Width', mm: 304.8, fieldId: 'beam-width' },
        { name: 'Depth', mm: 609.6, fieldId: 'input-height' },
      ],
    })
  })

  it('suggests nothing for a name with no size, or a condition with its sizes', () => {
    const { add, type, history, records } = job(BEAM_FIELDS, true)
    expect(fillOf(records(), type(add('measure-polylength', 'Beam B14')))).toBeNull()
    const id = add('measure-polylength', 'Beam B5 24×38')
    run(history, acceptNameSizesMutation([id]))
    expect(fillOf(records(), type(id))).toBeNull()
  })

  it('fills only what is blank: a size set by hand stays', () => {
    const { add, type, history, records } = job(BEAM_FIELDS, true)
    const id = add('measure-polylength', 'Beam B5 24×38')
    run(history, editMeasurementTypeMutation(id, { drawAs: 'band', thicknessMm: 18 * IN }))
    expect(fillOf(records(), type(id))?.sizes).toEqual([
      { name: 'Depth', mm: 965.2, fieldId: 'input-height' },
    ])
    run(history, acceptNameSizesMutation([id]))
    expect(type(id).thicknessMm).toBe(18 * IN)
    expect(conditionSizes(type(id), records()).heightMm).toBe(965.2)
  })

  it('reads a Count’s two sides as its footprint, and an Area’s one side as its depth', () => {
    const column = job(COLUMN_FIELDS)
    const id = column.add('measure-count', `Column C4 2'-6"×4'-0"`)
    expect(fillOf(column.records(), column.type(id))?.sizes).toEqual([
      { name: 'Width', mm: 762 },
      { name: 'Length', mm: 1219.2 },
    ])
    run(column.history, acceptNameSizesMutation([id]))
    expect(column.type(id)).toMatchObject({
      countShape: 'rectangular',
      countWidthMm: 762,
      countLengthMm: 1219.2,
    })
    const deck = job(DECK_FIELDS)
    const slab = deck.add('measure-area', '8" PT Deck')
    expect(fillOf(deck.records(), deck.type(slab))?.sizes).toEqual([
      { name: 'Thickness', mm: 203.2, fieldId: 'input-depth' },
    ])
    run(deck.history, acceptNameSizesMutation([slab]))
    expect(conditionSizes(deck.type(slab), deck.records()).depthMm).toBe(203.2)
    expect(blankConditionSizes(deck.records(), deck.type(slab))).toEqual([])
  })
})

describe('confirming a name’s size (WB80)', () => {
  it('counts only once confirmed: the width and depth are then the condition’s', () => {
    const { add, type, history, records } = job(BEAM_FIELDS, true)
    const id = add('measure-polylength', 'Beam B5 24×38')
    expect(type(id).thicknessMm).toBeUndefined()
    const sizes = (held: PdfMeasurementType) =>
      sizeMeasures(held, conditionSizes(held, records()), {}, records())
    expect(sizes(type(id))).toEqual([])
    run(history, acceptNameSizesMutation([id]))
    const held = type(id)
    expect(held).toMatchObject({ drawAs: 'band', thicknessMm: 609.6 })
    expect(held.fieldDefaults).toEqual({ 'beam-width': c(609.6), 'input-height': c(965.2) })
    expect(blankConditionSizes(records(), held)).toEqual([])
    expect(sizes(held).map(({ name }) => name)).toEqual(['Height', 'Width'])
  })

  it('confirms a whole family in one undo step, leaving those with nothing to read', () => {
    const { add, type, history } = job(BEAM_FIELDS, true)
    const ids = [
      add('measure-polylength', 'Beam B14 12×24'),
      add('measure-polylength', `Beam B62 4'-0"×2'-0"`),
      add('measure-polylength', 'Beam B99'),
    ]
    let done: string[] = []
    run(
      history,
      acceptNameSizesMutation(ids, (list) => (done = list)),
    )
    expect(done).toEqual(ids.slice(0, 2))
    expect(type(ids[1]).thicknessMm).toBe(1219.2)
    expect(type(ids[2]).fieldDefaults).toBeUndefined()
    history.undo()
    expect(type(ids[0]).thicknessMm).toBeUndefined()
    expect(type(ids[1]).fieldDefaults).toBeUndefined()
  })
})

describe('the workbook’s write (WB69, WB80)', () => {
  const memoryEditor = (start: ProjectDocument) => {
    let project = start
    return {
      project: () => project,
      read: async () => project,
      edit: async (_id: string, _label: string, change: (now: ProjectDocument) => unknown) => {
        const next = change(project)
        if (typeof next === 'string') return { ok: false as const, reason: next }
        project = next as ProjectDocument
        return { ok: true as const, changed: true }
      },
    }
  }

  it('confirms a project’s condition in one step of the project’s history', async () => {
    const folder: PdfTakeoffFolder = {
      id: 'beams',
      name: 'Beams',
      parentId: null,
      order: 0,
      family: { fieldDefaults: {}, drawFrom: { band: 'beam-width' } },
    } as PdfTakeoffFolder
    const condition = {
      ...defaultMeasurementType('measure-polylength'),
      id: 'b14',
      name: 'Beam B14 12×24',
      folderId: 'beams',
      order: 0,
      drawFrom: { band: 'beam-width' },
    }
    const project = reviseProjectDocument(
      createProjectDocument({ name: 'Job', documentId: 'p' }),
      (draft) => {
        draft.takeoff = {
          fields: projectFields(BEAM_FIELDS, 'beams'),
          conditions: { folders: [folder], conditions: [condition as never] },
        }
      },
    )
    const editor = memoryEditor(project)
    const setSizes = createWorkbookSizes({
      editor: editor as never,
      files: { runSetup: async () => ({ undo: null }) },
    })
    const done = await setSizes({
      projectId: 'p',
      label: 'Confirm sizes from names',
      action: { kind: 'accept-name' },
      conditions: [{ scope: { id: 'p', kind: 'project' }, conditionId: 'b14' }],
    })
    expect(done.refused).toEqual([])
    expect(done.changed).toEqual(['b14'])
    expect(done.undo).toHaveLength(1)
    const { conditions } = projectTakeoffOf(editor.project()).conditions!
    const held = conditions[0] as PdfMeasurementType
    expect(held).toMatchObject({ drawAs: 'band', thicknessMm: 304.8 })
    expect(held.fieldDefaults).toEqual({ 'beam-width': c(304.8), 'input-height': c(609.6) })
  })
})

describe('a kept size over the family’s (WB69)', () => {
  const FAMILY: FamilyField[] = [
    { id: 'beam-width', name: 'Width', kind: 'length', default: 18 * IN },
    { id: 'input-height', name: 'Depth', kind: 'length', default: 30 * IN },
  ]

  it('reads as the condition’s, over the family’s value', () => {
    const { add, type, history, records } = job(FAMILY, true)
    const id = add('measure-polylength', 'Beam B76')
    run(history, editMeasurementTypeMutation(id, { drawAs: 'band', thicknessMm: 24 * IN }))
    expect(conditionDefaultOf(type(id), 'beam-width', records())?.from).toBe('condition')
    expect(conditionDefaultOf(type(id), 'input-height', records())?.from).toBe('family')
    expect(type(id).fieldDefaults).toEqual({ 'beam-width': c(24 * IN) })
  })

  it('Reset to family takes the family’s value, on the drawing too', () => {
    const { add, type, history } = job(FAMILY, true)
    const id = add('measure-polylength', 'Beam B76')
    run(history, editMeasurementTypeMutation(id, { drawAs: 'band', thicknessMm: 24 * IN }))
    run(history, resetConditionInputMutation(id, 'beam-width'))
    const held = type(id)
    expect(held.fieldDefaults).toBeUndefined()
    expect(held.thicknessMm).toBe(18 * IN)
  })
})

// The field row's Required (WB77) and the workbook's blank size read one rule.
describe('a required size’s blank', () => {
  it('is no value, or a number not above 0; a size, a choice or a formula is a value', () => {
    expect(requiredSizeBlank(undefined)).toBe(true)
    expect(requiredSizeBlank({ kind: 'constant', value: 0 })).toBe(true)
    expect(requiredSizeBlank({ kind: 'constant', value: 300 })).toBe(false)
    expect(requiredSizeBlank({ kind: 'constant', value: 'B' })).toBe(false)
    expect(requiredSizeBlank({ kind: 'formula', text: '[Width] * 2' })).toBe(false)
  })
})
