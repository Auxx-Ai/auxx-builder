/**
 * Copying field answers: which values a sample holds (CA11), matching across a project's PDFs by id
 * or link and never by name (CA7), writing only where a target reads differently (CA11), the merge
 * against blanks and Rows replacing (CA13), the skip reasons and report (CA15), locked items, and
 * one undo step.
 */
import { describe, expect, it } from 'vitest'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  OBJECT_FIELDS,
  OPENING_SIZES,
  PHASE,
  rectangleLoop,
  rowsDocument,
  straightLine,
  takeoffObject,
  THREE_ROWS,
} from '../takeoff/field-rows-test-fixtures'
import type { PdfDocument } from '../model/document'
import {
  type PdfField,
  type PdfFieldRow,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
} from '../model/field'
import { defaultMeasurementType } from '../model/measurement-type'
import { tickedCopiedFields } from '../settings/copy-field-ticks'
import { fieldValue } from '../takeoff/field-values'
import {
  copiedFieldsOf,
  copiedFieldsReach,
  copiedFieldWarning,
  isCopyFieldsTarget,
  matchCopiedField,
  pasteCopiedFieldsMutation,
  type PdfCopiedFields,
  planFieldPaste,
  restoreCopiedFields,
  saveToConditionHint,
} from './copy-fields'
import { setFieldValueMutation } from './fields'
import { PdfHistory, runPdfCommand } from './history'
import { testZone, markupHistory } from './test-fixtures'
import { runPdfPaletteCommand } from './palettes'

const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 21,
  several: 'copies',
  choices: [
    { id: 'l1', name: 'L1' },
    { id: 'l2', name: 'L2' },
  ],
}
/** Used by Walls only. */
const FINISH: PdfField = {
  id: 'finish',
  name: 'Finish',
  kind: 'number',
  order: 22,
  usedBy: ['walls'],
}
/** A choice used by Walls only, in a field every family uses. */
const GRADE: PdfField = {
  id: 'grade',
  name: 'Grade',
  kind: 'choice',
  order: 23,
  choices: [
    { id: 'g1', name: 'G1', usedBy: ['walls'] },
    { id: 'g2', name: 'G2' },
  ],
}
const WIDTH: PdfField = {
  id: 'width',
  name: 'Width',
  kind: 'length',
  order: 24,
  drawingReads: true,
}

function documentOf(): PdfDocument {
  const doc = rowsDocument([...OBJECT_FIELDS, OPENING_SIZES, PHASE, LEVELS, FINISH, GRADE, WIDTH])
  doc.records.takeoffFolders.push({
    id: 'columns',
    name: 'Columns',
    parentId: null,
    order: 1,
    family: { scheduleKinds: ['deck'] },
  })
  doc.records.measurementTypes.push({
    ...defaultMeasurementType('measure-polylength'),
    id: 'column-line',
    name: 'Column line',
    folderId: 'columns',
  })
  return doc
}

/** w1 answers; w2, w3 are Walls with nothing; c1 is Columns; p1 is a count of four. */
function setup(fields: PdfFieldValues = {}): PdfHistory {
  const doc = documentOf()
  const object = (id: string, typeId: string, y: number, held?: PdfFieldValues) => {
    takeoffObject(doc, 'measure-polylength', typeId, straightLine(100, y), held).id = id
  }
  object('w1', 'band', 50, {
    thickness: 300,
    phase: 'A',
    finish: 2,
    [OPENING_SIZES.id]: structuredClone([...THREE_ROWS]),
    ...fields,
  })
  object('w2', 'band', 100)
  object('w3', 'band', 150)
  object('c1', 'column-line', 200)
  takeoffObject(doc, 'measure-count', 'pier', {
    points: Array.from({ length: 4 }, (_, i) => ({ x: 10 + i * 10, y: 300 })),
  }).id = 'p1'
  return new PdfHistory(doc)
}

const held = (doc: PdfDocument, id: string): PdfFieldValues =>
  (doc.records.markups.find((each) => each.id === id) as { fields?: PdfFieldValues }).fields ?? {}
const markup = (doc: PdfDocument, id: string) => doc.records.markups.find((each) => each.id === id)!
const objects = (...ids: string[]) => ({ kind: 'markups', ids }) as const
const sampleOf = (doc: PdfDocument, id = 'w1', projectId: string | null = null): PdfCopiedFields =>
  copiedFieldsOf(doc, objects(id), projectId)!
const allOf = (sample: PdfCopiedFields) => new Set(sample.entries.map((entry) => entry.fieldId))
const run = (history: PdfHistory, mutation: HistoryMutation<PdfDocument>) => {
  const result = runPdfCommand(history, mutation)
  expect(result.status).toBe('committed')
}

