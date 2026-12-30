/**
 * The edits that rebuild a chain's or loop's vertices carry each edge's tags with the edge: Edit
 * sketch (moved, split, merged, reversed, redrawn by the region repair), Reverse, Join, Split,
 * Fillet, Convert, the line tools' write back, an Area with another cut out of it, a Linear
 * continued, and a band's justification changed.
 */
import { describe, expect, it } from 'vitest'
import { deleteVertex, insertVertex, moveVertex, reverseChain } from '../../geometry/sketch'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { subtractAreaMutation } from '../commands/area-subtract'
import { setMeasurementsJustificationMutation } from '../commands/measurement-types'
import { markupHistory, T1 } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { checkPdfSketch, pdfSketchChains, pdfSketchSides } from '../measure/sketch/chains'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfFieldValues } from '../model/field'
import type { PdfMeasureVertex } from '../model/measurement'
import { chainMeasureResult } from '../tools/measure/chain/chain-measure'
import { reversedChain } from '../tools/measure/chain/chain-geometry'
import { convertedGeometry } from './convert'
import { filletCorner } from './fillet'
import { pdfLineCommandEdit } from './line-commands'
import { lineChainId, PDF_LINE_KINDS } from './line-kinds'

let n = 0
const options = { now: T1, newId: () => `et-${++n}` }
const ids = () => {
  let k = 0
  return () => `s${++k}`
}

const GLASS: PdfFieldValues = { edge: ['Glazing system'] }
const SHAFT: PdfFieldValues = { edge: ['Elevator shaft'], grade: ['Below grade'] }
const tagsOf = (points: readonly PdfMeasureVertex[]) => points.map((point) => point.fields)

/** A slab 100 × 80 with its bottom edge glazed and a shaft hole whose first edge is tagged. */
const SLAB: PdfMeasureVertex[] = [
  { x: 0, y: 0, fields: GLASS },
  { x: 100, y: 0 },
  { x: 100, y: 80 },
  { x: 0, y: 80 },
]
const SHAFT_HOLE: PdfMeasureVertex[] = [
  { x: 20, y: 20, fields: SHAFT },
  { x: 40, y: 20 },
  { x: 40, y: 40 },
  { x: 20, y: 40 },
]
/** A Linear of three segments: Glazing, untagged, Shaft. */
const LINE: PdfMeasureVertex[] = [
  { x: 0, y: 0, fields: GLASS },
  { x: 100, y: 0 },
  { x: 100, y: 80, fields: SHAFT },
  { x: 0, y: 80 },
]

/** A document on a page at 1/4″ = 1′-0″ with the measurements given, tagged sets `edge` and `grade`. */
function fixture(markups: { kind: PdfMeasurementMarkup['kind']; geometry: unknown }[]) {
  const document = structuredClone(markupHistory([]).document)
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [
        { id: 'glass', name: 'Glazing system' },
        { id: 'shaft', name: 'Elevator shaft' },
      ],
    },
    {
      id: 'grade',
      name: 'Grade',
      kind: 'choice',
      order: 1,
      several: 'tags',
      appliesTo: 'both',
      choices: [{ id: 'below', name: 'Below grade' }],
    },
  ]
  document.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal',
    ),
  ]
  const markupIds = markups.map((input, index) => {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: input.kind,
        pageId: 'page-1',
        author: 'Ann',
        geometry: structuredClone(input.geometry),
      } as never,
      () => `m${index}`,
    )
    document.records.markups.push(markup as PdfMarkup)
    return markup.id
  })
  return { history: new PdfHistory(document), ids: markupIds }
}

const markupOf = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfMarkup & {
    geometry: { points?: PdfMeasureVertex[]; loops?: PdfMeasureVertex[][] }
  }

function sketch(markup: PdfMarkup) {
  const chains = pdfSketchChains(markup, ids())
  const sides = pdfSketchSides(markup, chains, 'center')
  const kind = markup.kind as 'measure-area' | 'measure-polylength'
  const finish = (next = chains) =>
    checkPdfSketch(kind, next, undefined, sides).geometry as {
      points?: PdfMeasureVertex[]
      loops?: PdfMeasureVertex[][]
    }
  return { chains, sides, finish }
}

