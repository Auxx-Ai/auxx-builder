/**
 * Condition families: a folder's values reach its conditions in one command, the nearest family
 * wins, a condition's own edit becomes an override, Reset to family takes the family's value again,
 * moving out keeps the values (CF3), Duplicate stays in the family in a color of its own (CF4,
 * CF6), the ramp shades by size, and schema 35 saves it. WE8: a family holds no pricing; the family
 * dialog's Extras switch writes `family.extra`.
 */
import { describe, expect, it } from 'vitest'
import {
  isExtraCondition,
  isExtrasFamily,
  isFamilyFolder,
  isUnsortedCondition,
} from '../model/condition-family'
import { familyDraftType, familyOfDraft } from '../takeoff/condition-setup'
import { readPdfDocument, serializePdfDocument } from '../model/serialization'
import { pdfDocumentErrors } from '../model/validation'
import { type PdfHistory, runPdfCommand } from './history'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  duplicateConditionMutation,
  editConditionMutation,
  moveTakeoffItemsMutation,
  newFamilyWithConditionsMutation,
  resetConditionToFamilyMutation,
  setTakeoffFamilyMutation,
} from './takeoff'
import { keepFamilyReferences } from './reconcile'
import { markupHistory, T0, testId } from './test-fixtures'

const opts = { newId: testId, now: T0 }
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  if (result.status !== 'committed')
    throw new Error(result.status === 'rejected' ? result.errors[0] : result.status)
}
const added = (
  history: PdfHistory,
  mutation: (onAdded: (id: string) => void) => Parameters<typeof runPdfCommand>[1],
) => {
  let id = ''
  run(
    history,
    mutation((value) => (id = value)),
  )
  return id
}
const type = (history: PdfHistory, id: string) =>
  history.document.records.measurementTypes.find((entry) => entry.id === id)!
const folderOf = (history: PdfHistory, id: string) =>
  history.document.records.takeoffFolders.find((entry) => entry.id === id)!

function decks() {
  const history = markupHistory()
  const folder = added(history, (onAdded) =>
    addTakeoffFolderMutation('Decks', null, { ...opts, onAdded }),
  )
  const sizes = ['8 in', '10 in'].map((name, index) =>
    added(history, (onAdded) =>
      addConditionMutation(
        {
          kind: 'measure-area',
          name,
          folderId: folder,
          values: { quantities: { depthMm: 200 + index * 50 } },
        },
        { ...opts, onAdded },
      ),
    ),
  )
  return { history, folder, sizes }
}

