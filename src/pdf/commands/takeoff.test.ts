import { conditionSizes } from '../model/measurement-type'
import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import { takeoffTreeRows } from '../model/takeoff-tree'
import { type PdfHistory, runPdfCommand } from './history'
import { addMeasurementTypeMutation } from './measurement-types'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  applyTakeoffViewMutation,
  deleteConditionMutation,
  deleteTakeoffFolderMutation,
  lastConditionMessage,
  duplicateConditionMutation,
  editConditionMutation,
  matchingTakeoffView,
  moveTakeoffItemsMutation,
  reassignConditionMutation,
  reassignRefusal,
  saveTakeoffViewMutation,
  setConditionHiddenQuantitiesMutation,
  setTakeoffSummaryMutation,
  TAKEOFF_MESSAGES,
  updateTakeoffViewMutation,
} from './takeoff'
import { markupHistory, T0, testId, testZone } from './test-fixtures'

const opts = { newId: testId, now: T0 }
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  return result.status === 'committed'
    ? null
    : result.status === 'rejected'
      ? result.errors[0]
      : result.status
}
const added = (
  history: PdfHistory,
  mutation: (onAdded: (id: string) => void) => Parameters<typeof runPdfCommand>[1],
) => {
  let id = ''
  expect(
    run(
      history,
      mutation((value) => (id = value)),
    ),
  ).toBeNull()
  return id
}
const tree = (history: PdfHistory) =>
  takeoffTreeRows(history.document.records).map((row) => `${'  '.repeat(row.depth)}${row.name}`)

