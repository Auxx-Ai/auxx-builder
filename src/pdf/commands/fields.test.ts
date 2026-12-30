/**
 * Values by hand (stream F): `setFieldValueMutation` and `setFieldValuesMutation` on objects, a
 * count's items (item groups) and edges, one undo step each, Reset with null, and the refusals:
 * locked, measures, objects against edges, Used by, the drawing kind, fields the drawing reads on
 * items and values of the wrong kind.
 *
 * Stream H's list reads are stood in for here (`fieldOf`, `fieldReachesMarkup`, `fieldsInContext`,
 * `addFieldChoiceMutation`), so these tests read the project's `records.fields` plainly.
 */
import { describe, expect, it, vi } from 'vitest'
import type { PdfDocument } from '../model/document'
import {
  MEASURE_FIELD_IDS,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
  type PdfField,
  type PdfFieldContext,
} from '../model/field'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureCountGeometry, PdfMeasureVertex } from '../model/measurement'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { pdfCommandRefusal } from '../inspector/run-command'
import {
  FIELD_EDGE_GONE_MESSAGE,
  FIELD_GONE_MESSAGE,
  FIELD_NO_VALUES_MESSAGE,
  FIELD_ZONE_MESSAGE,
  fieldDrawingReadsMessage,
  fieldMeasureMessage,
  fieldNotEdgesMessage,
  fieldNotObjectsMessage,
  fieldNotThisKindMessage,
  fieldNotUsedMessage,
  fieldOneValueMessage,
  fieldValueKindMessage,
  REPEAT_VALUE_MESSAGE,
  setFieldValueMutation,
  setFieldValuesMutation,
} from './fields'
import { PdfHistory, runPdfCommand } from './history'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { markupHistory, T0, T1, testZone } from './test-fixtures'

vi.mock('../takeoff/field-list', () => ({
  fieldOf: (document: Pick<PdfDocument, 'records'>, fieldId: string) =>
    fieldId === REPEAT_FIELD_ID
      ? REPEAT_FIELD
      : fieldId.startsWith('measure:')
        ? { id: fieldId, name: 'Area', kind: 'number', order: -1 }
        : document.records.fields?.find((field) => field.id === fieldId),
  // "Office only" reaches no family here.
  fieldReachesMarkup: (_: unknown, __: unknown, fieldId: string) => fieldId !== 'office-only',
  fieldContextOf: (_: unknown, markups: readonly PdfMarkup[], target: string) => ({
    familyIds: [],
    kinds: markups.map((markup) => markup.kind),
    target,
  }),
  // "Width" (a count's W × L stand-in) is not on Linears.
  fieldsInContext: (document: Pick<PdfDocument, 'records'>, context: PdfFieldContext) =>
    (document.records.fields ?? []).filter(
      (field) => field.id !== 'width' || !context.kinds.includes('measure-polylength'),
    ),
}))
vi.mock('./field-list', () => ({
  addFieldChoiceMutation: (fieldId: string, name: string) => (candidate: PdfDocument) => {
    const field = candidate.records.fields?.find((entry) => entry.id === fieldId)
    field?.choices?.push({ id: `choice-${name}`, name })
  },
}))

let groupCounter = 0
const options = { now: T1, newId: () => `group-${++groupCounter}` }

const FIELDS: PdfField[] = [
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 0,
    choices: [
      { id: 'p', name: 'Podium' },
      { id: 't', name: 'Tower' },
    ],
  },
  { id: 'height', name: 'Height', kind: 'length', order: 1, appliesTo: 'both' },
  { id: 'bars', name: 'Bars', kind: 'number', order: 2 },
  { id: 'fire', name: 'Fire rated', kind: 'boolean', order: 3 },
  {
    id: 'input-levels',
    name: 'Levels',
    kind: 'choice',
    order: 4,
    several: 'copies',
    choices: [
      { id: 'l1', name: 'L1' },
      { id: 'l2', name: 'L2' },
    ],
  },
  {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    order: 5,
    several: 'tags',
    appliesTo: 'edges',
    choices: [{ id: 'g', name: 'Glazing' }],
  },
  { id: 'width', name: 'Width', kind: 'length', order: 6, drawingReads: true },
  { id: 'office-only', name: 'Office only', kind: 'number', order: 7 },
]

