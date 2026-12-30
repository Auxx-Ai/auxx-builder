/**
 * Conditions in a family: through the real commands and the quantity port. WE8: a family holds no
 * pricing; a condition made in it, or moved into it, takes the family's defaults as for any family
 * field, and keeps what it holds itself as an override. Made-up numbers.
 */
import { describe, expect, it } from 'vitest'
import { elementOfCondition } from '../../takeoff/row-model'
import { TAKEOFF_UNSORTED_ELEMENT } from '../../takeoff/contract/reader'
import { templateTabs } from '../../takeoff/workbook-setup'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { PdfHistory, runPdfCommand } from '../commands/history'
import {
  addConditionMutation,
  addProjectFamilyMutation,
  addTakeoffFolderMutation,
  duplicateConditionMutation,
  familyMoveRefusal,
  type FamilyMoveReport,
  moveConditionsToFamilyMutation,
  setTakeoffFamilyMutation,
  TAKEOFF_MESSAGES,
} from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import type { PdfField, PdfFieldDefaults } from '../model/field'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import {
  defaultMeasurementType,
  conditionSizes,
  type PdfMeasurementType,
} from '../model/measurement-type'
import type { PdfConditionFamily } from '../model/takeoff'
import { pdfDocumentErrors } from '../model/validation'
import { takeFamilyOf } from './condition-setup'
import { conditionFieldDefault } from './field-values'

let n = 0
const opts = { now: T0, newId: () => `fam-${++n}` }

/** What the Columns family gives its conditions. */
const GIVES: PdfConditionFamily = { hiddenQuantities: [3] }

/** The project's Width field, which the band is drawn from (F8). */
const WIDTH_FIELD: PdfField = {
  id: 'beam-width',
  name: 'Width',
  kind: 'length',
  order: 0,
  drawingReads: true,
}

/** The family's band drawn from the Width field, 18″ by default. */
const familyReadsWidth = (candidate: PdfDocument) => {
  const folder = candidate.records.takeoffFolders.find((entry) => entry.id === 'fam')!
  folder.family!.fieldDefaults = { 'beam-width': { kind: 'constant', value: 457.2 } }
  folder.family!.drawFrom = { band: 'beam-width' }
  candidate.records.fields.push(WIDTH_FIELD)
}

/** A history with a family (Columns), a group folder that gives nothing and a calibrated page. */
function job() {
  const history = markupHistory()
  const run = (mutate: Parameters<typeof runPdfCommand>[1]) => {
    const result = runPdfCommand(history, mutate)
    expect(result.status, JSON.stringify(result)).toBe('committed')
  }
  run(addTakeoffFolderMutation('Columns', null, { ...opts, newId: () => 'fam' }))
  run(setTakeoffFamilyMutation('fam', GIVES))
  run(addTakeoffFolderMutation('Walls', null, { ...opts, newId: () => 'group' }))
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
            () => `m-${++n}`,
          ),
        )
    })
  const type = (id: string) =>
    history.document.records.measurementTypes.find((entry) => entry.id === id)!
  return { history, run, add, draw, type }
}

const portOf = (document: PdfDocument) => {
  const saved = JSON.parse(JSON.stringify(document))
  return createPdfQuantitySource(
    createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => structuredClone(saved),
        bytes: async () => null,
      },
      openPdfs: () => null,
    }),
  )
}

const elementOf = async (document: PdfDocument, id: string) => {
  const answer = await portOf(document).conditions!(null, { documentId: document.documentId })
  if ('refusal' in answer) throw new Error(answer.refusal)
  const condition = answer.conditions.find((entry) => entry.id === id)!
  return {
    condition,
    element: elementOfCondition(condition, answer.folders ?? [], templateTabs([])).id,
  }
}

