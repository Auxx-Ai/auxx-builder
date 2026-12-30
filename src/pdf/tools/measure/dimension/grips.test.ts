import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { markupHistory } from '../../../commands/test-fixtures'
import type { PdfDocument } from '../../../model/document'
import { createMeasurementMarkup } from '../../../model/factory'
import type { PdfMarkup, PdfMarkupOfKind } from '../../../model/markup'
import { lengthWitnessStarts } from '../../../measure/length-witness'
import { measureLengthString } from './geometry'
import {
  MEASURE_SEGMENT_DETACH_NOTE,
  MEASURE_WITNESS_DETACH_NOTE,
  measureDetachNote,
  measureDimensionGripEdit,
  measureLineGripAlign,
  measureLineGripSnapAt,
} from './grips'
import { pdfDimensionSnapDistanceMm } from '../../../model/dimension-snap-distance'

type Length = PdfMarkupOfKind<'measure-length'>
type LengthGeometry = Length['geometry']

function documentOf(segments: Record<string, LengthGeometry>): PdfDocument {
  const document = markupHistory().document
  for (const [id, geometry] of Object.entries(segments)) {
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        { kind: 'measure-length', pageId: 'page-1', geometry, author: 'Ann' },
        () => id,
      ) as PdfMarkup,
    )
  }
  return document
}

const segment = (ax: number, bx: number, more: Partial<LengthGeometry> = {}): LengthGeometry => ({
  a: { x: ax, y: 20 },
  b: { x: bx, y: 20 },
  offsetMm: 10,
  ...more,
})

/** Three segments on y = 20 from x 10 to x 100, the line 10 mm above. */
const threeSegments = () =>
  documentOf({ m1: segment(10, 40), m2: segment(40, 70), m3: segment(70, 100) })

const byId = (document: PdfDocument, id: string) =>
  document.records.markups.find((m) => m.id === id) as Length

/** `document` with `edited` written over its records, as the commit does. */
const applied = (document: PdfDocument, edited: PdfMarkup[]): PdfDocument => ({
  ...document,
  records: {
    ...document.records,
    markups: document.records.markups.map((m) => edited.find((e) => e.id === m.id) ?? m),
  },
})

const edit = (
  document: PdfDocument,
  id: string,
  key: Parameters<typeof measureDimensionGripEdit>[2],
  point: Point2,
  detach?: boolean,
) =>
  measureDimensionGripEdit(
    document,
    byId(document, id),
    key,
    point,
    detach === undefined ? {} : { detach },
  )

const stringIds = (document: PdfDocument, id: string) => measureLengthString(document, id)?.ids

