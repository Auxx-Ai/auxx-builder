/**
 * Values on a Linear's picked segments (package 2): the `segments` target of
 * `setFieldValueMutation` with decision 8's ids and the fold, what goes to the edge and what to the
 * segment, the refusals, and every write of a Linear's own values normalizing it. On the real field
 * list (`fields.test.ts` stands it in).
 */
import { describe, expect, it } from 'vitest'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { pdfCommandRefusal } from '../inspector/run-command'
import { fieldRowsOf } from '../inspector/field-rows'
import { createMeasurementMarkup } from '../model/factory'
import { MEASURE_FIELD_IDS, REPEAT_FIELD_ID, type PdfField } from '../model/field'
import { SEGMENT_WASTE_MESSAGE } from '../model/linear-segments'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { matchPropertiesMutation, matchSampleOfMarkup } from '../selection-bar/match-properties'
import {
  FIELD_NO_SEGMENTS_MESSAGE,
  FIELD_NOT_LINEAR_MESSAGE,
  FIELD_SEGMENT_GONE_MESSAGE,
  fieldMeasureMessage,
  fieldNotEdgesMessage,
  setFieldValueMutation,
  setFieldValuesMutation,
} from './fields'
import { PdfHistory, runPdfCommand } from './history'
import { setMarkupInputsMutation } from './inputs'
import { DEFAULT_PDF_MATCH_OPTIONS } from './match-properties'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { setMeasurementOverridesMutation } from './measurement-types'
import { markupHistory, T0, T1 } from './test-fixtures'

const HEIGHT = FIXED_INPUT_IDS.heightMm
const WASTE = FIXED_INPUT_IDS.wastePercent

const FIELDS: PdfField[] = [
  { id: HEIGHT, name: 'Height', kind: 'length', order: 0 },
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 1,
    choices: [
      { id: 'p', name: 'Podium' },
      { id: 't', name: 'Tower' },
    ],
  },
  { id: 'finish', name: 'Finish', kind: 'number', order: 2, appliesTo: 'both' },
  { id: 'lap', name: 'Lap', kind: 'number', order: 3, appliesTo: 'edges' },
  {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    order: 4,
    several: 'tags',
    appliesTo: 'edges',
    choices: [{ id: 'g', name: 'Glazing' }],
  },
  {
    id: 'both-tags',
    name: 'Both tags',
    kind: 'choice',
    order: 5,
    several: 'tags',
    appliesTo: 'both',
    choices: [{ id: 'b', name: 'Bent' }],
  },
  {
    id: 'object-tags',
    name: 'Object tags',
    kind: 'choice',
    order: 6,
    several: 'tags',
    choices: [{ id: 'o', name: 'Open' }],
  },
  { id: 'band', name: 'Thickness', kind: 'length', order: 7, drawingReads: true },
  { id: WASTE, name: 'Waste', kind: 'number', order: 8 },
  {
    id: 'book-waste',
    name: 'Book waste',
    kind: 'number',
    order: 9,
    templateLink: { bookId: 'book', templateId: WASTE },
  },
  { id: 'read', name: 'Read', kind: 'number', order: 10, readOnly: true },
]

/** A Linear of `segments` segments, with what `vertices` gives each start, and a slab. */
function job(
  vertices: Partial<PdfMeasureVertex>[] = [],
  own?: Record<string, number | string>,
  segments = 4,
): PdfHistory {
  const document = structuredClone(markupHistory().document)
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
  const points = Array.from({ length: segments + 1 }, (_, index) => ({
    x: index * 100,
    y: 0,
    ...vertices[index],
  }))
  add('measure-polylength', { points }, 'linear')
  add(
    'measure-area',
    {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
    },
    'slab',
  )
  const linear = document.records.markups.find((markup) => markup.id === 'linear') as {
    fields?: unknown
  }
  if (own) linear.fields = own
  return new PdfHistory(document)
}

