/**
 * Counts as acting where quantities are worked out (cases 7, 8, 9, 12 to 17 and 21). Sizes are real
 * and read at 1/4″ = 1′-0″.
 */
import { describe, expect, it } from 'vitest'
import { COUNTS_AS_FIELD_ID, COUNTS_AS_NAMES } from '../../project-records/fixed-fields'
import { setFieldDefaultMutation } from '../commands/field-list'
import { setFieldValueMutation, setVolumeNoteMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { T0, markupHistory } from '../commands/test-fixtures'
import { fillOpeningMutation, setVaryingValueMutation } from '../commands/varying-fields'
import { listedFieldRows } from '../inspector/field-row-groups'
import { fieldRowsOf } from '../inspector/field-rows'
import { applyConditionFormulas } from '../measure/condition-formulas'
import { formulaScope, measureValue } from '../measure/scale'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { REPEAT_FIELD_ID } from '../model/field'
import { applySimplePreset, ensureSizeFields, type PdfSizeRecords } from '../model/condition-inputs'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfDocument } from '../model/document'
import { countsAsOf } from './counts-as'
import { fieldValue } from './field-values'
import { volumeOnlyOverlaps } from './volume-overlaps'
import { zonePartQuantities } from './zone-split'

const FOOT = 304.8
const RATIO = 48
const SF = FOOT * FOOT
const CF = SF * FOOT
const paper = (feet: number) => (feet * FOOT) / RATIO

let n = 0
const id = () => `ca-${++n}`

/** A rectangle in real feet, as one loop in paper mm. */
const rect = (w: number, h: number, x = 0, y = 0) => [
  { x: paper(x), y: paper(y) },
  { x: paper(x + w), y: paper(y) },
  { x: paper(x + w), y: paper(y + h) },
  { x: paper(x), y: paper(y + h) },
]

type Values = Parameters<typeof addConditionMutation>[0]['values']
type Kind = Parameters<typeof addConditionMutation>[0]['kind']

/** A calibrated document with its history. */
function start(): PdfHistory {
  const history = markupHistory()
  const document = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  return new PdfHistory(document)
}

function condition(history: PdfHistory, kind: Kind, name: string, values: Values = {}): string {
  let typeId = ''
  const result = runPdfCommand(
    history,
    addConditionMutation(
      { kind, name, folderId: null, values },
      { onAdded: (added: string) => (typeId = added) },
    ),
  )
  expect(result.status).toBe('committed')
  // What a saved condition holds: its kind's Volume and the rest as formula defaults (WB49).
  const preset = runPdfCommand(history, (candidate) => {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === typeId)!
    const records = candidate.records as PdfSizeRecords
    applySimplePreset(type, records)
    ensureSizeFields(records, type)
  })
  expect(preset.status).toBe('committed')
  return typeId
}

/** Adds a markup directly, as saved, and gives it `fields`. */
function draw(
  history: PdfHistory,
  kind: 'measure-area' | 'measure-polylength' | 'measure-count' | 'measure-perimeter',
  typeId: string,
  geometry: unknown,
  values: Record<string, number | string> = {},
): string {
  const markup = createMeasurementMarkup(
    history.document,
    { kind, pageId: 'page-1', typeId, geometry, author: 'Ann', at: T0 } as never,
    id,
  ) as PdfMeasurementMarkup
  const result = runPdfCommand(history, (candidate) => {
    candidate.records.markups.push(structuredClone(markup))
    for (const [fieldId, value] of Object.entries(values))
      setFieldValueMutation(
        { kind: 'markups', ids: [markup.id] },
        fieldId,
        value,
      )(candidate, history.document)
  })
  expect(result.status).toBe('committed')
  return markup.id
}

const markupOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((markup) => markup.id === markupId) as PdfMeasurementMarkup
const realOf = (history: PdfHistory, markupId: string) =>
  measureValue(history.document, markupOf(history.document, markupId)).quantities!
const read = (history: PdfHistory, markupId: string, fieldId: string) =>
  fieldValue(history.document, markupOf(history.document, markupId), fieldId).value