describe('condition commands', () => {
  it('adds conditions and folders in panel order, edits and duplicates them', () => {
    const history = markupHistory()
    const folder = added(history, (onAdded) =>
      addTakeoffFolderMutation('Concrete', null, { ...opts, onAdded }),
    )
    const slab = added(history, (onAdded) =>
      addConditionMutation(
        {
          kind: 'measure-area',
          name: '4″ slab',
          folderId: folder,
          values: {
            quantities: { depthMm: 101.6, wastePercent: 5 },
            style: { fillColor: '#00aa00' },
          },
        },
        { ...opts, onAdded },
      ),
    )
    const type = history.document.records.measurementTypes.find((t) => t.id === slab)!
    expect(type.folderId).toBe(folder)
    expect(conditionSizes(type)).toMatchObject({ depthMm: 101.6, wastePercent: 5 })
    expect(type.style.fillColor).toBe('#00aa00')
    expect(tree(history).slice(-2)).toEqual(['Concrete', '  4″ slab'])
    // A name clash within the kind is refused.
    expect(
      run(history, addConditionMutation({ kind: 'measure-area', name: '4″ SLAB', folderId: null })),
    ).toMatch(/already a condition/)
    // Edit moves it to the top level and renames it; Duplicate lands right after it.
    expect(run(history, editConditionMutation(slab, { name: 'Slab', folderId: null }))).toBeNull()
    const copy = added(history, (onAdded) => duplicateConditionMutation(slab, { ...opts, onAdded }))
    const rows = tree(history)
    expect(rows.indexOf('Slab 2')).toBe(rows.indexOf('Slab') + 1)
    expect(history.document.records.measurementTypes.find((t) => t.id === copy)?.order).toBe(
      (history.document.records.measurementTypes.find((t) => t.id === slab)?.order ?? 0) + 1,
    )
    // Duplicate in Edit condition: the draft's name and values go to the copy only.
    const edited = added(history, (onAdded) =>
      duplicateConditionMutation(
        slab,
        { ...opts, onAdded },
        { name: 'Slab 6″', values: { quantities: { depthMm: 152.4 } } },
      ),
    )
    const types = history.document.records.measurementTypes
    expect(types.find((t) => t.id === edited)?.name).toBe('Slab 6″')
    expect(conditionSizes(types.find((t) => t.id === edited)!)).toMatchObject({
      depthMm: 152.4,
      wastePercent: 5,
    })
    expect(types.find((t) => t.id === slab)?.name).toBe('Slab')
    expect(conditionSizes(types.find((t) => t.id === slab)!).depthMm).toBe(101.6)
    expect(run(history, setConditionHiddenQuantitiesMutation(slab, [3, 2, 3]))).toBeNull()
    expect(
      history.document.records.measurementTypes.find((t) => t.id === slab)?.hiddenQuantities,
    ).toEqual([2, 3])
  })

  it('places types added elsewhere last and drops folders not in the document', () => {
    const history = markupHistory()
    expect(run(history, addMeasurementTypeMutation('measure-count', 'Outlets', opts))).toBeNull()
    expect(tree(history).at(-1)).toBe('Outlets')
    expect(
      run(history, (candidate) => {
        candidate.records.measurementTypes.push({
          ...defaultMeasurementType('measure-area'),
          id: 'pasted',
          name: 'Pasted',
          folderId: 'elsewhere',
          order: 0,
        })
        candidate.records.measurementTypes.push({
          ...defaultMeasurementType('measure-angle'),
          id: 'angle-type',
          name: 'Pitch',
          order: 2,
        })
      }),
    ).toBeNull()
    const types = history.document.records.measurementTypes
    expect(types.find((t) => t.id === 'pasted')?.folderId).toBeUndefined()
    expect(types.find((t) => t.id === 'angle-type')?.order).toBeUndefined()
  })

  it('reorders, moves into folders, refuses cycles and depth, and deletes folders upward', () => {
    const history = markupHistory()
    const a = added(history, (onAdded) => addTakeoffFolderMutation('A', null, { ...opts, onAdded }))
    const b = added(history, (onAdded) => addTakeoffFolderMutation('B', a, { ...opts, onAdded }))
    const c = added(history, (onAdded) => addTakeoffFolderMutation('C', b, { ...opts, onAdded }))
    expect(run(history, addTakeoffFolderMutation('D', c, opts))).toBe(TAKEOFF_MESSAGES.tooDeep)
    expect(
      run(
        history,
        moveTakeoffItemsMutation([{ kind: 'folder', id: a }], { parentId: c, beforeId: null }),
      ),
    ).toBe(TAKEOFF_MESSAGES.intoItself)
    // Count's Default into B, before C; then the area Default to the top, first.
    expect(
      run(
        history,
        moveTakeoffItemsMutation([{ kind: 'condition', id: 'default-measure-count' }], {
          parentId: b,
          beforeId: c,
        }),
      ),
    ).toBeNull()
    expect(
      run(
        history,
        moveTakeoffItemsMutation([{ kind: 'condition', id: 'default-measure-area' }], {
          parentId: null,
          beforeId: 'default-measure-polylength',
        }),
      ),
    ).toBeNull()
    expect(tree(history)).toEqual([
      'Default',
      'Default',
      'Default',
      'A',
      '  B',
      '    Default',
      '    C',
    ])
    expect(takeoffTreeRows(history.document.records)[0].id).toBe('default-measure-area')
    // Deleting B moves its contents up into A, where B was.
    expect(run(history, deleteTakeoffFolderMutation(b))).toBeNull()
    expect(tree(history).slice(-3)).toEqual(['A', '  Default', '  C'])
  })

  it('moves several rows in one drop and one undo step, in panel order, folders with their rows (TLD-2)', () => {
    const history = markupHistory()
    const a = added(history, (onAdded) => addTakeoffFolderMutation('A', null, { ...opts, onAdded }))
    const b = added(history, (onAdded) => addTakeoffFolderMutation('B', null, { ...opts, onAdded }))
    expect(
      run(
        history,
        moveTakeoffItemsMutation([{ kind: 'condition', id: 'default-measure-count' }], {
          parentId: b,
          beforeId: null,
        }),
      ),
    ).toBeNull()
    const before = tree(history)
    expect(before).toEqual(['Default', 'Default', 'Default', 'A', 'B', '  Default'])
    // Given out of order, with the folder's own row too: B whole and two conditions into A.
    expect(
      run(
        history,
        moveTakeoffItemsMutation(
          [
            { kind: 'condition', id: 'default-measure-count' },
            { kind: 'condition', id: 'default-measure-perimeter' },
            { kind: 'folder', id: b },
            { kind: 'condition', id: 'default-measure-area' },
          ],
          { parentId: a, beforeId: null },
        ),
      ),
    ).toBeNull()
    const rows = takeoffTreeRows(history.document.records)
    expect(rows.map((row) => [row.depth, row.id])).toEqual([
      [0, 'default-measure-polylength'],
      [0, a],
      [1, 'default-measure-area'],
      [1, 'default-measure-perimeter'],
      [1, b],
      [2, 'default-measure-count'],
    ])
    // Before a moved row: before the next row that stays (B), so nothing changes.
    expect(
      run(
        history,
        moveTakeoffItemsMutation(
          [
            { kind: 'condition', id: 'default-measure-area' },
            { kind: 'condition', id: 'default-measure-perimeter' },
          ],
          { parentId: a, beforeId: 'default-measure-perimeter' },
        ),
      ),
    ).toBe('no-change')
    expect(takeoffTreeRows(history.document.records).map((row) => row.id)).toEqual(
      rows.map((row) => row.id),
    )
    // One undo step takes the drop of four rows back.
    history.undo()
    expect(tree(history)).toEqual(before)
    expect(takeoffTreeRows(history.document.records)[0].id).toBe('default-measure-polylength')
  })

  it('deletes unused conditions, or with their objects, and keeps the last of a kind', () => {
    const history = markupHistory()
    const curb = added(history, (onAdded) =>
      addConditionMutation(
        { kind: 'measure-polylength', name: 'Curb', folderId: null },
        { ...opts, onAdded },
      ),
    )
    const markup = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        typeId: curb,
        geometry: {
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
        },
        author: 'Ann',
        at: T0,
      },
      () => 'm1',
    ) as PdfMarkup
    expect(run(history, (d) => void d.records.markups.push(markup))).toBeNull()
    expect(run(history, deleteConditionMutation('default-measure-area'))).toBe(
      lastConditionMessage('measure-area'),
    )
    expect(run(history, deleteConditionMutation(curb))).toBe(TAKEOFF_MESSAGES.inUse)
    expect(run(history, deleteConditionMutation(curb, true))).toBeNull()
    expect(history.document.records.markups).toEqual([])
    expect(history.document.records.measurementTypes.some((t) => t.id === curb)).toBe(false)
  })

  it('deletes a Default condition and one with locked objects; new objects fall back', () => {
    const history = markupHistory()
    const curb = added(history, (onAdded) =>
      addConditionMutation(
        { kind: 'measure-polylength', name: 'Curb', folderId: null },
        { ...opts, onAdded },
      ),
    )
    const line = (typeId: string | undefined, id: string) =>
      createMeasurementMarkup(
        history.document,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          ...(typeId ? { typeId } : {}),
          geometry: {
            points: [
              { x: 0, y: 0 },
              { x: 10, y: 0 },
            ],
          },
          author: 'Ann',
          at: T0,
        },
        () => id,
      ) as PdfMarkup
    const locked = { ...line('default-measure-polylength', 'm1'), locked: true }
    expect(run(history, (d) => void d.records.markups.push(locked))).toBeNull()
    expect(run(history, deleteConditionMutation('default-measure-polylength', true))).toBeNull()
    expect(history.document.records.markups).toEqual([])
    // Without the Default, a measurement that names no type takes the kind's remaining one.
    expect(line(undefined, 'm2')).toMatchObject({ typeId: curb })
    expect(run(history, deleteConditionMutation(curb))).toBe(
      lastConditionMessage('measure-polylength'),
    )
    history.undo()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['m1'])
  })

  it('keeps zone markups (no condition) when an Area condition goes with its objects', () => {
    const history = markupHistory()
    expect(
      run(history, (d) => {
        d.records.fields = [
          {
            id: 'phases',
            name: 'Phases',
            kind: 'choice',
            order: 0,
            choices: [{ id: 'b1', name: 'Bay 1' }],
          },
        ]
        d.records.measurementTypes.push({
          ...defaultMeasurementType('measure-area'),
          id: 'slab',
          name: 'Slab',
        })
        d.records.markups.push(
          testZone({
            id: 'z',
            setId: 'phases',
            name: 'Bay 1',
            outline: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
              { x: 50, y: 50 },
            ],
          }),
        )
      }),
    ).toBeNull()
    expect(run(history, deleteConditionMutation('default-measure-area', true))).toBeNull()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['z'])
    expect(history.document.records.markups[0]).not.toHaveProperty('typeId')
  })

  it('reassigns objects to a condition of their own kind only', () => {
    const history = markupHistory()
    const walls = added(history, (onAdded) =>
      addConditionMutation(
        { kind: 'measure-polylength', name: 'Walls', folderId: null },
        { ...opts, onAdded },
      ),
    )
    const poly = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: {
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
        },
        author: 'Ann',
        at: T0,
      },
      () => 'p1',
    ) as PdfMarkup
    expect(run(history, (d) => void d.records.markups.push(poly))).toBeNull()
    expect(reassignRefusal(history.document, ['p1'], 'default-measure-area')).toBe(
      "A Linear measurement can't take an area condition. Use Convert to.",
    )
    // A14: a length type is no condition.
    expect(run(history, reassignConditionMutation(['p1'], 'default-measure-length'))).toBe(
      TAKEOFF_MESSAGES.noCondition,
    )
    expect(run(history, reassignConditionMutation(['p1'], walls, opts))).toBeNull()
    expect((history.document.records.markups[0] as { typeId: string }).typeId).toBe(walls)
  })
})

