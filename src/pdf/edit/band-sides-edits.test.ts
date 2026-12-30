/**
 * Every edit that rebuilds a Linear's path carries each segment's band justification with the
 * segment, so the band stays on its side.
 */
import { describe, expect, it } from 'vitest'
import { mirrorAcross, translation } from '../../editor/actions/transform'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { copyMarkupsMutation, transformMarkupsMutation } from '../commands/markups'
import { markupHistory, T1 } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { type PaperBand, scaledBand } from '../measure/band'
import { bandSegmentJustifications, measurementTypeOf } from '../measure/chain'
import { measurementJustification } from '../measure/band-sides'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfBandJustification } from '../model/measurement-type'
import { convertedGeometry } from './convert'
import { filletCorner } from './fillet'
import { pdfLineCommandEdit, type PdfLineCommand } from './line-commands'
import { type PdfLinePick, pdfLinePickAt } from './line-pick'
import {
  beginMarkupModify,
  markupModifyKey,
  markupModifyOffset,
  markupModifyPointer,
  markupModifyLineSwitches,
  type MarkupModifySession,
} from './modify-session'
import type { MarkupModifyContext } from './modify-target'

let n = 0
const options = { now: T1, newId: () => `side-${++n}` }
const RATIO = 48
type Linear = PdfMeasurementMarkup & {
  kind: 'measure-polylength'
  geometry: { points: PdfMeasureVertex[] }
}

/** Left, Right, the measurement's and the measurement's again, around three corners. */
const PATH: PdfMeasureVertex[] = [
  { x: 20, y: 20, justification: 'left' },
  { x: 120, y: 20, justification: 'right' },
  { x: 120, y: 120 },
  { x: 190, y: 120 },
  { x: 190, y: 200 },
]

/**
 * A history on a 1/4″ = 1′-0″ page whose Linear type draws a band 10 mm wide on paper, with the
 * type's justification `type`, and the Linears `linears` (their points and own justification).
 */
function fixture(
  linears: { points: PdfMeasureVertex[]; own?: PdfBandJustification }[],
  type: PdfBandJustification = 'center',
) {
  const document = structuredClone(markupHistory([]).document)
  for (const item of document.records.measurementTypes)
    if (item.kind === 'measure-polylength')
      Object.assign(item, { drawAs: 'band', thicknessMm: 480, justification: type })
  document.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal',
    ),
  ]
  const ids = linears.map(({ points, own }, index) => {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        author: 'Ann',
        geometry: { points: structuredClone(points) },
      },
      () => `l${index}`,
    ) as PdfMeasurementMarkup
    if (own) markup.overrides.justification = own
    document.records.markups.push(markup as PdfMarkup)
    return markup.id
  })
  return { history: new PdfHistory(document), ids }
}

const linearOf = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as Linear
const linears = (history: PdfHistory) => history.document.records.markups as Linear[]

const bandOf = (history: PdfHistory, markup: Linear): PaperBand =>
  scaledBand(
    markup.geometry.points,
    measurementTypeOf(history.document, markup),
    RATIO,
    markup.overrides,
  )!

/** The justification in force of each segment. */
const sidesOf = (history: PdfHistory, markup: Linear) =>
  bandSegmentJustifications(
    markup.geometry.points,
    measurementJustification(history.document, markup),
  )