describe('the sample (CA8, CA11)', () => {
  it('holds what the item holds, with its text', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const ids = sample.entries.map((entry) => entry.fieldId)
    expect(ids).toEqual(expect.arrayContaining(['thickness', 'phase', 'finish', OPENING_SIZES.id]))
    // No value is no answer.
    expect(ids).not.toContain('height')
    expect(sample.entries.find((entry) => entry.fieldId === 'phase')).toMatchObject({
      name: 'Phase',
      kind: 'choice',
      group: 'choice',
      value: 'A',
      text: 'A',
    })
    expect(sample.entries.find((entry) => entry.fieldId === OPENING_SIZES.id)).toMatchObject({
      group: 'rows',
      text: '3 rows',
    })
  })

  it('holds what the item inherits of a field default, its condition and its family', () => {
    const doc = documentOf()
    doc.records.takeoffFolders.find((folder) => folder.id === 'walls')!.family = {
      scheduleKinds: ['deck'],
      fieldDefaults: { height: { kind: 'constant', value: 3000 } },
    }
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      phase: { kind: 'constant', value: 'B' },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'w'
    const entries = new Map(sampleOf(doc, 'w').entries.map((entry) => [entry.fieldId, entry]))
    expect(entries.get('openings')?.value).toBe(0)
    expect(entries.get('phase')).toMatchObject({ value: 'B', text: 'B' })
    expect(entries.get('height')?.value).toBe(3000)
  })

  it('leaves out a formula’s result, read-only rows and measures, a choice’s formula too', () => {
    const doc = rowsDocument([
      ...OBJECT_FIELDS,
      OPENING_SIZES,
      {
        id: 'size',
        name: 'Size',
        kind: 'choice',
        order: 30,
        default: { kind: 'formula', text: 'if([Length] > 0, "Big", "Small")' },
        choices: [
          { id: 'big', name: 'Big' },
          { id: 'small', name: 'Small' },
        ],
      },
    ])
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'w'
    const ids = sampleOf(doc, 'w').entries.map((entry) => entry.fieldId)
    expect(ids).not.toContain('volume-field')
    expect(ids).not.toContain('row-area')
    expect(ids).not.toContain('size')
    expect(ids.some((id) => id.startsWith('measure'))).toBe(false)
  })

  it('leaves out a value of a zone: it depends on where the item lies', () => {
    const doc = documentOf()
    doc.records.markups.push(
      testZone({
        setId: 'phase',
        pageId: doc.pages[0].id,
        name: 'B',
        zoneFields: { phase: 'B' },
        outline: [
          { x: -100, y: -100 },
          { x: 2000, y: -100 },
          { x: 2000, y: 2000 },
          { x: -100, y: 2000 },
        ],
      }) as never,
    )
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'w'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80), { phase: 'A' }).id = 'o'
    expect(fieldValue(doc, markup(doc, 'w'), 'phase').origin).toBe('zone')
    expect(sampleOf(doc, 'w').entries.map((entry) => entry.fieldId)).not.toContain('phase')
    // Held by hand it is an answer, over the zone.
    expect(sampleOf(doc, 'o').entries.map((entry) => entry.fieldId)).toContain('phase')
  })

  it('leaves out what a choice brings, unless the item holds it', () => {
    const doc = documentOf()
    doc.records.fields.push({
      id: 'bay',
      name: 'Bay',
      kind: 'choice',
      order: 31,
      choices: [{ id: 'high', name: 'High', brings: { height: 6000 } }],
    })
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50), { bay: 'High' }).id =
      'w'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80), {
      bay: 'High',
      height: 5000,
    }).id = 'o'
    expect(fieldValue(doc, markup(doc, 'w'), 'height').broughtBy?.choice).toBe('High')
    const ids = sampleOf(doc, 'w').entries.map((entry) => entry.fieldId)
    expect(ids).toContain('bay')
    expect(ids).not.toContain('height')
    expect(sampleOf(doc, 'o').entries.find((entry) => entry.fieldId === 'height')?.value).toBe(5000)
  })

  it('leaves out a field the drawing reads, held or not', () => {
    const ids = sampleOf(setup({ width: 400 }).document).entries.map((entry) => entry.fieldId)
    expect(ids).not.toContain('width')
  })

  it('holds a value typed over a formula', () => {
    const sample = sampleOf(setup({ 'volume-field': 42 }).document)
    expect(sample.entries.find((entry) => entry.fieldId === 'volume-field')?.value).toBe(42)
  })

  it('a Rows field that reads no rows is no entry', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), 'thickness', 200))
    const ids = sampleOf(history.document, 'w2').entries.map((entry) => entry.fieldId)
    expect(ids).not.toContain(OPENING_SIZES.id)
  })

  it('a table inherited from a condition is an entry, by the same rule (OP33)', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      [OPENING_SIZES.id]: { kind: 'constant', value: structuredClone([...THREE_ROWS]) },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'w'
    expect(
      sampleOf(doc, 'w').entries.find((entry) => entry.fieldId === OPENING_SIZES.id),
    ).toMatchObject({ group: 'rows', text: '3 rows', value: THREE_ROWS })
  })

  it('marks Levels and Repeat as multiplying, and says why (CA14)', () => {
    const sample = sampleOf(setup({ 'input-levels': ['L1', 'L2'], [REPEAT_FIELD_ID]: 3 }).document)
    const levels = sample.entries.find((entry) => entry.fieldId === 'input-levels')!
    const repeat = sample.entries.find((entry) => entry.fieldId === REPEAT_FIELD_ID)!
    expect(levels.multiplies).toBe('copies')
    expect(repeat.multiplies).toBe('repeat')
    expect(copiedFieldWarning(levels)).toContain('Levels')
    expect(copiedFieldWarning(repeat)).toContain('Repeat')
    expect(sample.entries.find((entry) => entry.fieldId === 'phase')?.multiplies).toBeUndefined()
  })

  it('of several objects, gives only what they all hold alike', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), 'thickness', 300))
    run(history, setFieldValueMutation(objects('w2'), 'phase', 'B'))
    const sample = copiedFieldsOf(history.document, objects('w1', 'w2'))!
    const ids = sample.entries.map((entry) => entry.fieldId)
    expect(ids).toContain('thickness')
    expect(ids).not.toContain('phase')
    expect(ids).not.toContain('finish')
  })

  it('of a count item, holds what it shows: its own and the count’s', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('p1'), 'thickness', 500))
    const items = { kind: 'items', markupId: 'p1', pointIndexes: [1] } as const
    run(history, setFieldValueMutation(items, 'phase', 'B'))
    const sample = copiedFieldsOf(history.document, items)!
    const value = (id: string) => sample.entries.find((entry) => entry.fieldId === id)?.value
    expect(value('phase')).toBe('B')
    expect(value('thickness')).toBe(500)
    expect(sample.source.markupIds).toEqual([])
  })

  it('refuses edges and segments, and is null with no answers (CA6)', () => {
    const history = setup()
    const edges = { kind: 'edges', markupId: 'w1', edges: [{ loop: 0, index: 0 }] } as const
    const segments = { kind: 'segments', markupId: 'w1', segmentIndexes: [0] } as const
    expect(isCopyFieldsTarget(edges)).toBe(false)
    expect(isCopyFieldsTarget(segments)).toBe(false)
    expect(copiedFieldsOf(history.document, edges)).toBeNull()
    expect(copiedFieldsOf(history.document, segments)).toBeNull()
    expect(
      planFieldPaste(history.document, sampleOf(history.document), new Set(), edges).writes,
    ).toEqual([])
    // Nothing there to show an answer.
    expect(copiedFieldsOf(history.document, objects('gone'))).toBeNull()
  })

  it('is plain JSON and reads back; anything else does not', () => {
    const sample = sampleOf(setup().document, 'w1', 'project-1')
    expect(restoreCopiedFields(JSON.parse(JSON.stringify(sample)))).toEqual(sample)
    expect(restoreCopiedFields({ ...sample, version: 2 })).toBeNull()
    expect(restoreCopiedFields({ ...sample, entries: [{ fieldId: 1 }] })).toBeNull()
    expect(restoreCopiedFields('nope')).toBeNull()
  })
})