type Linear = Extract<PdfMarkup, { kind: 'measure-polylength' }>
const linearOf = (history: PdfHistory) =>
  history.document.records.markups.find((markup) => markup.id === 'linear') as Linear
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
  pdfCommandRefusal(runPdfCommand(history, mutation))
let ids = 0
const options = { now: T1, newId: () => `new-${++ids}` }
const on = (...segmentIndexes: number[]) => ({
  kind: 'segments' as const,
  markupId: 'linear',
  segmentIndexes,
})
const partIds = (history: PdfHistory) =>
  linearOf(history)
    .geometry.points.slice(0, -1)
    .map((vertex) => vertex.segment?.id ?? null)
const part = (id: string, height: number): Partial<PdfMeasureVertex> => ({
  segment: { id, fields: { [HEIGHT]: height } },
})

describe('setFieldValueMutation on segments: ids (decision 8)', () => {
  it('gives a pick on the Linear’s own values a new id, in one undo step', () => {
    ids = 0
    const history = job()
    expect(run(history, setFieldValueMutation(on(1, 2), HEIGHT, 900, options))).toBeNull()
    expect(partIds(history)).toEqual([null, 'new-1', 'new-1', null])
    expect(linearOf(history).geometry.points[1].segment?.fields).toEqual({ [HEIGHT]: 900 })
    expect(linearOf(history).modifiedAt).toBe(T1)
    expect(linearOf(history).fields).toBeUndefined()
    history.undo()
    expect(partIds(history)).toEqual([null, null, null, null])
  })

  it('keeps the id of a part edited whole', () => {
    const history = job([part('a', 700), {}, part('a', 700)])
    run(history, setFieldValueMutation(on(0, 2), HEIGHT, 900, options))
    expect(partIds(history)).toEqual(['a', null, 'a', null])
    expect(linearOf(history).geometry.points[2].segment?.fields).toEqual({ [HEIGHT]: 900 })
  })

  it('gives part of a part a new id, or joins a part with those values', () => {
    ids = 0
    const history = job([part('a', 700), part('a', 700), part('b', 800)])
    run(history, setFieldValueMutation(on(1), HEIGHT, 900, options))
    expect(partIds(history)).toEqual(['a', 'new-1', 'b', null])
    run(history, setFieldValueMutation(on(0), HEIGHT, 800, options))
    expect(partIds(history)).toEqual(['b', 'new-1', 'b', null])
    run(history, setFieldValueMutation(on(3), HEIGHT, 900, options))
    expect(partIds(history)).toEqual(['b', 'new-1', 'b', 'new-1'])
  })

  it('adds a field to what a part holds, the other values kept', () => {
    const history = job([part('a', 700), {}])
    run(history, setFieldValueMutation(on(0), 'phase', 'tower', options))
    expect(linearOf(history).geometry.points[0].segment).toEqual({
      id: 'a',
      fields: { [HEIGHT]: 700, phase: 'Tower' },
    })
  })

  it('drops a value equal to the Linear’s own', () => {
    const history = job([part('a', 700), {}], { [HEIGHT]: 900 })
    run(history, setFieldValueMutation(on(0), HEIGHT, 900, options))
    expect(partIds(history)).toEqual([null, null, null, null])
    run(history, setFieldValueMutation(on(1), HEIGHT, 900, options))
    expect(partIds(history)).toEqual([null, null, null, null])
    expect(linearOf(history).fields).toEqual({ [HEIGHT]: 900 })
  })

  it('folds when every segment ends on one set, Undo bringing the parts back', () => {
    const history = job([part('a', 700), part('a', 700), part('b', 800), part('b', 800)], {
      phase: 'Tower',
    })
    run(history, setFieldValueMutation(on(2, 3), HEIGHT, 700, options))
    expect(partIds(history)).toEqual([null, null, null, null])
    expect(linearOf(history).fields).toEqual({ phase: 'Tower', [HEIGHT]: 700 })
    history.undo()
    expect(partIds(history)).toEqual(['a', 'a', 'b', 'b'])
    expect(linearOf(history).fields).toEqual({ phase: 'Tower' })
  })

  it('folds a Linear of one segment at once', () => {
    const history = job([], undefined, 1)
    run(history, setFieldValueMutation(on(0), HEIGHT, 700, options))
    expect(partIds(history)).toEqual([null])
    expect(linearOf(history).fields).toEqual({ [HEIGHT]: 700 })
  })

  it('Reset removes the value; a part left with nothing goes', () => {
    const history = job([
      { segment: { id: 'a', fields: { [HEIGHT]: 700, phase: 'Tower' } } },
      part('b', 800),
    ])
    run(history, setFieldValueMutation(on(0), HEIGHT, null, options))
    expect(linearOf(history).geometry.points[0].segment?.fields).toEqual({ phase: 'Tower' })
    run(history, setFieldValueMutation(on(1), HEIGHT, null, options))
    expect(partIds(history)).toEqual(['a', null, null, null])
  })

  it('changes nothing when the value is already held', () => {
    const history = job([part('a', 700)])
    const before = linearOf(history)
    run(history, setFieldValueMutation(on(0), HEIGHT, 700, options))
    expect(linearOf(history)).toEqual(before)
  })

  it('writes several fields in one step', () => {
    const history = job()
    run(history, setFieldValuesMutation(on(0), { [HEIGHT]: 700, lap: 5 }, options))
    expect(linearOf(history).geometry.points[0].segment?.fields).toEqual({ [HEIGHT]: 700 })
    expect(linearOf(history).geometry.points[0].fields).toEqual({ lap: 5 })
    history.undo()
    expect(linearOf(history).geometry.points[0].segment).toBeUndefined()
    expect(linearOf(history).geometry.points[0].fields).toBeUndefined()
  })
})

