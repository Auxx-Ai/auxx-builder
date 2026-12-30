/**
 * pdf-linear-segment-values.md, package 1: what a segment may save, and normalizing. Nothing reads
 * `segment` for quantities yet.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from './document'
import type { PdfFieldValues } from './field'
import { fieldReferenceErrors } from './field-validation'
import { createMeasurementMarkup } from './factory'
import {
  hasLinearSegments,
  linearSegmentsOf,
  linearWithSegmentValues,
  normalizedLinearSegments,
  type PdfLinearMarkup,
  segmentFieldRefusal,
} from './linear-segments'
import type { PdfMeasurementKind, PdfMeasureVertex } from './measurement'
import { measurementGeometryErrors } from './measure-validation'
import { readPdfDocument, serializePdfDocument } from './serialization'

const at = (x: number, extra: Partial<PdfMeasureVertex> = {}): PdfMeasureVertex => ({
  x,
  y: 0,
  ...extra,
})
const seg = (id: string, heightMm = 900): Partial<PdfMeasureVertex> => ({
  segment: { id, fields: { 'input-height': heightMm } },
})

function linearOf(
  points: PdfMeasureVertex[],
  fields?: PdfLinearMarkup['fields'],
): Pick<PdfLinearMarkup, 'geometry' | 'fields'> {
  return { geometry: { points }, ...(fields ? { fields } : {}) }
}

const ids = (linear: Pick<PdfLinearMarkup, 'geometry'>) =>
  linearSegmentsOf(linear.geometry.points).map((segment) => segment?.id ?? '')

describe('normalizedLinearSegments', () => {
  it('returns the same object for a Linear without segments, and when nothing changes', () => {
    const plain = linearOf([at(0), at(100)])
    expect(normalizedLinearSegments(plain)).toBe(plain)
    const held = linearOf([at(0, seg('a')), at(100), at(200)])
    expect(normalizedLinearSegments(held)).toBe(held)
  })

  it('gives equal value sets one id, the first’s, however far apart', () => {
    const out = normalizedLinearSegments(
      linearOf([at(0, seg('a')), at(100), at(200, seg('b')), at(300)]),
    )
    expect(ids(out)).toEqual(['a', '', 'a'])
    expect(out.geometry.points[2].segment).toEqual(out.geometry.points[0].segment)
  })

  it('compares a choice by its name’s key and a list in any order', () => {
    const list = (id: string, names: string[]): Partial<PdfMeasureVertex> => ({
      segment: { id, fields: { phase: names } },
    })
    const out = normalizedLinearSegments(
      linearOf([
        at(0, list('a', ['East', 'West'])),
        at(100),
        at(200, list('b', ['west', 'east'])),
        at(300),
      ]),
    )
    expect(ids(out)).toEqual(['a', '', 'a'])
  })

  it('gives one id to one value set only: a second set under the id gets its own', () => {
    const out = normalizedLinearSegments(
      linearOf([at(0, seg('a', 900)), at(100, seg('a', 1500)), at(200), at(300)]),
    )
    expect(ids(out)).toEqual(['a', 'a-2', ''])
    expect(out.geometry.points[1].segment?.fields).toEqual({ 'input-height': 1500 })
  })

  it('drops a value equal to the Linear’s own, and a segment left empty', () => {
    const out = normalizedLinearSegments(
      linearOf(
        [
          at(0, { segment: { id: 'a', fields: { 'input-height': 900, phase: 'East' } } }),
          at(100, { segment: { id: 'b', fields: { 'input-height': 900 } } }),
          at(200, { segment: { id: 'c' } }),
          at(300),
          at(400),
        ],
        { 'input-height': 900 },
      ),
    )
    expect(ids(out)).toEqual(['a', '', '', ''])
    expect(out.geometry.points[0].segment?.fields).toEqual({ phase: 'East' })
    expect(out.fields).toEqual({ 'input-height': 900 })
  })

  it('folds a set every segment holds into the Linear’s own values, over them', () => {
    const out = normalizedLinearSegments(
      linearOf([at(0, seg('a')), at(100, seg('b')), at(200)], {
        'input-height': 3000,
        phase: 'East',
      }),
    )
    expect(hasLinearSegments(out.geometry.points)).toBe(false)
    expect(out.fields).toEqual({ 'input-height': 900, phase: 'East' })
    expect(out.geometry.points[0].segment).toBeUndefined()
  })

  it('folds a one-segment Linear with no own values, needing no document', () => {
    const out = normalizedLinearSegments(linearOf([at(0, seg('a')), at(100)]))
    expect(out.fields).toEqual({ 'input-height': 900 })
    expect(hasLinearSegments(out.geometry.points)).toBe(false)
  })

  it('does not fold two sets, or one set some segments do not hold', () => {
    const two = normalizedLinearSegments(
      linearOf([at(0, seg('a', 900)), at(100, seg('b', 1500)), at(200)]),
    )
    expect(ids(two)).toEqual(['a', 'b'])
    expect(two.fields).toBeUndefined()
    const part = normalizedLinearSegments(linearOf([at(0, seg('a')), at(100), at(200)]))
    expect(ids(part)).toEqual(['a', ''])
  })

  it('removes a segment on the last vertex, which starts none', () => {
    const out = normalizedLinearSegments(linearOf([at(0, seg('a')), at(100), at(200, seg('z', 7))]))
    expect(out.geometry.points[2].segment).toBeUndefined()
    expect(ids(out)).toEqual(['a', ''])
  })

  it('leaves edge values alone: a vertex holds both, independently', () => {
    const out = normalizedLinearSegments(
      linearOf([at(0, { ...seg('a'), fields: { 'input-height': 900 } }), at(100), at(200)], {
        'input-height': 900,
      }),
    )
    expect(ids(out)).toEqual(['', ''])
    expect(out.geometry.points[0].fields).toEqual({ 'input-height': 900 })
  })
})

describe('what a segment may save', () => {
  const geometryErrors = (kind: PdfMeasurementKind, geometry: Record<string, unknown>) =>
    measurementGeometryErrors(geometry, kind, 'The markup')

  it('accepts segments on a Linear beside edge values', () => {
    expect(
      geometryErrors('measure-polylength', {
        points: [at(0, { ...seg('a'), fields: { tag: ['x'] } }), at(100, seg('a')), at(200)],
      }),
    ).toEqual([])
  })

  it('refuses one on the last point, a bad id or shape, and two sets on one id', () => {
    const errors = (points: unknown[]) => geometryErrors('measure-polylength', { points })
    expect(errors([at(0), at(100, seg('a'))]).join()).toContain('last point')
    expect(errors([at(0, { segment: { id: '' } } as never), at(100)]).join()).toContain(
      'as an id and values',
    )
    expect(errors([at(0, { segment: { id: 'a', extra: 1 } } as never), at(100)]).join()).toContain(
      'as an id and values',
    )
    expect(errors([at(0, seg('a', 900)), at(100, seg('a', 1500)), at(200)]).join()).toContain(
      'two different value sets',
    )
  })

  it('refuses a segment on an Area or Perimeter', () => {
    for (const kind of ['measure-area', 'measure-perimeter'] as const)
      expect(
        geometryErrors(kind, {
          loops: [[at(0, seg('a')), { x: 100, y: 0 }, { x: 100, y: 100 }]],
        }).join(),
      ).toContain('only on a Linear')
  })

  function documentWith(fields: Record<string, unknown>): PdfDocument {
    const document = structuredClone(markupHistory([]).document)
    document.records.fields = [
      { id: 'height', name: 'Height', kind: 'length', order: 0 },
      { id: 'tag', name: 'Tag', kind: 'choice', order: 1, appliesTo: 'edges' },
      { id: 'locked', name: 'Locked', kind: 'number', order: 2, readOnly: true },
      { id: 'thick', name: 'Thickness', kind: 'length', order: 3, drawingReads: true },
      { id: 'input-waste', name: 'Waste', kind: 'number', order: 4 },
      {
        id: 'book-waste',
        name: 'Overage',
        kind: 'number',
        order: 5,
        templateLink: { bookId: 'b', templateId: 'input-waste' },
      },
    ] as never
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        author: 'Ann',
        geometry: { points: [at(0, { segment: { id: 'a', fields } as never }), at(100), at(200)] },
      },
      () => 'l',
    )
    document.records.markups.push(markup)
    return document
  }

  const errorsFor = (fields: Record<string, unknown>) =>
    fieldReferenceErrors(documentWith(fields).records).join(' ')

  it('takes an object field and Repeat', () => {
    expect(errorsFor({ height: 900 })).toBe('')
    expect(errorsFor({ 'field:repeat': 2 })).toBe('')
  })

  it('refuses unknown, measure, edge, read-only and drawing-read fields, and Waste', () => {
    expect(errorsFor({ nope: 1 })).toContain('unknown field')
    expect(errorsFor({ 'measure:length': 1 })).toContain('unknown field')
    expect(errorsFor({ tag: 'x' })).toContain('does not apply to objects')
    expect(errorsFor({ locked: 1 })).toContain('read-only')
    expect(errorsFor({ thick: 1 })).toContain('drawing reads')
    expect(errorsFor({ 'input-waste': 5 })).toContain('Waste stays')
    expect(errorsFor({ 'book-waste': 5 })).toContain('Waste stays')
  })

  it('says why in the words the Inspector will use', () => {
    expect(segmentFieldRefusal({ id: 'height', name: 'Height' })).toBeNull()
    expect(segmentFieldRefusal({ id: 'measure:area', name: 'Area' })).toContain('from the drawing')
  })

  it('saves and reads a document with segments as written', () => {
    const document = documentWith({ height: 900 })
    const read = readPdfDocument(JSON.parse(serializePdfDocument(document)))
    expect(read.status).toBe('ok')
    const markup = read.status === 'ok' ? read.document.records.markups[0] : null
    expect(
      markup && 'geometry' in markup && (markup.geometry as { points: unknown[] }).points[0],
    ).toMatchObject({ segment: { id: 'a', fields: { height: 900 } } })
  })
})

describe('linearWithSegmentValues (decision 8)', () => {
  const HEIGHT = 'input-height'
  const set =
    (value: number) =>
    (fields?: PdfFieldValues): PdfFieldValues => ({ ...fields, [HEIGHT]: value })
  const newId = () => 'new'
  const line = (...parts: (Partial<PdfMeasureVertex> | undefined)[]) =>
    linearOf([...parts.map((part, index) => at(index * 1000, part)), at(parts.length * 1000)])
  const ids = (linear: Pick<PdfLinearMarkup, 'geometry'>) =>
    linearSegmentsOf(linear.geometry.points).map((part) => part?.id ?? null)

  it('is the same object when nothing changes', () => {
    const linear = line(seg('a'), undefined, seg('a'))
    expect(linearWithSegmentValues(linear, [0, 2], set(900), newId)).toBe(linear)
    expect(linearWithSegmentValues(linear, [0], set(900), newId)).toBe(linear)
    expect(linearWithSegmentValues(linear, [1], (fields) => fields, newId)).toBe(linear)
  })

  it('keeps the id of a part edited whole, also when a partial pick lands on its values', () => {
    const linear = line(seg('p', 700), seg('w', 800), seg('p', 700))
    // `p` is picked in part and takes a new value with `w`, edited whole: the kept id is `w`.
    expect(ids(linearWithSegmentValues(linear, [0, 1], set(900), newId))).toEqual(['w', 'w', 'p'])
  })

  it('gives a partial pick a new id or the id of a part with its values', () => {
    const linear = line(seg('a', 700), seg('a', 700), seg('b', 800))
    expect(ids(linearWithSegmentValues(linear, [1], set(600), newId))).toEqual(['a', 'new', 'b'])
    expect(ids(linearWithSegmentValues(linear, [1], set(800), newId))).toEqual(['a', 'b', 'b'])
  })

  it('ignores an index that is not a segment', () => {
    const linear = line(undefined, undefined)
    const next = linearWithSegmentValues(linear, [1, 2, -1], set(600), newId)
    expect(ids(next)).toEqual([null, 'new'])
    expect(next.geometry.points[2].segment).toBeUndefined()
  })
})
