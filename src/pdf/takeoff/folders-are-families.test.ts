/**
 * Folders are families, as WE23 defines them: a folder holding a family record is a family with its
 * tab, whatever it gives; a plain folder is none, so its conditions are Unsorted; an Extra is a
 * condition in a family marked so. Through the real commands and the quantity port. A family holds
 * no pricing (WE8): a move takes the family's values as for any family field, and every value a
 * condition holds itself is kept.
 */
import { describe, expect, it } from 'vitest'
import { TAKEOFF_UNSORTED_ELEMENT } from '../../takeoff/contract/reader'
import { elementOfCondition } from '../../takeoff/row-model'
import { templateTabs } from '../../takeoff/workbook-setup'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { usedByNames, usedBySummary, usedByToggled } from '../../ui/used-by-picker'
import { fieldNotUsedMessage, setFieldValueMutation } from '../commands/fields'
import { editFieldMutation } from '../commands/field-list'
import { runPdfCommand } from '../commands/history'
import {
  addConditionMutation,
  addProjectFamilyMutation,
  addTakeoffFolderMutation,
  deleteTakeoffFolderMutation,
  familyChangeRefusal,
  familyMoveRefusal,
  moveConditionsAcrossFamiliesMutation,
  moveConditionsToFamilyMutation,
  moveTakeoffItemsRefusal,
  newFamilyWithConditionsMutation,
  nextTakeoffFolderName,
  resetConditionToFamilyMutation,
  setTakeoffFamilyMutation,
  TAKEOFF_MESSAGES,
} from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import {
  conditionFamilyFolder,
  isExtraCondition,
  isFamilyFolder,
  isUnsortedCondition,
  overridesField,
} from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { TAKEOFF_FOLDER_MAX_DEPTH, type PdfConditionFamily } from '../model/takeoff'
import { pdfDocumentErrors } from '../model/validation'
import { markupCategoryValues } from './categories'
import { familyPickerFamilies } from './condition-setup'
import { usedByOptions } from './used-by'

let n = 0
const opts = { now: T0, newId: () => `wb75-${++n}` }

/** What the Columns family gives its conditions. */
const GIVES: PdfConditionFamily = { hiddenQuantities: [3] }

/**
 * A saved takeoff in the shape every project had before WB75: a family (Columns), a plain folder
 * (Temporary work), and conditions added in either.
 */
function saved() {
  const history = markupHistory()
  const run = (mutate: Parameters<typeof runPdfCommand>[1]) => {
    const result = runPdfCommand(history, mutate)
    expect(result.status, JSON.stringify(result)).toBe('committed')
  }
  run(addTakeoffFolderMutation('Columns', null, { ...opts, newId: () => 'fam' }))
  run(setTakeoffFamilyMutation('fam', GIVES))
  run(addTakeoffFolderMutation('Temporary work', null, { ...opts, newId: () => 'plain' }))
  run((candidate) => {
    candidate.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'scale-1',
      ),
    )
  })
  const add = (
    name: string,
    folderId: string | null,
    values?: { hiddenQuantities?: (1 | 2 | 3)[] },
  ) => {
    let id = ''
    run(
      addConditionMutation(
        { kind: 'measure-count', name, folderId },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    // Quantities shown is no value a new condition takes: set as its own after it is made.
    if (values?.hiddenQuantities)
      run((candidate) => {
        const held = candidate.records.measurementTypes.find((entry) => entry.id === id)!
        held.hiddenQuantities = values.hiddenQuantities
      })
    return id
  }
  const draw = (typeId: string, count: number) =>
    run((candidate) => {
      for (let at = 0; at < count; at++)
        candidate.records.markups.push(
          createMeasurementMarkup(
            candidate,
            {
              kind: 'measure-count',
              pageId: 'page-1',
              typeId,
              geometry: { points: [{ x: 10 * (at + 1), y: 10 }] },
              author: 'Ann',
              at: T0,
            },
            () => `wb75-m-${++n}`,
          ),
        )
    })
  const type = (id: string) =>
    history.document.records.measurementTypes.find((entry) => entry.id === id)!
  const folders = () => history.document.records.takeoffFolders
  return { history, run, add, draw, type, folders }
}

const portOf = (document: PdfDocument) => {
  const held = JSON.parse(JSON.stringify(document))
  return createPdfQuantitySource(
    createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => structuredClone(held),
        bytes: async () => null,
      },
      openPdfs: () => null,
    }),
  )
}