describe('condition families (CF-1)', () => {
  it('gives its values to every condition in one undo step; the nearest family wins', () => {
    const { history, folder, sizes } = decks()
    run(
      history,
      setTakeoffFamilyMutation(folder, { measureTo: 'centerline', hiddenQuantities: [3] }),
    )
    for (const id of sizes) {
      expect(type(history, id).measureTo).toBe('centerline')
      expect(type(history, id).hiddenQuantities).toEqual([3])
    }
    const mild = added(history, (onAdded) =>
      addTakeoffFolderMutation('Mild', folder, { ...opts, onAdded }),
    )
    run(history, setTakeoffFamilyMutation(mild, { hiddenQuantities: [2] }))
    run(
      history,
      moveTakeoffItemsMutation([{ kind: 'condition', id: sizes[1] }], {
        parentId: mild,
        beforeId: null,
      }),
    )
    expect(type(history, sizes[1]).hiddenQuantities).toEqual([2])
    expect(type(history, sizes[1]).measureTo).toBe('centerline')
    expect(pdfDocumentErrors(history.document)).toEqual([])
    history.undo()
    expect(type(history, sizes[1]).hiddenQuantities).toEqual([3])
  })

  it('marks an own edit as an override, and Reset to family takes the family again', () => {
    const { history, folder, sizes } = decks()
    run(history, setTakeoffFamilyMutation(folder, { measureTo: 'centerline' }))
    run(history, editConditionMutation(sizes[0], { values: { measureTo: 'outside' } }))
    expect(type(history, sizes[0]).familyOverrides).toEqual(['measureTo'])
    run(
      history,
      setTakeoffFamilyMutation(folder, { measureTo: 'centerline', hiddenQuantities: [1] }),
    )
    expect(type(history, sizes[0]).measureTo).toBe('outside')
    expect(type(history, sizes[0]).hiddenQuantities).toEqual([1])
    expect(type(history, sizes[1]).measureTo).toBe('centerline')
    run(history, resetConditionToFamilyMutation(sizes[0]))
    expect(type(history, sizes[0]).familyOverrides).toBeUndefined()
    expect(type(history, sizes[0]).measureTo).toBe('centerline')
  })

  it('keeps inherited values when a condition moves out (CF3)', () => {
    const { history, folder, sizes } = decks()
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [3] }))
    run(
      history,
      moveTakeoffItemsMutation([{ kind: 'condition', id: sizes[0] }], {
        parentId: null,
        beforeId: null,
      }),
    )
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [2] }))
    expect(type(history, sizes[0]).hiddenQuantities).toEqual([3])
    expect(type(history, sizes[1]).hiddenQuantities).toEqual([2])
  })

  it('duplicates inside the family in a color of its own (CF4, CF6)', () => {
    const { history, folder, sizes } = decks()
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [3] }))
    const copy = added(history, (onAdded) =>
      duplicateConditionMutation(sizes[0], { ...opts, onAdded }),
    )
    expect(type(history, copy).folderId).toBe(folder)
    expect(type(history, copy).hiddenQuantities).toEqual([3])
    expect(type(history, copy).style.strokeColor).not.toBe(
      type(history, sizes[0]).style.strokeColor,
    )
  })

  it('shades by size with the ramp (darker is thicker); off by default', () => {
    const { history, folder, sizes } = decks()
    const before = type(history, sizes[0]).style.strokeColor
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [3] }))
    expect(type(history, sizes[0]).style.strokeColor).toBe(before)
    run(
      history,
      setTakeoffFamilyMutation(folder, {
        hiddenQuantities: [3],
        shadeBySize: { color: '#1c7ed6' },
      }),
    )
    const thin = type(history, sizes[0]).style.strokeColor ?? ''
    const thick = type(history, sizes[1]).style.strokeColor ?? ''
    const lightness = (hex: string) =>
      [1, 3, 5].reduce((sum, at) => sum + Number.parseInt(hex.slice(at, at + 2), 16), 0)
    expect(lightness(thin)).toBeGreaterThan(lightness(thick))
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('saves and reads a family back, and refuses an invalid one', () => {
    const { history, folder } = decks()
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [3] }))
    const again = readPdfDocument(JSON.parse(serializePdfDocument(history.document)))
    expect(again).toMatchObject({ status: 'ok', upgraded: false })
    const bad = structuredClone(history.document)
    bad.records.takeoffFolders[0].family = {}
    expect(pdfDocumentErrors(bad).length).toBeGreaterThan(0)
  })

  it('writes the Extras mark from the family dialog, keeps the class record, and Undo takes it back (WE23)', () => {
    const { history, folder, sizes } = decks()
    const classRecord = { bookId: 'book-1', assemblyCode: 'PT-DECK' }
    run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: [3], classRecord }))
    expect(isExtrasFamily(folderOf(history, folder))).toBe(false)
    // The dialog's draft and OK, with the Extras switch on.
    const held = folderOf(history, folder).family
    const draft = familyDraftType('measure-area', held)
    expect('extra' in draft || 'classRecord' in draft || 'pricing' in draft).toBe(false)
    const family = familyOfDraft(draft, {
      ramp: null,
      scheduleKinds: [],
      extra: true,
      classRecord: held?.classRecord,
    })
    expect(family).toEqual({ extra: true, classRecord, hiddenQuantities: [3] })
    run(history, setTakeoffFamilyMutation(folder, family))
    expect(folderOf(history, folder).family?.extra).toBe(true)
    expect(isExtraCondition(history.document.records.takeoffFolders, type(history, sizes[0]))).toBe(
      true,
    )
    expect(pdfDocumentErrors(history.document)).toEqual([])
    history.undo()
    expect(folderOf(history, folder).family?.extra).toBeUndefined()
    expect(isExtraCondition(history.document.records.takeoffFolders, type(history, sizes[0]))).toBe(
      false,
    )
  })
})

describe('a family that gives nothing yet (WE23)', () => {
  it('New family from the sheet with an empty dialog takes its condition off Unsorted', () => {
    const history = markupHistory()
    const loose = added(history, (onAdded) =>
      addConditionMutation(
        { kind: 'measure-area', name: 'Beam C', folderId: null },
        { ...opts, onAdded },
      ),
    )
    const folders = () => history.document.records.takeoffFolders
    expect(isUnsortedCondition(folders(), type(history, loose))).toBe(true)
    // The family dialog's OK with nothing set, as the takeoff sheet's New family… makes it.
    const family = familyOfDraft(familyDraftType('measure-area', undefined), {
      ramp: null,
      scheduleKinds: [],
    })
    let made = ''
    run(
      history,
      newFamilyWithConditionsMutation('Shoring', family, [loose], {
        ...opts,
        onAdded: (id) => (made = id),
      }),
    )
    expect(isFamilyFolder(folderOf(history, made))).toBe(true)
    expect(type(history, loose).folderId).toBe(made)
    expect(isUnsortedCondition(folders(), type(history, loose))).toBe(false)
    expect(pdfDocumentErrors(history.document)).toEqual([])
    // Null still makes it plain, and its condition Unsorted again.
    run(history, setTakeoffFamilyMutation(made, null))
    expect(folderOf(history, made).family).toBeUndefined()
    expect(isUnsortedCondition(folders(), type(history, loose))).toBe(true)
  })

  it('the reconcile step keeps a family, saves an empty one as fieldDefaults {}, drops Drawn as alone', () => {
    const { history } = decks()
    const document = structuredClone(history.document)
    const [first] = document.records.takeoffFolders
    const folder = (id: string, family: object) => ({ ...first!, id, name: id, family }) as never
    document.records.takeoffFolders = [
      folder('empty', {}),
      folder('bar', { barFields: [] }),
      folder('group', { drawnAs: 'area' }),
    ]
    keepFamilyReferences(document)
    const families = document.records.takeoffFolders.map((entry) => entry.family)
    expect(families).toEqual([{ fieldDefaults: {} }, { barFields: [] }, undefined])
  })
})