const square = (x: number, y: number, w: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]

type Count = PdfMeasurementMarkup & { geometry: PdfMeasureCountGeometry }

/** A slab, a Linear, a count of four and a zone, with the fields above. */
function job(): PdfHistory {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = structuredClone(FIELDS)
  const add = (kind: string, geometry: unknown, id: string) =>
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind,
          pageId: 'page-1',
          typeId: defaultMeasurementTypeId(kind as never),
          geometry,
          author: 'Ann',
          at: T0,
        } as never,
        () => id,
      ) as PdfMarkup,
    )
  add('measure-area', { loops: [square(0, 0, 100)] }, 'slab')
  add(
    'measure-polylength',
    {
      points: [
        { x: 0, y: 200 },
        { x: 100, y: 200 },
        { x: 100, y: 250 },
      ],
    },
    'linear',
  )
  add(
    'measure-count',
    { points: Array.from({ length: 4 }, (_, i) => ({ x: 10 + i * 10, y: 10 })) },
    'count',
  )
  document.records.markups.push(
    testZone({ id: 'zone', setId: 'phase', name: 'Podium', outline: square(0, 0, 50) }),
  )
  return new PdfHistory(document)
}

/** `job()` with markup `id` locked. */
function lockedJob(id: string): PdfHistory {
  const document = structuredClone(job().document)
  document.records.markups.find((markup) => markup.id === id)!.locked = true
  return new PdfHistory(document)
}

const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
  pdfCommandRefusal(runPdfCommand(history, mutation))
const markupOf = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfMeasurementMarkup
const countOf = (history: PdfHistory) => markupOf(history, 'count') as Count
const loopOf = (history: PdfHistory) =>
  (markupOf(history, 'slab') as unknown as { geometry: { loops: PdfMeasureVertex[][] } }).geometry
    .loops[0]
const objects = (...ids: string[]) => ({ kind: 'markups' as const, ids })

