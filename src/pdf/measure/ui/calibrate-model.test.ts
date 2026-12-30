import { describe, expect, it } from 'vitest'
import { markupHistory } from '../../commands/test-fixtures'
import { runPdfCommand } from '../../commands/history'
import { saveScaleMutation } from '../../commands/saved-scales'
import { defaultMeasureFormat } from '../../model/factory'
import { rectangleOutline } from '../regions'
import { scaleAt } from '../scale'
import {
  calibrateDialogMutation,
  calibrateDialogSetup,
  formatFamily,
  changeUnitsMutation,
  dialogSavedScale,
  dialogScalePreview,
  formatForPreset,
  formatWithPrecision,
  formatWithUnits,
  precisionOptions,
  precisionValue,
  presetOptions,
  scaleChoiceMutation,
  scalesTableRows,
  valuesForEntry,
} from './calibrate-model'
import { pdfScaleList, scaleListEntry } from '../scale-list'

const imperial = defaultMeasureFormat('imperial')

function documentWithRegion() {
  const history = markupHistory()
  const setupRegion = calibrateDialogSetup(history.document, {
    kind: 'scale-region',
    pageId: 'page-1',
    outline: rectangleOutline({ x: 10, y: 10 }, { x: 50, y: 50 }),
    name: 'Region 1',
  })
  if (!setupRegion.ok) throw new Error(setupRegion.error)
  const built = calibrateDialogMutation(history.document, setupRegion.setup, {
    ...setupRegion.setup.initial,
    presetId: 'arch-12',
  })
  if (!built.ok) throw new Error(built.error)
  expect(runPdfCommand(history, built.mutation).status).toBe('committed')
  return history
}

describe('setup', () => {
  it('starts a first two-point calibration on the page scale in the default family', () => {
    const { document } = markupHistory()
    const result = calibrateDialogSetup(
      document,
      { kind: 'calibrate-points', pageId: 'page-1', a: { x: 0, y: 0 }, b: { x: 6.35, y: 0 } },
      'metric',
    )
    if (!result.ok) throw new Error()
    expect(result.setup.target).toEqual({ kind: 'page' })
    expect(result.setup.initial.method).toBe('points')
    expect(result.setup.initial.format).toEqual(defaultMeasureFormat('metric'))
    expect(result.setup.initial.presetId).toBe('metric-50')
    expect(result.setup.canApplyToPages).toBe(true)
  })

  it('targets the region the first point lies in', () => {
    const history = documentWithRegion()
    const region = history.document.records.calibrations[0]
    const result = calibrateDialogSetup(history.document, {
      kind: 'calibrate-points',
      pageId: 'page-1',
      a: { x: 20, y: 20 },
      b: { x: 30, y: 20 },
    })
    if (!result.ok) throw new Error()
    expect(result.setup.target).toEqual({
      kind: 'region',
      calibrationId: region.id,
      name: 'Region 1',
    })
    expect(result.setup.current?.id).toBe(region.id)
    expect(result.setup.initial.presetId).toBe('arch-12')
  })

  it('offers no Apply to for a new region and refuses a gone scale', () => {
    const { document } = markupHistory()
    const result = calibrateDialogSetup(document, {
      kind: 'scale-region',
      pageId: 'page-1',
      outline: rectangleOutline({ x: 0, y: 0 }, { x: 10, y: 10 }),
      name: 'Region 1',
    })
    expect(result.ok && result.setup.canApplyToPages).toBe(false)
    expect(result.ok && result.setup.initial.method).toBe('preset')
    expect(calibrateDialogSetup(document, { kind: 'recalibrate', calibrationId: 'x' }).ok).toBe(
      false,
    )
  })
})

describe('submit', () => {
  it('calibrates by two points on a range of pages in one step', () => {
    const history = markupHistory()
    const result = calibrateDialogSetup(history.document, {
      kind: 'calibrate-points',
      pageId: 'page-1',
      a: { x: 0, y: 0 },
      b: { x: 6.35, y: 0 },
    })
    if (!result.ok) throw new Error()
    const values = { ...result.setup.initial, realMm: 304.8 }
    expect(dialogScalePreview(result.setup, values)).toBe('1/4″ = 1′-0″')
    const built = calibrateDialogMutation(history.document, result.setup, {
      ...values,
      applyTo: { kind: 'range', text: '1-2' },
    })
    if (!built.ok) throw new Error(built.error)
    expect(runPdfCommand(history, built.mutation).status).toBe('committed')
    expect(scaleAt(history.document, 'page-2', { x: 1, y: 1 })?.ratio).toBeCloseTo(48, 9)
    history.undo()
    expect(history.document.records.calibrations).toEqual([])
  })

  it('refuses a missing real length and a bad range before running', () => {
    const { document } = markupHistory()
    const result = calibrateDialogSetup(document, {
      kind: 'calibrate-points',
      pageId: 'page-1',
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
    })
    if (!result.ok) throw new Error()
    expect(calibrateDialogMutation(document, result.setup, result.setup.initial).ok).toBe(false)
    expect(
      calibrateDialogMutation(document, result.setup, {
        ...result.setup.initial,
        realMm: 100,
        applyTo: { kind: 'range', text: '7' },
      }).ok,
    ).toBe(false)
  })

  it('adds a new region with its preset', () => {
    const history = documentWithRegion()
    const [region] = history.document.records.calibrations
    expect(region.region?.name).toBe('Region 1')
    expect(region.ratio).toBe(12)
    expect(region.source).toEqual({ kind: 'preset', presetId: 'arch-12' })
  })
})

