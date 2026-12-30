/**
 * Join, Explode, Convert, Reverse on the selection, and Fillet/Chamfer at a corner.
 */
import { describe, expect, it } from 'vitest'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { markupHistory, T1, testMarkup, testRectangle } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { measureValue } from '../measure/scale'
import { createMeasurementMarkup } from '../model/factory'
import { type PdfField, type PdfFieldValue, REPEAT_FIELD_ID } from '../model/field'
import { type PdfLinearMarkup, SEGMENT_WASTE_MESSAGE } from '../model/linear-segments'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { pdfDocumentErrors } from '../model/validation'
import { filletCorner, PDF_FILLET_TEXTS } from './fillet'
import {
  JOIN_TOLERANCE_MM,
  LINEAR_JOIN_TOLERANCE_MM,
  PDF_LINE_COMMAND_TEXTS,
  pdfLineCommandEdit,
  pdfLineCommandReason,
  type PdfLineCommand,
} from './line-commands'
import { markupLineChains } from './line-kinds'
import { pdfLinePickAt } from './line-pick'
import {
  beginMarkupModify,
  markupModifyFillet,
  markupModifyKey,
  markupModifyPointer,
  markupModifyPrompt,
  markupModifyView,
  type MarkupModifySession,
} from './modify-session'
import { markupModifySnapPlan } from './modify-snap'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const TYPES = markupHistory([]).document

function historyOf(markups: PdfMarkup[]): PdfHistory {
  const document = structuredClone(TYPES)
  document.records.markups = markups
  return new PdfHistory(document)
}
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as PdfMarkup
const line = (id: string, start: { x: number; y: number }, end: { x: number; y: number }) =>
  testMarkup('line', { start, end, lineEnds: ['none', 'open'] }, id)
const arrow = (id: string, start: { x: number; y: number }, end: { x: number; y: number }) =>
  testMarkup('arrow', { start, end, lineEnds: ['none', 'closed'] }, id)
const polyline = (id: string, points: PdfMeasureVertex[]) => testMarkup('polyline', { points }, id)
const polygon = (id: string, points: PdfMeasureVertex[]) => testMarkup('polygon', { points }, id)

/** Runs `command` on `ids`: the refusal (or null) and the ids to select. */
function run(history: PdfHistory, command: PdfLineCommand, ids: string[]) {
  const edit = pdfLineCommandEdit(command, history.document, ids, options)
  if ('error' in edit) return { error: edit.error, selectIds: [] as string[] }
  const refusal = pdfCommandRefusal(runPdfCommand(history, edit.mutation))
  return { error: refusal, selectIds: edit.selectIds }
}

const polylength = (id: string, points: PdfMeasureVertex[], typeId?: string) => {
  const markup = createMeasurementMarkup(
    TYPES,
    { kind: 'measure-polylength', pageId: 'page-1', author: 'Ann', geometry: { points } },
    () => id,
  )
  return typeId ? ({ ...markup, typeId } as PdfMarkup) : markup
}

