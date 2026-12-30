/**
 * The string commands of a Linear dimension: Select string, Continue ends, Merge and Split with
 * their refusals, and segments drawn against the string.
 */
import { lengthContinueEnds } from '../tools/measure/dimension/geometry'
import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMarkupOfKind } from '../model/markup'
import type { PdfMeasureLengthGeometry } from '../model/measurement'
import { measureLengthString } from '../tools/measure/dimension/geometry'
import {
  DIMENSION_STRING_MESSAGES as M,
  dimensionStringReasons,
  dimensionStringTarget,
  mergeLengths,
  mergeLengthStringMutation,
  mergeLengthsMutation,
  selectStringIds,
  wholeLengthString,
  splitLength,
  splitLengthMutation,
} from './dimension-strings'
import { runPdfCommand } from './history'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { markupHistory } from './test-fixtures'

const TYPES = markupHistory([]).document

const length = (
  id: string,
  ax: number,
  bx: number,
  extra: Partial<PdfMeasureLengthGeometry> = {},
  markup: Partial<PdfMarkupOfKind<'measure-length'>> = {},
): PdfMarkupOfKind<'measure-length'> => ({
  ...(createMeasurementMarkup(
    TYPES,
    {
      kind: 'measure-length',
      pageId: 'page-1',
      author: 'Ann',
      geometry: { a: { x: ax, y: 10 }, b: { x: bx, y: 10 }, offsetMm: 8, ...extra },
    },
    () => id,
  ) as PdfMarkupOfKind<'measure-length'>),
  ...markup,
})

const history = (markups: PdfMarkup[]) => {
  const h = markupHistory(markups)
  return h
}
const doc = (markups: PdfMarkup[]) => history(markups).document
const refusal = (result: { status: string; message?: string }) => result.message
const byId = (h: ReturnType<typeof history>, id: string) =>
  h.document.records.markups.find((m) => m.id === id) as PdfMarkupOfKind<'measure-length'>

describe('Select string and Continue', () => {
  const three = () => doc([length('a', 10, 20), length('b', 20, 30), length('c', 30, 40)])

  it('selects the other segments of the strings the selection touches', () => {
    expect(selectStringIds(three(), ['b'])).toEqual(['b', 'a', 'c'])
    expect(selectStringIds(three(), ['c', 'a'])).toEqual(['c', 'a', 'b'])
    expect(selectStringIds(doc([length('a', 10, 20), length('z', 50, 60)]), ['a'])).toEqual(['a'])
  })

  it('offers Continue at that end of the string only; a middle segment offers neither', () => {
    const document = three()
    expect(lengthContinueEnds(document, 'a')).toEqual(['start'])
    expect(lengthContinueEnds(document, 'b')).toEqual([])
    expect(lengthContinueEnds(document, 'c')).toEqual(['end'])
    expect(lengthContinueEnds(doc([length('a', 10, 20)]), 'a')).toEqual(['start', 'end'])
    expect(lengthContinueEnds(document, 'nothing')).toEqual([])
  })

  it('gives each command its reason for the selection', () => {
    const document = three()
    expect(dimensionStringReasons(document, ['a'])).toEqual({
      selectString: null,
      continueStart: null,
      continueEnd: M.notAtEnd,
      split: null,
      merge: M.merge,
    })
    expect(dimensionStringReasons(document, ['a', 'b']).merge).toBeNull()
    expect(dimensionStringReasons(document, ['a', 'b']).split).toBe(M.selectOne)
    expect(dimensionStringReasons(document, ['a', 'c']).merge).toBe(M.merge)
    expect(dimensionStringReasons(document, ['a', 'b', 'c']).selectString).toBe(M.noOthers)
    const locked = doc([length('a', 10, 20, {}, { locked: true })])
    expect(dimensionStringReasons(locked, ['a']).split).toBe(LOCKED_MARKUP_MESSAGE)
    expect(dimensionStringReasons(locked, ['a']).continueEnd).toBe(LOCKED_MARKUP_MESSAGE)
  })
})