const VOLUME_ONLY = { [COUNTS_AS_FIELD_ID]: COUNTS_AS_NAMES.volumeOnly }
const VOID = { [COUNTS_AS_FIELD_ID]: COUNTS_AS_NAMES.void }
const DEPTH = 'input-depth'
const HEIGHT = 'input-height'
const VOLUME = 'formula-volume'

describe('Counts as on an area (VF3)', () => {
  it('case 7: a Volume only wedge adds concrete and no SF', () => {
    const history = start()
    const mat = condition(history, 'measure-area', 'Mat')
    const wedge = condition(history, 'measure-area', 'Wedge')
    const loops = [rect(17.25, 1)]
    const layer = draw(history, 'measure-area', mat, { loops }, { [DEPTH]: 8 * FOOT })
    const on = draw(
      history,
      'measure-area',
      wedge,
      { loops },
      { [DEPTH]: 4 * FOOT, ...VOLUME_ONLY },
    )
    const a = realOf(history, layer)
    const b = realOf(history, on)
    expect((a.volumeMm3! + b.volumeMm3!) / CF).toBeCloseTo(207, 6)
    expect((a.areaMm2! + b.areaMm2!) / SF).toBeCloseTo(17.25, 6)
  })

  it('case 8 and the plan table: a Void deducts its volume and adds no SF or side forms', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Pit void')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 10 * FOOT, ...VOID },
    )
    const real = realOf(history, markup)
    expect(real.volumeMm3! / CF).toBeCloseTo(-1000, 6)
    expect(real.areaMm2).toBe(0)
    expect(real.perimeterMm).toBe(0)
    expect(real.sideAreaMm2).toBe(0)
    expect(read(history, markup, 'measure:area')).toBe(0)
    expect(read(history, markup, 'measure:perimeter')).toBe(0)
    expect(read(history, markup, 'measure:side-area')).toBe(0)
    expect((read(history, markup, 'measure:footprint-area') as number) / SF).toBeCloseTo(100, 6)
    expect((read(history, markup, 'measure:footprint-perimeter') as number) / FOOT).toBeCloseTo(
      40,
      6,
    )
    expect((read(history, markup, 'measure:solid-area') as number) / SF).toBeCloseTo(-100, 6)
  })

  it('leaves an ordinary object as it was, and takes Volume only as drawn', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Slab')
    const plain = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT },
    )
    expect(countsAsOf(history.document, markupOf(history.document, plain))).toBe('areaAndVolume')
    const real = realOf(history, plain)
    expect(real.countsAs).toBeUndefined()
    expect(real.areaMm2! / SF).toBeCloseTo(100, 6)
    expect(real.volumeMm3! / CF).toBeCloseTo(400, 6)
    const only = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT, ...VOLUME_ONLY },
    )
    expect(realOf(history, only).volumeMm3! / CF).toBeCloseTo(400, 6)
    expect((read(history, only, 'measure:solid-area') as number) / SF).toBeCloseTo(100, 6)
  })

  it('VF25: a Void deducts its waste too', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Void')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT, ...VOID },
    )
    const marked = markupOf(history.document, markup)
    const value = measureValue(history.document, marked)
    const real = value.quantities!
    // With waste is a formula a condition adds (WB60); no rule of its own for a Void (VF25).
    expect(real.volumeMm3! / CF).toBeCloseTo(-400, 6)
    const scope = formulaScope(history.document, value.settings, marked, null)
    const applied = applyConditionFormulas(
      { ...real },
      {
        ...scope,
        wastePercent: 5,
        type: {
          ...scope.type,
          fieldDefaults: {
            ...scope.type.fieldDefaults,
            'formula-waste-volume': { kind: 'formula', text: '[Volume] * (1 + [Waste] / 100)' },
          },
        },
        setup: {
          ...scope.setup,
          fields: [
            ...(scope.setup?.fields ?? []),
            {
              id: 'formula-waste-volume',
              name: 'Volume with waste',
              kind: 'number',
              order: 99,
              quantity: 'volume',
            },
          ],
        },
      },
    )
    expect(applied.formulas!['Volume with waste'] / CF).toBeCloseTo(-420, 6)
  })

  it('nets a Void per part: each part reads its own negative volume', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Void')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 10 * FOOT, ...VOID },
    )
    const value = measureValue(history.document, markupOf(history.document, markup))
    const half = zonePartQuantities(history.document, markupOf(history.document, markup) as never, {
      paper: { ...value.paper, areaMm2: value.paper.areaMm2! / 2 },
    })!
    expect(half.volumeMm3! / CF).toBeCloseTo(-500, 6)
    expect(half.areaMm2).toBe(0)
  })

  it('case 9: a mat with an Opening and a pit bottom in it', () => {
    const history = start()
    const mat = condition(history, 'measure-area', 'Mat')
    const pit = condition(history, 'measure-area', 'Pit bottom')
    const markup = draw(
      history,
      'measure-area',
      mat,
      { loops: [rect(20, 20), rect(10, 10, 5, 5)] },
      { [DEPTH]: 8 * FOOT },
    )
    const result = runPdfCommand(
      history,
      fillOpeningMutation({ markupId: markup, loop: 1, typeId: pit }),
    )
    expect(result.status).toBe('committed')
    const bottom = history.document.records.markups.at(-1) as PdfMeasurementMarkup
    const real = realOf(history, markup)
    expect(real.volumeMm3! / CF).toBeCloseTo(300 * 8, 6)
    expect((real.areaMm2! + realOf(history, bottom.id).areaMm2!) / SF).toBeCloseTo(400, 6)
  })

  it('case 12: a formula still reading [Area] gives 0, with the warning', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Wedge')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT, ...VOLUME_ONLY },
    )
    expect(measureValue(history.document, markupOf(history.document, markup)).issues).toEqual([])
    runPdfCommand(
      history,
      setFieldDefaultMutation({ typeId: type }, VOLUME, {
        kind: 'formula',
        text: '[Area] * [Depth] * 1',
      }),
    )
    const value = measureValue(history.document, markupOf(history.document, markup))
    expect(value.quantities?.volumeMm3).toBe(0)
    expect(value.issues.map((issue) => issue.code)).toEqual(['counts-as-no-volume'])
  })
})