describe('units and precision', () => {
  it('lists the current family first', () => {
    expect(presetOptions('metric')[0].id).toBe('metric-1')
    expect(presetOptions('imperial')[0].id).toBe('arch-1')
  })

  it('changes units within a family and resets across families', () => {
    const feet = formatWithUnits(imperial, 'feet')
    expect(feet.length.units).toBe('feet')
    expect(feet.areaUnit).toBe('ft2')
    const meters = formatWithUnits(imperial, 'meters')
    expect(meters.length.units).toBe('meters')
    expect(meters.areaUnit).toBe('m2')
    expect(formatForPreset(imperial, { id: 'metric-50', ratio: 50, label: '1:50' }).areaUnit).toBe(
      'm2',
    )
  })

  it('offers the precision of the units', () => {
    expect(precisionValue(imperial)).toBe('16')
    expect(precisionOptions(imperial).map((o) => o.value)).toContain('64')
    const fine = formatWithPrecision(imperial, '32')
    expect(fine.length.imperialDenominator).toBe(32)
    const decimal = formatWithPrecision(formatWithUnits(imperial, 'feet'), '3')
    expect(decimal.length.decimalPlaces).toBe(3)
    expect(precisionValue(decimal)).toBe('3')
  })
})

describe('Scales dialog', () => {
  it('lists page scales before regions by page, and changes units', () => {
    const history = documentWithRegion()
    const page = calibrateDialogSetup(history.document, { kind: 'choose-scale', pageId: 'page-1' })
    if (!page.ok) throw new Error()
    const built = calibrateDialogMutation(history.document, page.setup, page.setup.initial)
    if (!built.ok) throw new Error(built.error)
    runPdfCommand(history, built.mutation)
    const rows = scalesTableRows(history.document)
    expect(rows.map((row) => [row.page, row.name, row.scale, row.units])).toEqual([
      ['1', 'Page scale', '1/4″ = 1′-0″', 'Feet and inches'],
      ['1', 'Region 1', '1″ = 1′-0″', 'Feet and inches'],
    ])
    runPdfCommand(history, changeUnitsMutation(history.document, rows[1].id, 'metric'))
    expect(scalesTableRows(history.document)[1].units).toBe('Millimeters')
  })
})