describe('a condition made in a family (WB21)', () => {
  it('takes the family’s defaults at once, and reads on the family’s tab', async () => {
    const { history, add, draw, type } = job()
    const id = add('C1', 'fam')
    expect(type(id).hiddenQuantities).toEqual([3])
    expect(type(id).familyOverrides).toBeUndefined()
    draw(id, 3)
    expect((await elementOf(history.document, id)).element).toBe('family:columns')
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('a Duplicate stays in the family and takes the family’s defaults', () => {
    const { add, draw, run, type } = job()
    const id = add('C1', 'fam')
    draw(id, 2)
    let copy = ''
    run(duplicateConditionMutation(id, { ...opts, onAdded: (added) => (copy = added) }))
    expect(type(copy).folderId).toBe('fam')
    expect(type(copy).hiddenQuantities).toEqual(type(id).hiddenQuantities)
    expect(type(copy).familyOverrides).toBeUndefined()
  })
})

describe('a condition with no family (WB22, WB38)', () => {
  it('takes nothing on Unsorted, never guessed', async () => {
    const { history, add, draw, type } = job()
    const id = add('Loose', null)
    draw(id, 3)
    expect(type(id).hiddenQuantities).toBeUndefined()
    const { element } = await elementOf(history.document, id)
    expect(element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })

  it('sitting in a group folder that gives nothing is the same', async () => {
    const { history, add, type } = job()
    const id = add('In a group', 'group')
    expect(type(id).hiddenQuantities).toBeUndefined()
    expect((await elementOf(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })

  it('keeps its own values, on Unsorted (WB38)', async () => {
    const { history, add, type } = job()
    const id = add('Old', null, { hiddenQuantities: [2] })
    expect(type(id).hiddenQuantities).toEqual([2])
    expect((await elementOf(history.document, id)).element).toBe(TAKEOFF_UNSORTED_ELEMENT)
  })

  it('a draft moved back to None takes none of the family’s values with it', () => {
    const { history } = job()
    const draft = defaultMeasurementType('measure-count')
    takeFamilyOf(draft, history.document.records.takeoffFolders, null, 'fam')
    expect(draft.hiddenQuantities).toEqual([3])
    takeFamilyOf(draft, history.document.records.takeoffFolders, 'fam', null)
    expect(draft.hiddenQuantities).toBeUndefined()
  })
})

describe('bulk move out of Unsorted (WB22)', () => {
  const move = (ids: string[], folderId: string) => {
    let moved: FamilyMoveReport[] = []
    return {
      mutate: moveConditionsToFamilyMutation(ids, folderId, { onMoved: (list) => (moved = list) }),
      moved: () => moved,
    }
  }

  it('takes the family’s defaults at once, keeps every measurement, one undo step', () => {
    const { history, add, draw, run, type } = job()
    const a = add('A', null)
    const b = add('B', 'group')
    draw(a, 2)
    draw(b, 1)
    const before = structuredClone(history.document.records)
    const undoDepth = (history as PdfHistory).undoLabel
    const { mutate, moved } = move([a, b], 'fam')
    run(mutate)
    expect(moved().map((entry) => entry.conditionId)).toEqual([a, b])
    expect(moved()[0]!.takes).toEqual(['hiddenQuantities'])
    expect(type(a).folderId).toBe('fam')
    expect(type(a).hiddenQuantities).toEqual([3])
    expect(history.document.records.markups).toEqual(before.markups)
    // One step: a single undo restores the whole, a redo the move.
    expect(history.undo()).toBeTruthy()
    expect(history.document.records).toEqual(before)
    expect((history as PdfHistory).undoLabel).toBe(undoDepth)
    expect(history.redo()).toBeTruthy()
    expect(type(b).folderId).toBe('fam')
    expect(type(b).hiddenQuantities).toEqual([3])
  })

  it('a condition’s own value stays as an override, as for any family field (WB38, WE8)', () => {
    const { add, run, type } = job()
    const id = add('Old', null, { hiddenQuantities: [2] })
    const { mutate, moved } = move([id], 'fam')
    run(mutate)
    expect(type(id).hiddenQuantities).toEqual([2])
    expect(type(id).familyOverrides).toEqual(['hiddenQuantities'])
    expect(moved()[0]!.keeps).toEqual(['hiddenQuantities'])
  })

  it('keeps a condition’s sizes and own formulas beside the family’s fields', () => {
    // takeoff-fields.md F2, F4, F5: a size and a formula are the condition's own field defaults,
    // over what the family gives.
    const { history, run, type } = job()
    const own: PdfFieldDefaults = {
      'input-depth': { kind: 'constant', value: 150 },
      'formula-volume': { kind: 'formula', text: '[Area] * [Depth]' },
    }
    let id = ''
    run(
      addConditionMutation(
        { kind: 'measure-area', name: 'Slab', folderId: null, values: { fieldDefaults: own } },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    run((candidate) => {
      candidate.records.fields.push({ id: 'mix', name: 'Mix', kind: 'number', order: 20 })
      const folder = candidate.records.takeoffFolders.find((entry) => entry.id === 'fam')!
      folder.family!.fieldDefaults = { mix: { kind: 'constant', value: 5 } }
    })
    run(move([id], 'fam').mutate)
    const held = type(id) as PdfMeasurementType
    expect(held.fieldDefaults).toEqual(own)
    expect(conditionSizes(held, history.document.records).depthMm).toBe(150)
    expect(conditionFieldDefault(history.document, id, 'mix')?.default).toEqual({
      kind: 'constant',
      value: 5,
    })
    expect(held.familyOverrides).toBeUndefined()
  })

  it('keeps a band’s width when the family reads it from an input (WB69)', () => {
    const { history, run, type } = job()
    let id = ''
    run(
      addConditionMutation(
        {
          kind: 'measure-polylength',
          name: 'Beam 24×38',
          folderId: null,
          values: { drawAs: 'band', thicknessMm: 609.6 },
        },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    run(familyReadsWidth)
    run(move([id], 'fam').mutate)
    const held = type(id)
    expect(held.thicknessMm).toBe(609.6)
    // The dot: a size kept over the family's value is the condition's own default (WB69, F5).
    expect(held.fieldDefaults).toEqual({ 'beam-width': { kind: 'constant', value: 609.6 } })
    expect(conditionFieldDefault(history.document, id, 'beam-width')?.default).toEqual({
      kind: 'constant',
      value: 609.6,
    })
  })

  it('leaves a band’s width alone when the family’s input already agrees', () => {
    const { run, type } = job()
    let id = ''
    run(
      addConditionMutation(
        {
          kind: 'measure-polylength',
          name: 'Beam 18×30',
          folderId: null,
          values: { drawAs: 'band', thicknessMm: 457.2 },
        },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    run(familyReadsWidth)
    run(move([id], 'fam').mutate)
    expect(type(id).fieldDefaults).toBeUndefined()
  })

  it('leaves a rule that changes what is measured where it was', () => {
    const { run, type } = job()
    run((candidate) => {
      const folder = candidate.records.takeoffFolders.find((entry) => entry.id === 'fam')!
      folder.family!.measureTo = 'centerline'
    })
    let id = ''
    run(
      addConditionMutation(
        { kind: 'measure-area', name: 'Slab', folderId: null },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    const { mutate, moved } = move([id], 'fam')
    run(mutate)
    expect(type(id).measureTo).toBeUndefined()
    expect(type(id).familyOverrides).toEqual(['measureTo'])
    expect(moved()[0]!.keeps).toEqual(['measureTo'])
  })

  it('takes any family; refuses a condition a family gives values, and a Default', () => {
    const { history, add } = job()
    const records = history.document.records
    const loose = add('Loose', null)
    const inFamily = add('In', 'fam')
    expect(familyMoveRefusal(history.document.records, [loose], 'group')).toBeNull()
    expect(familyMoveRefusal(history.document.records, [inFamily], 'group')).toBe(
      TAKEOFF_MESSAGES.inFamily,
    )
    expect(familyMoveRefusal(history.document.records, [inFamily], 'fam')).toBe(
      TAKEOFF_MESSAGES.sameFamily,
    )
    const seeded = records.measurementTypes.find((type) => type.kind === 'measure-count')!
    expect(familyMoveRefusal(history.document.records, [seeded.id], 'fam')).toBe(
      TAKEOFF_MESSAGES.defaultStays,
    )
  })
})

describe('a project-only family (WB23)', () => {
  it('is made in one undo step inside a group, with no link', () => {
    const { history, add, run, type } = job()
    const before = history.document.records.takeoffFolders.length
    let id = ''
    run(
      addProjectFamilyMutation(
        'One-off',
        'group',
        { hiddenQuantities: [1] },
        { ...opts, onAdded: (added) => (id = added) },
      ),
    )
    const folder = history.document.records.takeoffFolders.find((entry) => entry.id === id)!
    expect(folder.parentId).toBe('group')
    expect(folder.templateLink).toBeUndefined()
    const condition = add('Size', id)
    expect(type(condition).hiddenQuantities).toEqual([1])
    history.undo()
    history.undo()
    expect(history.document.records.takeoffFolders).toHaveLength(before)
  })

  it('takes a family that shares nothing yet (WB75)', () => {
    const { history } = job()
    const result = runPdfCommand(history, addProjectFamilyMutation('Empty', null, {}, opts))
    expect(result).toMatchObject({ status: 'committed' })
  })
})