describe('Counts as beyond concrete (VF20)', () => {
  it('case 14: a Volume only Linear band', () => {
    const history = start()
    const type = condition(history, 'measure-polylength', 'Curb', {
      drawAs: 'band',
      thicknessMm: 2 * FOOT,
    })
    const markup = draw(
      history,
      'measure-polylength',
      type,
      { points: rect(10, 0).slice(0, 2) },
      { [HEIGHT]: 8 * FOOT, ...VOLUME_ONLY },
    )
    const real = realOf(history, markup)
    expect(real.volumeMm3! / CF).toBeCloseTo(160, 6)
    expect(real.lengthMm).toBe(0)
    expect(real.wallAreaMm2).toBe(0)
    expect(read(history, markup, 'measure:length')).toBe(0)
    expect((read(history, markup, VOLUME) as number) / CF).toBeCloseTo(160, 6)
  })

  it('case 15: a Void sized count', () => {
    const history = start()
    const type = condition(history, 'measure-count', 'Sleeve', {
      countShape: 'rectangular',
      countWidthMm: 2 * FOOT,
      countLengthMm: 2 * FOOT,
    })
    const markup = draw(
      history,
      'measure-count',
      type,
      { points: rect(10, 10).slice(0, 2) },
      { [HEIGHT]: 5 * FOOT, ...VOID },
    )
    const real = realOf(history, markup)
    expect(real.volumeMm3! / CF).toBeCloseTo(-40, 6)
    expect(real.count).toBe(0)
    expect(read(history, markup, 'measure:count')).toBe(0)
    expect((real.footprintAreaMm2 as number) / SF).toBeCloseTo(8, 6)
    expect((read(history, markup, 'measure:section-area') as number) / SF).toBeCloseTo(4, 6)
  })

  it('is not offered on a perimeter, whatever it holds or defaults to', () => {
    const history = start()
    const type = condition(history, 'measure-perimeter', 'Footing')
    const markup = draw(history, 'measure-perimeter', type, { loops: [rect(10, 10)] })
    const rows = fieldRowsOf(history.document, { kind: 'markups', ids: [markup] })
    expect(rows?.rows.some((row) => row.field.id === COUNTS_AS_FIELD_ID)).toBe(false)
    const refused = runPdfCommand(
      history,
      setFieldValueMutation({ kind: 'markups', ids: [markup] }, COUNTS_AS_FIELD_ID, 'Void'),
    )
    expect(refused.status).toBe('rejected')
    expect(countsAsOf(history.document, markupOf(history.document, markup))).toBe('areaAndVolume')
  })
})