describe("Calibrate's Scale list (S1, S2)", () => {
  const entryOf = (document: ReturnType<typeof markupHistory>['document'], key: string) => {
    const entry = scaleListEntry(pdfScaleList(document, [], 'imperial'), key)
    if (!entry) throw new Error(key)
    return entry
  }

  it('calibrates the page scale at once as one undo step', () => {
    const history = markupHistory()
    const built = scaleChoiceMutation(
      history.document,
      { pageId: 'page-1', point: { x: 100, y: 100 } },
      entryOf(history.document, 'preset:arch-48'),
      { kind: 'this' },
    )
    if (!built.ok) throw new Error(built.error)
    expect(built.pageIds).toEqual(['page-1'])
    expect(runPdfCommand(history, built.mutation).status).toBe('committed')
    const [scale] = history.document.records.calibrations
    expect(scale).toMatchObject({ pageId: 'page-1', region: null, ratio: 48 })
    expect(scale.source).toEqual({ kind: 'preset', presetId: 'arch-48' })
    history.undo()
    expect(history.document.records.calibrations).toEqual([])
  })

  it('calibrates the region under the point, and the page scale of every chosen page', () => {
    const history = documentWithRegion()
    const region = history.document.records.calibrations[0]
    const inside = scaleChoiceMutation(
      history.document,
      { pageId: 'page-1', point: { x: 20, y: 20 } },
      entryOf(history.document, 'preset:arch-24'),
      { kind: 'this' },
    )
    if (!inside.ok) throw new Error(inside.error)
    runPdfCommand(history, inside.mutation)
    expect(history.document.records.calibrations.find((c) => c.id === region.id)?.ratio).toBe(24)
    expect(history.document.records.calibrations).toHaveLength(1)
    const all = scaleChoiceMutation(
      history.document,
      { pageId: 'page-1', point: { x: 150, y: 150 } },
      entryOf(history.document, 'preset:metric-50'),
      { kind: 'all' },
    )
    if (!all.ok) throw new Error(all.error)
    runPdfCommand(history, all.mutation)
    expect(scaleAt(history.document, 'page-2', { x: 1, y: 1 })?.ratio).toBe(50)
    // A metric preset shows metric units.
    expect(scaleAt(history.document, 'page-2', { x: 1, y: 1 })?.format.length.units).toBe('metric')
    expect(scaleAt(history.document, 'page-1', { x: 20, y: 20 })?.ratio).toBe(24)
  })

  it('refuses Custom… (the dialog asks) and a bad page range', () => {
    const { document } = markupHistory()
    expect(
      scaleChoiceMutation(document, { pageId: 'page-1' }, entryOf(document, 'custom'), {
        kind: 'this',
      }).ok,
    ).toBe(false)
    expect(
      scaleChoiceMutation(document, { pageId: 'page-1' }, entryOf(document, 'preset:arch-48'), {
        kind: 'range',
        text: '9',
      }).ok,
    ).toBe(false)
  })

  it('offers Recent scales of this PDF and repeats one with its units', () => {
    const history = markupHistory()
    const first = scaleChoiceMutation(
      history.document,
      { pageId: 'page-2' },
      entryOf(history.document, 'preset:metric-50'),
      { kind: 'this' },
    )
    if (!first.ok) throw new Error(first.error)
    runPdfCommand(history, first.mutation)
    const recent = pdfScaleList(history.document, [], 'imperial')[0]
    expect(recent.label).toBe('Recent')
    expect(recent.entries.map((entry) => entry.label)).toEqual(['1:50'])
    const again = scaleChoiceMutation(history.document, { pageId: 'page-1' }, recent.entries[0], {
      kind: 'this',
    })
    if (!again.ok) throw new Error(again.error)
    runPdfCommand(history, again.mutation)
    const page1 = scaleAt(history.document, 'page-1', { x: 1, y: 1 })
    expect(page1?.ratio).toBe(50)
    expect(page1?.source).toEqual({ kind: 'preset', presetId: 'metric-50' })
    expect(page1?.format.length.units).toBe('metric')
  })

  it('starts the dialog from the bar on Custom… with its Apply to', () => {
    const { document } = markupHistory()
    const result = calibrateDialogSetup(document, {
      kind: 'choose-scale',
      pageId: 'page-1',
      custom: true,
      applyTo: { kind: 'all' },
    })
    if (!result.ok) throw new Error(result.error)
    expect(result.setup.initial.method).toBe('custom')
    expect(result.setup.initial.applyTo).toEqual({ kind: 'all' })
  })

  it('starts on the scale found on the page, never over the page’s own', () => {
    const history = markupHistory()
    const open = (found?: { ratio: number; family: 'imperial' | 'metric'; label: string }) => {
      const result = calibrateDialogSetup(
        history.document,
        { kind: 'choose-scale', pageId: 'page-1', ...(found ? { found } : {}) },
        'metric',
      )
      if (!result.ok) throw new Error(result.error)
      return result.setup
    }
    const quarter = { ratio: 48, family: 'imperial', label: '1/4″ = 1′-0″' } as const
    // Millimeters shown in the app: the sheet's 1/4″ still wins, in its own units.
    const setup = open(quarter)
    expect(dialogScalePreview(setup, setup.initial)).toBe('1/4″ = 1′-0″')
    expect(formatFamily(setup.initial.format)).toBe('imperial')
    // One that is no preset is typed in.
    const odd = open({ ratio: 180, family: 'imperial', label: '1″ = 15′' })
    expect(dialogScalePreview(odd, odd.initial)).toBe('1″ = 15′')
    // Nothing found: the person's units.
    expect(formatFamily(open().initial.format)).toBe('metric')
    const built = calibrateDialogMutation(history.document, setup, setup.initial)
    if (!built.ok) throw new Error(built.error)
    runPdfCommand(history, built.mutation)
    const again = open({ ratio: 50, family: 'metric', label: '1:50' })
    expect(dialogScalePreview(again, again.initial)).toBe('1/4″ = 1′-0″')
  })

  it('takes a typed scale such as 1″ = 15′ or 1:75', () => {
    const history = markupHistory()
    const result = calibrateDialogSetup(history.document, {
      kind: 'choose-scale',
      pageId: 'page-1',
      custom: true,
    })
    if (!result.ok) throw new Error(result.error)
    const values = { ...result.setup.initial, customText: '1″ = 15′' }
    expect(dialogScalePreview(result.setup, values)).toBe('1″ = 15′')
    const built = calibrateDialogMutation(history.document, result.setup, values)
    if (!built.ok) throw new Error(built.error)
    runPdfCommand(history, built.mutation)
    const [scale] = history.document.records.calibrations
    expect(scale.ratio).toBe(180)
    expect(scale.source).toEqual({ kind: 'preset', presetId: 'custom' })
    // Reopened, the typed scale shows as Custom….
    const again = calibrateDialogSetup(history.document, {
      kind: 'recalibrate',
      calibrationId: scale.id,
    })
    expect(again.ok && again.setup.initial).toMatchObject({
      method: 'custom',
      customText: '1″ = 15′',
    })
    // 1:75 is metric; a typed listed scale saves the preset.
    const metric = { ...values, customText: '1:75' }
    expect(dialogScalePreview(result.setup, metric)).toBe('1:75')
    expect(calibrateDialogMutation(history.document, result.setup, metric).ok).toBe(true)
    const listed = calibrateDialogMutation(history.document, result.setup, {
      ...values,
      customText: '1/4" = 1\'-0"',
    })
    if (!listed.ok) throw new Error(listed.error)
    runPdfCommand(history, listed.mutation)
    expect(history.document.records.calibrations[0].source).toEqual({
      kind: 'preset',
      presetId: 'arch-48',
    })
    expect(
      calibrateDialogMutation(history.document, result.setup, { ...values, customText: 'big' }).ok,
    ).toBe(false)
  })

  it('puts Suggested on top and Custom… last; picking a suggested scale selects its preset', () => {
    const { document } = markupHistory()
    const result = calibrateDialogSetup(
      document,
      { kind: 'choose-scale', pageId: 'page-1' },
      'imperial',
      [
        { ratio: 48, family: 'imperial', label: '1/4″ = 1′-0″', sources: ['text'] },
        { ratio: 180, family: 'imperial', label: '1″ = 15′', sources: ['text', 'pdf-data'] },
      ],
    )
    if (!result.ok) throw new Error(result.error)
    const { scaleList, initial } = result.setup
    expect(scaleList.map((section) => section.label)).toEqual([
      'Suggested',
      'Architectural',
      'Engineering',
      'Metric',
      null,
    ])
    expect(scaleList[0].entries[1]).toMatchObject({
      label: '1″ = 15′',
      note: 'text on this sheet · PDF scale data',
    })
    expect(scaleList.at(-1)?.entries).toEqual([{ kind: 'custom', key: 'custom', label: 'Custom…' }])
    expect(valuesForEntry(initial, scaleList[0].entries[0])).toMatchObject({
      method: 'preset',
      presetId: 'arch-48',
    })
    expect(valuesForEntry(initial, scaleList[0].entries[1])).toMatchObject({
      method: 'custom',
      customText: '1″ = 15′',
    })
  })
})