describe('Join', () => {
  it('joins lines, arrows and polylines that meet into one polyline, keeping the first', () => {
    const b = polyline('b', [
      { x: 20, y: 10 },
      { x: 10, y: 10, bulge: 0.5 },
      // Ends within the tolerance meet.
      { x: 10, y: JOIN_TOLERANCE_MM / 2 },
    ])
    b.comments = [{ id: 'k', author: 'A', text: 'Hi', createdAt: T1 }]
    const history = historyOf([
      line('a', { x: 0, y: 0 }, { x: 10, y: 0 }),
      b,
      arrow('c', { x: 20, y: 10 }, { x: 30, y: 10 }),
    ])
    const result = run(history, 'join', ['a', 'b', 'c'])
    expect(result).toEqual({ error: null, selectIds: ['a'] })
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['a'])
    const joined = byId(history, 'a')
    expect(joined.kind).toBe('polyline')
    expect(joined.subject).toBe('Polyline')
    expect(joined.comments.map((c) => c.id)).toEqual(['k'])
    // `b` reversed onto `a`'s end: its arc now runs the other way, from the vertex before it.
    expect(joined.geometry).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0, bulge: -0.5 },
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 30, y: 10 },
      ],
    })
  })

  it('makes a polygon when the joined lines close', () => {
    const history = historyOf([
      line('a', { x: 0, y: 0 }, { x: 10, y: 0 }),
      line('b', { x: 10, y: 0 }, { x: 10, y: 10 }),
      line('c', { x: 10, y: 10 }, { x: 0, y: 0 }),
    ])
    expect(run(history, 'join', ['b', 'a', 'c']).error).toBeNull()
    expect(byId(history, 'b')).toMatchObject({
      kind: 'polygon',
      subject: 'Polygon',
      // `a` was put before `b`; `c` closes the loop back to `a`'s start.
      geometry: {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      },
    })
  })

  it('refuses lines that do not meet, kinds it does not take and locked markups', () => {
    const apart = historyOf([
      line('a', { x: 0, y: 0 }, { x: 10, y: 0 }),
      line('b', { x: 20, y: 0 }, { x: 30, y: 0 }),
    ])
    expect(run(apart, 'join', ['a', 'b']).error).toBe(PDF_LINE_COMMAND_TEXTS.join.meet)
    expect(apart.document.records.markups).toHaveLength(2)
    const a = line('a', { x: 0, y: 0 }, { x: 10, y: 0 })
    expect(pdfLineCommandReason('join', [a])).toBe(PDF_LINE_COMMAND_TEXTS.join.two)
    expect(pdfLineCommandReason('join', [a, testRectangle('r')])).toBe(
      PDF_LINE_COMMAND_TEXTS.join.kinds,
    )
    expect(
      pdfLineCommandReason('join', [
        a,
        polylength('p', [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ]),
      ]),
    ).toBe(PDF_LINE_COMMAND_TEXTS.join.mixed)
    expect(
      pdfLineCommandReason('join', [
        a,
        { ...line('b', { x: 10, y: 0 }, { x: 9, y: 9 }), locked: true },
      ]),
    ).toBe(LOCKED_MARKUP_MESSAGE)
    expect(
      pdfLineCommandReason('join', [
        a,
        line('b', { x: 10, y: 0 }, { x: 9, y: 9 }),
        { ...line('c', { x: 0, y: 0 }, { x: 9, y: 9 }), pageId: 'page-2' },
      ]),
    ).toBe(PDF_LINE_COMMAND_TEXTS.onePage)
  })

  it('joins polylengths of one type into a polylength whose value follows', () => {
    const history = historyOf([
      polylength('p', [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
      polylength('q', [
        { x: 10, y: 0 },
        { x: 10, y: 20 },
      ]),
    ])
    expect(run(history, 'join', ['p', 'q']).error).toBeNull()
    const joined = byId(history, 'p')
    expect(joined.kind).toBe('measure-polylength')
    expect(joined.geometry).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 20 },
      ],
    })
    expect(measureValue(history.document, joined as never).paper.lengthMm).toBeCloseTo(30)
    const other = polylength(
      'r',
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      'other-type',
    )
    expect(pdfLineCommandReason('join', [byId(history, 'p'), other])).toBe(
      PDF_LINE_COMMAND_TEXTS.join.type,
    )
  })
})

describe('Join of Linears that touch (owner, November 2)', () => {
  const pair = () => [
    polylength('p', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]),
    polylength('q', [
      { x: 10.6, y: 0.3 },
      { x: 10.6, y: 20 },
    ]),
  ]

  it('joins Linears whose ends are within the tolerance, the gap closed at the first', () => {
    const history = historyOf(pair())
    expect(pdfLineCommandReason('join', pair(), history.document)).toBeNull()
    expect(run(history, 'join', ['p', 'q']).error).toBeNull()
    expect(byId(history, 'q')).toBeUndefined()
    expect(byId(history, 'p').geometry).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10.6, y: 20 },
      ],
    })
  })

  it('refuses ends farther apart than the tolerance, before the click', () => {
    const [p, q] = pair()
    const far = {
      ...q,
      geometry: {
        points: [
          { x: 10 + LINEAR_JOIN_TOLERANCE_MM + 0.5, y: 0 },
          { x: 12, y: 20 },
        ],
      },
    } as PdfMarkup
    const history = historyOf([p, far])
    expect(pdfLineCommandReason('join', [p, far], history.document)).toBe(
      PDF_LINE_COMMAND_TEXTS.join.meet,
    )
  })

  it('keeps plain lines on the point grid', () => {
    const a = line('a', { x: 0, y: 0 }, { x: 10, y: 0 })
    const b = line('b', { x: 10.5, y: 0 }, { x: 20, y: 0 })
    const history = historyOf([a, b])
    expect(run(history, 'join', ['a', 'b']).error).toBe(PDF_LINE_COMMAND_TEXTS.join.meet)
  })
})