describe('reaching another PDF of the project (CA7)', () => {
  it('goes to its own PDF and to another of its project, never to another project', () => {
    const sample = sampleOf(setup().document, 'w1', 'project-1')
    const { documentId } = sample.source
    expect(copiedFieldsReach(sample, { documentId, projectId: 'project-1' })).toBe(true)
    expect(copiedFieldsReach(sample, { documentId: 'other', projectId: 'project-1' })).toBe(true)
    expect(copiedFieldsReach(sample, { documentId: 'other', projectId: 'project-2' })).toBe(false)
    expect(copiedFieldsReach(sample, { documentId: 'other', projectId: null })).toBe(false)
    const alone = sampleOf(setup().document)
    expect(copiedFieldsReach(alone, { documentId: 'other', projectId: null })).toBe(false)
  })

  it('knows a field by id or by link of the same kind, never by name', () => {
    const link = { bookId: 'book', templateId: 'tpl-height' }
    const doc = documentOf()
    doc.records.fields.push({
      id: 'linked',
      name: 'Other name',
      kind: 'number',
      order: 40,
      templateLink: link,
    })
    const entry = { fieldId: 'gone', kind: 'number', templateLink: link } as const
    expect(matchCopiedField(doc, entry)?.id).toBe('linked')
    expect(matchCopiedField(doc, { fieldId: 'finish', kind: 'number' })?.id).toBe('finish')
    // The same id of another kind is not it.
    expect(matchCopiedField(doc, { fieldId: 'finish', kind: 'length' })).toBeNull()
    expect(matchCopiedField(doc, { ...entry, kind: 'length' })).toBeNull()
    // A name means nothing.
    expect(matchCopiedField(doc, { fieldId: 'other-pdf-phase', kind: 'choice' })).toBeNull()
  })

  it('a field with no match in this PDF is skipped and reported, by the name it has elsewhere', () => {
    const source = setup().document
    const sample = sampleOf(source)
    const renamed = structuredClone(setup().document)
    renamed.records.fields = renamed.records.fields.map((field) =>
      field.id === 'finish' ? { ...field, id: 'own-finish' } : field,
    )
    const plan = planFieldPaste(renamed, sample, new Set(['finish']), objects('w2'))
    expect(plan.writes).toEqual([])
    expect(plan.skips).toEqual([
      expect.objectContaining({ fieldId: 'finish', reason: 'no-field', name: 'Finish' }),
    ])
    expect(plan.entries.find((entry) => entry.fieldId === 'finish')?.matchedFieldId).toBeNull()
    expect(plan.report).toBe('Nothing pasted, 1 skipped: no matching field in this PDF')
  })

  it('a linked copy under another id takes the value, and rows by the variable’s templateId', () => {
    const link = { bookId: 'book', templateId: 'tpl-sizes' }
    const fields = (fieldId: string, varId: string): PdfField => ({
      id: fieldId,
      name: 'Sizes',
      kind: 'rows',
      order: 30,
      templateLink: link,
      variables: [{ id: varId, name: 'W', kind: 'length', templateId: 'tpl-w' }],
    })
    const here = documentOf()
    here.records.fields.push(fields('sizes-here', 'w-here'))
    takeoffObject(here, 'measure-polylength', 'band', straightLine(100), {
      'sizes-here': [{ id: 'r1', values: { 'w-here': 900, [REPEAT_FIELD_ID]: 2 } }],
    }).id = 's1'
    const sample = sampleOf(here, 's1')
    const there = documentOf()
    there.records.fields.push(fields('sizes-there', 'w-there'))
    takeoffObject(there, 'measure-polylength', 'band', straightLine(100)).id = 't1'
    const history = new PdfHistory(there)
    run(history, pasteCopiedFieldsMutation(sample, allOf(sample), objects('t1')))
    const rows = held(history.document, 't1')['sizes-there'] as PdfFieldRow[]
    expect(rows.map((row) => row.values)).toEqual([{ 'w-there': 900, [REPEAT_FIELD_ID]: 2 }])
    expect(rows[0].id).not.toBe('r1')
  })
})

