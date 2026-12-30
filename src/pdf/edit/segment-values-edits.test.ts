/**
 * pdf-linear-segment-values.md, package 1: every edit that rebuilds a Linear's path carries each
 * segment's values with the segment. Split in two: both halves. Merged by deleting a vertex: the
 * first's whole, never a union. A set every segment ends up holding folds into the Linear.
 */
import { describe, expect, it } from 'vitest'
import { insertVertex, reverseChain } from '../../geometry/sketch'
import { adoptPastedFieldsMutation, usedFields } from '../clipboard/clipboard-fields'
import { convertedMarkup } from '../commands/convert'
import { CUT_MESSAGES, cutMarkupAtZonesMutation } from '../commands/cut-markup'
import { deleteFieldMutation, editFieldMutation } from '../commands/field-list'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMarkupGeometriesMutation, transformedMarkup } from '../commands/markups'
import { adoptPastedFields } from '../commands/pages'
import { markupHistory, T1, testZone } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { reversedBandPath } from '../measure/band-sides'
import { checkPdfSketch, pdfSketchChains, pdfSketchSides } from '../measure/sketch/chains'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import { linearSegmentsOf, type PdfLinearMarkup } from '../model/linear-segments'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { cutSeamPath, type SeamCell, type SeamFrame } from '../takeoff/seam-cut'
import { reversedChain } from '../tools/measure/chain/chain-geometry'
import { chainMeasureResult } from '../tools/measure/chain/chain-measure'
import { convertedGeometry } from './convert'
import { filletCorner } from './fillet'
import { pdfLineCommandEdit } from './line-commands'
import { lineChainId, PDF_LINE_KINDS } from './line-kinds'
import { deleteMarkupNode, insertMarkupNode } from './nodes'

const A = { id: 'a', fields: { height: 900 } }
const B = { id: 'b', fields: { height: 1500 } }

const PATH: PdfMeasureVertex[] = [
  { x: 0, y: 0, segment: A },
  { x: 100, y: 0 },
  { x: 100, y: 50, segment: B },
  { x: 180, y: 50 },
]

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }

function documentOf(lines: Record<string, PdfMeasureVertex[]>): PdfDocument {
  const document = structuredClone(markupHistory([]).document)
  document.records.fields = [
    { id: 'height', name: 'Height', kind: 'length', order: 0 },
    {
      id: 'phase',
      name: 'Phase',
      kind: 'choice',
      order: 1,
      choices: [{ id: 'e', name: 'East' }],
    },
    { id: 'tag', name: 'Tag', kind: 'choice', order: 2, appliesTo: 'edges' },
  ]
  for (const [id, points] of Object.entries(lines))
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          author: 'Ann',
          geometry: { points: structuredClone(points) },
        },
        () => id,
      ) as PdfMarkup,
    )
  return document
}

const historyOf = (points: PdfMeasureVertex[] = PATH) => new PdfHistory(documentOf({ l: points }))
const linear = (history: PdfHistory, id = 'l') =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfLinearMarkup
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
  expect(pdfCommandRefusal(runPdfCommand(history, mutation))).toBeNull()
const ids = (points: readonly PdfMeasureVertex[]) =>
  linearSegmentsOf(points).map((segment) => segment?.id ?? '')
const idsOf = (markup: PdfLinearMarkup) => ids(markup.geometry.points)

function writeNode(history: PdfHistory, edit: ReturnType<typeof deleteMarkupNode>) {
  if (!('geometry' in edit) || !edit.geometry) throw new Error('no geometry')
  run(history, setMarkupGeometriesMutation([{ id: 'l', geometry: edit.geometry }], options))
}

