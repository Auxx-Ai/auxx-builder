/**
 * Stacked fractions on PDF measurement labels (the length format's Fractions): every `n/d` a length
 * of the label writes (a dimension's value, a takeoff object's length quantities) is stacked, never
 * one of the label's own text or another reference; laid out stacked on the page and in the export,
 * and its bar drawn by both writers.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import type { FractionFormat } from '../../units/length'
import { drawnFractions, measurementDrawing } from '../export/measurement-drawing'
import { collectBatchItem } from '../markups/render/batch-model'
import {
  drawMeasurementBatch,
  measurementLook,
  measurementWholeLabelBox,
} from '../markups/render/measurements'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { resolveLabel } from './label'
import { measureValue, type PdfMeasureValue, stackedFractionsOf } from './scale'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48
const TWELVE_SIX_AND_A_HALF = 12 + 6.5 / 12

function fixture(fractionFormat?: FractionFormat): PdfDocument {
  let n = 0
  const doc = createPdfDocument(
    {
      assetId: 'd'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    },
    () => `id-${++n}`,
  )
  doc.pages[0].id = 'page-1'
  const format = defaultMeasureFormat('imperial')
  if (fractionFormat) format.length = { ...format.length, fractionFormat }
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format,
      },
      () => 'cal-1',
    ),
  ]
  return doc
}

function add<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  label?: string,
): PdfMeasurementMarkup {
  const markup = createMeasurementMarkup(
    doc,
    {
      kind,
      pageId: 'page-1',
      geometry,
      author: 'Test',
      at: '2026-11-03T12:00:00.000Z',
      ...(label ? { label } : {}),
    },
    () => kind,
  ) as PdfMeasurementMarkup
  doc.records.markups.push(markup)
  return markup
}

/** A dimension of `feet` real feet. */
const length = (doc: PdfDocument, feet: number, label?: string) =>
  add(
    doc,
    'measure-length',
    { a: { x: 10, y: 10 }, b: { x: 10 + feet * FT, y: 10 }, offsetMm: 5 },
    label,
  )

/** A Linear (takeoff) of `feet` real feet in one straight run. */
const linear = (doc: PdfDocument, feet: number, label?: string) =>
  add(
    doc,
    'measure-polylength',
    {
      points: [
        { x: 10, y: 10 },
        { x: 10 + feet * FT, y: 10 },
      ],
    },
    label,
  )

/** An Area (takeoff) `w` by `h` real feet. */
function area(doc: PdfDocument, w: number, h: number, label?: string) {
  const loop: Point2[] = [
    { x: 10, y: 10 },
    { x: 10 + w * FT, y: 10 },
    { x: 10 + w * FT, y: 10 + h * FT },
    { x: 10, y: 10 + h * FT },
  ]
  return add(doc, 'measure-area', { loops: [loop] }, label)
}

/** The stacked texts of `value`, as written in its lines. */
const stackedTexts = (value: PdfMeasureValue) =>
  (value.text.fractions?.spans ?? []).map((s) => value.text.lines[s.line].slice(s.start, s.end))

describe('resolveLabel lengths', () => {
  it('records where each length reference is written, after trimming', () => {
    const resolved = resolveLabel('  1/2 Gyp [value] [type]\n[value] ', (ref) =>
      ref.kind === 'value' ? { length: '10 1/2″' } : '3/4',
    )
    expect(resolved.lines).toEqual(['1/2 Gyp 10 1/2″ 3/4', '10 1/2″'])
    expect(resolved.lengths).toEqual([
      { line: 0, start: 8, end: 15 },
      { line: 1, start: 0, end: 7 },
    ])
    expect(resolveLabel('A [type]', () => 'V').lengths).toBeUndefined()
  })
})

describe('stackedFractionsOf', () => {
  const format = (fractionFormat: FractionFormat) => {
    const f = defaultMeasureFormat('imperial')
    f.length = { ...f.length, fractionFormat }
    return f
  }

  it('finds the fractions inside the lengths only', () => {
    const lines = ['1/2 Gyp 10 1/2″', '3′-1 3/4″']
    const lengths = [
      { line: 0, start: 8, end: 15 },
      { line: 1, start: 0, end: 9 },
    ]
    expect(stackedFractionsOf(lines, lengths, format('diagonal'))).toEqual({
      format: 'diagonal',
      spans: [
        { line: 0, start: 11, end: 14 },
        { line: 1, start: 5, end: 8 },
      ],
    })
    // Inline, no format, no lengths, lengths without a fraction: nothing stacks.
    expect(stackedFractionsOf(lines, lengths, format('inline'))).toBeNull()
    expect(stackedFractionsOf(lines, lengths, null)).toBeNull()
    expect(stackedFractionsOf(lines, undefined, format('horizontal'))).toBeNull()
    expect(
      stackedFractionsOf(['1/2 Gyp 10″'], [{ line: 0, start: 8, end: 11 }], format('horizontal')),
    ).toBeNull()
  })
})