describe('setFieldValueMutation on objects (F5 level 2)', () => {
  it('sets a value by hand in one undo step, and Reset removes it', () => {
    const history = job()
    expect(
      run(history, setFieldValueMutation(objects('slab', 'linear'), 'phase', 'tower', options)),
    ).toBeNull()
    // Spelled as the field spells the choice.
    expect(markupOf(history, 'slab').fields).toEqual({ phase: 'Tower' })
    expect(markupOf(history, 'linear').fields).toEqual({ phase: 'Tower' })
    expect(markupOf(history, 'slab').modifiedAt).toBe(T1)
    history.undo()
    expect(markupOf(history, 'slab').fields).toBeUndefined()
    history.redo()
    expect(run(history, setFieldValueMutation(objects('slab'), 'phase', null))).toBeNull()
    expect(markupOf(history, 'slab').fields).toBeUndefined()
    expect(markupOf(history, 'linear').fields).toEqual({ phase: 'Tower' })
  })

  it('writes several fields at once as one undo step', () => {
    const history = job()
    expect(
      run(
        history,
        setFieldValuesMutation(objects('slab'), { height: 3000, bars: 4, fire: true }, options),
      ),
    ).toBeNull()
    expect(markupOf(history, 'slab').fields).toEqual({ height: 3000, bars: 4, fire: true })
    history.undo()
    expect(markupOf(history, 'slab').fields).toBeUndefined()
  })

  it('holds a copies field as a list, one name too, an empty list being Reset', () => {
    const history = job()
    run(history, setFieldValueMutation(objects('slab'), 'input-levels', ['L2', 'l1', 'L2']))
    expect(markupOf(history, 'slab').fields).toEqual({ 'input-levels': ['L2', 'L1'] })
    run(history, setFieldValueMutation(objects('slab'), 'input-levels', 'L1'))
    expect(markupOf(history, 'slab').fields).toEqual({ 'input-levels': ['L1'] })
    run(history, setFieldValueMutation(objects('slab'), 'input-levels', []))
    expect(markupOf(history, 'slab').fields).toBeUndefined()
  })

  it('adds a new choice name to the field in the same step (F16)', () => {
    const history = job()
    expect(run(history, setFieldValueMutation(objects('slab'), 'phase', ' Annex '))).toBeNull()
    expect(markupOf(history, 'slab').fields).toEqual({ phase: 'Annex' })
    const phase = history.document.records.fields!.find((field) => field.id === 'phase')!
    expect(phase.choices!.map((choice) => choice.name)).toEqual(['Podium', 'Tower', 'Annex'])
    history.undo()
    expect(history.document.records.fields![0].choices).toHaveLength(2)
  })

  it('changes nothing when the value is already held', () => {
    const history = job()
    run(history, setFieldValueMutation(objects('slab'), 'bars', 4, { now: T1 }))
    run(history, setFieldValueMutation(objects('slab'), 'bars', 4, { now: '2027-01-01T00:00:00Z' }))
    expect(markupOf(history, 'slab').modifiedAt).toBe(T1)
  })

  it('refuses what objects cannot hold', () => {
    const history = job()
    const refusal = (fieldId: string, value: unknown, ids = ['slab']) =>
      run(history, setFieldValueMutation(objects(...ids), fieldId, value as never))
    expect(refusal(MEASURE_FIELD_IDS.area, 5)).toBe(fieldMeasureMessage('Area'))
    expect(refusal(MEASURE_FIELD_IDS.area, null)).toBe(fieldMeasureMessage('Area'))
    expect(refusal('gone', 5)).toBe(FIELD_GONE_MESSAGE)
    expect(refusal('edge', ['Glazing'])).toBe(fieldNotObjectsMessage('Edge type'))
    expect(refusal('office-only', 5)).toBe(fieldNotUsedMessage('Office only'))
    expect(refusal('width', 300, ['linear'])).toBe(fieldNotThisKindMessage('Width'))
    expect(refusal('bars', '4')).toBe(fieldValueKindMessage(FIELDS[2]))
    expect(refusal('height', 0)).toBe(fieldValueKindMessage(FIELDS[1]))
    expect(refusal('fire', 1)).toBe(fieldValueKindMessage(FIELDS[3]))
    expect(refusal('phase', ['Podium', 'Tower'])).toBe(fieldOneValueMessage('Phase'))
    expect(refusal('phase', ' ')).toBe(fieldValueKindMessage(FIELDS[0]))
    expect(refusal(REPEAT_FIELD_ID, 1.5)).toBe(REPEAT_VALUE_MESSAGE)
    expect(refusal('bars', 4, ['zone'])).toBe(FIELD_ZONE_MESSAGE)
    expect(run(history, setFieldValuesMutation(objects('slab'), {}))).toBe(FIELD_NO_VALUES_MESSAGE)
    // A value that no longer counts can still be cleared.
    expect(refusal('office-only', null)).toBeNull()
    expect(markupOf(history, 'slab').fields).toBeUndefined()
  })

  it('sets Repeat by hand (F18)', () => {
    const history = job()
    expect(run(history, setFieldValueMutation(objects('slab'), REPEAT_FIELD_ID, 9))).toBeNull()
    expect(markupOf(history, 'slab').fields).toEqual({ [REPEAT_FIELD_ID]: 9 })
  })

  it('refuses a locked object', () => {
    const history = lockedJob('slab')
    expect(run(history, setFieldValueMutation(objects('slab'), 'bars', 4))).toBe(
      LOCKED_MARKUP_MESSAGE,
    )
  })
})