describe('the paste (CA13, CA15)', () => {
  it('writes the ticked fields in one undo step, on every target', () => {
    const history = setup()
    const before = history.document
    const sample = sampleOf(before)
    run(
      history,
      pasteCopiedFieldsMutation(sample, new Set(['thickness', 'phase']), objects('w2', 'w3')),
    )
    for (const id of ['w2', 'w3'])
      expect(held(history.document, id)).toEqual({ thickness: 300, phase: 'A' })
    history.undo()
    expect(history.document.records).toEqual(before.records)
  })

  it('a blank does not erase: a target keeps what the source has none of', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), 'height', 3000))
    const sample = sampleOf(history.document)
    run(history, pasteCopiedFieldsMutation(sample, allOf(sample), objects('w2')))
    expect(held(history.document, 'w2')).toMatchObject({ thickness: 300, height: 3000 })
  })

  it('reports fields, targets and what was skipped', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(
      history.document,
      sample,
      new Set(['thickness', 'finish']),
      objects('w2', 'c1'),
    )
    expect(plan.fieldsWritten).toBe(2)
    expect(plan.targetsWritten).toBe(2)
    expect(plan.skips).toEqual([
      expect.objectContaining({ fieldId: 'finish', reason: 'used-by', targets: 1 }),
    ])
    expect(plan.report).toBe('2 fields on 2 objects, 1 skipped: not used by Columns')
    expect(plan.writes).toEqual([
      { target: objects('w2'), values: { thickness: 300, finish: 2 } },
      { target: objects('c1'), values: { thickness: 300 } },
    ])
  })

  it('leaves a target reading the value alone: no write, no own value, it stays live', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      phase: { kind: 'constant', value: 'B' },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'a'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80)).id = 'b'
    const history = new PdfHistory(doc)
    const sample = sampleOf(history.document, 'a')
    const plan = planFieldPaste(history.document, sample, new Set(['phase']), objects('b'))
    expect(plan.writes).toEqual([])
    expect(plan.fieldsWritten).toBe(0)
    expect(plan.fieldsAlreadySet).toBe(1)
    expect(plan.report).toBe('1 field already set, nothing to change.')
  })

  it('gives a target reading otherwise the value as its own', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      phase: { kind: 'constant', value: 'B' },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'a'
    takeoffObject(doc, 'measure-polylength', 'column-line', straightLine(100, 80)).id = 'other'
    const history = new PdfHistory(doc)
    const sample = sampleOf(history.document, 'a')
    run(history, pasteCopiedFieldsMutation(sample, new Set(['phase']), objects('other')))
    expect(held(history.document, 'other')).toEqual({ phase: 'B' })
  })

  it('an own value equal to what the target inherits writes nothing', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      phase: { kind: 'constant', value: 'B' },
    }
    takeoffObject(doc, 'measure-polylength', 'column-line', straightLine(100, 50), {
      phase: 'B',
    }).id = 'a'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80)).id = 'b'
    const sample = sampleOf(doc, 'a')
    expect(planFieldPaste(doc, sample, new Set(['phase']), objects('b')).writes).toEqual([])
  })

  it('compares per target, and counts only the targets that change', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), 'phase', 'A'))
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(
      history.document,
      sample,
      new Set(['thickness', 'phase']),
      objects('w2', 'w3'),
    )
    expect(plan.writes).toEqual([
      { target: objects('w3'), values: { thickness: 300, phase: 'A' } },
      { target: objects('w2'), values: { thickness: 300 } },
    ])
    expect(plan.fieldsWritten).toBe(2)
    expect(plan.targetsWritten).toBe(2)
    const one = planFieldPaste(history.document, sample, new Set(['phase']), objects('w2', 'w3'))
    expect(one.targetsWritten).toBe(1)
    expect(one.writtenMarkupIds).toEqual(['w3'])
  })

  it('says what was already set, apart from what was skipped', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), 'phase', 'A'))
    const sample = sampleOf(history.document)
    const ticked = new Set(['thickness', 'phase'])
    expect(planFieldPaste(history.document, sample, ticked, objects('w2')).report).toBe(
      '1 field on 1 object, 1 already set',
    )
    run(history, setFieldValueMutation(objects('c1'), 'thickness', 300))
    run(history, setFieldValueMutation(objects('c1'), 'phase', 'A'))
    const finish = new Set(['thickness', 'finish'])
    expect(planFieldPaste(history.document, sample, finish, objects('c1')).report).toBe(
      'Nothing pasted, 1 already set, 1 skipped: not used by Columns',
    )
  })

  it('with every target already reading the same, leaves no undo step', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const ticked = new Set(['thickness', 'phase', 'finish'])
    run(history, pasteCopiedFieldsMutation(sample, ticked, objects('w2')))
    const again = runPdfCommand(history, pasteCopiedFieldsMutation(sample, ticked, objects('w2')))
    expect(again.status).toBe('no-change')
    // One undo goes back past the first paste: the second left no step.
    history.undo()
    expect(held(history.document, 'w2')).toEqual({})
  })

  it('a target split by zones gets the value unless every part reads it', () => {
    const doc = documentOf()
    const half = (name: string, from: number, to: number) =>
      testZone({
        setId: 'phase',
        pageId: doc.pages[0].id,
        name,
        zoneFields: { phase: name },
        outline: [
          { x: from, y: -100 },
          { x: to, y: -100 },
          { x: to, y: 2000 },
          { x: from, y: 2000 },
        ],
      }) as never
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50), { phase: 'A' }).id = 'a'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80)).id = 't'
    const sample = sampleOf(doc, 'a')
    const end = (markup(doc, 't').geometry as { points: { x: number }[] }).points[1].x
    doc.records.markups.push(half('A', -10, end / 2), half('B', end / 2, end + 10))
    expect(planFieldPaste(doc, sample, new Set(['phase']), objects('t')).writes).toEqual([
      { target: objects('t'), values: { phase: 'A' } },
    ])
    // The same zones reading A on both sides: nothing to write.
    const all = doc.records.markups.filter((each) => each.kind === 'zone')
    for (const zone of all) (zone as { zoneFields?: PdfFieldValues }).zoneFields = { phase: 'A' }
    expect(planFieldPaste(doc, sample, new Set(['phase']), objects('t')).writes).toEqual([])
  })

  it('starts Levels and Repeat unticked in a source’s wider list (CA14)', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      'input-levels': { kind: 'constant', value: ['L1', 'L2'] },
      [REPEAT_FIELD_ID]: { kind: 'constant', value: 3 },
      phase: { kind: 'constant', value: 'B' },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'w'
    const sample = sampleOf(doc, 'w')
    const ticked = tickedCopiedFields(sample, {})
    expect(sample.entries.find((entry) => entry.fieldId === 'input-levels')?.multiplies).toBe(
      'copies',
    )
    expect(sample.entries.find((entry) => entry.fieldId === REPEAT_FIELD_ID)?.multiplies).toBe(
      'repeat',
    )
    expect(ticked.has('input-levels')).toBe(false)
    expect(ticked.has(REPEAT_FIELD_ID)).toBe(false)
    expect(ticked.has('phase')).toBe(true)
  })

  it('tells a list row how the entry fits, ticked or not', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(history.document, sample, new Set(), objects('c1'))
    expect(plan.entries.find((entry) => entry.fieldId === 'finish')).toMatchObject({
      applies: 0,
      skipped: 1,
      reason: 'not used by Columns',
    })
    expect(plan.entries.find((entry) => entry.fieldId === 'thickness')).toMatchObject({
      applies: 1,
      skipped: 0,
      reason: null,
    })
    expect(plan.skips).toEqual([])
    expect(plan.report).toBe('No fields ticked.')
  })

  it('leaves a locked target whole and counts it; the others are written', () => {
    const history = setup()
    const doc = structuredClone(history.document)
    markup(doc, 'w3').locked = true
    const locked = new PdfHistory(doc)
    const sample = sampleOf(locked.document)
    const ticked = new Set(['thickness'])
    const target = objects('w2', 'w3')
    const plan = planFieldPaste(locked.document, sample, ticked, target)
    expect(plan.lockedTargets).toBe(1)
    expect(plan.report).toBe('1 field on 1 object, 1 object skipped: locked')
    run(locked, pasteCopiedFieldsMutation(sample, ticked, target))
    expect(held(locked.document, 'w2').thickness).toBe(300)
    expect(held(locked.document, 'w3').thickness).toBeUndefined()
  })

  it('leaves out the source and what holds no values, without counting them', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(
      history.document,
      sample,
      new Set(['thickness']),
      objects('w1', 'w2'),
    )
    expect(plan.targetsWritten).toBe(1)
    expect(plan.writes.map((write) => write.target)).toEqual([objects('w2')])
  })

  it('skips a read-only field, in a PDF where it is one', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const doc = structuredClone(history.document)
    doc.records.fields = doc.records.fields.map((field) =>
      field.id === 'thickness' ? { ...field, readOnly: true } : field,
    )
    const plan = planFieldPaste(doc, sample, new Set(['thickness']), objects('w2'))
    expect(plan.skips[0]).toMatchObject({ reason: 'read-only', text: 'read-only' })
  })

  it('skips a value the family does not allow, and adds no choice to a field', () => {
    const history = setup({ grade: 'G1' })
    const sample = sampleOf(history.document)
    const ticked = new Set(['grade'])
    const walls = planFieldPaste(history.document, sample, ticked, objects('w2'))
    expect(walls.writes).toHaveLength(1)
    const columns = planFieldPaste(history.document, sample, ticked, objects('c1'))
    expect(columns.skips[0]).toMatchObject({
      reason: 'value',
      text: 'value not allowed for Columns',
    })
    // A name the field does not have, in another PDF of the project.
    const doc = structuredClone(history.document)
    doc.records.fields = doc.records.fields.map((field) =>
      field.id === 'grade' ? { ...field, choices: [{ id: 'g2', name: 'G2' }] } : field,
    )
    // The source is in the PDF the copy came from, so its G1 is not here.
    doc.records.markups = doc.records.markups.filter((each) => each.id !== 'w1')
    const lacking = new PdfHistory(doc)
    run(lacking, pasteCopiedFieldsMutation(sample, ticked, objects('w2')))
    expect(held(lacking.document, 'w2').grade).toBeUndefined()
    expect(
      lacking.document.records.fields.find((field) => field.id === 'grade')?.choices,
    ).toHaveLength(1)
  })

  it('skips a value its field cannot hold rather than refusing the paste', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const entries = sample.entries.map((entry) =>
      entry.fieldId === 'thickness' ? { ...entry, value: -1 } : entry,
    )
    const bad = { ...sample, entries }
    run(history, pasteCopiedFieldsMutation(bad, new Set(['thickness', 'phase']), objects('w2')))
    expect(held(history.document, 'w2')).toEqual({ phase: 'A' })
  })

  it('skips a field that varies across the target: it reads from the drawing (VF9)', () => {
    const doc = documentOf()
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), { thickness: 300 }).id =
      's1'
    takeoffObject(doc, 'measure-area', 'mat', {
      loops: [rectangleLoop(20, 20)],
      varyingFieldIds: ['thickness'],
    }).id = 'a1'
    const sample = sampleOf(doc, 's1')
    const plan = planFieldPaste(doc, sample, new Set(['thickness']), objects('a1'))
    expect(plan.skips[0]).toMatchObject({ reason: 'drawing-reads' })
  })
})

