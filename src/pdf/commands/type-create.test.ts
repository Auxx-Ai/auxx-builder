import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { addConditionMutation } from './takeoff'
import { type PdfHistory, runPdfCommand } from './history'
import { setMeasurementsTypeMutation } from './measurement-types'
import { createTypeMutation } from './type-create'
import { markupHistory, T0, testId, testLine, testMarkup } from './test-fixtures'
import { addMarkupsMutation } from './markups'
import {
  duplicateTypeDraft,
  editTypeDraft,
  newTypeDraft,
  typeSelection,
  typeSelectionNote,
} from '../types-dialog/types-dialog-model'
import { editMarkupTypeMutation, renameMarkupTypeMutation } from './markup-types'

const cloud = (id: string, locked = false): PdfMarkup => ({
  ...testMarkup(
    'cloud',
    {
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
        { x: 60, y: 60 },
      ],
      arcLengthMm: 8,
    },
    id,
  ),
  locked,
})

function area(history: PdfHistory, id: string) {
  return createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: {
        loops: [
          [
            { x: 10, y: 10 },
            { x: 60, y: 10 },
            { x: 60, y: 60 },
          ],
        ],
      },
      author: 'Ann',
      at: T0,
    } as never,
    () => id,
  )
}

describe('Create on a type draft (type-dialogs-sidebar.md, TD27, TD28)', () => {
  it('a New type draft is not in the document until Create; Create adds it and switches the fitting selection in one step', () => {
    const history = markupHistory([cloud('c1'), cloud('c2'), cloud('c3', true), testLine('l1')])
    const before = history.document
    const draft = newTypeDraft(before, 'cloud')!
    expect(draft.name).toBe('Cloud type')
    expect(before.records.markupTypes ?? []).toHaveLength(0)
    // Edits run on the draft only.
    const edited = editTypeDraft(
      before,
      draft,
      editMarkupTypeMutation(draft.id, { style: { lineWidthMm: 1.5 } }),
    )
    if (!('draft' in edited)) throw new Error(edited.error)
    expect(edited.draft.style.lineWidthMm).toBe(1.5)
    expect(history.document.records.markupTypes ?? []).toHaveLength(0)
    // A selection with a line, a locked cloud and a missing id: only the unlocked clouds fit.
    const selection = typeSelection(before, ['c1', 'c2', 'c3', 'l1', 'gone'], 'cloud')
    expect(selection).toEqual({ ids: ['c1', 'c2'], locked: 1 })
    expect(typeSelectionNote(selection, 'cloud', 'type')).toBe(
      'Creates a new type; 2 selected clouds switch to it. 1 locked cloud keeps its type.',
    )
    const result = runPdfCommand(history, createTypeMutation(edited.draft, selection.ids))
    expect(result.status).toBe('committed')
    const made = history.document.records.markupTypes!
    expect(made).toHaveLength(1)
    expect(made[0].style.lineWidthMm).toBe(1.5)
    const typeOf = (id: string) => history.document.records.markups.find((m) => m.id === id)!
    expect(typeOf('c1').markupTypeId).toBe(draft.id)
    expect(typeOf('c2').markupTypeId).toBe(draft.id)
    expect(typeOf('c3').markupTypeId).toBeUndefined()
    // One undo step takes the type and the switch away together.
    history.undo()
    expect(history.document.records.markupTypes ?? []).toHaveLength(0)
    expect(history.document.records.markups.every((m) => m.markupTypeId === undefined)).toBe(true)
    expect(history.canUndo).toBe(false)
  })

  it('a duplicate draft takes the next free name; a taken name is refused on the draft and at Create', () => {
    const history = markupHistory([cloud('c1')])
    const first = newTypeDraft(history.document, 'cloud')!
    runPdfCommand(history, createTypeMutation(first))
    const copy = duplicateTypeDraft(history.document, first.id)!
    expect(copy.name).toBe('Cloud type 2')
    expect(copy.id).not.toBe(first.id)
    const refused = editTypeDraft(
      history.document,
      copy,
      renameMarkupTypeMutation(copy.id, 'Cloud type'),
    )
    expect(refused).toEqual({ error: 'There is already a markup type named "Cloud type".' })
    const clash = runPdfCommand(history, createTypeMutation({ ...copy, name: 'cloud TYPE' }))
    expect(clash.status).toBe('rejected')
    // No selection: Create only makes the type.
    expect(
      typeSelectionNote(typeSelection(history.document, undefined, 'cloud'), 'cloud', 'type'),
    ).toBe('Creates a new type.')
  })

  it('a measurement type draft switches the selected measurements of its kind; a condition draft is refused here', () => {
    const history = markupHistory()
    const length = newTypeDraft(history.document, 'measure-length')!
    expect(length.name).toBe('Linear dimension type')
    const condition = runPdfCommand(
      history,
      addConditionMutation({ kind: 'measure-area', name: 'Slab', folderId: null }),
    )
    expect(condition.status).toBe('committed')
    const slab = history.document.records.measurementTypes.find((t) => t.name === 'Slab')!
    expect(runPdfCommand(history, addMarkupsMutation([area(history, 'a1')])).status).toBe(
      'committed',
    )
    // A condition's copy is made on its own page, not here.
    const slabCopy = duplicateTypeDraft(history.document, slab.id)!
    expect(runPdfCommand(history, createTypeMutation(slabCopy)).status).toBe('rejected')
    const selection = typeSelection(history.document, ['a1'], 'measure-area')
    expect(selection.ids).toEqual(['a1'])
    expect(typeSelection(history.document, ['a1'], 'measure-length').ids).toEqual([])
    expect(typeSelectionNote(selection, 'measure-area', 'condition')).toBe(
      'Creates a new condition; 1 selected area measurement switches to it.',
    )
    // The condition page composes its add with the same switch (one step).
    let added = ''
    const result = runPdfCommand(history, (candidate, base) => {
      addConditionMutation(
        { kind: 'measure-area', name: 'Footing', folderId: null },
        { onAdded: (id) => (added = id), newId: testId },
      )(candidate, base)
      setMeasurementsTypeMutation(selection.ids, added)(candidate, base)
    })
    expect(result.status).toBe('committed')
    const a1 = history.document.records.markups.find((m) => m.id === 'a1') as { typeId: string }
    expect(a1.typeId).toBe(added)
  })
})