describe('Join of Linears whose values differ (LS11)', () => {
  const HEIGHT = FIXED_INPUT_IDS.heightMm
  const WASTE = FIXED_INPUT_IDS.wastePercent
  const FIELDS: PdfField[] = [
    { id: HEIGHT, name: 'Height', kind: 'length', order: 90 },
    { id: 'bars', name: 'Bars', kind: 'number', order: 91 },
    { id: WASTE, name: 'Waste', kind: 'number', order: 92 },
    {
      id: 'book-waste',
      name: 'Wastage',
      kind: 'number',
      order: 93,
      templateLink: { bookId: 'book', templateId: WASTE },
    } as PdfField,
    { id: 'thick', name: 'Band thickness', kind: 'length', order: 94, drawingReads: true },
    { id: 'locked', name: 'Fixed', kind: 'number', order: 95, readOnly: true },
    {
      id: 'tag',
      name: 'Tag',
      kind: 'choice',
      order: 96,
      several: 'tags',
      appliesTo: 'both',
      choices: [{ id: 'c', name: 'Curb' }],
    },
  ]
  type Values = Record<string, PdfFieldValue>
  type Vertex = PdfMeasureVertex
  const A: Vertex[] = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
  ]
  const B: Vertex[] = [
    { x: 20, y: 0 },
    { x: 20, y: 10 },
    { x: 20, y: 20 },
  ]
  const C: Vertex[] = [
    { x: 20, y: 20 },
    { x: 30, y: 20 },
  ]
  const linear = (id: string, points: Vertex[], fields?: Values, more?: object) =>
    ({ ...polylength(id, points), ...(fields ? { fields } : {}), ...more }) as PdfMarkup
  const listedDocument = (markups: PdfMarkup[]) => {
    const document = structuredClone(TYPES)
    document.records.markups = markups
    const held = document.records.fields ?? []
    document.records.fields = [
      ...held,
      ...FIELDS.filter((field) => !held.some((other) => other.id === field.id)),
    ]
    return document
  }
  const listed = (markups: PdfMarkup[]) => new PdfHistory(listedDocument(markups))
  const joined = (history: PdfHistory, ids: string[]) => {
    expect(run(history, 'join', ids)).toEqual({ error: null, selectIds: [ids[0]] })
    expect(pdfDocumentErrors(history.document)).toEqual([])
    expect(ids.slice(1).map((id) => byId(history, id))).toEqual(ids.slice(1).map(() => undefined))
    return byId(history, ids[0]) as PdfLinearMarkup
  }
  const segments = (markup: PdfLinearMarkup) =>
    markup.geometry.points.slice(0, -1).map((point) => point.segment?.fields ?? null)

  it('keeps values equal across the Linears on the joined Linear', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900, bars: 4 }),
      linear('b', B, { bars: 4, [HEIGHT]: 900 }),
    ])
    const result = joined(history, ['a', 'b'])
    expect(result.fields).toEqual({ [HEIGHT]: 900, bars: 4 })
    expect(segments(result)).toEqual([null, null, null, null])
  })

  it('gives a differing value to the segments of the Linear that differs', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900 }),
      linear('b', B, { [HEIGHT]: 1200 }),
      linear('c', C, { [HEIGHT]: 900 }),
    ])
    const result = joined(history, ['a', 'b', 'c'])
    expect(result.fields).toEqual({ [HEIGHT]: 900 })
    expect(segments(result)).toEqual([null, null, { [HEIGHT]: 1200 }, { [HEIGHT]: 1200 }, null])
    expect(result.geometry.points.at(-1)?.segment).toBeUndefined()
  })

  it('moves the first’s value down when another holds none, which keeps following its zone', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900, bars: 4 }),
      linear('b', B, { bars: 4 }),
    ])
    const result = joined(history, ['a', 'b'])
    expect(result.fields).toEqual({ bars: 4 })
    expect(segments(result)).toEqual([{ [HEIGHT]: 900 }, { [HEIGHT]: 900 }, null, null])
  })

  it('moves every value down when any Linear holds none, each to its own segments', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900 }),
      linear('b', B),
      linear('c', C, { [HEIGHT]: 1200 }),
    ])
    const result = joined(history, ['a', 'b', 'c'])
    expect(result.fields).toBeUndefined()
    expect(segments(result)).toEqual([
      { [HEIGHT]: 900 },
      { [HEIGHT]: 900 },
      null,
      null,
      { [HEIGHT]: 1200 },
    ])
  })

  it('gives the other Linear’s value to its segments when the first holds none', () => {
    const history = listed([linear('a', A), linear('b', B, { [REPEAT_FIELD_ID]: 3 })])
    const result = joined(history, ['a', 'b'])
    expect(result.fields).toBeUndefined()
    expect(segments(result)).toEqual([
      null,
      null,
      { [REPEAT_FIELD_ID]: 3 },
      { [REPEAT_FIELD_ID]: 3 },
    ])
  })

  it('keeps segment values the Linears hold, over what comes down', () => {
    const history = listed([
      linear(
        'a',
        [{ x: 0, y: 0, segment: { id: 's', fields: { [HEIGHT]: 500 } } }, ...A.slice(1)],
        {
          [HEIGHT]: 900,
        },
      ),
      linear(
        'b',
        [{ ...B[0], segment: { id: 't', fields: { [HEIGHT]: 700, bars: 2 } } }, ...B.slice(1)],
        { [HEIGHT]: 1200 },
      ),
    ])
    const result = joined(history, ['a', 'b'])
    expect(result.fields).toEqual({ [HEIGHT]: 900 })
    expect(segments(result)).toEqual([
      { [HEIGHT]: 500 },
      null,
      { [HEIGHT]: 700, bars: 2 },
      { [HEIGHT]: 1200 },
    ])
    expect(result.geometry.points.map((point) => point.segment?.id)[0]).toBe('s')
    expect(result.geometry.points[2].segment?.id).toBe('t')
  })

  it('remaps one id on two value sets; equal sets share one id', () => {
    const on = (points: Vertex[], id: string, bars: number) => [
      { ...points[0], segment: { id, fields: { bars } } },
      ...points.slice(1),
    ]
    const history = listed([
      linear('a', on(A, 's', 1)),
      linear('b', on(B, 's', 2)),
      linear('c', on(C, 'u', 1)),
    ])
    const result = joined(history, ['a', 'b', 'c'])
    const parts = result.geometry.points.map((point) => point.segment)
    expect(parts[0]).toEqual({ id: 's', fields: { bars: 1 } })
    expect(parts[2]).toEqual({ id: 's-2', fields: { bars: 2 } })
    expect(parts[4]).toEqual({ id: 's', fields: { bars: 1 } })
  })

  it('gives the moved values of two Linears one id when equal', () => {
    const history = listed([
      linear('a', A, { bars: 4 }),
      linear('b', B),
      linear('c', C, { bars: 4 }),
    ])
    const result = joined(history, ['a', 'b', 'c'])
    const parts = result.geometry.points.map((point) => point.segment)
    expect(parts[0]?.id).toBeTruthy()
    expect(parts[1]?.id).toBe(parts[0]?.id)
    expect(parts[4]?.id).toBe(parts[0]?.id)
    expect(parts[2]).toBeUndefined()
  })

  it('folds when every segment ends up with the same values', () => {
    const on = (points: Vertex[], fields: Values) =>
      points.map((point, index) =>
        index < points.length - 1 ? { ...point, segment: { id: 's', fields } } : point,
      )
    const history = listed([
      linear('a', A, { [HEIGHT]: 900 }),
      linear('b', on(B, { [HEIGHT]: 900 })),
    ])
    const result = joined(history, ['a', 'b'])
    expect(result.fields).toEqual({ [HEIGHT]: 900 })
    expect(segments(result)).toEqual([null, null, null, null])
    expect(result.geometry.points.some((point) => point.segment)).toBe(false)
  })

  it('refuses differing Waste, a linked copy of it, and a hand Waste on only one', () => {
    const refusal = (a: Values, b?: Values) => {
      const markups = [linear('a', A, a), linear('b', B, b)]
      return pdfLineCommandReason('join', markups, listedDocument(markups))
    }
    expect(refusal({ [WASTE]: 5 }, { [WASTE]: 10 })).toBe(PDF_LINE_COMMAND_TEXTS.join.waste)
    expect(refusal({ [WASTE]: 5 })).toBe(PDF_LINE_COMMAND_TEXTS.join.waste)
    expect(refusal({ 'book-waste': 5 }, { 'book-waste': 10 })).toBe(
      PDF_LINE_COMMAND_TEXTS.join.field('Wastage', SEGMENT_WASTE_MESSAGE),
    )
    expect(refusal({ [WASTE]: 5 }, { [WASTE]: 5 })).toBeNull()
  })

  it('refuses differing Slope, and says why', () => {
    const steep = linear('b', B, undefined, { overrides: { quantities: { slopeRad: 0.2 } } })
    const markups = [linear('a', A), steep]
    const history = listed(markups)
    const reason = pdfLineCommandReason('join', markups, history.document)
    expect(reason).toBe(PDF_LINE_COMMAND_TEXTS.join.slope)
    expect(reason).toContain('Slope stays on the whole Linear')
    expect(run(history, 'join', ['a', 'b']).error).toBe(reason)
    expect(byId(history, 'b')).toBeDefined()
    const same = [
      linear('a', A, undefined, { overrides: { quantities: { slopeRad: 0.2 } } }),
      steep,
    ]
    expect(pdfLineCommandReason('join', same, listedDocument(same))).toBeNull()
  })

  it('refuses a field a segment cannot hold, even held by the first alone', () => {
    const refusal = (a: Values, b?: Values) => {
      const markups = [linear('a', A, a), linear('b', B, b)]
      return pdfLineCommandReason('join', markups, listedDocument(markups))
    }
    expect(refusal({ thick: 300 }, { thick: 400 })).toBe(
      'These Linears differ in Band thickness. The drawing reads Band thickness, so it is not set per segment.',
    )
    expect(refusal({ thick: 300 })).toContain('The drawing reads Band thickness')
    expect(refusal({ thick: 300 }, { thick: 300 })).toBeNull()
    expect(refusal({ locked: 1 }, { locked: 2 })).toContain('Fixed is read-only')
    expect(refusal({ tag: ['Curb'] })).toContain('Tag tags edges')
    expect(refusal({ gone: 1 })).toBe(PDF_LINE_COMMAND_TEXTS.join.values)
  })

  it('refuses an own size saved outside the fields', () => {
    const refusal = (more: object) => {
      const markups = [linear('a', A), linear('b', B, undefined, more)]
      return pdfLineCommandReason('join', markups, listedDocument(markups))
    }
    const { values } = PDF_LINE_COMMAND_TEXTS.join
    expect(refusal({ overrides: { quantities: { heightMm: 900 } } })).toBe(values)
  })

  it('refuses a typed or differing Markups List column, another host and a seam piece', () => {
    const refusal = (more: object) => {
      const markups = [linear('a', A), linear('b', B, undefined, more)]
      return pdfLineCommandReason('join', markups, listedDocument(markups))
    }
    const { columns, host, seam } = PDF_LINE_COMMAND_TEXTS.join
    expect(refusal({ customValues: { qty: 3 } })).toBe(columns)
    expect(refusal({ customValues: { note: 'x' } })).toBe(columns)
    expect(refusal({ hostConditionId: 'other' })).toBe(host)
    expect(refusal({ seamItemId: 'seam' })).toBe(seam)
  })

  it('carries edge values and justification; one undo step; the kept Linear stays selected', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900 }),
      linear('b', [{ ...B[0], fields: { tag: ['Curb'] }, justification: 'left' }, ...B.slice(1)], {
        [HEIGHT]: 1200,
      }),
    ])
    const before = structuredClone(history.document.records.markups)
    const result = joined(history, ['a', 'b'])
    expect(result.geometry.points[2]).toMatchObject({
      fields: { tag: ['Curb'] },
      justification: 'left',
      segment: { fields: { [HEIGHT]: 1200 } },
    })
    history.undo()
    expect(history.document.records.markups).toEqual(before)
  })

  it('reads a Linear reversed onto the first with its segments', () => {
    const history = listed([
      linear('a', A, { [HEIGHT]: 900 }),
      linear('b', [...B].reverse(), { [HEIGHT]: 1200 }),
    ])
    const result = joined(history, ['a', 'b'])
    expect(result.geometry.points.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [10, 0],
      [20, 0],
      [20, 10],
      [20, 20],
    ])
    expect(segments(result)).toEqual([null, null, { [HEIGHT]: 1200 }, { [HEIGHT]: 1200 }])
  })
})

