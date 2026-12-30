import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCALE,
  distinctScalePresetGroupsFor,
  distinctScalePresetsFor,
  parseScale,
  SCALE_PRESETS,
  scaleLabel,
} from './scale'

describe('view scales', () => {
  it('lists the presets of each group as model mm per paper mm, largest scale first', () => {
    for (const [group, presets] of Object.entries(SCALE_PRESETS)) {
      const ratios = presets.map((p) => p.ratio)
      expect(ratios.length, group).toBeGreaterThan(0)
      expect(ratios.every((ratio) => ratio > 0)).toBe(true)
      expect(ratios, group).toEqual([...ratios].sort((a, b) => a - b))
      expect(new Set(ratios).size, group).toBe(ratios.length)
    }
    expect(SCALE_PRESETS.architectural.map((p) => p.ratio)).toContain(DEFAULT_SCALE.imperial)
    expect(SCALE_PRESETS.metric.map((p) => p.ratio)).toContain(DEFAULT_SCALE.metric)
  })

  it('keeps the saved ids of the earlier presets (views and calibrations reference them)', () => {
    const ids = new Set(Object.values(SCALE_PRESETS).flatMap((group) => group.map((p) => p.id)))
    for (const id of [
      'arch-4',
      'arch-8',
      'arch-12',
      'arch-16',
      'arch-24',
      'arch-32',
      'arch-48',
      'arch-64',
      'arch-96',
      'arch-128',
      'arch-192',
      'eng-10',
      'eng-20',
      'eng-30',
      'eng-40',
      'eng-50',
      'metric-5',
      'metric-10',
      'metric-20',
      'metric-25',
      'metric-50',
      'metric-100',
      'metric-200',
    ])
      expect(ids.has(id), id).toBe(true)
  })

  it("lists one preset per ratio for lists keyed by ratio, the units' group kept", () => {
    const imperial = distinctScalePresetsFor('imperial')
    expect(imperial.find((p) => p.ratio === 1)?.label).toBe('12″ = 1′-0″')
    expect(imperial.filter((p) => p.ratio === 1)).toHaveLength(1)
    const metric = distinctScalePresetsFor('metric')
    expect(metric.find((p) => p.ratio === 2)?.label).toBe('1:2')
    expect(new Set(metric.map((p) => p.ratio)).size).toBe(metric.length)
    const ratios = new Set(
      Object.values(SCALE_PRESETS).flatMap((group) => group.map((p) => p.ratio)),
    )
    expect(metric).toHaveLength(ratios.size)
    const groups = distinctScalePresetGroupsFor('metric')
    expect(groups.map((g) => g.group)).toEqual(['metric', 'architectural', 'engineering'])
    expect(groups[1].presets[0].id).toBe('arch-4')
    expect(scaleLabel(1, 'metric')).toBe('1:1')
    expect(scaleLabel(1, 'imperial')).toBe('12″ = 1′-0″')
    expect(scaleLabel(2400, 'imperial')).toBe('1″ = 200′')
  })

  it('labels presets by units and custom ratios as 1:n', () => {
    expect(scaleLabel(48, 'imperial')).toBe('1/4″ = 1′-0″')
    expect(scaleLabel(50, 'metric')).toBe('1:50')
    expect(scaleLabel(120, 'imperial')).toBe('1″ = 10′')
    expect(scaleLabel(37.5, 'metric')).toBe('1:37.5')
  })

  it('parses labels, ratios and imperial shorthand', () => {
    expect(parseScale('1/4" = 1\'-0"', 'imperial')).toEqual({ ok: true, ratio: 48 })
    expect(parseScale('1/4″ = 1′-0″', 'metric')).toEqual({ ok: true, ratio: 48 })
    expect(parseScale('1-1/2" = 1\'-0"', 'imperial')).toEqual({ ok: true, ratio: 8 })
    expect(parseScale('1" = 10\'', 'imperial')).toEqual({ ok: true, ratio: 120 })
    expect(parseScale('1:50', 'imperial')).toEqual({ ok: true, ratio: 50 })
    expect(parseScale('1/8', 'imperial')).toEqual({ ok: true, ratio: 96 })
    expect(parseScale('75', 'metric')).toEqual({ ok: true, ratio: 75 })
    for (const bad of ['', '0', '1:0', 'abc', '1/0'])
      expect(parseScale(bad, 'imperial').ok).toBe(false)
  })
})