describe('segment values through path edits', () => {
  it('Reverse moves each set with its segment, and the last vertex holds none', () => {
    const history = historyOf()
    const edit = pdfLineCommandEdit('reverse', history.document, ['l'], options)
    if ('error' in edit) throw new Error(edit.error)
    run(history, edit.mutation)
    expect(idsOf(linear(history))).toEqual(['b', '', 'a'])
    expect(linear(history).geometry.points[3].segment).toBeUndefined()
    expect(ids(reversedChain(PATH))).toEqual(['b', '', 'a'])
    expect(ids(reversedBandPath(PATH))).toEqual(['b', '', 'a'])
  })

  it('Mirror keeps each set on its segment', () => {
    const history = historyOf()
    const mirrored = transformedMarkup(
      linear(history),
      { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
      history.document,
    ) as PdfLinearMarkup
    expect(idsOf(mirrored)).toEqual(['a', '', 'b'])
  })

  it('a node added on a segment gives both halves its set', () => {
    const history = historyOf()
    writeNode(history, insertMarkupNode(linear(history), { loop: 0, index: 0 }, { x: 40, y: 0 }))
    expect(idsOf(linear(history))).toEqual(['a', 'a', '', 'b'])
  })

  it('a node deleted keeps the first segment’s set whole, never a union', () => {
    const fields = { height: 900, phase: 'East' }
    const history = historyOf([
      { x: 0, y: 0, segment: { id: 'a', fields } },
      { x: 100, y: 0, segment: { id: 'b', fields: { height: 1500 } } },
      { x: 100, y: 50 },
      { x: 180, y: 50 },
    ])
    writeNode(history, deleteMarkupNode(linear(history), { loop: 0, index: 1 }))
    expect(linear(history).geometry.points[0].segment).toEqual({ id: 'a', fields })
    expect(idsOf(linear(history))).toEqual(['a', ''])
  })

  it('a node deleted after a segment on the Linear’s own keeps the Linear’s own', () => {
    const history = historyOf([
      { x: 0, y: 0 },
      { x: 100, y: 0, segment: A },
      { x: 100, y: 50 },
      { x: 180, y: 50 },
    ])
    writeNode(history, deleteMarkupNode(linear(history), { loop: 0, index: 1 }))
    expect(idsOf(linear(history))).toEqual(['', ''])
  })

  it('deleting the last node leaves no segment on the new last vertex', () => {
    const history = historyOf([
      { x: 0, y: 0, segment: A },
      { x: 100, y: 0 },
      { x: 100, y: 50, segment: B },
      { x: 180, y: 50 },
    ])
    writeNode(history, deleteMarkupNode(linear(history), { loop: 0, index: 3 }))
    expect(idsOf(linear(history))).toEqual(['a', ''])
    expect(linear(history).geometry.points[2].segment).toBeUndefined()
  })

  it('an edit that leaves one set on every segment folds it into the Linear', () => {
    const history = historyOf([
      { x: 0, y: 0, segment: A },
      { x: 100, y: 0, segment: B },
      { x: 100, y: 50 },
    ])
    writeNode(history, deleteMarkupNode(linear(history), { loop: 0, index: 1 }))
    expect(idsOf(linear(history))).toEqual([''])
    expect(linear(history).fields).toEqual({ height: 900 })
  })

  it('a fillet’s arc takes the set of the segment it leaves; the next keeps its own', () => {
    const points = filletCorner(PATH, false, 1, 'fillet', 10)
    expect(ids(points)).toEqual(['a', 'a', '', 'b'])
  })

  it('Offset’s copy and the line tools’ write back carry each set', () => {
    const history = historyOf()
    const kind = PDF_LINE_KINDS['measure-polylength']!
    const [chain] = kind.chains(linear(history))
    const moved = { ...chain, vertices: chain.vertices.map((v) => ({ ...v, y: v.y + 5 })) }
    expect(idsOf(kind.withChains!(linear(history), [moved], false) as PdfLinearMarkup)).toEqual([
      'a',
      '',
      'b',
    ])
    const copy = {
      ...chain,
      id: `${lineChainId('l', 0)}-copy`,
      vertices: chain.vertices.map((v, i) => ({ ...v, id: `n${i}`, y: v.y + 5 })),
    }
    expect(idsOf(kind.withChains!(linear(history), [copy], false) as PdfLinearMarkup)).toEqual([
      'a',
      '',
      'b',
    ])
  })

  it('Convert and Duplicate as a Linear carry them; an Area holds none', () => {
    const history = historyOf()
    const markup = linear(history)
    const asLinear = convertedGeometry(markup, 'measure-polylength', 'duplicate') as {
      points: PdfMeasureVertex[]
    }
    expect(ids(asLinear.points)).toEqual(['a', '', 'b'])
    const closed = historyOf([...PATH.slice(0, 3), { x: 0, y: 0 }])
    const asArea = convertedGeometry(linear(closed), 'measure-area', 'convert') as {
      loops: { loops: PdfMeasureVertex[][] }
    }
    expect(asArea.loops.loops[0].every((vertex) => vertex.segment === undefined)).toBe(true)
  })

  it('the Convert command keeps them with a segment’s own justification', () => {
    const history = historyOf([{ ...PATH[0], justification: 'left' }, ...PATH.slice(1)])
    const converted = convertedMarkup(
      history.document,
      linear(history),
      'measure-polylength',
      'convert',
      { typeId: () => null, style: () => ({}) as never },
      options,
    ) as PdfLinearMarkup
    expect(idsOf(converted)).toEqual(['a', '', 'b'])
    expect(converted.geometry.points[0].justification).toBe('left')
  })

  function sketch(markup: PdfMarkup) {
    let k = 0
    const chains = pdfSketchChains(markup, () => `s${++k}`)
    const sides = pdfSketchSides(markup, chains, 'center')
    const finish = (next = chains) =>
      checkPdfSketch('measure-polylength', next, undefined, sides).geometry as {
        points: PdfMeasureVertex[]
      }
    return { chains, finish }
  }

  it('Edit sketch: kept, split to both halves, reversed', () => {
    const { chains, finish } = sketch(linear(historyOf()))
    expect(ids(finish().points)).toEqual(['a', '', 'b'])
    const first = chains[0].vertices[0].id
    const split = insertVertex(chains[0], first, { x: 50, y: 0 }, 'mid')
    expect(ids(finish([split]).points)).toEqual(['a', 'a', '', 'b'])
    expect(ids(finish([reverseChain(chains[0])]).points)).toEqual(['b', '', 'a'])
  })

  it('Edit sketch: two segments merged keep the first’s whole', () => {
    const { chains, finish } = sketch(
      linear(
        historyOf([
          { x: 0, y: 0, segment: A },
          { x: 100, y: 0, segment: B },
          { x: 100, y: 50 },
          { x: 180, y: 50 },
        ]),
      ),
    )
    const vertices = chains[0].vertices.filter((_, index) => index !== 1)
    const merged = finish([{ ...chains[0], vertices }]).points
    expect(merged[0].segment).toEqual(A)
    expect(ids(merged)).toEqual(['a', ''])
  })

  it('Join keeps them on an end it moved to touch, and edge values too', () => {
    const history = new PdfHistory(
      documentOf({
        l: [
          { x: 0, y: 0, segment: A },
          { x: 100, y: 0 },
        ],
        // 0.5 mm off the first's end: `touching` moves it there, past the 1e-6 of a read by place.
        r: [
          { x: 100.5, y: 0, segment: B, fields: { tag: 'x' } },
          { x: 200, y: 0 },
          { x: 300, y: 0 },
        ],
      }),
    )
    const edit = pdfLineCommandEdit('join', history.document, ['l', 'r'], options)
    if ('error' in edit) throw new Error(edit.error)
    run(history, edit.mutation)
    expect(idsOf(linear(history))).toEqual(['a', 'b', ''])
    expect(linear(history).geometry.points[1].segment).toEqual(B)
    expect(linear(history).geometry.points[1].fields).toEqual({ tag: 'x' })
  })

  it('Join gives a second value set under one id its own id', () => {
    const history = new PdfHistory(
      documentOf({
        l: [
          { x: 0, y: 0, segment: A },
          { x: 100, y: 0 },
          { x: 200, y: 0 },
        ],
        r: [
          { x: 200, y: 0, segment: { id: 'a', fields: { height: 1500 } } },
          { x: 300, y: 0 },
          { x: 400, y: 0 },
        ],
      }),
    )
    const edit = pdfLineCommandEdit('join', history.document, ['l', 'r'], options)
    if ('error' in edit) throw new Error(edit.error)
    run(history, edit.mutation)
    expect(idsOf(linear(history))).toEqual(['a', '', 'a-2', ''])
  })

  it('a Linear continued keeps its segments’; the drawn one takes the Linear’s own', () => {
    const state = {
      kind: 'measure-polylength',
      continuing: {
        markupId: 'l',
        pageId: 'page-1',
        fromStart: false,
        before: 3,
        justification: 'center',
        segmentValues: [A, null],
      },
    } as unknown as Parameters<typeof chainMeasureResult>[0]
    const result = chainMeasureResult(state, 'page-1', {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 50 },
        { x: 180, y: 50 },
      ],
      closed: false,
    } as never) as { edit: { geometry: { points: PdfMeasureVertex[] } } }
    expect(ids(result.edit.geometry.points)).toEqual(['a', '', ''])
  })

  it('Cut gives both sides of a split segment its set; a side on one set folds', () => {
    const document = documentOf({
      l: [
        { x: 10, y: 10, segment: A },
        { x: 110, y: 10 },
        { x: 210, y: 10, segment: B },
        { x: 310, y: 10 },
      ],
    })
    document.records.fields!.push({
      id: 'pour',
      name: 'Pour',
      kind: 'choice',
      order: 3,
      choices: [{ id: 'p', name: 'One' }],
    })
    document.records.markups.push(
      testZone({
        id: 'z',
        setId: 'pour',
        name: 'One',
        pageId: 'page-1',
        outline: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
          { x: 60, y: 20 },
          { x: 0, y: 20 },
        ],
      }),
    )
    const history = new PdfHistory(document)
    let cut: string[] = []
    const result = runPdfCommand(
      history,
      cutMarkupAtZonesMutation('l', [{ setId: 'pour', zoneId: 'z' }], {
        ...options,
        onCut: (made) => {
          cut = made
        },
      }),
    )
    expect(pdfCommandRefusal(result), CUT_MESSAGES.sum).toBeNull()
    expect(cut).toHaveLength(1)
    const inside = linear(history, cut[0])
    expect(idsOf(inside)).toEqual([''])
    expect(inside.fields).toEqual({ height: 900 })
    expect(idsOf(linear(history))).toEqual(['a', '', 'b'])
  })

  it('a seam cut gives both pieces of a segment its set', () => {
    const cell = (key: string, minX: number, maxX: number, shift: number): SeamCell => ({
      key,
      documentId: 'd',
      pageId: key,
      sheetNumber: key,
      polygon: [
        { x: minX, y: 0 },
        { x: maxX, y: 0 },
        { x: maxX, y: 100 },
        { x: minX, y: 100 },
      ],
      holes: [],
      toGrid: (p) => ({ x: p.x + shift, y: p.y }),
      toPage: (p) => ({ x: p.x - shift, y: p.y }),
    })
    const left = cell('a', 0, 100, 0)
    const frame: SeamFrame = {
      groupId: 'g',
      activeKey: 'a',
      cells: [left, cell('b', 100, 200, 100)],
    }
    const pieces = cutSeamPath(
      {
        points: [
          { x: 50, y: 10, segment: A },
          { x: 150, y: 10 },
        ],
      },
      left.toGrid,
      frame,
    )
    expect(pieces.map((piece) => piece.geometry.points[0].segment)).toEqual([A, A])
    expect(pieces.map((piece) => piece.geometry.points.at(-1)?.segment)).toEqual([
      undefined,
      undefined,
    ])
  })
})