describe('Explode, Convert and Reverse', () => {
  it('explodes a polygon into lines and an arc into a polyline of one arc', () => {
    const g = polygon('g', [
      { x: 0, y: 0 },
      { x: 10, y: 0, bulge: 0.5 },
      { x: 10, y: 10 },
    ])
    g.comments = [{ id: 'k', author: 'A', text: 'Hi', createdAt: T1 }]
    const history = historyOf([g])
    const result = run(history, 'explode', ['g'])
    expect(result.error).toBeNull()
    expect(result.selectIds).toHaveLength(3)
    const [first, second, third] = result.selectIds.map((id) => byId(history, id))
    expect(first).toMatchObject({
      id: 'g',
      kind: 'line',
      subject: 'Line',
      geometry: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, lineEnds: ['none', 'none'] },
    })
    expect(first.comments).toHaveLength(1)
    expect(second).toMatchObject({
      kind: 'polyline',
      geometry: {
        points: [
          { x: 10, y: 0, bulge: 0.5 },
          { x: 10, y: 10 },
        ],
      },
    })
    expect(second.comments).toEqual([])
    expect(third).toMatchObject({
      kind: 'line',
      geometry: { start: { x: 10, y: 10 }, end: { x: 0, y: 0 } },
    })
    expect(pdfLineCommandReason('explode', [testRectangle('r')])).toBe(
      PDF_LINE_COMMAND_TEXTS.explode.kinds,
    )
  })

  it('converts rectangles, clouds and polylines to polygons and back to polylines', () => {
    const rectangle = testRectangle('r')
    const cloudy = {
      ...testRectangle('cr'),
      geometry: { ...testRectangle('x').geometry, cloudy: true },
    }
    const history = historyOf([
      rectangle,
      cloudy as PdfMarkup,
      polyline('pl', [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 0 },
      ]),
    ])
    expect(run(history, 'convert-polygon', ['r', 'cr', 'pl']).error).toBeNull()
    expect(byId(history, 'r').kind).toBe('polygon')
    expect(byId(history, 'r').geometry).toEqual({
      points: markupLineChains(rectangle)[0].vertices.map((v) => ({ x: v.x, y: v.y })),
    })
    expect(byId(history, 'cr').kind).toBe('cloud')
    expect(byId(history, 'pl')).toMatchObject({
      kind: 'polygon',
      geometry: {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      },
    })
    expect(run(history, 'convert-polyline', ['pl']).error).toBeNull()
    expect(byId(history, 'pl')).toMatchObject({
      kind: 'polyline',
      geometry: {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 0 },
        ],
      },
    })
    expect(pdfLineCommandReason('convert-polygon', [byId(history, 'r')])).toBe(
      PDF_LINE_COMMAND_TEXTS['convert-polygon'].kinds,
    )
    const two = historyOf([
      polyline('s', [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
      ]),
    ])
    expect(run(two, 'convert-polygon', ['s']).error).toBe(PDF_LINE_COMMAND_TEXTS.shortPolyline)
  })

  it('reverses lines and arrows: the arrowhead moves to the other end', () => {
    const history = historyOf([arrow('a', { x: 0, y: 0 }, { x: 10, y: 5 })])
    expect(run(history, 'reverse', ['a'])).toEqual({ error: null, selectIds: ['a'] })
    expect(byId(history, 'a').geometry).toEqual({
      start: { x: 10, y: 5 },
      end: { x: 0, y: 0 },
      lineEnds: ['none', 'closed'],
    })
    expect(
      pdfLineCommandReason('reverse', [
        polygon('g', [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ]),
      ]),
    ).toBe(PDF_LINE_COMMAND_TEXTS.reverse.kinds)
    expect(pdfLineCommandReason('reverse', [{ ...byId(history, 'a'), locked: true }])).toBe(
      LOCKED_MARKUP_MESSAGE,
    )
  })

  it('reverses an arrow’s end sizes with its ends (pdf-line-end-size.md)', () => {
    const sized = testMarkup(
      'arrow',
      {
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        lineEnds: ['none', 'closed'],
        endSizesMm: [null, 3],
      },
      'a',
    )
    const history = historyOf([sized])
    expect(run(history, 'reverse', ['a']).error).toBeNull()
    expect(byId(history, 'a').geometry).toEqual({
      start: { x: 10, y: 0 },
      end: { x: 0, y: 0 },
      lineEnds: ['none', 'closed'],
      endSizesMm: [null, 3],
    })
  })

  it('reverses polylines and polylengths: points run back, arcs keep their shape', () => {
    const history = historyOf([
      polyline('p', [
        { x: 0, y: 0, bulge: 0.5 },
        { x: 10, y: 0 },
        { x: 10, y: 10, bulge: -0.2 },
        { x: 20, y: 10 },
      ]),
      polylength('m', [
        { x: 0, y: 30 },
        { x: 10, y: 30, bulge: 0.4 },
        { x: 20, y: 30 },
      ]),
    ])
    const before = measureValue(history.document, byId(history, 'm') as never).paper.lengthMm
    expect(run(history, 'reverse', ['p', 'm'])).toEqual({ error: null, selectIds: ['p', 'm'] })
    expect(byId(history, 'p').geometry).toEqual({
      points: [
        { x: 20, y: 10, bulge: 0.2 },
        { x: 10, y: 10 },
        { x: 10, y: 0, bulge: -0.5 },
        { x: 0, y: 0 },
      ],
    })
    expect(byId(history, 'm').geometry).toEqual({
      points: [
        { x: 20, y: 30, bulge: -0.4 },
        { x: 10, y: 30 },
        { x: 0, y: 30 },
      ],
    })
    expect(measureValue(history.document, byId(history, 'm') as never).paper.lengthMm).toBeCloseTo(
      before ?? Number.NaN,
      9,
    )
  })
})

