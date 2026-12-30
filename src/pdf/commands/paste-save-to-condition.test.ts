/**
 * The hint after a paste: offered from five items of one condition, saved in its own undo step, on
 * the targets each field reached; Rows stay as pasted.
 */
import { describe, expect, it } from 'vitest'
import {
  OBJECT_FIELDS,
  PHASE,
  rowsDocument,
  straightLine,
  takeoffObject,
} from '../takeoff/field-rows-test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfFieldValues } from '../model/field'
import { defaultMeasurementType } from '../model/measurement-type'
import {
  copiedFieldsOf,
  pasteCopiedFieldsMutation,
  planFieldPaste,
  type PdfCopiedFields,
  type PdfFieldPastePlan,
} from './copy-fields'
import { setFieldValuesMutation } from './fields'
import { PdfHistory, runPdfCommand } from './history'
import { pasteSaveToConditionMutation, pasteSaveToConditionOffer } from './paste-save-to-condition'
import { SAVE_TO_CONDITION_REFUSED_MESSAGE } from './save-to-condition'

/** `src` holds Thickness 300; t1 to `targets` follow, all of the condition `band`. */
function setup(targets: number, more: (doc: PdfDocument) => void = () => {}): PdfHistory {
  const doc = rowsDocument([...OBJECT_FIELDS, PHASE])
  takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 10), { thickness: 300 }).id =
    'src'
  for (let i = 1; i <= targets; i++)
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 10 + i * 20)).id = `t${i}`
  more(doc)
  return new PdfHistory(doc)
}

const ids = (count: number) => Array.from({ length: count }, (_, i) => `t${i + 1}`)
const held = (doc: PdfDocument, id: string): PdfFieldValues =>
  (doc.records.markups.find((each) => each.id === id) as { fields?: PdfFieldValues }).fields ?? {}
const sampleOf = (doc: PdfDocument): PdfCopiedFields =>
  copiedFieldsOf(doc, { kind: 'markups', ids: ['src'] }) as PdfCopiedFields

function paste(history: PdfHistory, targets: readonly string[]): PdfFieldPastePlan {
  const sample = sampleOf(history.document)
  const ticked = new Set(sample.entries.map((entry) => entry.fieldId))
  let plan: PdfFieldPastePlan | undefined
  runPdfCommand(
    history,
    pasteCopiedFieldsMutation(
      sample,
      ticked,
      { kind: 'markups', ids: targets },
      {
        onPlan: (made) => {
          plan = made
        },
      },
    ),
  )
  return plan as PdfFieldPastePlan
}

/** The offer as the app asks it: of the document the paste left. */
function offerAfterPaste(history: PdfHistory, targets: readonly string[]) {
  const plan = paste(history, targets)
  return pasteSaveToConditionOffer(history.document, plan)
}

describe('the offer', () => {
  it('joins a field’s items written apart, as they took different fields', () => {
    const doc = rowsDocument([...OBJECT_FIELDS, PHASE])
    const points = Array.from({ length: 6 }, (_, i) => ({ x: 10 + i * 10, y: 300 }))
    takeoffObject(doc, 'measure-count', 'pier', { points }).id = 'p1'
    const items = (...pointIndexes: number[]) =>
      ({ kind: 'items', markupId: 'p1', pointIndexes }) as const
    const writes: PdfFieldPastePlan['writes'] = [
      { target: items(2, 3, 4), values: { thickness: 300 } },
      { target: items(0, 1), values: { thickness: 300, phase: 'A' } },
    ]
    const history = new PdfHistory(doc)
    for (const { target, values } of writes)
      runPdfCommand(history, setFieldValuesMutation(target, values))
    const offer = pasteSaveToConditionOffer(history.document, {
      writes,
      writtenMarkupIds: ['p1'],
      targetsWritten: 5,
    })
    expect(offer?.saves.find((save) => save.fieldId === 'thickness')?.target).toEqual(
      items(0, 1, 2, 3, 4),
    )
  })

  it('stands from five items of one condition, naming it and the field', () => {
    const history = setup(5)
    const offer = offerAfterPaste(history, ids(5))
    expect(offer).toMatchObject({ items: 5, warning: null })
    expect(offer?.name).toBeTruthy()
    expect(offer?.saves).toEqual([
      { fieldId: 'thickness', target: { kind: 'markups', ids: ids(5) } },
    ])
  })

  it('does not stand on four items', () => {
    const history = setup(4)
    expect(offerAfterPaste(history, ids(4))).toBeNull()
  })

  it('does not stand across two conditions', () => {
    const history = setup(5, (doc) => {
      doc.records.measurementTypes.push({
        ...defaultMeasurementType('measure-polylength'),
        id: 'other',
        name: 'Other',
        folderId: 'walls',
      })
      takeoffObject(doc, 'measure-polylength', 'other', straightLine(100, 300)).id = 'o1'
    })
    expect(offerAfterPaste(history, [...ids(5), 'o1'])).toBeNull()
  })

  it('warns of the condition’s other items before the save', () => {
    const history = setup(6)
    const offer = offerAfterPaste(history, ids(5))
    // t6 follows the condition; src holds its own.
    expect(offer?.warning).toContain('1 other item')
  })

  it('offers no field the items do not yet hold: it reads the document as the paste left it', () => {
    const history = setup(5)
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(history.document, sample, new Set(['thickness']), {
      kind: 'markups',
      ids: ids(5),
    })
    expect(pasteSaveToConditionOffer(history.document, plan)).toBeNull()
  })
})

describe('the save', () => {
  it('sets the default and clears the items, one further undo step', () => {
    const history = setup(5)
    const offer = offerAfterPaste(history, ids(5))
    const pasted = history.document
    const result = runPdfCommand(history, pasteSaveToConditionMutation(offer?.saves ?? []))
    expect(result.status).toBe('committed')
    const { document } = history
    expect(
      document.records.measurementTypes.find((type) => type.id === 'band')?.fieldDefaults
        ?.thickness,
    ).toEqual({ kind: 'constant', value: 300 })
    for (const id of ids(5)) expect(held(document, id).thickness).toBeUndefined()
    // Undo goes back to the paste, not before it.
    history.undo()
    expect(history.document.records.markups).toEqual(pasted.records.markups)
    expect(held(history.document, 't1').thickness).toBe(300)
  })

  it('leaves alone a field edited since, and refuses when none is left', () => {
    const history = setup(5)
    const offer = offerAfterPaste(history, ids(5))
    runPdfCommand(history, (candidate) => {
      const first = candidate.records.markups.find((each) => each.id === 't1') as {
        fields?: PdfFieldValues
      }
      first.fields = { ...first.fields, thickness: 999 }
    })
    const result = runPdfCommand(history, pasteSaveToConditionMutation(offer?.saves ?? []))
    expect(result.status).toBe('rejected')
    expect(result.status === 'rejected' && result.errors[0]).toBe(SAVE_TO_CONDITION_REFUSED_MESSAGE)
  })
})