describe('the preset rewrite keeps every price (case 16) and Volume twice (case 17)', () => {
  const OLD: Record<string, string> = {
    'measure-area': '[Area] * [Depth]',
    'measure-polylength': '[Length] * [Width] * max(0, [Height] - [Deduct])',
    'measure-count': '[Count] * [Section area] * max(0, [Height] - [Deduct])',
  }
  const cases: {
    kind: 'measure-area' | 'measure-polylength' | 'measure-count'
    values: Values
    geometry: unknown
    sizes: Record<string, number>
  }[] = [
    {
      kind: 'measure-area',
      values: {},
      geometry: { loops: [rect(10, 10)] },
      sizes: { [DEPTH]: 4 * FOOT },
    },
    {
      kind: 'measure-polylength',
      values: { drawAs: 'band', thicknessMm: 2 * FOOT },
      geometry: { points: rect(10, 0).slice(0, 2) },
      sizes: { [HEIGHT]: 8 * FOOT },
    },
    {
      kind: 'measure-count',
      values: { countShape: 'rectangular', countWidthMm: FOOT, countLengthMm: FOOT },
      geometry: { points: rect(10, 10).slice(0, 2) },
      sizes: { [HEIGHT]: 5 * FOOT },
    },
  ]
  for (const each of cases) {
    it(`${each.kind}: the same volume before and after`, () => {
      const history = start()
      const type = condition(history, each.kind, 'One', each.values)
      const markup = draw(history, each.kind, type, each.geometry, each.sizes)
      const after = realOf(history, markup).volumeMm3
      expect(after).toBeGreaterThan(0)
      runPdfCommand(
        history,
        setFieldDefaultMutation({ typeId: type }, VOLUME, {
          kind: 'formula',
          text: OLD[each.kind],
        }),
      )
      expect(realOf(history, markup).volumeMm3).toBeCloseTo(after!, 6)
    })

    for (const name of Object.values(COUNTS_AS_NAMES))
      it(`${each.kind} under ${name}: volumeMm3 and the field stay equal`, () => {
        const history = start()
        const type = condition(history, each.kind, 'One', each.values)
        const markup = draw(history, each.kind, type, each.geometry, {
          ...each.sizes,
          [COUNTS_AS_FIELD_ID]: name,
        })
        const volume = realOf(history, markup).volumeMm3!
        expect(volume).not.toBe(0)
        expect(Math.sign(volume)).toBe(name === COUNTS_AS_NAMES.void ? -1 : 1)
        expect(read(history, markup, VOLUME)).toBeCloseTo(volume, 6)
      })
  }
})

describe('case 13: tapered roof insulation, a template with no concrete', () => {
  it('reads its varying field on plan area, the SF counted once', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Tapered insulation')
    const loops = [rect(40, 25)]
    const markup = draw(history, 'measure-area', type, { loops })
    const edge = (index: number, inches: number) =>
      runPdfCommand(
        history,
        setVaryingValueMutation(
          {
            markupId: markup,
            fieldId: DEPTH,
            points: [
              { loop: 0, index },
              { loop: 0, index: (index + 1) % 4 },
            ],
          },
          (inches * FOOT) / 12,
        ),
      )
    edge(0, 2)
    edge(2, 6)
    const real = realOf(history, markup)
    expect(real.areaMm2! / SF).toBeCloseTo(1000, 6)
    expect(real.volumeMm3! / CF).toBeCloseTo(333.33, 1)
  })
})

