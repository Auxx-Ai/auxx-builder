/**
 * The memo of `rowsBesideHosted`: the answer stays what a scan gives over a run of random edits, a
 * changed input of any kind gives the new answer, and only frozen objects are kept.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { HistoryMutation } from '../../shell/history/document-history'
import { clearPageCoordinateGrids, recordPageCoordinateGrid } from '../measure/page-grids'
import type { PdfDocument } from '../model/document'
import { type PdfField, type PdfFieldValues } from '../model/field'
import { defaultMeasurementType } from '../model/measurement-type'
import {
  OBJECT_FIELDS,
  OPENING_SIZES,
  rectangleLoop,
  rowsDocument,
  straightLine,
  takeoffObject,
  THREE_ROWS,
} from './field-rows-test-fixtures'
import { rowsBesideHosted } from './rows-beside-hosted'

const FIELD = OPENING_SIZES.id
const held = (): PdfFieldValues => ({ [FIELD]: structuredClone([...THREE_ROWS]) })

/** Two conditions that can host (`band`, `band2`), `cutouts` hosted by `band`, and objects. */
function documentOf(fields: readonly PdfField[] = [...OBJECT_FIELDS, OPENING_SIZES]): PdfDocument {
  const doc = rowsDocument(fields)
  doc.records.takeoffFolders.push({
    id: 'elsewhere',
    name: 'Elsewhere',
    parentId: null,
    order: 9,
    family: { scheduleKinds: ['deck'] },
  })
  doc.records.measurementTypes.push(
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'band2',
      name: 'Band 2',
      folderId: 'walls',
    },
    {
      ...defaultMeasurementType('measure-area'),
      id: 'cutouts',
      name: 'Cutouts',
      folderId: 'walls',
      hostConditionId: 'band',
    },
  )
  takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50), held()).id = 'w1'
  takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80)).id = 'w2'
  takeoffObject(doc, 'measure-polylength', 'band2', straightLine(100, 110), held()).id = 'b1'
  takeoffObject(doc, 'measure-area', 'cutouts', { loops: [rectangleLoop(3, 7)] }).id = 'c1'
  return doc
}

function commit(history: PdfHistory, mutation: HistoryMutation<PdfDocument>) {
  expect(runPdfCommand(history, mutation)).toMatchObject({ status: 'committed' })
}

const answerOf = (doc: PdfDocument) => rowsBesideHosted(doc, doc.records.markups)
/** What a scan gives: a copy of the document is not frozen, so it is never kept. */
const scanned = (doc: PdfDocument) => {
  const copy = structuredClone(doc)
  return rowsBesideHosted(copy, copy.records.markups)
}

/** Linear congruential: the run is the same each time. */
const randomFrom = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}

afterEach(() => clearPageCoordinateGrids())