describe('Rows in a paste (CA13, OP31, OP33, OP36)', () => {
  const FIELD = OPENING_SIZES.id
  const rowsOf = (doc: PdfDocument, id: string) => held(doc, id)[FIELD] as PdfFieldRow[] | undefined

  it('replaces whole, one table over the targets under new ids', () => {
    const history = setup()
    run(history, setFieldValueMutation(objects('w2'), FIELD, [{ id: 'old', values: { w: 1 } }]))
    const sample = sampleOf(history.document)
    run(history, pasteCopiedFieldsMutation(sample, new Set([FIELD]), objects('w2', 'w3')))
    const [two, three] = [rowsOf(history.document, 'w2')!, rowsOf(history.document, 'w3')!]
    expect(two.map((row) => row.values)).toEqual(THREE_ROWS.map((row) => row.values))
    expect(two.map((row) => row.id)).toEqual(three.map((row) => row.id))
    expect(two.map((row) => row.id)).not.toContain('r-door')
  })

  it('an inherited table stays live on a target of its condition, and is copied onto another', () => {
    const doc = documentOf()
    doc.records.measurementTypes.find((type) => type.id === 'band')!.fieldDefaults = {
      [FIELD]: { kind: 'constant', value: structuredClone([...THREE_ROWS]) },
    }
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 50)).id = 'a'
    takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 80)).id = 'same'
    takeoffObject(doc, 'measure-polylength', 'column-line', straightLine(100, 110)).id = 'other'
    const history = new PdfHistory(doc)
    const sample = sampleOf(history.document, 'a')
    const ticked = new Set([FIELD])
    expect(planFieldPaste(history.document, sample, ticked, objects('same')).report).toBe(
      '1 field already set, nothing to change.',
    )
    run(history, pasteCopiedFieldsMutation(sample, ticked, objects('same', 'other')))
    expect(rowsOf(history.document, 'same')).toBeUndefined()
    expect(rowsOf(history.document, 'other')?.map((row) => row.values)).toEqual(
      THREE_ROWS.map((row) => row.values),
    )
  })

  it('an own empty table is an answer; a target with no rows already reads it', () => {
    const history = setup({ [FIELD]: [] })
    const sample = sampleOf(history.document)
    expect(sample.entries.find((entry) => entry.fieldId === FIELD)?.value).toEqual([])
    const plan = planFieldPaste(history.document, sample, new Set([FIELD]), objects('w2'))
    expect(plan.rowsWrites).toEqual([])
    expect(plan.fieldsAlreadySet).toBe(1)
  })

  it('leaves a table that already reads the same, ids and all', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    run(history, pasteCopiedFieldsMutation(sample, new Set([FIELD]), objects('w2')))
    const ids = rowsOf(history.document, 'w2')!.map((row) => row.id)
    const plan = planFieldPaste(history.document, sample, new Set([FIELD]), objects('w2'))
    expect(plan.rowsWrites).toEqual([])
    expect(plan.fieldsWritten).toBe(0)
    expect(plan.fieldsAlreadySet).toBe(1)
    expect(rowsOf(history.document, 'w2')!.map((row) => row.id)).toEqual(ids)
  })

  it('reaches every piece of a seam-linked item; a locked piece leaves the table, not the rest', () => {
    const history = setup()
    const doc = structuredClone(history.document)
    markup(doc, 'w2').seamItemId = 'seam'
    markup(doc, 'w3').seamItemId = 'seam'
    const linked = new PdfHistory(doc)
    const sample = sampleOf(linked.document)
    run(linked, pasteCopiedFieldsMutation(sample, new Set([FIELD, 'thickness']), objects('w2')))
    // The table is one; an ordinary value stays the piece's (the plan's item 3).
    expect(rowsOf(linked.document, 'w3')).toHaveLength(3)
    expect(held(linked.document, 'w2').thickness).toBe(300)
    expect(held(linked.document, 'w3').thickness).toBeUndefined()

    const lockedDoc = structuredClone(doc)
    markup(lockedDoc, 'w3').locked = true
    const plan = planFieldPaste(lockedDoc, sample, new Set([FIELD, 'thickness']), objects('w2'))
    expect(plan.rowsWrites).toEqual([])
    expect(plan.writes).toEqual([{ target: objects('w2'), values: { thickness: 300 } }])
    expect(plan.skips).toEqual([expect.objectContaining({ fieldId: FIELD, reason: 'locked' })])
  })
})