describe('a typed volume (VF13)', () => {
  const typed = () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Odd shape')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT, ...VOID },
    )
    const target = { kind: 'markups' as const, ids: [markup] }
    const result = runPdfCommand(history, setFieldValueMutation(target, VOLUME, 50 * CF))
    expect(result.status).toBe('committed')
    return { history, markup, target }
  }

  it('a Void deducts it, in both Volumes, whichever sign was typed', () => {
    const { history, markup } = typed()
    expect(realOf(history, markup).volumeMm3! / CF).toBeCloseTo(-50, 6)
    expect((read(history, markup, VOLUME) as number) / CF).toBeCloseTo(-50, 6)
  })

  it('takes an optional note, and Reset takes both back to the formula', () => {
    const { history, markup, target } = typed()
    runPdfCommand(history, setVolumeNoteMutation(markup, ' From the section '))
    expect(markupOf(history.document, markup).volumeNote).toBe('From the section')
    const rows = fieldRowsOf(history.document, target)
    expect(rows?.volumeNote).toBe('From the section')
    runPdfCommand(history, setFieldValueMutation(target, VOLUME, null))
    expect(markupOf(history.document, markup).volumeNote).toBeUndefined()
    expect(realOf(history, markup).volumeMm3! / CF).toBeCloseTo(-400, 6)
  })
})

describe('Counts as is set by hand or a default, never a zone or formula (VF17, VF18)', () => {
  it('is a row of the Inspector before the document has the field, and reads the default', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Mat')
    const markup = draw(history, 'measure-area', type, { loops: [rect(10, 10)] })
    const target = { kind: 'markups' as const, ids: [markup] }
    const row = fieldRowsOf(history.document, target)?.rows.find(
      (each) => each.field.id === COUNTS_AS_FIELD_ID,
    )
    expect(row?.state.value).toBe(COUNTS_AS_NAMES.areaAndVolume)
    expect(row?.choices.map((choice) => choice.name)).toEqual(Object.values(COUNTS_AS_NAMES))
    expect(history.document.records.fields?.some((f) => f.id === COUNTS_AS_FIELD_ID)).toBe(false)
  })

  it('takes a condition default, a value by hand over it, and refuses another value', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Wedge')
    const markup = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10)] },
      { [DEPTH]: 4 * FOOT },
    )
    const result = runPdfCommand(
      history,
      setFieldDefaultMutation({ typeId: type }, COUNTS_AS_FIELD_ID, {
        kind: 'constant',
        value: COUNTS_AS_NAMES.volumeOnly,
      }),
    )
    expect(result.status).toBe('committed')
    expect(countsAsOf(history.document, markupOf(history.document, markup))).toBe('volumeOnly')
    const target = { kind: 'markups' as const, ids: [markup] }
    runPdfCommand(history, setFieldValueMutation(target, COUNTS_AS_FIELD_ID, 'Void'))
    expect(countsAsOf(history.document, markupOf(history.document, markup))).toBe('void')
    expect(
      runPdfCommand(history, setFieldValueMutation(target, COUNTS_AS_FIELD_ID, 'Half')).status,
    ).toBe('rejected')
  })
})

describe('overlapping Volume only shapes (VF6)', () => {
  it('warns on each with the amount, and not on a shape apart or of another Counts as', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Thickening')
    const sized = (loops: unknown, extra: Record<string, string> = VOLUME_ONLY) =>
      draw(history, 'measure-area', type, { loops }, { [DEPTH]: 2 * FOOT, ...extra })
    const a = sized([rect(10, 10)])
    const b = sized([rect(10, 10, 5, 5)])
    const apart = sized([rect(5, 5, 30, 30)])
    const plain = sized([rect(10, 10, 2, 2)], {})
    const codes = (markupId: string) =>
      measureValue(history.document, markupOf(history.document, markupId)).issues
    expect(codes(a).map((issue) => issue.code)).toEqual(['volume-overlap'])
    // 25 SF at the shallower 2′: 50 CF counted twice.
    expect(codes(a)[0].message).toMatch(/Overlaps a Volume only shape by .*counted twice/)
    expect(codes(b).map((issue) => issue.code)).toEqual(['volume-overlap'])
    expect(codes(apart)).toEqual([])
    expect(codes(plain)).toEqual([])
  })

  it('a sliver along a shared border is no overlap; a real one reports what counts (VF-6)', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Thickening')
    const sized = (loop: { x: number; y: number }[]) =>
      draw(history, 'measure-area', type, { loops: [loop] }, { [DEPTH]: 2 * FOOT, ...VOLUME_ONLY })
    const box = (x: number, y: number, w: number, h: number) => [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]
    const a = sized(box(10, 10, 100, 50))
    // 0.1 page mm deep along the whole border: 10 page mm², too narrow.
    sized(box(10, 59.9, 100, 50))
    expect(volumeOnlyOverlaps(history.document, a)).toEqual([])
    // A 3 by 2 page mm corner beyond it.
    const b = sized(box(107, 8, 50, 4))
    const [overlap] = volumeOnlyOverlaps(history.document, a)
    expect(overlap.otherId).toBe(b)
    expect(overlap.areaMm2 / (RATIO * RATIO)).toBeCloseTo(6, 5)
    expect(overlap.volumeMm3 / (overlap.areaMm2 * 2 * FOOT)).toBeCloseTo(1, 5)
  })
})