describe('the memo of rowsBesideHosted (FCP-3)', () => {
  it('keeps the answer of a committed document and its list', () => {
    const history = new PdfHistory(documentOf())
    commit(history, (doc) => {
      doc.name = 'Committed'
    })
    const doc = history.currentDocument
    expect(Object.isFrozen(doc.records)).toBe(true)
    expect(answerOf(doc)).toHaveLength(1)
    expect(answerOf(doc)).toBe(answerOf(doc))
  })

  it('equals a scan over a run of random edits', () => {
    const random = randomFrom(87)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
    const history = new PdfHistory(documentOf())
    const edits: ((doc: PdfDocument) => void)[] = [
      // Rows on an object, none, or an own empty table.
      (doc) => {
        const markup = pick(doc.records.markups)
        const holder = markup as { fields?: PdfFieldValues }
        const fields = pick([null, held(), { [FIELD]: [] }])
        if (fields) holder.fields = fields
        else delete holder.fields
      },
      // A hosted condition's host comes and goes.
      (doc) => {
        const type = doc.records.measurementTypes.find((each) => each.id === 'cutouts')!
        if (random() < 0.5) delete type.hostConditionId
        else type.hostConditionId = pick(['band', 'band2'])
      },
      // An object's own host.
      (doc) => {
        const cut = doc.records.markups.find((each) => each.id === 'c1') as {
          hostConditionId?: string
        }
        if (random() < 0.5) delete cut.hostConditionId
        else cut.hostConditionId = pick(['band', 'band2'])
      },
      // The field reaches a family or not.
      (doc) => {
        const field = doc.records.fields.find((each) => each.id === FIELD)!
        if (random() < 0.5) delete field.usedBy
        else field.usedBy = [pick(['walls', 'elsewhere'])]
      },
      // Rows by default, on the condition and on the field.
      (doc) => {
        const type = doc.records.measurementTypes.find((each) => each.id === 'band')!
        type.fieldDefaults =
          random() < 0.5
            ? {}
            : { [FIELD]: { kind: 'constant', value: structuredClone([...THREE_ROWS]) } }
      },
      (doc) => {
        doc.records.fields.find((each) => each.id === FIELD)!.name = `Sizes ${random()}`
      },
      (doc) => {
        const type = doc.records.measurementTypes.find((each) => each.id === 'band2')!
        type.name = `Band ${random()}`
      },
      // Objects come and go.
      (doc) => {
        if (random() < 0.5)
          takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 200), held())
        else if (doc.records.markups.length > 4) doc.records.markups.pop()
      },
    ]
    const seen = new Set<string>()
    for (let step = 0; step < 150; step++) {
      commit(history, (doc) => {
        pick(edits)(doc)
        doc.name = `Step ${step}`
      })
      const doc = history.currentDocument
      const answer = answerOf(doc)
      expect(answerOf(doc)).toBe(answer)
      expect(answer).toEqual(scanned(doc))
      seen.add(`${answer.length}`)
    }
    // The run reached answers with and without a finding.
    expect(seen.has('0')).toBe(true)
    expect([...seen].some((size) => size !== '0')).toBe(true)
  })

  it('a new answer for a change of markups, fields, conditions or families', () => {
    const history = new PdfHistory(documentOf())
    commit(history, (doc) => {
      doc.name = 'Committed'
    })
    expect(answerOf(history.currentDocument)[0].markupIds).toEqual(['w1'])

    commit(history, (doc) => {
      ;(
        doc.records.markups.find((each) => each.id === 'w2') as { fields?: PdfFieldValues }
      ).fields = held()
    })
    expect(answerOf(history.currentDocument)[0].markupIds).toEqual(['w1', 'w2'])

    commit(history, (doc) => {
      doc.records.fields.find((each) => each.id === FIELD)!.name = 'Renamed'
    })
    expect(answerOf(history.currentDocument)[0].field.name).toBe('Renamed')

    commit(history, (doc) => {
      doc.records.measurementTypes.find((each) => each.id === 'cutouts')!.hostConditionId = 'band2'
    })
    expect(answerOf(history.currentDocument)[0].condition.id).toBe('band2')

    // A field that stops reaching the host's family: its objects hold no rows of it.
    commit(history, (doc) => {
      doc.records.fields.find((each) => each.id === FIELD)!.usedBy = ['elsewhere']
    })
    expect(answerOf(history.currentDocument)).toEqual([])
    // The host's condition moves into the family the field reaches.
    commit(history, (doc) => {
      doc.records.measurementTypes.find((each) => each.id === 'band2')!.folderId = 'elsewhere'
    })
    expect(answerOf(history.currentDocument)[0].condition.id).toBe('band2')
    expect(answerOf(history.currentDocument)).toEqual(scanned(history.currentDocument))
  })

  it('a new answer for a change of scale, when rows come from a choice a measure decides', () => {
    // What it reads beyond the fields: a Rows value a choice brings, by a formula on a measure.
    const size: PdfField = {
      id: 'size',
      name: 'Size',
      kind: 'choice',
      order: 30,
      default: { kind: 'formula', text: 'if([Length] > 50000, "Big", "Small")' },
      choices: [
        {
          id: 'big',
          name: 'Big',
          brings: { [FIELD]: structuredClone([...THREE_ROWS]) as never },
        },
        { id: 'small', name: 'Small' },
      ],
    }
    const start = documentOf([...OBJECT_FIELDS, OPENING_SIZES, size])
    for (const each of start.records.markups) delete (each as { fields?: PdfFieldValues }).fields
    const history = new PdfHistory(start)
    commit(history, (doc) => {
      doc.name = 'Committed'
    })
    const before = answerOf(history.currentDocument)
    expect(before).toEqual(scanned(history.currentDocument))
    commit(history, (doc) => {
      for (const calibration of doc.records.calibrations) calibration.ratio *= 1000
    })
    const after = answerOf(history.currentDocument)
    expect(after).toEqual(scanned(history.currentDocument))
    expect(after).not.toEqual(before)
  })

  it('keeps one answer per list of the same records, and asks again of new pages or grids', () => {
    const history = new PdfHistory(documentOf())
    commit(history, (doc) => {
      doc.name = 'Committed'
    })
    const doc = history.currentDocument
    const all = answerOf(doc)

    const some = Object.freeze(doc.records.markups.filter((each) => each.id !== 'w1'))
    const ofSome = rowsBesideHosted(doc, some)
    expect(ofSome).toEqual([])
    expect(rowsBesideHosted(doc, some)).toBe(ofSome)
    expect(answerOf(doc)).toBe(all)

    const pages = Object.freeze([...doc.pages]) as PdfDocument['pages']
    const onPages = rowsBesideHosted({ records: doc.records, pages }, doc.records.markups)
    expect(onPages).not.toBe(all)
    expect(onPages).toEqual(all)

    const kept = rowsBesideHosted({ records: doc.records, pages }, doc.records.markups)
    expect(kept).toBe(onPages)
    recordPageCoordinateGrid(doc.pages[0].id, 25.4)
    const onGrid = rowsBesideHosted({ records: doc.records, pages }, doc.records.markups)
    expect(onGrid).not.toBe(onPages)
    expect(onGrid).toEqual(onPages)
  })

  it('keeps nothing of what is not frozen: a candidate, or a list made for one call', () => {
    const doc = documentOf()
    expect(answerOf(doc)[0].markupIds).toEqual(['w1'])
    ;(doc.records.markups.find((each) => each.id === 'w2') as { fields?: PdfFieldValues }).fields =
      held()
    expect(answerOf(doc)[0].markupIds).toEqual(['w1', 'w2'])

    const history = new PdfHistory(documentOf())
    commit(history, (next) => {
      next.name = 'Committed'
    })
    const list = [...history.currentDocument.records.markups]
    const first = rowsBesideHosted(history.currentDocument, list)
    expect(rowsBesideHosted(history.currentDocument, list)).not.toBe(first)
    list.shift()
    expect(rowsBesideHosted(history.currentDocument, list)).toEqual([])
  })
})