describe('count items as a target (CA6, F17)', () => {
  const items = (...pointIndexes: number[]) =>
    ({ kind: 'items', markupId: 'p1', pointIndexes }) as const

  it('writes on the items, counted as items', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const target = items(0, 2)
    const plan = planFieldPaste(history.document, sample, new Set(['thickness']), target)
    expect(plan.report).toBe('1 field on 2 items')
    expect(plan.writes).toEqual([{ target, values: { thickness: 300 } }])
    run(history, pasteCopiedFieldsMutation(sample, new Set(['thickness']), target))
    const geometry = markup(history.document, 'p1').geometry as { itemGroups?: unknown[] }
    expect(geometry.itemGroups).toHaveLength(1)
    // The count itself takes nothing.
    expect(held(history.document, 'p1').thickness).toBeUndefined()
  })

  it('skips Rows and what the drawing reads: they stay the count’s', () => {
    const history = setup()
    const copied = sampleOf(history.document)
    // A field the drawing reads comes from a copy where it was not one.
    const width = { fieldId: 'width', name: 'Width', kind: 'length', group: 'value' } as const
    const sample = {
      ...copied,
      entries: [...copied.entries, { ...width, value: 400, text: '400' }],
    }
    const plan = planFieldPaste(
      history.document,
      sample,
      new Set([OPENING_SIZES.id, 'width']),
      items(0),
    )
    expect(plan.writes).toEqual([])
    expect(plan.skips).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fieldId: OPENING_SIZES.id, reason: 'whole-object' }),
        expect.objectContaining({ fieldId: 'width', reason: 'drawing-reads' }),
      ]),
    )
  })

  it('writes only on the items that read otherwise', () => {
    const history = setup()
    run(history, setFieldValueMutation(items(1), 'thickness', 300))
    const sample = sampleOf(history.document)
    const plan = planFieldPaste(history.document, sample, new Set(['thickness']), items(0, 1, 2))
    expect(plan.writes).toEqual([{ target: items(0, 2), values: { thickness: 300 } }])
    expect(plan.report).toBe('1 field on 2 items')
  })

  it('a locked count leaves every picked item, counted', () => {
    const history = setup()
    const sample = sampleOf(history.document)
    const doc = structuredClone(history.document)
    markup(doc, 'p1').locked = true
    const plan = planFieldPaste(doc, sample, new Set(['thickness']), items(0, 1))
    expect(plan.lockedTargets).toBe(2)
    expect(plan.report).toBe('Nothing pasted, 2 items skipped: locked')
  })
})