describe('setFieldValueMutation on segments: where a value goes', () => {
  it('sends tags and edges-only fields to the edge, splitting nothing', () => {
    const history = job()
    run(history, setFieldValueMutation(on(1), 'edge', ['Glazing'], options))
    run(history, setFieldValueMutation(on(1), 'lap', 5, options))
    run(history, setFieldValueMutation(on(1), 'both-tags', ['Bent'], options))
    const vertex = linearOf(history).geometry.points[1]
    expect(vertex.fields).toEqual({ edge: ['Glazing'], lap: 5, 'both-tags': ['Bent'] })
    expect(vertex.segment).toBeUndefined()
    run(history, setFieldValueMutation(on(1), 'edge', null, options))
    expect(linearOf(history).geometry.points[1].fields).toEqual({ lap: 5, 'both-tags': ['Bent'] })
  })

  it('sends object fields to the segment and clears the edge’s `both` copy', () => {
    const history = job([{}, { fields: { finish: 3, lap: 5 } }, { fields: { finish: 3 } }])
    run(history, setFieldValueMutation(on(1), 'finish', 4, options))
    const { points } = linearOf(history).geometry
    expect(points[1].segment?.fields).toEqual({ finish: 4 })
    expect(points[1].fields).toEqual({ lap: 5 })
    // Another segment's copy is not touched.
    expect(points[2].fields).toEqual({ finish: 3 })
  })

  it('Reset of a `both` field clears both, on the picks only', () => {
    const history = job([
      {},
      { fields: { finish: 3 }, segment: { id: 'a', fields: { finish: 4 } } },
      { fields: { finish: 3 }, segment: { id: 'a', fields: { finish: 4 } } },
    ])
    run(history, setFieldValueMutation(on(1), 'finish', null, options))
    const { points } = linearOf(history).geometry
    expect(points[1].fields).toBeUndefined()
    expect(points[1].segment).toBeUndefined()
    expect(points[2].fields).toEqual({ finish: 3 })
    expect(points[2].segment?.fields).toEqual({ finish: 4 })
  })

  it('lets a `both` value on the `edges` target stay an edge value (LS5)', () => {
    const history = job([{ segment: { id: 'a', fields: { finish: 4 } } }])
    const target = { kind: 'edges' as const, markupId: 'linear', edges: [{ loop: 0, index: 0 }] }
    run(history, setFieldValueMutation(target, 'finish', 3, options))
    const [vertex] = linearOf(history).geometry.points
    expect(vertex.fields).toEqual({ finish: 3 })
    expect(vertex.segment?.fields).toEqual({ finish: 4 })
    expect(run(history, setFieldValueMutation(target, HEIGHT, 3, options))).toBe(
      fieldNotEdgesMessage('Height'),
    )
  })

  it('holds Repeat, as a count’s item does', () => {
    const history = job()
    expect(run(history, setFieldValueMutation(on(0), REPEAT_FIELD_ID, 2, options))).toBeNull()
    expect(linearOf(history).geometry.points[0].segment?.fields).toEqual({ [REPEAT_FIELD_ID]: 2 })
  })
})