describe('Summary setup and views', () => {
  it('saves, applies, updates, renames and deletes views', () => {
    const history = markupHistory()
    expect(run(history, setTakeoffSummaryMutation({ breakdown: [{ kind: 'layer' }] }))).toBeNull()
    const view = added(history, (onAdded) =>
      saveTakeoffViewMutation('Concrete', { ...opts, onAdded }),
    )
    expect(matchingTakeoffView(history.document.records)).toBe(view)
    expect(run(history, saveTakeoffViewMutation('concrete', opts))).toMatch(/already a view/)
    expect(run(history, setTakeoffSummaryMutation({ breakdown: [] }))).toBeNull()
    expect(matchingTakeoffView(history.document.records)).toBeNull()
    expect(run(history, applyTakeoffViewMutation(view))).toBeNull()
    expect(history.document.records.takeoffSummary.breakdown).toEqual([{ kind: 'layer' }])
    expect(run(history, setTakeoffSummaryMutation({ breakdown: [{ kind: 'status' }] }))).toBeNull()
    expect(run(history, updateTakeoffViewMutation(view))).toBeNull()
    expect(history.document.records.takeoffViews[0].setup.breakdown).toEqual([{ kind: 'status' }])
  })

  it('refuses a new breakdown level by a field or custom column that does not exist', () => {
    const history = markupHistory()
    const level = (fieldId: string) => ({ kind: 'field' as const, fieldId })
    expect(run(history, setTakeoffSummaryMutation({ breakdown: [level('gone')] }))).toBe(
      TAKEOFF_MESSAGES.noZoneSet,
    )
    // takeoff-fields.md F21: a set's level is no longer offered; its field's is.
    expect(
      run(
        history,
        setTakeoffSummaryMutation({ breakdown: [{ kind: 'zone-set', setId: 'phases' }] }),
      ),
    ).toBe(TAKEOFF_MESSAGES.zoneSetLevel)
    expect(
      run(
        history,
        setTakeoffSummaryMutation({ breakdown: [{ kind: 'column', columnId: 'gone' }] }),
      ),
    ).toBe(TAKEOFF_MESSAGES.noColumn)
    expect(
      run(history, (d) => {
        d.records.fields = [
          {
            id: 'phases',
            name: 'Phases',
            kind: 'choice',
            order: 0,
            choices: [{ id: 'b1', name: 'Bay 1' }],
          },
        ]
      }),
    ).toBeNull()
    expect(run(history, setTakeoffSummaryMutation({ breakdown: [level('phases')] }))).toBeNull()
    // A level already in the setup may name a field since deleted (it shows as stale).
    expect(
      run(history, (d) => {
        d.records.fields = []
      }),
    ).toBeNull()
    expect(
      run(history, setTakeoffSummaryMutation({ breakdown: [level('phases'), { kind: 'page' }] })),
    ).toBeNull()
  })
})
