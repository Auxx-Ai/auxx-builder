import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfCalibration } from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import {
  CUSTOM_SCALE_PRESET_ID,
  pdfScaleList,
  recentScales,
  savedScaleKey,
  scaleOfEntry,
  scaleSuggestions,
  viewportScale,
} from './scale-list'
import { scalesInLine } from './scale-text'

const viewport = (ratio: number | null, unit: string | null, ratioText: string | null = null) => ({
  name: null,
  bbox: null,
  ratio,
  unit,
  ratioText,
})

const calibration = (id: string, ratio: number, family: 'imperial' | 'metric'): PdfCalibration => ({
  id,
  pageId: 'page-1',
  region: null,
  ratio,
  source: { kind: 'preset', presetId: 'x' },
  format: defaultMeasureFormat(family),
})

describe('the Scale list (S2, S3)', () => {
  it('reads a viewport scale with the unit family of its units', () => {
    expect(viewportScale(viewport(48, 'ft'))).toEqual({
      ratio: 48,
      family: 'imperial',
      label: '1/4″ = 1′-0″',
    })
    expect(viewportScale(viewport(100, 'm'))).toEqual({
      ratio: 100,
      family: 'metric',
      label: '1:100',
    })
    expect(viewportScale(viewport(180, 'ft', '1 in = 15 ft'))?.label).toBe('1″ = 15′')
    expect(viewportScale(viewport(null, 'parsec', '1:50'))).toMatchObject({
      ratio: 50,
      family: 'metric',
    })
    expect(viewportScale(viewport(null, null, 'as noted'))).toBeNull()
  })

  it('suggests each scale once with every place it was found', () => {
    const text = [...scalesInLine('SCALE: 1/4" = 1\'-0"'), ...scalesInLine('DETAIL 1" = 1\'-0"')]
    const suggestions = scaleSuggestions(text, [viewport(48.0000001, 'ft'), viewport(100, 'm')])
    expect(suggestions.map((s) => [s.label, s.sources])).toEqual([
      ['1/4″ = 1′-0″', ['text', 'pdf-data']],
      ['1″ = 1′-0″', ['text']],
      ['1:100', ['pdf-data']],
    ])
  })

  it('lists Recent newest first, once per scale, and the units family first', () => {
    const { document } = markupHistory()
    document.records.calibrations = [
      calibration('a', 48, 'imperial'),
      calibration('b', 50, 'metric'),
      calibration('c', 48, 'imperial'),
    ]
    expect(recentScales(document).map((c) => c.id)).toEqual(['c', 'b'])
    const metric = pdfScaleList(document, [], 'metric')
    expect(metric.map((section) => section.label)).toEqual([
      'Recent',
      'Metric',
      'Architectural',
      'Engineering',
      null,
    ])
    expect(metric[0].entries.map((entry) => entry.label)).toEqual(['1/4″ = 1′-0″', '1:50'])
    expect(metric[1].entries[0].label).toBe('1:1')
  })

  it('gives a typed or suggested scale that is no preset the custom source', () => {
    const imperial = defaultMeasureFormat('imperial')
    const [suggested] = pdfScaleList(
      markupHistory().document,
      [{ ratio: 75, family: 'metric', label: '1:75', sources: ['text'] }],
      'imperial',
    )[0].entries
    const scale = scaleOfEntry(suggested, imperial)
    expect(scale?.ratio).toBe(75)
    expect(scale?.source).toEqual({ kind: 'preset', presetId: CUSTOM_SCALE_PRESET_ID })
    expect(scale?.format.length.units).toBe('metric')
  })

  it('lists Saved after Recent and before the presets; a saved row brings its own units', () => {
    const { document } = markupHistory()
    document.records.calibrations = [calibration('a', 48, 'imperial')]
    const metricFormat = { ...defaultMeasureFormat('metric'), areaDecimals: 3 }
    document.records.savedScales = [
      { id: 's1', name: 'Site plan', ratio: 500, format: metricFormat },
      { id: 's2', ratio: 96, format: defaultMeasureFormat('imperial') },
    ]
    const sections = pdfScaleList(document, [], 'imperial')
    expect(sections.map((section) => section.label)).toEqual([
      'Recent',
      'Saved',
      'Architectural',
      'Engineering',
      'Metric',
      null,
    ])
    expect(sections[1].entries.map((entry) => [entry.key, entry.label])).toEqual([
      [savedScaleKey('s1'), 'Site plan'],
      [savedScaleKey('s2'), '1/8″ = 1′-0″'],
    ])
    const scale = scaleOfEntry(sections[1].entries[0], defaultMeasureFormat('imperial'))
    expect(scale).toEqual({
      ratio: 500,
      source: { kind: 'preset', presetId: 'metric-500' },
      format: metricFormat,
    })
    document.records.savedScales = []
    expect(pdfScaleList(document, [], 'imperial').map((section) => section.label)).not.toContain(
      'Saved',
    )
  })
})