describe('Save this scale (pdf-templates.md T6)', () => {
  it('saves the dialog’s scale with its units, then offers to remove it', () => {
    const history = markupHistory()
    const opened = calibrateDialogSetup(history.document, {
      kind: 'choose-scale',
      pageId: 'page-1',
    })
    if (!opened.ok) throw new Error(opened.error)
    const values = { ...opened.setup.initial, presetId: 'arch-48' }
    const first = dialogSavedScale(history.document, opened.setup, values)
    expect(first).toEqual({ ratio: 48, format: imperial, savedId: null })
    if (!first) return
    expect(runPdfCommand(history, saveScaleMutation(first)).status).toBe('committed')
    // Saving calibrates nothing.
    expect(history.document.records.calibrations).toEqual([])
    const saved = history.document.records.savedScales[0]
    expect(dialogSavedScale(history.document, opened.setup, values)?.savedId).toBe(saved.id)
    const reopened = calibrateDialogSetup(history.document, {
      kind: 'choose-scale',
      pageId: 'page-1',
    })
    if (!reopened.ok) throw new Error(reopened.error)
    const savedSection = reopened.setup.scaleList.find((section) => section.label === 'Saved')
    expect(savedSection?.entries.map((entry) => entry.label)).toEqual(['1/4″ = 1′-0″'])
    // A typed scale with no value yet gives nothing to save.
    expect(
      dialogSavedScale(history.document, opened.setup, {
        ...values,
        method: 'custom',
        customText: '',
      }),
    ).toBeNull()
  })
})