describe('Fill the opening (VF31)', () => {
  it('case 21: one undo step, a new area with the outline, no link', () => {
    const history = start()
    const mat = condition(history, 'measure-area', 'Mat')
    const pit = condition(history, 'measure-area', 'Pit')
    const markup = draw(history, 'measure-area', mat, {
      loops: [rect(20, 20), rect(10, 10, 5, 5)],
    })
    const before = history.document.records.markups.length
    const result = runPdfCommand(
      history,
      fillOpeningMutation({ markupId: markup, loop: 1, typeId: pit }),
    )
    expect(result.status).toBe('committed')
    const created = history.document.records.markups.at(-1) as Extract<
      PdfMeasurementMarkup,
      { kind: 'measure-area' }
    >
    expect(history.document.records.markups).toHaveLength(before + 1)
    expect(created.typeId).toBe(pit)
    expect(created.geometry.loops).toEqual([rect(10, 10, 5, 5)])
    // Editing either leaves the other: the hole's points are not shared.
    const hole = markupOf(history.document, markup) as typeof created
    expect(created.geometry.loops[0]).not.toBe(hole.geometry.loops[1])
    history.undo()
    expect(history.document.records.markups).toHaveLength(before)
  })

  it('refuses a filled loop and a condition of another kind', () => {
    const history = start()
    const mat = condition(history, 'measure-area', 'Mat')
    const line = condition(history, 'measure-polylength', 'Line')
    const markup = draw(history, 'measure-area', mat, {
      loops: [rect(20, 20), rect(10, 10, 5, 5)],
    })
    expect(
      runPdfCommand(history, fillOpeningMutation({ markupId: markup, loop: 0, typeId: mat }))
        .status,
    ).toBe('rejected')
    expect(
      runPdfCommand(history, fillOpeningMutation({ markupId: markup, loop: 1, typeId: line }))
        .status,
    ).toBe('rejected')
  })
})

