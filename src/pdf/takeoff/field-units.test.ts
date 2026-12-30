import { describe, expect, it } from 'vitest'
import type { PdfMeasureFormat } from '../model/calibration'
import {
  fieldBarMeasured,
  fieldOwnShownUnit,
  fieldShownText,
  formulaShownUnit,
  parseFieldShown,
  fieldUnitOptions,
  fieldUnitPatch,
  fieldUnitValue,
  measuredNumberHeld,
  measuredNumberShown,
} from './field-units'

const FORMAT = { areaUnit: 'ft2', volumeUnit: 'yd3' } as PdfMeasureFormat

describe('a number field’s Unit', () => {
  it('reads and writes each entry over quantity and unit', () => {
    expect(fieldUnitValue({})).toBe('none')
    expect(fieldUnitPatch('none')).toEqual({ quantity: undefined, unit: undefined })
    expect(fieldUnitPatch(fieldUnitValue({ quantity: 'volume' }))).toEqual({
      quantity: 'volume',
      unit: undefined,
    })
    expect(fieldUnitPatch(fieldUnitValue({ unit: 'lb' }))).toEqual({
      quantity: undefined,
      unit: 'lb',
    })
  })

  it('a measured quantity wins over a stale label', () => {
    expect(fieldUnitValue({ quantity: 'area', unit: 'lb' })).toBe('measured:area')
    expect(fieldUnitValue({ quantity: 'number', unit: 'lb' })).toBe('label:lb')
  })

  it('names the project’s units and offers the catalog', () => {
    const labels = fieldUnitOptions({}, FORMAT).map((option) => option.label)
    expect(labels).toContain('Area (ft²)')
    expect(labels).toContain('Volume (yd³)')
    expect(labels).toContain('lb · Pound')
    expect(labels).toContain('psi · Pounds per square inch')
  })

  it('keeps a typed unit as an entry of its own', () => {
    const values = fieldUnitOptions({ unit: 'bags' }, FORMAT)
    expect(values.at(-1)).toMatchObject({ value: 'label:bags', label: 'bags' })
    expect(
      fieldUnitOptions({ unit: 'lb' }, FORMAT).filter((o) => o.value === 'label:lb'),
    ).toHaveLength(1)
  })
})

describe('a measured number', () => {
  it('is typed in the project’s unit and held in mm² or mm³', () => {
    const held = measuredNumberHeld(25, 'volume', FORMAT)
    expect(held).toBeCloseTo(25 * 914.4 ** 3, 0)
    expect(measuredNumberShown(held, 'volume', FORMAT)).toBe(25)
    expect(measuredNumberShown(measuredNumberHeld(10, 'area', FORMAT), 'area', FORMAT)).toBe(10)
  })

  it('leaves a plain number and a count as they are', () => {
    expect(measuredNumberHeld(7, undefined, FORMAT)).toBe(7)
    expect(measuredNumberShown(7, 'count', FORMAT)).toBe(7)
  })
})

describe('a number as a row shows it', () => {
  const PROJECT = {
    length: { units: 'imperial', imperialDenominator: 16 },
    areaUnit: 'ft2',
    areaDecimals: 2,
    volumeUnit: 'ft3',
    volumeDecimals: 2,
  } as PdfMeasureFormat
  const METRIC = { ...PROJECT, length: { units: 'metric' }, areaUnit: 'm2' } as PdfMeasureFormat
  const FT3 = 304.8 ** 3

  it('reads a held volume in the project’s unit, not as cubic millimetres', () => {
    expect(fieldShownText(5581939461481.149, { kind: 'volume' }, PROJECT)).toBe('197124.33 ft³')
    expect(fieldShownText(FT3, { kind: 'volume' }, { ...PROJECT, volumeUnit: 'yd3' })).toBe(
      '0.04 yd³',
    )
  })

  it('holds what is typed in base numbers, a bare number in the project’s unit', () => {
    const volume = { kind: 'volume' } as const
    const held = (text: string) => {
      const parsed = parseFieldShown(text, volume, PROJECT)
      return parsed.ok ? parsed.value : Number.NaN
    }
    expect(held('200')).toBeCloseTo(200 * FT3, 3)
    expect(held('200 ft³')).toBeCloseTo(200 * FT3, 3)
    expect(held('2 cy')).toBeCloseTo(54 * FT3, 3)
    expect(parseFieldShown('2 sf', volume, PROJECT).ok).toBe(false)
    expect(parseFieldShown('25', { kind: 'area' }, PROJECT)).toMatchObject({ ok: true })
  })

  it('reads the unit of a formula’s result: its kind, or a compound built from its parts', () => {
    expect(formulaShownUnit({}, PROJECT)).toBeNull()
    expect(formulaShownUnit({ mm3: 1 }, PROJECT)).toEqual({ kind: 'volume' })
    expect(formulaShownUnit({ mm3: 1, mm2: -1 }, PROJECT)).toEqual({ kind: 'length' })
    const perVolume = formulaShownUnit({ mm2: 1, mm3: -1 }, PROJECT)
    expect(perVolume).toMatchObject({ kind: 'compound', label: 'SF/CY' })
    expect(formulaShownUnit({ mm2: 1, mm3: -1 }, METRIC)).toMatchObject({ label: 'm²/m³' })
  })

  it('takes a compound back as it reads, with or without its label', () => {
    const shown = { kind: 'compound', factor: 2, label: 'SF/CY' } as const
    expect(fieldShownText(1.5, shown, PROJECT)).toBe('3.00 SF/CY')
    expect(parseFieldShown('3.00 sf/cy', shown, PROJECT)).toEqual({ ok: true, value: 1.5 })
    expect(parseFieldShown('3', shown, PROJECT)).toEqual({ ok: true, value: 1.5 })
    expect(parseFieldShown('lots', shown, PROJECT).ok).toBe(false)
  })

  it('takes the shown unit from the field’s own quantity, and none from a label', () => {
    expect(fieldOwnShownUnit({ kind: 'length' })).toEqual({ kind: 'length' })
    expect(fieldOwnShownUnit({ kind: 'number', quantity: 'volume' })).toEqual({ kind: 'volume' })
    expect(fieldOwnShownUnit({ kind: 'number' })).toBeNull()
    expect(fieldOwnShownUnit({ kind: 'boolean' })).toBeNull()
  })

  it('gives the bar a reader only where it has none of its own', () => {
    expect(fieldBarMeasured({ kind: 'length' }, PROJECT)).toBeUndefined()
    expect(fieldBarMeasured({ kind: 'count' }, PROJECT)).toBeUndefined()
    expect(fieldBarMeasured(null, PROJECT)).toBeUndefined()
    expect(fieldBarMeasured({ kind: 'volume' }, PROJECT)?.text(FT3)).toBe('1.00 ft³')
  })
})