describe('setFieldValueMutation on segments: refusals', () => {
  const refusal = (
    fieldId: string,
    value: unknown,
    target: Parameters<typeof setFieldValueMutation>[0] = on(0),
  ) => {
    const history = job()
    const before = JSON.stringify(linearOf(history))
    const message = run(history, setFieldValueMutation(target, fieldId, value as never, options))
    expect(JSON.stringify(linearOf(history))).toBe(before)
    return message
  }

  it('refuses Waste, a book’s copy of it, Thickness, read-only fields and measures', () => {
    expect(refusal(WASTE, 5)).toBe(SEGMENT_WASTE_MESSAGE)
    expect(refusal('book-waste', 5)).toBe(SEGMENT_WASTE_MESSAGE)
    expect(refusal('band', 300)).toBe('The drawing reads Thickness, so it is not set per segment.')
    expect(refusal('read', 1)).toContain('Read')
    expect(refusal(MEASURE_FIELD_IDS.length, 1)).toBe(fieldMeasureMessage('Length'))
    expect(refusal(MEASURE_FIELD_IDS.length, null)).toBe(fieldMeasureMessage('Length'))
  })

  it('refuses a tags field kept off edges', () => {
    expect(refusal('object-tags', ['Open'])).toBe(fieldNotEdgesMessage('Object tags'))
  })

  it('refuses another kind, no picks and a segment that does not exist', () => {
    const slab = { kind: 'segments' as const, markupId: 'slab', segmentIndexes: [0] }
    expect(refusal(HEIGHT, 5, slab)).toBe(FIELD_NOT_LINEAR_MESSAGE)
    expect(refusal(HEIGHT, 5, on())).toBe(FIELD_NO_SEGMENTS_MESSAGE)
    expect(refusal(HEIGHT, 5, on(4))).toBe(FIELD_SEGMENT_GONE_MESSAGE)
    expect(refusal(HEIGHT, 5, on(-1))).toBe(FIELD_SEGMENT_GONE_MESSAGE)
    expect(refusal(HEIGHT, 5, on(0.5))).toBe(FIELD_SEGMENT_GONE_MESSAGE)
  })

  it('refuses a locked Linear, and writes nothing when one field of several is refused', () => {
    const document = structuredClone(job().document)
    document.records.markups.find((markup) => markup.id === 'linear')!.locked = true
    const locked = new PdfHistory(document)
    expect(run(locked, setFieldValueMutation(on(0), HEIGHT, 5, options))).toBe(
      LOCKED_MARKUP_MESSAGE,
    )
    const history = job()
    expect(run(history, setFieldValuesMutation(on(0), { [HEIGHT]: 5, [WASTE]: 5 }, options))).toBe(
      SEGMENT_WASTE_MESSAGE,
    )
    expect(partIds(history)).toEqual([null, null, null, null])
  })
})

