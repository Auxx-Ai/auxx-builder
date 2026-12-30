/**
 * Condition swatches: applying one, recognizing it, and the swatch a new condition starts with.
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import { DEFAULT_MARKUP_STYLE, type PdfMarkupFont } from '../model/markup'
import type { PdfMarkupType } from '../model/markup-type'
import type { PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import {
  applyConditionSwatch,
  applySwatchColors,
  CONDITION_SWATCHES,
  conditionSwatchOf,
  giveBandFill,
  markupTypeSwatchColors,
  markupTypeSwatchOf,
  markupTypeSwatchStyle,
  nextConditionSwatch,
  nextMarkupTypeSwatch,
  nextMeasurementTypeSwatch,
  SWATCH_OPACITY,
  swatchStyle,
  swatchOfColors,
  usedMarkupTypeColors,
  usedMeasurementTypeColors,
} from './swatches'

const callFont = (): PdfMarkupFont => structuredClone(DEFAULT_MARKUP_STYLE.callout.font!)

const [first, second, third] = CONDITION_SWATCHES

const type = (kind: PdfMeasurementKind, swatch?: (typeof CONDITION_SWATCHES)[number]) => {
  const t = { ...defaultMeasurementType(kind), id: `t${Math.random()}` }
  if (swatch) applyConditionSwatch(t, swatch)
  return t
}

const doc = (types: PdfMeasurementType[]) =>
  ({ records: { measurementTypes: types } }) as unknown as Pick<PdfDocument, 'records'>

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

describe('CONDITION_SWATCHES', () => {
  it('holds distinct lowercase colors whose text reads on white', () => {
    expect(new Set(CONDITION_SWATCHES.map((s) => s.stroke)).size).toBe(CONDITION_SWATCHES.length)
    for (const s of CONDITION_SWATCHES) {
      for (const color of [s.stroke, s.fill, s.text]) expect(color).toMatch(/^#[0-9a-f]{6}$/)
      expect(1.05 / (luminance(s.text) + 0.05)).toBeGreaterThanOrEqual(4.5)
      expect(luminance(s.text)).toBeLessThan(luminance(s.stroke))
    }
  })
})

describe('applyConditionSwatch', () => {
  it('sets border, fill and text of an area', () => {
    const area = type('measure-area', second)
    expect(area.style.strokeColor).toBe(second.stroke)
    expect(area.style.fillColor).toBe(second.fill)
    expect(area.textColor).toBe(second.text)
  })

  it('sets a Linear’s fill too, so Draw as › Band finds it', () => {
    const linear = type('measure-polylength', second)
    expect(linear.style.strokeColor).toBe(second.stroke)
    expect(linear.style.fillColor).toBe(second.fill)
    expect(linear.textColor).toBe(second.text)
  })

  it('leaves a count unfilled', () => {
    expect(type('measure-count', second).style.fillColor).toBeNull()
  })
})

describe('conditionSwatchOf', () => {
  it('finds the swatch of a condition’s colors', () => {
    expect(conditionSwatchOf(type('measure-area', third))).toBe(third)
    expect(conditionSwatchOf(type('measure-count', third))).toBe(third)
  })

  it('finds none once a color is changed by hand', () => {
    const area = type('measure-area', third)
    area.textColor = '#000000'
    expect(conditionSwatchOf(area)).toBeUndefined()
    expect(conditionSwatchOf(type('measure-area'))).toBeUndefined()
  })
})

describe('a swatch’s opacities (pdf-fill-opacity.md, `FO-2`)', () => {
  it('sets a full line and a soft fill only where the type has a fill', () => {
    expect(SWATCH_OPACITY).toEqual({ line: 1, fill: 0.4 })
    const area = defaultMeasurementType('measure-area')
    applyConditionSwatch(area, second)
    expect(area.style).toMatchObject({ opacity: 1, fillOpacity: 0.4 })
    const count = defaultMeasurementType('measure-count')
    count.style.opacity = 0.5
    count.style.fillOpacity = 0.7
    applyConditionSwatch(count, second)
    expect(count.style).toMatchObject({ fillColor: null, opacity: 0.5, fillOpacity: 0.7 })
  })

  it('gives a band a full border over a soft fill, even with no fill or a line at 50 %', () => {
    const band = defaultMeasurementType('measure-polylength')
    band.drawAs = 'band'
    band.style.opacity = 0.5
    applyConditionSwatch(band, second)
    expect(band.style).toMatchObject({
      strokeColor: second.stroke,
      fillColor: second.fill,
      opacity: 1,
      fillOpacity: 0.4,
    })
  })

  it('keeps the line’s opacity on a Linear drawn as a line', () => {
    const linear = defaultMeasurementType('measure-polylength')
    linear.style.opacity = 0.5
    applyConditionSwatch(linear, second)
    expect(linear.style).toMatchObject({ fillColor: second.fill, opacity: 0.5, fillOpacity: 0.4 })
  })

  it('gives a copy with no fill the soft fill, and keeps a copied fill’s opacity', () => {
    const plain = defaultMeasurementType('measure-polylength')
    applySwatchColors(plain, second)
    expect(plain.style).toMatchObject({ fillColor: second.fill, fillOpacity: 0.4 })
    const filled = defaultMeasurementType('measure-area')
    filled.style.fillOpacity = 0.2
    applySwatchColors(filled, second)
    expect(filled.style.fillOpacity).toBe(0.2)
  })

  it('fills a band with its swatch’s fill, else its line color, softly; a fill stays', () => {
    const swatched = defaultMeasurementType('measure-polylength')
    swatched.style.strokeColor = second.stroke
    swatched.textColor = second.text
    giveBandFill(swatched)
    expect(swatched.style).toMatchObject({ fillColor: second.fill, fillOpacity: 0.4 })
    const custom = defaultMeasurementType('measure-polylength')
    custom.style.strokeColor = '#123456'
    giveBandFill(custom)
    expect(custom.style).toMatchObject({ fillColor: '#123456', fillOpacity: 0.4 })
    custom.style.fillColor = '#654321'
    custom.style.fillOpacity = 0.9
    giveBandFill(custom)
    expect(custom.style).toMatchObject({ fillColor: '#654321', fillOpacity: 0.9 })
  })

  it('leaves the opacity of a type with no fill, as a highlighter at 50 %', () => {
    expect(swatchStyle(second, false)).toEqual({ strokeColor: second.stroke })
    for (const kind of ['highlighter', 'text-markup'] as const) {
      const fillless = markupType(kind, { opacity: 0.5 })
      Object.assign(fillless.style, markupTypeSwatchStyle(fillless, second))
      expect(fillless.style).toEqual({ strokeColor: second.stroke, opacity: 0.5 })
    }
  })

  it('matches on colors alone: changing an opacity keeps the swatch picked', () => {
    const area = defaultMeasurementType('measure-area')
    applyConditionSwatch(area, second)
    area.style.opacity = 0.3
    area.style.fillOpacity = 0.9
    expect(conditionSwatchOf(area)).toBe(second)
  })

  it('gives a copy colors of its own and leaves its opacities', () => {
    const copy = defaultMeasurementType('measure-area')
    copy.style.opacity = 0.8
    copy.style.fillOpacity = 0.1
    applySwatchColors(copy, second)
    expect(copy.style).toMatchObject({
      strokeColor: second.stroke,
      fillColor: second.fill,
      opacity: 0.8,
      fillOpacity: 0.1,
    })
  })
})

describe('nextConditionSwatch', () => {
  it('takes the first swatch no condition uses', () => {
    expect(nextConditionSwatch(doc([]))).toBe(first)
    expect(nextConditionSwatch(doc([type('measure-area', first)]))).toBe(second)
    expect(
      nextConditionSwatch(doc([type('measure-area', first), type('measure-polylength', third)])),
    ).toBe(second)
  })

  it('counts conditions only, matching colors in any case', () => {
    const shouted = type('measure-area')
    shouted.style.strokeColor = first.stroke.toUpperCase()
    expect(nextConditionSwatch(doc([shouted]))).toBe(second)
    expect(nextConditionSwatch(doc([type('measure-length', first)]))).toBe(first)
  })

  it('goes round in turn once every swatch is used', () => {
    const all = CONDITION_SWATCHES.map((s) => type('measure-area', s))
    expect(nextConditionSwatch(doc(all))).toBe(first)
    expect(nextConditionSwatch(doc([...all, type('measure-area', first)]))).toBe(second)
  })
})

// ── TD19: markup types and measurement types of the other kinds ──────────────────────────────

const markupType = (
  kind: PdfMarkupType['kind'],
  style: PdfMarkupType['style'] = {},
  id = `m${Math.random()}`,
): PdfMarkupType => ({ id, kind, name: id, style })

describe('markup type swatches (TD19)', () => {
  it('reads border, fill where set and font color for text kinds', () => {
    expect(markupTypeSwatchColors(markupType('line', { strokeColor: '#123456' }))).toEqual({
      stroke: '#123456',
      fill: null,
      text: null,
    })
    const box = markupTypeSwatchColors(markupType('text-box', { fillColor: '#eeeeee' }))
    expect(box.fill).toBe('#eeeeee')
    expect(box.text).toMatch(/^#/)
  })

  it('sets fill only where the type has one and the font color only for text kinds', () => {
    const line = markupType('line')
    expect(markupTypeSwatchStyle(line, second)).toEqual({ strokeColor: second.stroke })
    const filled = markupType('rectangle', { fillColor: '#ff0000' })
    expect(markupTypeSwatchStyle(filled, second)).toEqual({
      strokeColor: second.stroke,
      fillColor: second.fill,
      opacity: 1,
      fillOpacity: 0.4,
    })
    // A pick fills a kind that can be filled, even when the type has no fill yet.
    expect(markupTypeSwatchStyle(markupType('polygon'), second)).toEqual({
      strokeColor: second.stroke,
      fillColor: second.fill,
      opacity: 1,
      fillOpacity: 0.4,
    })
    expect(markupTypeSwatchStyle(markupType('polygon'), second, false)).toEqual({
      strokeColor: second.stroke,
    })
    const callout = markupType('callout', { font: { ...callFont(), sizePt: 14 } })
    const style = markupTypeSwatchStyle(callout, second)
    expect(style.strokeColor).toBe(second.stroke)
    expect(style.fillColor).toBe(second.fill)
    expect(style.font?.color).toBe(second.text)
    expect(style.font?.sizePt).toBe(14)
  })

  it('recognizes a swatch; an unfilled, textless type on its border alone', () => {
    const cloud = markupType('cloud')
    Object.assign(cloud.style, markupTypeSwatchStyle(cloud, third))
    expect(markupTypeSwatchOf(cloud)).toBe(third)
    const box = markupType('text-box', { fillColor: '#ffffff' })
    Object.assign(box.style, markupTypeSwatchStyle(box, third))
    expect(markupTypeSwatchOf(box)).toBe(third)
    box.style.fillColor = '#000000'
    expect(markupTypeSwatchOf(box)).toBeUndefined()
  })

  it('starts a new type on the first swatch no type of its kind uses', () => {
    const records = {
      markupTypes: [
        markupType('line', { strokeColor: first.stroke.toUpperCase() }, 'a'),
        markupType('cloud', { strokeColor: second.stroke }, 'b'),
      ],
    }
    expect(nextMarkupTypeSwatch(records, 'line')).toBe(second)
    expect(nextMarkupTypeSwatch(records, 'cloud')).toBe(first)
    expect([...usedMarkupTypeColors(records, 'line', 'a')]).toEqual([])
  })
})

describe('measurement type swatches (TD19)', () => {
  it('starts a new type on the first swatch no type of its kind uses', () => {
    const angle = type('measure-angle', first)
    const length = type('measure-length', second)
    expect(nextMeasurementTypeSwatch(doc([angle, length]), 'measure-angle')).toBe(second)
    expect(nextMeasurementTypeSwatch(doc([angle, length]), 'measure-length')).toBe(first)
    expect(usedMeasurementTypeColors(doc([angle, length]), 'measure-angle', angle.id).size).toBe(0)
  })

  it('matches an unfilled type on border and text', () => {
    expect(
      swatchOfColors({ stroke: third.stroke, fill: null, text: third.text.toUpperCase() }),
    ).toBe(third)
    expect(swatchOfColors({ stroke: third.stroke, fill: null, text: '#000000' })).toBeUndefined()
  })
})