describe('segment values through the field list and paste', () => {
  it('a field deleted leaves segments; what is left folds or goes', () => {
    const history = historyOf([
      { x: 0, y: 0, segment: { id: 'a', fields: { height: 900, phase: 'East' } } },
      { x: 100, y: 0, segment: { id: 'b', fields: { height: 1500, phase: 'East' } } },
      { x: 100, y: 50 },
    ])
    run(history, deleteFieldMutation('height'))
    expect(idsOf(linear(history))).toEqual(['', ''])
    expect(linear(history).fields).toEqual({ phase: 'East' })
  })

  it('a choice renamed reaches segments', () => {
    const history = historyOf([
      { x: 0, y: 0, segment: { id: 'a', fields: { phase: 'East' } } },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ])
    run(history, editFieldMutation('phase', { choices: [{ id: 'e', name: 'Eastern' }] }))
    expect(linear(history).geometry.points[0].segment?.fields).toEqual({ phase: 'Eastern' })
  })

  it('a field made drawing-read or read-only leaves segments, as they refuse it', () => {
    for (const patch of [{ drawingReads: true as const }, { readOnly: true as const }]) {
      const history = historyOf()
      run(history, editFieldMutation('height', patch))
      expect(idsOf(linear(history))).toEqual(['', '', ''])
    }
  })

  it('paste lists a segment’s fields and maps them by name; a page copy brings them', () => {
    const source = documentOf({ l: PATH })
    const markup = source.records.markups[0]
    expect(usedFields(source, [markup]).map((field) => field.id)).toEqual(['height'])
    const target = structuredClone(markupHistory([]).document)
    target.records.fields = [{ id: 'other', name: 'height', kind: 'length', order: 0 }]
    const copy = structuredClone(markup) as PdfLinearMarkup
    adoptPastedFieldsMutation([copy], usedFields(source, [markup]))(target, target)
    expect(copy.geometry.points[0].segment).toEqual({ id: 'a', fields: { other: 900 } })

    const fresh = structuredClone(markupHistory([]).document)
    const pasted = structuredClone(markup)
    adoptPastedFields(fresh, [pasted], source.records.fields ?? [])
    expect((fresh.records.fields ?? []).map((field) => field.id)).toContain('height')
  })

  it('paste of a value of another kind drops it and leaves no empty set to save', () => {
    const source = documentOf({ l: PATH })
    const target = structuredClone(markupHistory([]).document)
    target.records.fields = [{ id: 'other', name: 'height', kind: 'number', order: 0 }]
    const copy = structuredClone(source.records.markups[0]) as PdfLinearMarkup
    adoptPastedFieldsMutation([copy], source.records.fields ?? [])(target, target)
    expect(copy.geometry.points[0].segment).toEqual({ id: 'a' })
  })
})