/** takeoff-fields.md M5: the Crew input as a project field (a family gives its default). */
const addCrewField = (candidate: PdfDocument) => {
  ;(candidate.records.fields ??= []).push({ id: 'crew', name: 'Crew', kind: 'number', order: 0 })
}

const standing = async (document: PdfDocument, id: string) => {
  const answer = await portOf(document).conditions!(null, { documentId: document.documentId })
  if ('refusal' in answer) throw new Error(answer.refusal)
  const condition = answer.conditions.find((entry) => entry.id === id)!
  return {
    condition,
    folders: answer.folders ?? [],
    element: elementOfCondition(condition, answer.folders ?? [], templateTabs([])).id,
  }
}

describe('a plain folder is no family; its conditions are Unsorted (WB75, WE23)', () => {
  it('tells a family, a plain folder, Unsorted and Extras apart', () => {
    const { run, add, type, folders } = saved()
    run(addTakeoffFolderMutation('Extras', 'fam', { ...opts, newId: () => 'extras' }))
    run(setTakeoffFamilyMutation('extras', { extra: true }))
    run(addTakeoffFolderMutation('Walls', null, { ...opts, newId: () => 'tab' }))
    run(addTakeoffFolderMutation('CIP', 'tab', { ...opts, newId: () => 'cip' }))
    const inPlain = add('Shoring', 'plain')
    const inFamily = add('Column', 'fam')
    const extra = add('Column extra', 'extras')
    const inCip = add('Wall', 'cip')
    const find = (id: string) => folders().find((folder) => folder.id === id)!
    expect(['fam', 'extras', 'plain', 'tab', 'cip'].map((id) => isFamilyFolder(find(id)))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
    expect(
      [inPlain, inFamily, extra, inCip].map((id) => isUnsortedCondition(folders(), type(id))),
    ).toEqual([true, false, false, true])
    expect([inPlain, inFamily, extra].map((id) => isExtraCondition(folders(), type(id)))).toEqual([
      false,
      false,
      true,
    ])
    expect(conditionFamilyFolder(folders(), type(extra))?.id).toBe('extras')
    run(setTakeoffFamilyMutation('cip', GIVES))
    expect(isUnsortedCondition(folders(), type(inCip))).toBe(false)
  })

  it('a family with inputs and nothing else has its tab', async () => {
    const { history, add, run, folders, type } = saved()
    run(addCrewField)
    run(
      setTakeoffFamilyMutation('plain', {
        fieldDefaults: { crew: { kind: 'constant', value: 2 } },
      }),
    )
    const id = add('Shoring', 'plain')
    expect(isUnsortedCondition(folders(), type(id))).toBe(false)
    expect((await standing(history.document, id)).element).toBe('family:temporary work')
  })

  it('keeps a plain folder’s conditions on Unsorted, with no family (the definition)', async () => {
    const { history, add, draw } = saved()
    const id = add('Shoring', 'plain')
    draw(id, 2)
    const { element, condition } = await standing(history.document, id)
    expect(element).toBe(TAKEOFF_UNSORTED_ELEMENT)
    expect(condition.family).toBeUndefined()
    expect(condition.folderId).toBe('plain')
    expect(conditionFamilyFolder(history.document.records.takeoffFolders, condition)).toBe(
      undefined,
    )
  })

  it('keeps a condition’s own values on Unsorted (WB38)', async () => {
    const { history, add, draw, type } = saved()
    const id = add('Own', 'plain', { hiddenQuantities: [2] })
    draw(id, 3)
    expect(type(id).hiddenQuantities).toEqual([2])
    expect((await standing(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })
})

describe('moves into a family or a folder (WB75, WB22, WB69)', () => {
  it('takes a condition into a plain folder with every value kept, one undo step', async () => {
    const { history, add, draw, run, type } = saved()
    const id = add('Own', null, { hiddenQuantities: [2] })
    draw(id, 3)
    const held = structuredClone(type(id))
    const markups = structuredClone(history.document.records.markups)
    let report: unknown
    run(moveConditionsToFamilyMutation([id], 'plain', { onMoved: (list) => (report = list) }))
    expect(report).toEqual([{ conditionId: id, name: 'Own', takes: [], keeps: [] }])
    const { folderId: _was, order: _order, ...kept } = held
    expect(type(id)).toMatchObject({ ...kept, folderId: 'plain' })
    expect(history.document.records.markups).toEqual(markups)
    expect((await standing(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
    history.undo()
    expect(type(id).folderId).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('New family makes, sets up and fills the family in one step, undone as one (November 3)', () => {
    const { history, add, draw, type, folders } = saved()
    const a = add('Column A', null)
    const b = add('Column B', 'plain')
    draw(a, 2)
    const before = structuredClone(history.document.records)
    let familyId = ''
    let report: { conditionId: string }[] = []
    const result = runPdfCommand(
      history,
      newFamilyWithConditionsMutation('Columns 2', GIVES, [a, b], {
        ...opts,
        onAdded: (id) => (familyId = id),
        onMoved: (list) => (report = list),
      }),
    )
    expect(result.status).toBe('committed')
    const made = folders().find((entry) => entry.id === familyId)!
    expect(made).toMatchObject({ name: 'Columns 2', parentId: null, family: GIVES })
    expect(report.map((entry) => entry.conditionId)).toEqual([a, b])
    expect([type(a).folderId, type(b).folderId]).toEqual([familyId, familyId])
    expect(type(a).hiddenQuantities).toEqual([3])
    expect(isUnsortedCondition(folders(), type(a))).toBe(false)
    expect(pdfDocumentErrors(history.document)).toEqual([])
    // One Undo takes the family and the moves back together; the drawing stays.
    history.undo()
    expect(history.document.records).toEqual(before)
  })

  it('New family with nothing set is a plain folder, its conditions on Unsorted', async () => {
    const { history, add, type, folders } = saved()
    const id = add('Shoring', null)
    let familyId = ''
    runPdfCommand(
      history,
      newFamilyWithConditionsMutation('Scaffold', null, [id], {
        ...opts,
        onAdded: (made) => (familyId = made),
      }),
    )
    const made = folders().find((entry) => entry.id === familyId)!
    expect(made.family).toBeUndefined()
    expect(isFamilyFolder(made)).toBe(false)
    expect(type(id).folderId).toBe(familyId)
    expect((await standing(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })

  it('New family refused for one condition makes nothing at all', () => {
    const { history, add } = saved()
    const inFamily = add('In family', 'fam')
    const before = structuredClone(history.document.records)
    const result = runPdfCommand(
      history,
      newFamilyWithConditionsMutation('Columns 2', null, [inFamily], opts),
    )
    expect(result.status).toBe('rejected')
    expect(history.document.records).toEqual(before)
  })

  it('refuses what is there already, a family’s own condition and a Default', () => {
    const { history, add } = saved()
    const inPlain = add('In plain', 'plain')
    const inFamily = add('In family', 'fam')
    const records = history.document.records
    expect(familyMoveRefusal(records, [inPlain], 'plain')).toBe(TAKEOFF_MESSAGES.sameFamily)
    expect(familyMoveRefusal(records, [inFamily], 'plain')).toBe(TAKEOFF_MESSAGES.inFamily)
    const seeded = records.measurementTypes.find((type) => type.kind === 'measure-count')!
    expect(familyMoveRefusal(records, [seeded.id], 'plain')).toBe(TAKEOFF_MESSAGES.defaultStays)
    expect(familyMoveRefusal(records, [inPlain], 'gone')).toBe(TAKEOFF_MESSAGES.noFolder)
  })

  it('out of a plain folder into a family takes its values, its drawing kept (WB22, WB69)', async () => {
    const { history, add, draw, run, type } = saved()
    const id = add('Column', 'plain')
    draw(id, 2)
    const markups = structuredClone(history.document.records.markups)
    let report: { takes: string[]; keeps: string[] }[] = []
    run(moveConditionsToFamilyMutation([id], 'fam', { onMoved: (list) => (report = list) }))
    expect(report[0]).toMatchObject({ takes: ['hiddenQuantities'], keeps: [] })
    expect(type(id).hiddenQuantities).toEqual([3])
    expect(history.document.records.markups).toEqual(markups)
    expect((await standing(history.document, id)).element).toBe('family:columns')
  })

  it('a condition holding its own value keeps it against the family (WE8: no pricing special case)', () => {
    const { add, run, type } = saved()
    const id = add('Column', null, { hiddenQuantities: [1] })
    let report: { takes: string[]; keeps: string[] }[] = []
    run(moveConditionsToFamilyMutation([id], 'fam', { onMoved: (list) => (report = list) }))
    expect(report[0]).toMatchObject({ takes: [], keeps: ['hiddenQuantities'] })
    expect(type(id).hiddenQuantities).toEqual([1])
    expect(type(id).familyOverrides).toEqual(['hiddenQuantities'])
  })

  it('from a family into a plain folder keeps what it took, so no value moves', async () => {
    const { history, add, draw, run, type } = saved()
    const id = add('Column', 'fam')
    draw(id, 2)
    expect(familyChangeRefusal(history.document.records, [id], 'plain')).toBeNull()
    run(moveConditionsAcrossFamiliesMutation([id], 'plain'))
    expect(type(id).hiddenQuantities).toEqual([3])
    expect((await standing(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })
})

describe('what stayed working (WB75)', () => {
  it('nesting limits read Families and still hold', () => {
    const { history, run } = saved()
    expect(TAKEOFF_MESSAGES.tooDeep).toBe(`Families nest at most ${TAKEOFF_FOLDER_MAX_DEPTH} deep.`)
    expect(TAKEOFF_MESSAGES.intoItself).toBe('A family cannot go inside itself.')
    run(addTakeoffFolderMutation('B', 'plain', { ...opts, newId: () => 'b' }))
    run(addTakeoffFolderMutation('C', 'b', { ...opts, newId: () => 'c' }))
    const records = history.document.records
    expect(moveTakeoffItemsRefusal(records, [{ kind: 'folder', id: 'plain' }], 'c')).toBe(
      TAKEOFF_MESSAGES.intoItself,
    )
    const deep = runPdfCommand(history, addTakeoffFolderMutation('D', 'c', opts))
    expect(JSON.stringify(deep)).toContain(TAKEOFF_MESSAGES.tooDeep)
  })

  it('a new family with only a name is one command, and undoes as one', () => {
    const { history, add } = saved()
    const before = history.document.records.takeoffFolders.length
    const result = runPdfCommand(history, addProjectFamilyMutation('Scaffold', null, {}, opts))
    expect(result.status).toBe('committed')
    const folders = history.document.records.takeoffFolders
    const made = folders.find((folder) => folder.name === 'Scaffold')!
    // WE23: a family that gives nothing yet is a family (it has a tab), saved as the `WE-5`
    // contract's empty family.
    expect(made.family).toEqual({ fieldDefaults: {} })
    expect(isFamilyFolder(made)).toBe(true)
    add('In it', made.id)
    history.undo()
    history.undo()
    expect(history.document.records.takeoffFolders).toHaveLength(before)
  })

  it('names a new family Family, and deleting one moves what it holds up a level', () => {
    const { history, add, run, type } = saved()
    expect(nextTakeoffFolderName(history.document, null)).toBe('Family')
    run(addTakeoffFolderMutation('Family', null, opts))
    expect(nextTakeoffFolderName(history.document, null)).toBe('Family 2')
    const id = add('Shoring', 'plain')
    run(deleteTakeoffFolderMutation('plain'))
    expect(type(id).folderId).toBeUndefined()
  })

  it('Reset to family still takes the family’s value over a kept one (WB69)', () => {
    const { history, add, run, type } = saved()
    run(addCrewField)
    run(
      setTakeoffFamilyMutation('fam', {
        ...GIVES,
        fieldDefaults: { crew: { kind: 'constant', value: 2 } },
      }),
    )
    const id = add('Column', 'fam')
    run((candidate) => {
      const held = candidate.records.measurementTypes.find((entry) => entry.id === id)!
      held.hiddenQuantities = [2]
    })
    expect(
      overridesField(history.document.records.takeoffFolders, type(id), 'hiddenQuantities'),
    ).toBe(true)
    run(resetConditionToFamilyMutation(id))
    expect(type(id).hiddenQuantities).toEqual([3])
    expect(type(id).familyOverrides).toBeUndefined()
  })

  it('leaves a saved document valid and its folders and conditions byte for byte', async () => {
    const { history, add, draw } = saved()
    const id = add('Shoring', 'plain')
    draw(id, 1)
    draw(add('Column', 'fam'), 1)
    const before = JSON.stringify(history.document.records)
    await standing(history.document, id)
    expect(JSON.stringify(history.document.records)).toBe(before)
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })
})

describe('category limits on a plain folder and on families (WB75 with TK28)', () => {
  const SET = 'built'

  /** `saved()` with a set of two values and a condition with an object in each place asked. */
  function limited(usedBy?: string[]) {
    const job = saved()
    const { run, add, draw, history } = job
    run((candidate) => {
      // takeoff-fields.md M5: Built on as a choice field, Used by on the field (U1).
      ;(candidate.records.fields ??= []).push({
        id: SET,
        name: 'Built on',
        kind: 'choice',
        order: 0,
        splitRows: true,
        choices: [
          { id: 'v-deck', name: 'Deck' },
          { id: 'v-mat', name: 'Mat' },
        ],
      })
    })
    if (usedBy) run(editFieldMutation(SET, { usedBy }))
    const object = (name: string, folderId: string | null) => {
      const id = add(name, folderId)
      draw(id, 1)
      const records = history.document.records
      const markup = records.markups.find((entry) => 'typeId' in entry && entry.typeId === id)!
      return markup.id
    }
    const held = (id: string) => history.document.records.markups.find((entry) => entry.id === id)!
    const reads = (id: string) =>
      markupCategoryValues(history.document, held(id), SET).map((value) => value.name)
    const set = () => history.document.records.fields!.find((entry) => entry.id === SET)!
    return { ...job, object, held, reads, set }
  }

  it('names a plain folder, offered by its label with no suffix, as a valid document', () => {
    const { history, run, set } = limited()
    const offered = usedByOptions(history.document.records, undefined, undefined)
    expect(offered).toContainEqual({
      id: 'plain',
      name: 'Temporary work',
      path: 'Temporary work',
    })
    run(editFieldMutation(SET, { usedBy: ['plain'] }))
    expect(set().usedBy).toEqual(['plain'])
    expect(usedBySummary(set().usedBy, usedByOptions(history.document.records))).toBe(
      'Temporary work',
    )
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('reaches its conditions and leaves out a family off the list', () => {
    const { run, object, reads, history } = limited(['plain'])
    const shoring = object('Shoring', 'plain')
    const column = object('Column', 'fam')
    run(setFieldValueMutation({ kind: 'markups', ids: [shoring] }, SET, 'Deck'))
    expect(reads(shoring)).toEqual(['Deck'])
    const refused = runPdfCommand(
      history,
      setFieldValueMutation({ kind: 'markups', ids: [column] }, SET, 'Deck'),
    )
    expect(JSON.stringify(refused)).toContain(fieldNotUsedMessage('Built on'))
    expect(reads(column)).toEqual([])
  })

  it('a condition no family gives anything sees every set, on the list or not (WB49)', () => {
    const { run, object, reads } = limited(['fam'])
    run(addTakeoffFolderMutation('Other', null, { ...opts, newId: () => 'other' }))
    const inPlain = object('In plain', 'plain')
    const inOther = object('In other', 'other')
    const loose = object('Loose', null)
    run(setFieldValueMutation({ kind: 'markups', ids: [inPlain, inOther, loose] }, SET, 'Mat'))
    expect([reads(inPlain), reads(inOther), reads(loose)]).toEqual([['Mat'], ['Mat'], ['Mat']])
  })

  it('keeps reading once the named folder is a family; one off the list stops, its value kept', () => {
    const { run, object, reads, held } = limited(['plain'])
    run(addTakeoffFolderMutation('Other', null, { ...opts, newId: () => 'other' }))
    const named = object('Named', 'plain')
    const off = object('Off', 'other')
    run(setFieldValueMutation({ kind: 'markups', ids: [named, off] }, SET, 'Deck'))
    run(setTakeoffFamilyMutation('plain', GIVES))
    expect(reads(named)).toEqual(['Deck'])
    run(setTakeoffFamilyMutation('other', GIVES))
    expect(reads(off)).toEqual([])
    expect((held(off) as { fields?: Record<string, string> }).fields).toEqual({
      [SET]: 'Deck',
    })
    run(setTakeoffFamilyMutation('other', null))
    expect(reads(off)).toEqual(['Deck'])
  })

  it('a limit on a parent reaches a nested folder, a family or not', () => {
    const { run, object, reads } = limited(['fam', 'plain'])
    run(addTakeoffFolderMutation('Nested', 'plain', { ...opts, newId: () => 'nested' }))
    run(addTakeoffFolderMutation('Inner', 'plain', { ...opts, newId: () => 'inner' }))
    run(setTakeoffFamilyMutation('inner', GIVES))
    const plain = object('In nested', 'nested')
    const inner = object('In inner', 'inner')
    run(setFieldValueMutation({ kind: 'markups', ids: [plain, inner] }, SET, 'Mat'))
    expect([reads(plain), reads(inner)]).toEqual([['Mat'], ['Mat']])
  })

  it('a saved limit on a tab holds by id, whatever the family reads as', () => {
    const { run, object, reads, set, history } = limited()
    run((candidate) => {
      candidate.records.takeoffFolders.push(
        {
          id: 'tab',
          name: 'Beams (Cast-in-place concrete)',
          parentId: null,
          order: 9,
          templateLink: { bookId: 'b', templateId: 't-tab' },
        },
        {
          id: 'beams',
          name: 'Beams',
          parentId: 'tab',
          order: 0,
          templateLink: { bookId: 'b', templateId: 't-fam' },
          family: GIVES,
        },
      )
    })
    run(editFieldMutation(SET, { usedBy: ['tab'] }))
    const beam = object('Beam', 'beams')
    const column = object('Column', 'fam')
    run(setFieldValueMutation({ kind: 'markups', ids: [beam] }, SET, 'Deck'))
    expect(reads(beam)).toEqual(['Deck'])
    expect(reads(column)).toEqual([])
    expect(set().usedBy).toEqual(['tab'])
    const names = {
      nameOf: ({ templateId }: { templateId: string }) =>
        templateId === 't-tab' ? 'Beams' : undefined,
      tradeOf: () => undefined,
    }
    // Owner, November 3: one Beams row for both, ticked by the tab's id alone, its ids as saved.
    const options = usedByOptions(history.document.records, names, set().usedBy)
    const tab = options.find(({ id }) => id === 'tab')!
    expect(tab).toEqual({ id: 'tab', name: 'Beams', path: 'Beams', ids: ['tab', 'beams'] })
    expect(options.filter(({ name }) => name === 'Beams')).toHaveLength(1)
    expect(usedByNames(set().usedBy, tab)).toBe(true)
    expect(usedBySummary(set().usedBy, options)).toBe('Beams')
    expect(set().usedBy).toEqual(['tab'])
    // Unticking drops it whole; ticking names both.
    expect(usedByToggled(set().usedBy, 'tab', options)).toEqual([])
    expect(usedByToggled([], 'tab', options)).toEqual(['tab', 'beams'])
    run(editFieldMutation(SET, { usedBy: usedByToggled([], 'tab', options) }))
    expect(reads(beam)).toEqual(['Deck'])
    expect(reads(column)).toEqual([])
  })

  it('a move back into a plain folder brings a kept value back, none lost (WB69, WB75)', () => {
    const { run, object, reads, held } = limited(['plain'])
    const column = object('Column', 'plain')
    run(setFieldValueMutation({ kind: 'markups', ids: [column] }, SET, 'Mat'))
    const id = (held(column) as { typeId: string }).typeId
    run(moveConditionsAcrossFamiliesMutation([id], 'fam'))
    expect(reads(column)).toEqual([])
    run(moveConditionsAcrossFamiliesMutation([id], 'plain'))
    expect(reads(column)).toEqual(['Mat'])
  })

  it('deleting a named family keeps the set limited, not open to every family', () => {
    const { run, set } = limited(['plain'])
    run(deleteTakeoffFolderMutation('plain'))
    expect(set().usedBy).toEqual(['plain'])
  })
})

describe('the Family field (WB75)', () => {
  it('gives the Family picker each family by its name under its parents', () => {
    const { history, run } = saved()
    run(addTakeoffFolderMutation('Screeds', 'fam', { ...opts, newId: () => 'nested' }))
    expect(familyPickerFamilies(history.document.records)).toEqual([
      { id: 'fam', name: 'Columns', path: [] },
      { id: 'nested', name: 'Screeds', path: ['Columns'] },
      { id: 'plain', name: 'Temporary work', path: [] },
    ])
  })

  it('says nothing of price in a picker (PO1, PO25); a plain folder is offered, and is no family', () => {
    const { history } = saved()
    const { records } = history.document
    expect(familyPickerFamilies(records)).toEqual([
      { id: 'fam', name: 'Columns', path: [] },
      { id: 'plain', name: 'Temporary work', path: [] },
    ])
    expect(isFamilyFolder(records.takeoffFolders.find((folder) => folder.id === 'plain')!)).toBe(
      false,
    )
  })
})