describe('stacked fractions on a measurement label', () => {
  it('stays inline by default and stacks with the scale’s Fractions', () => {
    const inline = fixture()
    expect(
      measureValue(inline, length(inline, TWELVE_SIX_AND_A_HALF)).text.fractions,
    ).toBeUndefined()

    for (const format of ['diagonal', 'horizontal'] as const) {
      const doc = fixture(format)
      const value = measureValue(doc, length(doc, TWELVE_SIX_AND_A_HALF, '1/2 Gyp\nTYP [value]'))
      expect(value.text.lines).toEqual(['1/2 Gyp', 'TYP 12′-6 1/2″'])
      expect(value.text.fractions?.format).toBe(format)
      expect(value.text.fractions?.spans.map((s) => s.line)).toEqual([1])
      expect(stackedTexts(value)).toEqual(['1/2'])
    }
    // A whole value has nothing to stack.
    const whole = fixture('horizontal')
    expect(measureValue(whole, length(whole, 12)).text.fractions).toBeUndefined()
  })

  it('stacks a Linear’s length (its default label, Quantity 1)', () => {
    const doc = fixture('horizontal')
    const value = measureValue(doc, linear(doc, TWELVE_SIX_AND_A_HALF))
    expect(value.text.lines).toEqual(['12′-6 1/2″'])
    expect(stackedTexts(value)).toEqual(['1/2'])
  })

  it('stacks an Area’s perimeter (Quantity 2, a length), never its area', () => {
    const doc = fixture('diagonal')
    const value = measureValue(doc, area(doc, 10 + 0.5 / 12, 10, '[q:1]\n[q:2]'))
    expect(value.text.lines[1]).toBe('40′-1″')
    // 10′-0 1/2″ by 10′: perimeter 40′-1″, no fraction; area in decimals.
    expect(value.text.fractions).toBeUndefined()

    const doc2 = fixture('diagonal')
    const value2 = measureValue(doc2, area(doc2, 10 + 0.25 / 12, 10, '[q:1] · [q:2]'))
    expect(value2.text.lines).toEqual([expect.stringMatching(/ft² · 40′-0 1\/2″$/)])
    expect(stackedTexts(value2)).toEqual(['1/2'])
  })

  it('lays the page label out stacked: a narrower box than inline', () => {
    const width = (format?: FractionFormat) => {
      const doc = fixture(format)
      const markup = length(doc, TWELVE_SIX_AND_A_HALF)
      return measurementWholeLabelBox(markup, measurementLook(doc, markup))!.halfWidthMm
    }
    expect(width('horizontal')).toBeLessThan(width())
    expect(width('diagonal')).toBeLessThan(width())
  })

  it('draws the bar on the page and in the export (horizontal only), for dimensions and Linears', () => {
    for (const draw of [length, linear])
      for (const [format, bars] of [
        ['horizontal', 1],
        ['diagonal', 0],
        ['inline', 0],
      ] as const) {
        const doc = fixture(format)
        const markup = draw(doc, TWELVE_SIX_AND_A_HALF)
        const value = measureValue(doc, markup)
        const texts = measurementDrawing(markup, value).texts
        const rules = texts.flatMap((t) => t.layout.rules ?? [])
        expect(rules).toHaveLength(bars)
        const runs = texts.flatMap((t) => t.layout.lines.map((l) => l.text))
        expect(runs.includes('12′-6 1/2″')).toBe(format === 'inline')

        const item = collectBatchItem(markup.id, (out) =>
          drawMeasurementBatch(markup, measurementLook(doc, markup), out),
        )
        const textRuns = item.primitives.flatMap((p) => (p.kind === 'text' ? p.runs : []))
        expect(textRuns.some((r) => r.text === '12′-6 1/2″')).toBe(format === 'inline')
        // The bar is a line as thick as the layout's rule.
        const barLines = item.primitives.filter(
          (p) => p.kind === 'line' && rules[0] && Math.abs(p.widthMm - rules[0].thicknessMm) < 1e-9,
        )
        expect(barLines).toHaveLength(bars)
      }
  })

  it('moves the fractions past what the export leaves out of a prefix (⌒)', () => {
    const value = {
      text: {
        lines: ['A', '⌒ 10 1/2″'],
        fractions: { format: 'diagonal', spans: [{ line: 1, start: 5, end: 8 }] },
      },
    } as unknown as PdfMeasureValue
    expect(drawnFractions(value)).toEqual({
      format: 'diagonal',
      spans: [{ line: 1, start: 3, end: 6 }],
    })
    expect(drawnFractions(value, 1)?.spans).toEqual([{ line: 0, start: 3, end: 6 }])
    expect(drawnFractions(value, 2)).toBeNull()
  })
})