describe('a whole string selected (dimension-string-selection.md, DL5, DL6)', () => {
  const three = () => doc([length('a', 10, 20), length('b', 20, 30), length('c', 30, 40)])

  it('is every segment of one string, in any order; part of one, or one segment, is not', () => {
    const document = three()
    expect(wholeLengthString(document, ['b', 'c', 'a'])).toEqual(['a', 'b', 'c'])
    expect(wholeLengthString(document, ['a', 'b'])).toBeNull()
    expect(wholeLengthString(document, ['a'])).toBeNull()
    expect(wholeLengthString(document, ['a', 'b', 'c', 'z'])).toBeNull()
  })

  it('continues at its ends, merges, and leaves Split to one segment', () => {
    const document = three()
    const reasons = dimensionStringReasons(document, ['b', 'a', 'c'])
    expect(reasons.continueStart).toBeNull()
    expect(reasons.continueEnd).toBeNull()
    expect(reasons.merge).toBeNull()
    expect(reasons.split).toBe(M.pickOne)
    expect(dimensionStringTarget(document, ['b', 'a', 'c'], 'continueStart')).toBe('a')
    expect(dimensionStringTarget(document, ['b', 'a', 'c'], 'continueEnd')).toBe('c')
    expect(dimensionStringTarget(document, ['b', 'a', 'c'], 'split')).toBeNull()
    // After Tab, one segment: as before.
    expect(dimensionStringTarget(document, ['b'], 'split')).toBe('b')
    expect(dimensionStringReasons(document, ['b']).split).toBeNull()
  })

  it('refuses Continue at a locked end and Merge with a locked segment', () => {
    const document = doc([
      length('a', 10, 20, {}, { locked: true }),
      length('b', 20, 30),
      length('c', 30, 40),
    ])
    const reasons = dimensionStringReasons(document, ['a', 'b', 'c'])
    expect(reasons.continueStart).toBe(LOCKED_MARKUP_MESSAGE)
    expect(reasons.continueEnd).toBeNull()
    expect(reasons.merge).toBe(LOCKED_MARKUP_MESSAGE)
  })

  it('merges into one segment from the outer witnesses in one undo step', () => {
    const h = history([length('a', 10, 20), length('b', 20, 30), length('c', 30, 40)])
    let kept = ''
    runPdfCommand(h, mergeLengthStringMutation(['c', 'a', 'b'], { onMerged: (id) => (kept = id) }))
    expect(kept).toBe('a')
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a'])
    expect(byId(h, 'a').geometry.a.x).toBe(10)
    expect(byId(h, 'a').geometry.b.x).toBe(40)
    h.undo()
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('Merge', () => {
  it('gives one segment from the outer witnesses; the first along the string keeps its id', () => {
    const document = doc([
      length('b', 20, 30, { witnessBMm: -4 }),
      length('a', 10, 20, { witnessAMm: 3 }, { labelText: 'first' }),
    ])
    const result = mergeLengths(document, 'b', 'a')
    expect(result).toMatchObject({ status: 'ok', removedId: 'b' })
    if (result.status !== 'ok') return
    expect(result.kept.id).toBe('a')
    expect(result.kept.labelText).toBe('first')
    expect(result.kept.geometry).toEqual({
      a: { x: 10, y: 10 },
      b: { x: 30, y: 10 },
      offsetMm: 8,
      witnessAMm: 3,
      witnessBMm: -4,
    })
  })

  it('flips the start of a witness taken from a segment of the other sense', () => {
    // `b` runs against the string: its witness start is on the other side of its own a → b.
    const document = doc([
      length('a', 10, 20, { witnessAMm: 3 }),
      length('b', 30, 20, { offsetMm: -8, witnessAMm: 5 }),
    ])
    expect(measureLengthString(document, 'a')?.ids).toEqual(['a', 'b'])
    const result = mergeLengths(document, 'a', 'b')
    if (result.status !== 'ok') throw new Error('refused')
    expect(result.kept.geometry).toEqual({
      a: { x: 10, y: 10 },
      b: { x: 30, y: 10 },
      offsetMm: 8,
      witnessAMm: 3,
      witnessBMm: -5,
    })
  })

  it('keeps the sense of a keeper that runs against the string', () => {
    const document = doc([
      length('a', 20, 10, { offsetMm: -8, witnessBMm: 3 }),
      length('b', 20, 30, { offsetMm: 8, witnessBMm: 5 }),
    ])
    const result = mergeLengths(document, 'b', 'a')
    if (result.status !== 'ok') throw new Error('refused')
    expect(result.kept.id).toBe('a')
    expect(result.kept.geometry).toEqual({
      a: { x: 30, y: 10 },
      b: { x: 10, y: 10 },
      offsetMm: -8,
      witnessAMm: -5,
      witnessBMm: 3,
    })
  })

  it('refuses a gap, another line, a locked segment and a seam piece', () => {
    expect(refusal(mergeLengths(doc([length('a', 10, 20), length('b', 21, 30)]), 'a', 'b'))).toBe(
      M.merge,
    )
    expect(
      refusal(
        mergeLengths(doc([length('a', 10, 20), length('b', 20, 30, { offsetMm: 9 })]), 'a', 'b'),
      ),
    ).toBe(M.merge)
    expect(refusal(mergeLengths(doc([length('a', 10, 20)]), 'a', 'a'))).toBe(M.merge)
    expect(
      refusal(
        mergeLengths(
          doc([length('a', 10, 20, {}, { locked: true }), length('b', 20, 30)]),
          'a',
          'b',
        ),
      ),
    ).toBe(LOCKED_MARKUP_MESSAGE)
    expect(
      refusal(
        mergeLengths(
          doc([length('a', 10, 20, {}, { seamItemId: 's' }), length('b', 20, 30)]),
          'a',
          'b',
        ),
      ),
    ).toBe(M.seam)
  })

  it('is one undo step and appends the removed comments', () => {
    const comment = { id: 'c', author: 'A', text: 'Check', createdAt: '2026-11-03T00:00:00.000Z' }
    const h = history([length('a', 10, 20), length('b', 20, 30, {}, { comments: [comment] })])
    let kept = ''
    runPdfCommand(h, mergeLengthsMutation('a', 'b', { onMerged: (id) => (kept = id) }))
    expect(kept).toBe('a')
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a'])
    expect(byId(h, 'a').comments).toEqual([comment])
    h.undo()
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a', 'b'])
    expect(byId(h, 'a').geometry.b.x).toBe(20)
  })
})

describe('Split', () => {
  const newId = () => 'new'

  it('gives two pieces sharing the new witness; the first keeps the id', () => {
    const typed = length(
      'a',
      10,
      30,
      { witnessAMm: 3, witnessBMm: -4 },
      { labelText: 'kept', overrides: { style: { strokeColor: '#0000ff' } } },
    )
    const result = splitLength(doc([typed]), 'a', { x: 18, y: 10 }, 6, { newId })
    if (result.status !== 'ok') throw new Error('refused')
    expect(result.kept.id).toBe('a')
    expect(result.kept.labelText).toBe('kept')
    expect(result.kept.geometry).toEqual({
      a: { x: 10, y: 10 },
      b: { x: 18, y: 10 },
      offsetMm: 8,
      witnessAMm: 3,
      witnessBMm: 6,
    })
    expect(result.added.id).toBe('new')
    expect(result.added.geometry).toEqual({
      a: { x: 18, y: 10 },
      b: { x: 30, y: 10 },
      offsetMm: 8,
      witnessAMm: 6,
      witnessBMm: -4,
    })
    expect(result.added).toMatchObject({
      typeId: typed.typeId,
      overrides: typed.overrides,
      style: typed.style,
      layerId: typed.layerId,
      statusId: typed.statusId,
      comments: [],
    })
    expect(result.added.labelText).toBeUndefined()
  })

  it('projects the point onto the witness line', () => {
    const result = splitLength(doc([length('a', 10, 30)]), 'a', { x: 18, y: 70 }, 0, { newId })
    if (result.status !== 'ok') throw new Error('refused')
    expect(result.kept.geometry.b).toEqual({ x: 18, y: 10 })
    expect(result.kept.geometry.witnessBMm).toBeUndefined()
  })

  it('on a segment against the string, the piece first along the string keeps the id', () => {
    const document = doc([length('a', 30, 10, { offsetMm: -8, witnessAMm: 2, witnessBMm: 3 })])
    const result = splitLength(document, 'a', { x: 18, y: 10 }, 6, { newId })
    if (result.status !== 'ok') throw new Error('refused')
    // Each piece keeps the sense of the record, so its signs mean what they meant.
    expect(result.kept.geometry).toEqual({
      a: { x: 18, y: 10 },
      b: { x: 10, y: 10 },
      offsetMm: -8,
      witnessAMm: 6,
      witnessBMm: 3,
    })
    expect(result.added.geometry).toEqual({
      a: { x: 30, y: 10 },
      b: { x: 18, y: 10 },
      offsetMm: -8,
      witnessAMm: 2,
      witnessBMm: 6,
    })
  })

  it('refuses outside the span and at a witness, each with its reason', () => {
    const document = doc([length('a', 10, 30)])
    const at = (x: number) => refusal(splitLength(document, 'a', { x, y: 10 }, 0))
    expect(at(5)).toBe(M.outside)
    expect(at(35)).toBe(M.outside)
    expect(at(10)).toBe(M.atWitness)
    expect(at(30)).toBe(M.atWitness)
    expect(at(20)).toBeUndefined()
    expect(
      refusal(
        splitLength(doc([length('a', 10, 30, {}, { locked: true })]), 'a', { x: 20, y: 10 }, 0),
      ),
    ).toBe(LOCKED_MARKUP_MESSAGE)
    expect(
      refusal(
        splitLength(doc([length('a', 10, 30, {}, { seamItemId: 's' })]), 'a', { x: 20, y: 10 }, 0),
      ),
    ).toBe(M.seam)
  })

  it('is one undo step, makes a string, and the new piece follows in the draw order', () => {
    const h = history([length('a', 10, 30), length('z', 50, 60)])
    let pieces: readonly string[] = []
    runPdfCommand(
      h,
      splitLengthMutation('a', { x: 20, y: 10 }, 0, { newId, onSplit: (ids) => (pieces = ids) }),
    )
    expect(pieces).toEqual(['a', 'new'])
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a', 'new', 'z'])
    expect(measureLengthString(h.document, 'a')?.ids).toEqual(['a', 'new'])
    h.undo()
    expect(h.document.records.markups.map((m) => m.id)).toEqual(['a', 'z'])
    expect(byId(h, 'a').geometry.b.x).toBe(30)
  })
})