describe('the hint (CA17)', () => {
  it('is offered from 5 items of one condition', () => {
    const doc = documentOf()
    const ids = ['a', 'b', 'c', 'd', 'e']
    ids.forEach((id, at) => {
      takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, 10 + at * 10)).id = id
    })
    takeoffObject(doc, 'measure-polylength', 'column-line', straightLine(100, 200)).id = 'other'
    const hint = saveToConditionHint
    expect(hint(doc, { writtenMarkupIds: ids, targetsWritten: 5 })).toEqual({
      typeId: 'band',
      name: 'Band',
      items: 5,
    })
    expect(hint(doc, { writtenMarkupIds: ids.slice(1), targetsWritten: 4 })).toBeNull()
    expect(hint(doc, { writtenMarkupIds: [...ids, 'other'], targetsWritten: 6 })).toBeNull()
  })
})

describe('palettes', () => {
  describe('document color palettes in a PDF', () => {
    it('are one undoable command each, and the field goes with the last palette', () => {
      const history = markupHistory()
      const create = runPdfPaletteCommand(history, {
        kind: 'create',
        id: 'p',
        name: 'Site',
        colors: [{ color: '#112233' }],
      })
      expect(create.status).toBe('committed')
      expect(history.document.colorPalettes).toEqual([
        { id: 'p', name: 'Site', colors: [{ color: '#112233' }] },
      ])
      runPdfPaletteCommand(history, { kind: 'add-color', paletteId: 'p', color: '#445566' })
      expect(history.document.colorPalettes?.[0].colors).toHaveLength(2)
      history.undo()
      expect(history.document.colorPalettes?.[0].colors).toHaveLength(1)
      runPdfPaletteCommand(history, { kind: 'delete', paletteId: 'p' })
      expect('colorPalettes' in history.document).toBe(false)
      const refused = runPdfPaletteCommand(history, { kind: 'delete', paletteId: 'p' })
      expect(refused.status).toBe('rejected')
    })
  })
})