describe('edge tags through Edit sketch (ET6)', () => {
  const area = () => {
    const {
      history,
      ids: [id],
    } = fixture([{ kind: 'measure-area', geometry: { loops: [SLAB, SHAFT_HOLE] } }])
    return markupOf(history, id)
  }

  it('keeps every loop’s tags untouched and with a moved corner', () => {
    const { chains, sides, finish } = sketch(area())
    expect(sides).not.toBeNull()
    expect(finish().loops).toEqual([SLAB, SHAFT_HOLE])
    const moved = [moveVertex(chains[0], chains[0].vertices[2].id, { x: 110, y: 90 }), chains[1]]
    expect(finish(moved).loops?.map(tagsOf)).toEqual([tagsOf(SLAB), tagsOf(SHAFT_HOLE)])
  })

  it('gives both halves of a split edge its tags and a merged edge the union', () => {
    const { chains, finish } = sketch(area())
    const split = insertVertex(chains[0], chains[0].vertices[0].id, { x: 50, y: 0 }, 'mid')
    expect(tagsOf(finish([split, chains[1]]).loops![0])).toEqual([
      GLASS,
      GLASS,
      undefined,
      undefined,
      undefined,
    ])
    // The shaft hole's second corner removed: its first two edges merge.
    const merged = deleteVertex(chains[1], chains[1].vertices[1].id)!
    expect(tagsOf(finish([chains[0], merged]).loops![1])).toEqual([SHAFT, undefined, undefined])
    // The slab's second corner removed: the glazed bottom and the untagged side merge.
    const corner = deleteVertex(chains[0], chains[0].vertices[1].id)!
    expect(tagsOf(finish([corner]).loops![0])).toEqual([GLASS, undefined, undefined])
  })

  it('keeps each edge’s tags on a reversed loop (on its other end vertex)', () => {
    const { chains, finish } = sketch(area())
    const loops = finish([reverseChain(chains[0]), chains[1]]).loops!
    // Reversed: (0,80) (100,80) (100,0) (0,0); the bottom edge (100,0)→(0,0) starts at index 2.
    expect(loops[0].map((v) => [v.x, v.y])).toEqual([
      [0, 80],
      [100, 80],
      [100, 0],
      [0, 0],
    ])
    expect(tagsOf(loops[0])).toEqual([undefined, undefined, GLASS, undefined])
  })

  it('gives a Linear’s segments their tags back, split or reversed', () => {
    const {
      history,
      ids: [id],
    } = fixture([{ kind: 'measure-polylength', geometry: { points: LINE } }])
    const { chains, finish } = sketch(markupOf(history, id))
    expect(finish().points).toEqual(LINE)
    const split = insertVertex(chains[0], chains[0].vertices[2].id, { x: 50, y: 80 }, 'mid')
    expect(tagsOf(finish([split]).points!)).toEqual([GLASS, undefined, SHAFT, SHAFT, undefined])
    expect(tagsOf(finish([reverseChain(chains[0])]).points!)).toEqual([
      SHAFT,
      undefined,
      GLASS,
      undefined,
    ])
  })

  it('opens no sides for an area without tags', () => {
    const {
      history,
      ids: [id],
    } = fixture([
      { kind: 'measure-area', geometry: { loops: [SLAB.map(({ x, y }) => ({ x, y }))] } },
    ])
    const markup = markupOf(history, id)
    expect(pdfSketchSides(markup, pdfSketchChains(markup, ids()), 'center')).toBeNull()
  })
})