describe('setFieldValueMutation on count items (F17, scenario 4)', () => {
  const items = (...pointIndexes: number[]) => ({
    kind: 'items' as const,
    markupId: 'count',
    pointIndexes,
  })

  it('gives some items their own value through an item group, the rest keeping the count’s', () => {
    const history = job()
    run(history, setFieldValueMutation(objects('count'), 'height', 3000))
    expect(run(history, setFieldValueMutation(items(1, 2), 'height', 6000, options))).toBeNull()
    const { geometry } = countOf(history)
    const id = geometry.itemGroupIds![1]
    expect(geometry.itemGroupIds).toEqual(['', id, id, ''])
    expect(geometry.itemGroups).toEqual([{ id, fields: { height: 6000 } }])
    expect(countOf(history).fields).toEqual({ height: 3000 })
    // Reset steps the items back to the count's value; the group goes.
    expect(run(history, setFieldValueMutation(items(1, 2), 'height', null))).toBeNull()
    expect(countOf(history).geometry.itemGroups).toBeUndefined()
  })

  it('keeps an item off a value equal to the count’s own', () => {
    const history = job()
    run(history, setFieldValueMutation(objects('count'), 'phase', 'Podium'))
    run(history, setFieldValueMutation(items(0), 'phase', 'podium'))
    expect(countOf(history).geometry.itemGroups).toBeUndefined()
  })

  it('shares one group for items of equal values', () => {
    const history = job()
    run(history, setFieldValueMutation(items(0), 'input-levels', ['L1', 'L2'], options))
    run(history, setFieldValueMutation(items(3), 'input-levels', ['l2', 'L1'], options))
    const { geometry } = countOf(history)
    expect(geometry.itemGroups).toHaveLength(1)
    expect(geometry.itemGroupIds![0]).toBe(geometry.itemGroupIds![3])
  })

  it('refuses a field the drawing reads, another kind and a locked count', () => {
    const history = job()
    expect(run(history, setFieldValueMutation(items(0), 'width', 300))).toBe(
      fieldDrawingReadsMessage('Width'),
    )
    expect(
      run(
        history,
        setFieldValueMutation({ kind: 'items', markupId: 'slab', pointIndexes: [0] }, 'bars', 1),
      ),
    ).not.toBeNull()
    expect(run(lockedJob('count'), setFieldValueMutation(items(0), 'bars', 1))).toBe(
      LOCKED_MARKUP_MESSAGE,
    )
  })
})

describe('setFieldValueMutation on edges (F10)', () => {
  const edges = (markupId: string, ...refs: [number, number][]) => ({
    kind: 'edges' as const,
    markupId,
    edges: refs.map(([loop, index]) => ({ loop, index })),
  })

  it('writes a tags field as a list replacing the edge’s, and a number, on the edge’s vertex', () => {
    const history = job()
    expect(
      run(
        history,
        setFieldValuesMutation(
          edges('slab', [0, 0], [0, 2]),
          { edge: ['glazing', 'Spandrel'], height: 1200 },
          options,
        ),
      ),
    ).toBeNull()
    const loop = loopOf(history)
    expect(loop[0].fields).toEqual({ edge: ['Glazing', 'Spandrel'], height: 1200 })
    expect(loop[2].fields).toEqual(loop[0].fields)
    expect(loop[1].fields).toBeUndefined()
    run(history, setFieldValueMutation(edges('slab', [0, 0]), 'edge', ['Spandrel']))
    expect(loopOf(history)[0].fields).toEqual({ edge: ['Spandrel'], height: 1200 })
    run(history, setFieldValuesMutation(edges('slab', [0, 0]), { edge: null, height: null }))
    expect(loopOf(history)[0].fields).toBeUndefined()
    history.undo()
    expect(loopOf(history)[0].fields).toEqual({ edge: ['Spandrel'], height: 1200 })
  })

  it('refuses an object field, an edge the markup lacks and a Linear’s last point', () => {
    const history = job()
    expect(run(history, setFieldValueMutation(edges('slab', [0, 0]), 'bars', 3))).toBe(
      fieldNotEdgesMessage('Bars'),
    )
    expect(run(history, setFieldValueMutation(edges('slab', [1, 0]), 'height', 3))).toBe(
      FIELD_EDGE_GONE_MESSAGE,
    )
    expect(run(history, setFieldValueMutation(edges('linear', [0, 2]), 'height', 3))).toBe(
      FIELD_EDGE_GONE_MESSAGE,
    )
    expect(run(history, setFieldValueMutation(edges('linear', [0, 1]), 'height', 3))).toBeNull()
  })
})