describe('Measure grips: Alt detach (DS-A7)', () => {
  it('the line grip moves only the selected segment, which leaves the string', () => {
    const document = documentOf({ m1: segment(10, 40), m2: segment(40, 70) })
    const edited = edit(document, 'm2', 'line', { x: 50, y: 45 }, true)!
    expect(edited.map((m) => m.id)).toEqual(['m2'])
    expect((edited[0] as Length).geometry).toEqual({
      ...byId(document, 'm2').geometry,
      offsetMm: 25,
    })
    const after = applied(document, edited)
    expect(stringIds(after, 'm2')).toEqual(['m2'])
    expect(stringIds(after, 'm1')).toEqual(['m1'])
  })

  it('an end segment leaving by its line keeps the neighbors one string', () => {
    const document = threeSegments()
    const after = applied(document, edit(document, 'm1', 'line', { x: 20, y: 50 }, true)!)
    expect(stringIds(after, 'm1')).toEqual(['m1'])
    expect(stringIds(after, 'm2')).toEqual(['m2', 'm3'])
  })

  it('a shared witness moves only the selected end, freely, and the neighbor keeps its point', () => {
    const document = threeSegments()
    const edited = edit(document, 'm1', 'witness-1', { x: 35, y: 28 }, true)!
    expect(edited.map((m) => m.id)).toEqual(['m1'])
    const { a, b } = (edited[0] as Length).geometry
    expect(a).toEqual({ x: 10, y: 20 })
    // Off the line: not slid back onto it.
    expect(b).toEqual({ x: 35, y: 28 })
    const after = applied(document, edited)
    expect(byId(after, 'm2').geometry.a).toEqual({ x: 40, y: 20 })
    expect(stringIds(after, 'm1')).toEqual(['m1'])
    expect(stringIds(after, 'm2')).toEqual(['m2', 'm3'])
  })

  it('picks the selected end on a witness whichever segment is selected', () => {
    const document = threeSegments()
    const edited = edit(document, 'm2', 'witness-1', { x: 35, y: 28 }, true)!
    expect(edited.map((m) => m.id)).toEqual(['m2'])
    expect((edited[0] as Length).geometry.a).toEqual({ x: 35, y: 28 })
    expect((edited[0] as Length).geometry.b).toEqual({ x: 70, y: 20 })
  })

  it('leaves the string when the end moves along the line too', () => {
    const document = documentOf({ m1: segment(10, 40), m2: segment(40, 70) })
    const after = applied(document, edit(document, 'm1', 'witness-1', { x: 30, y: 20 }, true)!)
    expect(stringIds(after, 'm1')).toEqual(['m1'])
    expect(stringIds(after, 'm2')).toEqual(['m2'])
  })

  it('gives no edit for a witness of the string that is not on the selected segment', () => {
    const document = threeSegments()
    expect(edit(document, 'm1', 'witness-3', { x: 90, y: 30 }, true)).toBeNull()
    expect(measureDetachNote(document, byId(document, 'm1'), 'witness-3')).toBeNull()
    // Without Alt the same grip moves the two segments that hold it.
    expect(edit(document, 'm1', 'witness-2', { x: 60, y: 30 })!.map((m) => m.id)).toEqual([
      'm2',
      'm3',
    ])
  })

  it('refuses a detached end landing on the segment’s other end', () => {
    const document = threeSegments()
    expect(edit(document, 'm1', 'witness-1', { x: 10, y: 20 }, true)).toBeNull()
  })

  it('does not fold-check a detached end, as it no longer belongs to the string', () => {
    const document = threeSegments()
    const edited = edit(document, 'm1', 'witness-1', { x: 85, y: 20 }, true)!
    expect((edited[0] as Length).geometry.b).toEqual({ x: 85, y: 20 })
  })

  it('names the note for a string only', () => {
    const document = documentOf({
      m1: segment(10, 40),
      m2: segment(40, 70),
      lone: segment(10, 60, { a: { x: 10, y: 90 }, b: { x: 60, y: 90 } }),
    })
    const m1 = byId(document, 'm1')
    expect(measureDetachNote(document, m1, 'line')).toBe(MEASURE_SEGMENT_DETACH_NOTE)
    expect(measureDetachNote(document, m1, 'witness-1')).toBe(MEASURE_WITNESS_DETACH_NOTE)
    const lone = byId(document, 'lone')
    expect(measureDetachNote(document, lone, 'line')).toBeNull()
    expect(measureDetachNote(document, lone, 'witness-0')).toBeNull()
  })
})

describe('Measure grips: without Alt', () => {
  it('keeps the whole string on the line grip and the sliding witness', () => {
    const document = threeSegments()
    for (const detach of [undefined, false]) {
      expect(edit(document, 'm2', 'line', { x: 0, y: 45 }, detach)!.map((m) => m.id)).toEqual([
        'm1',
        'm2',
        'm3',
      ])
      const edited = edit(document, 'm1', 'witness-1', { x: 30, y: 25 }, detach)!
      expect(edited.map((m) => m.id)).toEqual(['m1', 'm2'])
      expect((edited[0] as Length).geometry.b).toEqual({ x: 30, y: 20 })
      expect((edited[1] as Length).geometry.a).toEqual({ x: 30, y: 20 })
      expect(stringIds(applied(document, edited), 'm1')).toEqual(['m1', 'm2', 'm3'])
    }
    expect(edit(document, 'm1', 'witness-1', { x: 80, y: 20 })).toBeNull()
  })

  it('a lone Length behaves the same with and without detach', () => {
    const document = documentOf({ lone: segment(10, 60) })
    const point = { x: 80, y: 40 }
    expect(edit(document, 'lone', 'witness-1', point, true)).toEqual(
      edit(document, 'lone', 'witness-1', point),
    )
    expect(edit(document, 'lone', 'line', point, true)).toEqual(
      edit(document, 'lone', 'line', point),
    )
  })
})