describe('edge tags through the line commands and edits (ET6)', () => {
  const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
    expect(pdfCommandRefusal(runPdfCommand(history, mutation))).toBeNull()

  it('Reverse moves each segment’s tags to its new start', () => {
    const { history, ids } = fixture([{ kind: 'measure-polylength', geometry: { points: LINE } }])
    const edit = pdfLineCommandEdit('reverse', history.document, ids, options)
    if ('error' in edit) throw new Error(edit.error)
    run(history, edit.mutation)
    expect(tagsOf(markupOf(history, ids[0]).geometry.points!)).toEqual([
      SHAFT,
      undefined,
      GLASS,
      undefined,
    ])
    expect(reversedChain(reversedChain(LINE))).toEqual(LINE)
  })

  it('Join keeps each segment’s tags, whichever way it runs', () => {
    const { history, ids } = fixture([
      { kind: 'measure-polylength', geometry: { points: [LINE[0], { x: 100, y: 0 }] } },
      // Drawn the other way: (0,80) ← (100,80) ← (100,0).
      {
        kind: 'measure-polylength',
        geometry: {
          points: [
            { x: 0, y: 80, fields: SHAFT },
            { x: 100, y: 80 },
            { x: 100, y: 0 },
          ],
        },
      },
    ])
    const edit = pdfLineCommandEdit('join', history.document, ids, options)
    if ('error' in edit) throw new Error(edit.error)
    run(history, edit.mutation)
    const points = markupOf(history, ids[0]).geometry.points!
    expect(points.map((p) => [p.x, p.y])).toEqual([
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ])
    expect(tagsOf(points)).toEqual([GLASS, undefined, SHAFT, undefined])
  })

  it('Fillet gives the arc the tags of the edge it leaves; the next edge keeps its own', () => {
    const rounded = filletCorner(SLAB, true, 1, 'fillet', 10)
    expect(rounded).toHaveLength(5)
    expect(tagsOf(rounded)).toEqual([GLASS, GLASS, undefined, undefined, undefined])
  })

  it('Convert carries the tags between areas, perimeters and Linears', () => {
    const { history, ids } = fixture([
      { kind: 'measure-area', geometry: { loops: [SLAB] } },
      { kind: 'measure-polylength', geometry: { points: LINE } },
    ])
    const area = markupOf(history, ids[0])
    const asPerimeter = convertedGeometry(area, 'measure-perimeter', 'convert')
    expect(asPerimeter).toMatchObject({ kind: 'measure-perimeter' })
    expect(
      tagsOf((asPerimeter as { loops: { loops: PdfMeasureVertex[][] } }).loops.loops[0]),
    ).toEqual(tagsOf(SLAB))
    const asLinear = convertedGeometry(area, 'measure-polylength', 'duplicate') as {
      points: PdfMeasureVertex[]
    }
    expect(tagsOf(asLinear.points)).toEqual([...tagsOf(SLAB), undefined])
    const linear = convertedGeometry(markupOf(history, ids[1]), 'measure-polylength', 'duplicate')
    expect(tagsOf((linear as { points: PdfMeasureVertex[] }).points)).toEqual(tagsOf(LINE))
  })

  it('the line tools’ write back reads each edge’s tags from its source edge', () => {
    const { history, ids } = fixture([
      { kind: 'measure-area', geometry: { loops: [SLAB, SHAFT_HOLE] } },
    ])
    const area = markupOf(history, ids[0])
    const kind = PDF_LINE_KINDS['measure-area']!
    const [outer, inner] = kind.chains(area)
    // Moved (Align), and copied as new vertices (an Offset copy).
    const shifted = { ...outer, vertices: outer.vertices.map((v) => ({ ...v, x: v.x + 5 })) }
    const copy = {
      ...inner,
      id: `${lineChainId(area.id, 1)}-copy`,
      vertices: inner.vertices.map((v, i) => ({ ...v, id: `n${i}` })),
    }
    const written = kind.withChains!(area as never, [shifted, copy], false) as typeof area
    expect(written.geometry.loops!.map(tagsOf)).toEqual([tagsOf(SLAB), tagsOf(SHAFT_HOLE)])
  })

  it('an Area with another cut out of it keeps the tags of the edges left', () => {
    const { history, ids } = fixture([
      { kind: 'measure-area', geometry: { loops: [SLAB] } },
      {
        kind: 'measure-area',
        geometry: {
          loops: [
            [
              { x: 80, y: -10 },
              { x: 120, y: -10 },
              { x: 120, y: 100 },
              { x: 80, y: 100 },
            ],
          ],
        },
      },
    ])
    // A second condition for the cut.
    const cut = markupOf(history, ids[1]) as PdfMeasurementMarkup
    const other = structuredClone(
      history.document.records.measurementTypes.find((type) => type.id === cut.typeId)!,
    )
    other.id = 'other-area'
    other.name = 'Other'
    run(history, (candidate) => {
      candidate.records.measurementTypes.push(other)
      ;(candidate.records.markups.find((m) => m.id === cut.id) as PdfMeasurementMarkup).typeId =
        other.id
    })
    run(history, subtractAreaMutation(cut.id, [ids[0]], options))
    const loop = markupOf(history, ids[0]).geometry.loops![0]
    // The glazed bottom edge, now (80,0) → (0,0), keeps its tag; the cut's edge has none.
    expect(loop.map((v) => [v.x, v.y])).toEqual([
      [80, 0],
      [0, 0],
      [0, 80],
      [80, 80],
    ])
    expect(tagsOf(loop)).toEqual([GLASS, undefined, undefined, undefined])
  })

  it('a Linear continued keeps its segments’ tags; the drawn ones have none', () => {
    const state = {
      kind: 'measure-polylength',
      continuing: {
        markupId: 'm0',
        pageId: 'page-1',
        fromStart: true,
        before: 4,
        justification: 'center',
        edgeFields: [SHAFT, null, GLASS],
      },
    } as unknown as Parameters<typeof chainMeasureResult>[0]
    // Drawn from the start, so along the drawn path: (0,80) (100,80) (100,0) (0,0) then (-50,0).
    const result = chainMeasureResult(state, 'page-1', {
      vertices: [
        { x: 0, y: 80 },
        { x: 100, y: 80 },
        { x: 100, y: 0 },
        { x: 0, y: 0 },
        { x: -50, y: 0 },
      ],
      closed: false,
    } as never)
    expect('edit' in result).toBe(true)
    const points = (result as { edit: { geometry: { points: PdfMeasureVertex[] } } }).edit.geometry
      .points
    expect(points.map((p) => [p.x, p.y])).toEqual([
      [-50, 0],
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ])
    expect(tagsOf(points)).toEqual([undefined, GLASS, undefined, SHAFT, undefined])
  })

  it('a band moved by a new justification keeps its segments’ tags', () => {
    const { history, ids } = fixture([{ kind: 'measure-polylength', geometry: { points: LINE } }])
    run(history, (candidate) => {
      for (const type of candidate.records.measurementTypes)
        if (type.kind === 'measure-polylength')
          Object.assign(type, { drawAs: 'band', thicknessMm: 480 })
    })
    run(history, setMeasurementsJustificationMutation(ids, 'left', options))
    const points = markupOf(history, ids[0]).geometry.points!
    // The path moved to the band's left face (5 mm in on paper).
    expect(points[0]).toMatchObject({ x: 0, y: 5 })
    expect(tagsOf(points)).toEqual(tagsOf(LINE))
  })
})