const key = (p: { x: number; y: number }) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`
/** Every point of both faces, whichever face and order they are in. */
const facePoints = (band: PaperBand) =>
  [...band.leftPoints, ...band.rightPoints].map((p) => key(p)).sort()

const ctx = (history: PdfHistory): MarkupModifyContext => ({
  document: history.document,
  ids: [],
  commandOptions: options,
})
const pickAt = (history: PdfHistory, x: number, y: number) =>
  pdfLinePickAt(
    { document: history.document, pageId: 'page-1', point: { x, y }, radiusMm: 2 },
    null,
  ) as PdfLinePick
function clickAt(history: PdfHistory, session: MarkupModifySession, x: number, y: number) {
  const pick = pickAt(history, x, y)
  const step = markupModifyPointer(
    session,
    { phase: 'click', point: pick?.point ?? { x, y }, ...(pick ? { pick } : {}) },
    ctx(history),
  )
  const refusal = step.commit
    ? pdfCommandRefusal(runPdfCommand(history, step.commit.mutation))
    : null
  return { ...step, refusal }
}
function run(history: PdfHistory, command: PdfLineCommand, ids: string[]) {
  const edit = pdfLineCommandEdit(command, history.document, ids, options)
  if ('error' in edit) throw new Error(edit.error)
  expect(pdfCommandRefusal(runPdfCommand(history, edit.mutation))).toBeNull()
}

describe('a Linear band’s sides through the edits of its path (DSB-5c)', () => {
  it('Reverse keeps the band in place: Left and Right swap on the segments and the item', () => {
    for (const [type, own] of [
      ['center', undefined],
      ['center', 'left'],
      ['left', undefined],
      ['right', 'left'],
    ] as const) {
      const { history, ids } = fixture([{ points: PATH, own }], type)
      const before = linearOf(history, ids[0])
      const faces = facePoints(bandOf(history, before))
      run(history, 'reverse', ids)
      const after = linearOf(history, ids[0])
      expect(after.geometry.points[0]).toMatchObject({ x: 190, y: 200 })
      expect(facePoints(bandOf(history, after))).toEqual(faces)
      expect(sidesOf(history, after)).toEqual(
        [...sidesOf(history, before)]
          .reverse()
          .map((side) => (side === 'left' ? 'right' : side === 'right' ? 'left' : side)),
      )
      // Reversed twice it is the measurement it was.
      run(history, 'reverse', ids)
      expect(linearOf(history, ids[0]).geometry).toEqual(before.geometry)
      expect(linearOf(history, ids[0]).overrides).toEqual(before.overrides)
    }
    // The type's Left, reversed, is an own Right; back again it follows the type.
    const { history, ids } = fixture([{ points: PATH }], 'left')
    run(history, 'reverse', ids)
    expect(linearOf(history, ids[0]).overrides.justification).toBe('right')
    history.undo()
    expect(linearOf(history, ids[0]).overrides.justification).toBeUndefined()
    expect(linearOf(history, ids[0]).geometry.points).toEqual(PATH)
  })

  it('Mirror makes the mirror image of the band, moved or copied', () => {
    const mirror = mirrorAcross({ x: 105, y: 0 }, Math.PI / 2)
    const reflected = (band: PaperBand) =>
      [...band.leftPoints, ...band.rightPoints].map((p) => key({ x: 210 - p.x, y: p.y })).sort()
    for (const [type, own] of [
      ['center', undefined],
      ['left', undefined],
      ['center', 'right'],
    ] as const) {
      const { history, ids } = fixture([{ points: PATH, own }], type)
      const before = linearOf(history, ids[0])
      const image = reflected(bandOf(history, before))
      expect(
        pdfCommandRefusal(runPdfCommand(history, transformMarkupsMutation(ids, mirror, options))),
      ).toBeNull()
      const after = linearOf(history, ids[0])
      // The points keep their order.
      expect(after.geometry.points[0]).toMatchObject({ x: 190, y: 20, justification: 'right' })
      expect(facePoints(bandOf(history, after))).toEqual(image)

      const copied = fixture([{ points: PATH, own }], type)
      runPdfCommand(copied.history, copyMarkupsMutation(copied.ids, mirror, options))
      const [source, copy] = linears(copied.history)
      expect(source.geometry.points).toEqual(PATH)
      expect(facePoints(bandOf(copied.history, copy))).toEqual(image)
    }
  })

  it('Copy, Move and Array copy the record whole', () => {
    const { history, ids } = fixture([{ points: PATH, own: 'right' }])
    runPdfCommand(history, copyMarkupsMutation(ids, translation({ x: 5, y: 7 }), options))
    const [source, copy] = linears(history)
    expect(copy.overrides.justification).toBe('right')
    expect(copy.geometry.points.map((p) => p.justification)).toEqual(
      PATH.map((p) => p.justification),
    )
    expect(facePoints(bandOf(history, copy))).toEqual(
      [...bandOf(history, source).leftPoints, ...bandOf(history, source).rightPoints]
        .map((p) => key({ x: p.x + 5, y: p.y + 7 }))
        .sort(),
    )
  })

  it('Split gives both parts their segments’ sides', () => {
    const { history, ids } = fixture([{ points: PATH }])
    const faces = facePoints(bandOf(history, linearOf(history, ids[0])))
    // Inside the second segment (Right).
    const session = clickAt(history, beginMarkupModify('split', ctx(history)).session, 120, 60)
    const step = markupModifyKey(session.session, 'enter', ctx(history))!
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    const [first, second] = linears(history)
    expect(first.geometry.points).toEqual([
      { x: 20, y: 20, justification: 'left' },
      { x: 120, y: 20, justification: 'right' },
      { x: 120, y: 60 },
    ])
    expect(second.geometry.points).toEqual([
      { x: 120, y: 60, justification: 'right' },
      { x: 120, y: 120 },
      { x: 190, y: 120 },
      { x: 190, y: 200 },
    ])
    // Every face point of the band is a face point of a part: nothing moved.
    const parts = new Set([
      ...facePoints(bandOf(history, first)),
      ...facePoints(bandOf(history, second)),
    ])
    for (const point of faces) expect(parts.has(point)).toBe(true)
  })

  it('a piece cut out leaves two parts with their sides', () => {
    const { history, ids } = fixture([{ points: PATH, own: 'left' }], 'center')
    let session = beginMarkupModify('split', ctx(history)).session
    session = clickAt(history, session, 60, 20).session
    expect(clickAt(history, session, 150, 120).refusal).toBeNull()
    const [first, second] = linears(history)
    expect(first.id).toBe(ids[0])
    expect(sidesOf(history, first)).toEqual(['left'])
    expect(second.geometry.points).toEqual([
      { x: 150, y: 120 },
      { x: 190, y: 120 },
      { x: 190, y: 200 },
    ])
    expect(second.overrides.justification).toBe('left')
  })

  it('Trim/Extend moves an end and keeps every segment’s side', () => {
    const { history, ids } = fixture([
      { points: PATH },
      {
        points: [
          { x: 20, y: 250 },
          { x: 200, y: 250 },
        ],
      },
    ])
    const before = linearOf(history, ids[0])
    const band = bandOf(history, before)
    let session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, {
      single: true,
    })
    // The boundary first, then the last segment near its end: it extends to the boundary.
    session = clickAt(history, session, 60, 250).session
    expect(clickAt(history, session, 190, 190).refusal).toBeNull()
    const after = linearOf(history, ids[0])
    expect(after.geometry.points.at(-1)).toEqual({ x: 190, y: 250 })
    expect(after.geometry.points.slice(0, -1)).toEqual(PATH.slice(0, -1))
    expect(sidesOf(history, after)).toEqual(sidesOf(history, before))
    // The faces but for the moved end are where they were.
    const moved = bandOf(history, after)
    expect(moved.leftPoints.slice(0, -1)).toEqual(band.leftPoints.slice(0, -1))
    expect(moved.rightPoints.slice(0, -1)).toEqual(band.rightPoints.slice(0, -1))
  })

  it('Offset carries the sides to the copy', () => {
    const { history, ids } = fixture([{ points: PATH, own: 'right' }])
    let session = beginMarkupModify('offset', ctx(history)).session
    session = markupModifyOffset(session, { distanceMm: 5 })
    const pick = pickAt(history, 60, 20)
    const step = markupModifyPointer(
      session,
      { phase: 'click', point: { x: 60, y: 21 }, pick },
      ctx(history),
    )
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    const [source, copy] = linears(history)
    expect(source.id).toBe(ids[0])
    expect(copy.geometry.points).toHaveLength(PATH.length)
    expect(copy.geometry.points[0]).not.toMatchObject({ x: 20, y: 20 })
    expect(copy.geometry.points.map((p) => p.justification)).toEqual(
      PATH.map((p) => p.justification),
    )
    expect(sidesOf(history, copy)).toEqual(sidesOf(history, source))
  })

  it('Join turns the joined items’ justifications into the segments’ own', () => {
    const { history, ids } = fixture([
      {
        points: [
          { x: 20, y: 20 },
          { x: 120, y: 20 },
        ],
        own: 'left',
      },
      // Runs toward the first one's end: joined the other way round, its Left is a Right.
      {
        points: [
          { x: 120, y: 120, justification: 'left' },
          { x: 120, y: 20 },
        ],
      },
      // The type's Center.
      {
        points: [
          { x: 120, y: 120 },
          { x: 190, y: 120 },
          { x: 190, y: 200, justification: 'right' },
        ],
      },
      // Reversed too: the item's Right becomes the joined item's Left, so it saves nothing.
      {
        points: [
          { x: 100, y: 200 },
          { x: 190, y: 200 },
        ],
        own: 'right',
      },
    ])
    const separate = ids.flatMap((id) => facePoints(bandOf(history, linearOf(history, id))))
    run(history, 'join', ids)
    expect(linears(history)).toHaveLength(1)
    const joined = linearOf(history, ids[0])
    expect(joined.overrides.justification).toBe('left')
    expect(joined.geometry.points).toEqual([
      { x: 20, y: 20 },
      { x: 120, y: 20, justification: 'right' },
      { x: 120, y: 120, justification: 'center' },
      { x: 190, y: 120, justification: 'center' },
      { x: 190, y: 200 },
      { x: 100, y: 200 },
    ])
    // The free ends of the joined band are where the items' ends were.
    const faces = facePoints(bandOf(history, joined))
    const ends = [key({ x: 20, y: 20 }), key({ x: 20, y: 10 }), key({ x: 100, y: 200 })]
    for (const point of ends) {
      expect(separate).toContain(point)
      expect(faces).toContain(point)
    }
  })

  it('Fillet and Chamfer keep the sides of the two segments at the corner', () => {
    const corner: PdfMeasureVertex[] = [
      { x: 0, y: 0, justification: 'left' },
      { x: 40, y: 0, justification: 'right' },
      { x: 40, y: 40 },
    ]
    for (const mode of ['fillet', 'chamfer'] as const)
      expect(filletCorner(corner, false, 1, mode, 5).map((p) => p.justification)).toEqual([
        'left',
        'left',
        'right',
        undefined,
      ])
    // A corner of segments without a value saves none.
    const plain = corner.map(({ x, y }) => ({ x, y }))
    for (const point of filletCorner(plain, false, 1, 'fillet', 5))
      expect('justification' in point).toBe(false)
  })

  it('Convert to and Duplicate as save no justification on the new points', () => {
    const { history, ids } = fixture([{ points: PATH, own: 'left' }])
    const markup = linearOf(history, ids[0]) as PdfMarkup
    for (const target of ['polyline', 'measure-polylength'] as const) {
      const converted = convertedGeometry(markup, target, 'duplicate')
      expect(converted).not.toBeNull()
      expect(JSON.stringify(converted)).not.toContain('justification')
    }
  })
})