describe('Measure grips: witness starts (DS9)', () => {
  const witnessed = { witnessAMm: 3, witnessBMm: -4 }

  it('a lone Length’s moved end clears its value and the other end stays on the same direction', () => {
    const document = documentOf({ lone: segment(10, 60, witnessed) })
    const before = lengthWitnessStarts(byId(document, 'lone').geometry)
    const g = (edit(document, 'lone', 'witness-1', { x: 90, y: 20 })![0] as Length).geometry
    expect(g.witnessBMm).toBeUndefined()
    expect('witnessBMm' in g).toBe(false)
    expect(g.witnessAMm).toBe(3)
    const starts = lengthWitnessStarts(g)
    expect(starts.a).toEqual(before.a)
    expect(starts.b).toEqual({ x: 90, y: 20 })
  })

  it('a moved end that turns the direction keeps the other end’s value and `offsetMm`', () => {
    const document = documentOf({ lone: segment(10, 60, witnessed) })
    const g = (edit(document, 'lone', 'witness-0', { x: 10, y: 80 })![0] as Length).geometry
    expect('witnessAMm' in g).toBe(false)
    expect(g.witnessBMm).toBe(-4)
    expect(g.offsetMm).toBe(10)
  })

  it('a detached end clears only its own value', () => {
    const document = documentOf({ m1: segment(10, 40, witnessed), m2: segment(40, 70, witnessed) })
    const g = (edit(document, 'm1', 'witness-1', { x: 35, y: 28 }, true)![0] as Length).geometry
    expect('witnessBMm' in g).toBe(false)
    expect(g.witnessAMm).toBe(3)
  })

  it('a witness sliding along a string’s line keeps its value', () => {
    const document = documentOf({ m1: segment(10, 40, witnessed), m2: segment(40, 70, witnessed) })
    const [m1, m2] = edit(document, 'm1', 'witness-1', { x: 30, y: 25 })! as Length[]
    expect(m1.geometry).toMatchObject(witnessed)
    expect(m2.geometry).toMatchObject(witnessed)
  })
})

describe('Measure grips: the line grip snaps (DLS-A4)', () => {
  /** A two-segment string on y = 20 (line at y 30) and a lone dimension on y = 60 (line at y 70). */
  const twoStrings = () =>
    documentOf({
      m1: segment(10, 40),
      m2: segment(40, 70),
      other: { a: { x: 20, y: 60 }, b: { x: 50, y: 60 }, offsetMm: 10 },
    })
  const snapFor = (document: PdfDocument, id: string) =>
    measureLineGripSnapAt({ document, pageId: 'page-1', mmPerPixel: 0.1 }, byId(document, id))!
  const align = (document: PdfDocument, id: string, point: Point2, detach = false) =>
    measureLineGripAlign(document, byId(document, id), point, snapFor(document, id), {
      toleranceMm: 1,
      detach,
    })
  const lineY = (edited: PdfMarkup[]) =>
    edited.map((m) => {
      const g = (m as Length).geometry
      return g.a.y + g.offsetMm
    })

  it('lands the whole string on another dimension’s line', () => {
    const document = twoStrings()
    const aligned = align(document, 'm1', { x: 30, y: 70.6 })!
    expect(aligned.alignment.kind).toBe('line')
    expect(aligned.point.y).toBeCloseTo(70, 6)
    const edited = measureDimensionGripEdit(document, byId(document, 'm1'), 'line', aligned.point)!
    expect(edited.map((m) => m.id)).toEqual(['m1', 'm2'])
    for (const y of lineY(edited)) expect(y).toBeCloseTo(70, 6)
    // The guide covers the other dimension and the string.
    expect(Math.min(aligned.alignment.guide.start.x, aligned.alignment.guide.end.x)).toBeCloseTo(10)
    expect(Math.max(aligned.alignment.guide.start.x, aligned.alignment.guide.end.x)).toBeCloseTo(70)
  })

  it('lands on a row one Snap distance beside an overlapping dimension, with a tie', () => {
    const document = twoStrings()
    const spacing = pdfDimensionSnapDistanceMm(document, byId(document, 'm1').typeId)
    const aligned = align(document, 'm1', { x: 30, y: 70 - spacing + 0.4 })!
    expect(aligned.alignment.kind).toBe('row')
    expect(aligned.point.y).toBeCloseTo(70 - spacing, 6)
    expect(aligned.alignment.tie!.start.y).toBeCloseTo(70, 6)
    expect(aligned.alignment.tie!.end.y).toBeCloseTo(70 - spacing, 6)
  })

  it('leaves out the dragged string’s own segments, but not a detached segment’s neighbors', () => {
    const document = twoStrings()
    // Near its own line (y 30) and nothing else: no snap.
    expect(align(document, 'm1', { x: 30, y: 30.4 })).toBeNull()
    // Detached, m1 may land back on m2's line.
    const back = align(document, 'm1', { x: 30, y: 30.4 }, true)!
    expect(back.alignment.kind).toBe('line')
    expect(back.point.y).toBeCloseTo(30, 6)
  })

  it('keeps the cursor when nothing is near', () => {
    expect(align(twoStrings(), 'm1', { x: 30, y: 50 })).toBeNull()
  })
})