/** concrete-template-fields.md, CTF23, on real quantities: the rows the Inspector's list keeps. */
describe('the measures the Inspector lists', () => {
  const FOOTPRINT_AREA = 'measure:footprint-area'
  const FOOTPRINT_PERIMETER = 'measure:footprint-perimeter'
  const listed = (history: PdfHistory, target: Parameters<typeof fieldRowsOf>[1]) => {
    const rows = fieldRowsOf(history.document, target)!
    const shown = listedFieldRows(rows.rows).map((row) => row.field.id)
    return {
      shows: (id: string) => shown.includes(id),
      // Whatever the list leaves out stays a row, for all else that reads them.
      hasRow: (id: string) => rows.rows.some((row) => row.field.id === id),
    }
  }
  const objects = (...ids: string[]) => ({ kind: 'markups', ids }) as const
  const sized = (history: PdfHistory, size: Record<string, unknown>) =>
    condition(history, 'measure-count', `Column ${id()}`, size as Values)
  const SQUARE = { countShape: 'rectangular', countWidthMm: 2 * FOOT, countLengthMm: 2 * FOOT }
  const WIDE = { countShape: 'rectangular', countWidthMm: 1 * FOOT, countLengthMm: 4 * FOOT }
  const ROUND = { countShape: 'round', countDiameterMm: 2 * FOOT }
  const points = (count: number, y = 10) => ({
    points: Array.from({ length: count }, (_, x) => ({ x: x * 5, y })),
  })

  it('leaves both Footprints out of an ordinary area, with holes and a Repeat too', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Slab', { [DEPTH]: FOOT } as Values)
    const plain = draw(history, 'measure-area', type, { loops: [rect(10, 10)] })
    const holed = draw(history, 'measure-area', type, {
      loops: [rect(10, 10, 20), rect(2, 2, 24, 4)],
    })
    const repeated = draw(
      history,
      'measure-area',
      type,
      { loops: [rect(10, 10, 40)] },
      { [REPEAT_FIELD_ID]: 3 },
    )
    for (const markup of [plain, holed, repeated]) {
      const rows = listed(history, objects(markup))
      expect(rows.hasRow(FOOTPRINT_AREA)).toBe(true)
      expect(rows.shows(FOOTPRINT_AREA)).toBe(false)
      expect(rows.shows(FOOTPRINT_PERIMETER)).toBe(false)
    }
  })

  it('shows them where an area counts as a Void, and the perimeter under Volume only', () => {
    const history = start()
    const type = condition(history, 'measure-area', 'Slab', { [DEPTH]: FOOT } as Values)
    const hollow = draw(history, 'measure-area', type, { loops: [rect(10, 10)] }, VOID)
    expect(listed(history, objects(hollow)).shows(FOOTPRINT_AREA)).toBe(true)
    expect(listed(history, objects(hollow)).shows(FOOTPRINT_PERIMETER)).toBe(true)
    const only = draw(history, 'measure-area', type, { loops: [rect(10, 10, 20)] }, VOLUME_ONLY)
    // VF3: Footprint and Solid area read the same under Volume only, Perimeter 0.
    expect(listed(history, objects(only)).shows(FOOTPRINT_AREA)).toBe(false)
    expect(listed(history, objects(only)).shows(FOOTPRINT_PERIMETER)).toBe(true)
  })

  it('leaves a sized count’s sides and Footprints out, and shows them again on a Void', () => {
    const history = start()
    const type = sized(history, SQUARE)
    const columns = draw(history, 'measure-count', type, points(3))
    const rows = listed(history, objects(columns))
    for (const id of [
      'measure:long-side',
      'measure:short-side',
      'measure:section-diameter',
      FOOTPRINT_AREA,
      FOOTPRINT_PERIMETER,
    ])
      expect([id, rows.shows(id)]).toEqual([id, false])
    expect(rows.shows('measure:section-width')).toBe(true)
    expect(rows.shows('measure:section-perimeter')).toBe(true)
    expect(rows.shows('measure:solid-area')).toBe(true)
    // Formulas read them still (`[Long side]` drives a column's Shape).
    expect(read(history, columns, 'measure:long-side')).toBeCloseTo(2 * FOOT)

    const hollow = draw(history, 'measure-count', type, points(3, 20), VOID)
    expect(listed(history, objects(hollow)).shows(FOOTPRINT_AREA)).toBe(true)
    expect(listed(history, objects(hollow)).shows(FOOTPRINT_PERIMETER)).toBe(true)
    expect(listed(history, objects(hollow)).shows('measure:long-side')).toBe(false)
  })

  it('keeps them out across a Repeat, a picked item and a selection of different sizes', () => {
    const history = start()
    const square = sized(history, SQUARE)
    const wide = sized(history, WIDE)
    const repeated = draw(history, 'measure-count', square, points(2), { [REPEAT_FIELD_ID]: 4 })
    const other = draw(history, 'measure-count', wide, points(1, 20))
    for (const target of [
      objects(repeated),
      objects(repeated, other),
      { kind: 'items', markupId: repeated, pointIndexes: [1] } as const,
    ]) {
      const rows = listed(history, target)
      expect(rows.shows(FOOTPRINT_AREA)).toBe(false)
      expect(rows.shows(FOOTPRINT_PERIMETER)).toBe(false)
    }
  })

  it('shows Section diameter on a round count only', () => {
    const history = start()
    const round = draw(history, 'measure-count', sized(history, ROUND), points(1))
    const square = draw(history, 'measure-count', sized(history, SQUARE), points(1, 20))
    const diameter = 'measure:section-diameter'
    expect(listed(history, objects(round)).shows(diameter)).toBe(true)
    expect(listed(history, objects(square)).shows(diameter)).toBe(false)
    expect(listed(history, objects(round, square)).shows(diameter)).toBe(true)
  })
})