describe('Fillet and Chamfer', () => {
  const corner: PdfMeasureVertex[] = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 20 },
  ]

  it('rounds a right-angle corner with a tangent arc, and cuts it with a chamfer', () => {
    // Left turn: a counterclockwise quarter arc, bulge tan(90° / 4).
    const near = (actual: PdfMeasureVertex[], expected: PdfMeasureVertex[]) => {
      expect(actual).toHaveLength(expected.length)
      actual.forEach((point, i) => {
        expect(point.x).toBeCloseTo(expected[i].x, 9)
        expect(point.y).toBeCloseTo(expected[i].y, 9)
        expect(point.bulge ?? 0).toBeCloseTo(expected[i].bulge ?? 0, 9)
      })
    }
    near(filletCorner(corner, false, 1, 'fillet', 5), [
      { x: 0, y: 0 },
      { x: 15, y: 0, bulge: Math.tan(Math.PI / 8) },
      { x: 20, y: 5 },
      { x: 20, y: 20 },
    ])
    const right = filletCorner([...corner].reverse(), false, 1, 'fillet', 5)
    expect(right[1].bulge).toBeCloseTo(-Math.tan(Math.PI / 8))
    near(filletCorner(corner, false, 1, 'chamfer', 4), [
      { x: 0, y: 0 },
      { x: 16, y: 0 },
      { x: 20, y: 4 },
      { x: 20, y: 20 },
    ])
    // A polygon's first corner wraps to its last point.
    const loop = filletCorner(corner, true, 0, 'chamfer', 2)
    expect(loop).toHaveLength(4)
    expect(loop[0].x).toBeCloseTo(Math.SQRT2)
  })

  it('refuses ends, arcs, straight corners and sizes that do not fit', () => {
    const refusal = (fn: () => unknown) => {
      try {
        fn()
        return null
      } catch (error) {
        return (error as Error).message
      }
    }
    expect(refusal(() => filletCorner(corner, false, 0, 'fillet', 5))).toBe(PDF_FILLET_TEXTS.end)
    expect(refusal(() => filletCorner(corner, false, 1, 'fillet', 25))).toBe(
      PDF_FILLET_TEXTS.tooLarge,
    )
    expect(refusal(() => filletCorner(corner, false, 1, 'fillet', 0))).toBe(PDF_FILLET_TEXTS.size)
    const arc = [
      { x: 0, y: 0, bulge: 0.3 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
    ]
    expect(refusal(() => filletCorner(arc, false, 1, 'fillet', 5))).toBe(PDF_FILLET_TEXTS.arcs)
    const straight = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ]
    expect(refusal(() => filletCorner(straight, false, 1, 'fillet', 5))).toBe(
      PDF_FILLET_TEXTS.straight,
    )
  })

  it('runs as a pick tool: the corner nearer the pick, one undo step per corner', () => {
    const history = historyOf([
      polygon('g', [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ]),
      line('l', { x: 50, y: 50 }, { x: 60, y: 50 }),
    ])
    const ctx = () => ({ document: history.document, ids: [], commandOptions: options })
    let session: MarkupModifySession = beginMarkupModify('fillet', ctx()).session
    expect(markupModifySnapPlan(session)).toEqual({ kind: 'line' })
    expect(markupModifyPrompt(session)).toMatch(/corner to round/)
    session = markupModifyFillet(session, { sizeMm: 4 })
    const pointer = (phase: 'move' | 'click', x: number, y: number) => {
      const pick = pdfLinePickAt(
        { document: history.document, pageId: 'page-1', point: { x, y }, radiusMm: 2 },
        null,
      )
      return markupModifyPointer(
        session,
        { phase, point: { x, y }, ...(pick ? { pick } : {}) },
        ctx(),
      )
    }
    // Hover draws the segment; a click near (20, 0) on the bottom edge rounds that corner.
    session = pointer('move', 17, 0.5).session
    expect(markupModifyView(session, ctx()).lines).toEqual([
      [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
      ],
    ])
    const step = pointer('click', 17, 0.5)
    expect(step.commit?.selectIds).toEqual(['g'])
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    session = step.session
    const points = (byId(history, 'g').geometry as { points: PdfMeasureVertex[] }).points
    expect(points).toHaveLength(5)
    expect(points[1]).toMatchObject({ x: 16, y: 0 })
    expect(points[1].bulge).toBeCloseTo(Math.tan(Math.PI / 8), 9)
    expect(points[2]).toEqual({ x: 20, y: 4 })
    // A line is refused; Escape ends the tool.
    expect(pointer('click', 55, 50).error).toBe(PDF_FILLET_TEXTS.kinds)
    expect(pointer('click', 100, 100).error).toBe(PDF_FILLET_TEXTS.pick)
    session = markupModifyFillet(session, { mode: 'chamfer' })
    expect(markupModifyPrompt(session)).toMatch(/corner to cut/)
    expect(markupModifyKey(session, 'escape', ctx())?.done).toBe(true)
    // Trim/Extend still refuses the new arc.
    expect(markupLineChains(byId(history, 'g'))[0].vertices[1].curve?.kind).toBe('arc')
  })
  it('rounds corners of chain measurements; their values follow', () => {
    const area = createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          loops: [
            [
              { x: 0, y: 0 },
              { x: 40, y: 0 },
              { x: 40, y: 40 },
              { x: 0, y: 40 },
            ],
            [
              { x: 10, y: 10 },
              { x: 20, y: 10 },
              { x: 20, y: 20 },
              { x: 10, y: 20 },
            ],
          ],
        },
      },
      () => 'area',
    )
    const history = historyOf([
      area,
      polylength('m', [
        { x: 100, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 20 },
      ]),
    ])
    const ctx = () => ({ document: history.document, ids: [], commandOptions: options })
    let session: MarkupModifySession = beginMarkupModify('fillet', ctx()).session
    session = markupModifyFillet(session, { sizeMm: 4 })
    const click = (x: number, y: number) => {
      const pick = pdfLinePickAt(
        { document: history.document, pageId: 'page-1', point: { x, y }, radiusMm: 1 },
        null,
      )
      const step = markupModifyPointer(
        session,
        { phase: 'click', point: { x, y }, ...(pick ? { pick } : {}) },
        ctx(),
      )
      expect(step.error ?? null).toBeNull()
      expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
      session = step.session
    }
    const value = (id: string) => measureValue(history.document, byId(history, id) as never).paper
    const areaBefore = value('area').areaMm2!
    const quarter = 16 - Math.PI * 4 // A 4 mm corner square less its quarter circle.
    // The outer loop's corner at (40, 0), then the cutout's at (20, 20).
    click(38, 0)
    expect(value('area').areaMm2).toBeCloseTo(areaBefore - quarter, 6)
    click(20, 19)
    const [outer, ...cutouts] = (byId(history, 'area').geometry as { loops: PdfMeasureVertex[][] })
      .loops
    const geometry = { outer, cutouts }
    expect(geometry.outer).toHaveLength(5)
    expect(geometry.cutouts[0]).toHaveLength(5)
    // The cutout loses a corner piece too, so the area gains it back.
    expect(value('area').areaMm2).toBeCloseTo(areaBefore, 6)
    // The polylength's corner: 20 + 20 less 2 × 4 plus a quarter arc of radius 4.
    click(118, 0)
    expect(value('m').lengthMm).toBeCloseTo(40 - 8 + 2 * Math.PI, 6)
  })
})