describe('writes of a Linear’s own values normalize it', () => {
  const twoSets = () =>
    job([
      part('a', 700),
      part('a', 700),
      { segment: { id: 'b', fields: { [HEIGHT]: 700, phase: 'Tower' } } },
      { segment: { id: 'b', fields: { [HEIGHT]: 700, phase: 'Tower' } } },
    ])
  const objects = { kind: 'markups' as const, ids: ['linear'] }

  it('setFieldValuesMutation drops a segment value now equal, keeping the rest', () => {
    const history = job([part('a', 700), part('b', 800)])
    run(history, setFieldValueMutation(objects, HEIGHT, 700, options))
    expect(partIds(history)).toEqual([null, 'b', null, null])
    expect(linearOf(history).fields).toEqual({ [HEIGHT]: 700 })
    expect(linearOf(history).modifiedAt).toBe(T1)
    history.undo()
    expect(partIds(history)).toEqual(['a', 'b', null, null])
    expect(linearOf(history).fields).toBeUndefined()
  })

  it('setFieldValuesMutation folds when the segments become one set', () => {
    const history = twoSets()
    run(history, setFieldValueMutation(objects, 'phase', 'Tower', options))
    expect(partIds(history)).toEqual([null, null, null, null])
    expect(linearOf(history).fields).toEqual({ phase: 'Tower', [HEIGHT]: 700 })
  })

  it('setMarkupInputsMutation folds as well', () => {
    const history = twoSets()
    run(history, setMarkupInputsMutation(['linear'], { phase: 'Tower' }, options))
    expect(partIds(history)).toEqual([null, null, null, null])
    expect(linearOf(history).fields).toEqual({ phase: 'Tower', [HEIGHT]: 700 })
  })

  it('setMeasurementOverridesMutation, an own size being a value of the field', () => {
    const history = job([part('a', 700), part('b', 800)])
    run(
      history,
      setMeasurementOverridesMutation(['linear'], { quantities: { heightMm: 700 } }, options),
    )
    expect(partIds(history)).toEqual([null, 'b', null, null])
    expect(linearOf(history).fields).toEqual({ [HEIGHT]: 700 })
  })

  it('Match properties reaches the Linear’s own size the same way', () => {
    const history = job([part('a', 700), part('b', 800)])
    const source = structuredClone(linearOf(history))
    source.id = 'source'
    source.geometry.points.forEach((vertex) => delete vertex.segment)
    source.overrides = { quantities: { heightMm: 700 } }
    const sample = matchSampleOfMarkup(history.document, source)
    const groups = { ...DEFAULT_PDF_MATCH_OPTIONS.groups, measurement: true }
    const match = { ...DEFAULT_PDF_MATCH_OPTIONS, groups }
    run(history, matchPropertiesMutation(['linear'], sample, match))
    expect(linearOf(history).fields?.[HEIGHT]).toBe(700)
    expect(partIds(history)).toEqual([null, 'b', null, null])
  })

  it('leaves another kind as it was', () => {
    const history = job()
    const slab = { kind: 'markups' as const, ids: ['slab'] }
    expect(run(history, setFieldValueMutation(slab, HEIGHT, 700, options))).toBeNull()
    expect(history.document.records.markups.find((markup) => markup.id === 'slab')).toMatchObject({
      fields: { [HEIGHT]: 700 },
    })
  })
})

describe('the Inspector before package 5', () => {
  it('lists no object field on a Linear’s picked edge', () => {
    const history = job()
    const rows = fieldRowsOf(history.document, {
      kind: 'edges',
      markupId: 'linear',
      edges: [{ loop: 0, index: 0 }],
    })
    const listed = rows?.rows.map((row) => row.field.id)
    expect(listed).toEqual(expect.arrayContaining(['finish', 'lap', 'edge']))
    expect(listed).not.toContain(HEIGHT)
    expect(listed).not.toContain(REPEAT_FIELD_ID)
  })
})
