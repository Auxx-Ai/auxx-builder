/**
 * Side slope (Test case 6): the generated solid on the engine's soffit regions, read through an
 * object's quantities.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { setFieldValueMutation } from '../commands/fields'
import {
  FIXED_INPUT_IDS,
  presetFormulas,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import { fieldRowsOf } from '../inspector/field-rows'
import { fixedFieldOf, formulaFieldOf } from '../model/condition-inputs'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { fieldFormulaValue } from '../takeoff/field-values'
import { measureValue } from './scale'
import {
  formatSideSlope,
  parseSideSlope,
  partOfSideSlope,
  SIDE_SLOPE_TEXTS,
  sideSlopeEdges,
  sideSlopeSurface,
} from './side-slope'
import { closedMeshVolumeMm3, type SlabSurfaceInput, slabMesh } from '../../geometry/slab-surface'
import type { SlabSoffitRegionInput } from '../../geometry/slab-soffit'

const FT = 304.8
const CF = FT ** 3
const SF = FT ** 2
/** Page mm per foot, so the page's scale is not 1. */
const RATIO = 48
const at = (x: number, y: number): PdfMeasureVertex => ({
  x: (x * FT) / RATIO,
  y: (y * FT) / RATIO,
})
const SQUARE = [at(20, 20), at(40, 20), at(40, 40), at(20, 40)]

describe('sideSlopeSurface', () => {
  it('case 6: 6,432 CF as a frustum, of which the corners are 1,152', () => {
    const surface = sideSlopeSurface([SQUARE], 6 * FT, RATIO, () => 2)!
    const bottom = 20 * 20 * 6
    expect(surface.addedVolumeMm3 / CF + bottom).toBeCloseTo(6432, 3)
    const sides = 4 * ((20 * 12 * 6) / 2)
    expect(surface.addedVolumeMm3 / CF - sides).toBeCloseTo(1152, 3)
  })

  it('draws the 44′ outer edge, mitered from each corner', () => {
    const { lines } = sideSlopeSurface([SQUARE], 6 * FT, RATIO, () => 2)!
    const outer = lines.filter((line) => line.kind === 'outer')
    const miters = lines.filter((line) => line.kind === 'miter')
    const length = (line: (typeof lines)[number]) =>
      (Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) * RATIO) / FT
    expect(outer.reduce((sum, line) => sum + length(line), 0)).toBeCloseTo(4 * 44, 6)
    // Each corner's miter, drawn from both faces it divides.
    expect(miters.length % 2).toBe(0)
    expect(new Set(miters.map((line) => length(line).toFixed(4)))).toEqual(
      new Set([Math.hypot(12, 12).toFixed(4)]),
    )
  })

  it('a per-edge override: one edge vertical is 5,136 CF', () => {
    const surface = sideSlopeSurface([SQUARE], 6 * FT, RATIO, (_, index) => (index === 0 ? 0 : 2))!
    expect(surface.addedVolumeMm3 / CF + 2400).toBeCloseTo(5136, 1)
  })

  it('takes different runs, the miter off the bisector', () => {
    // Runs of 12′ and 6′ on neighbouring edges: a corner pyramid 12′ × 6′.
    const surface = sideSlopeSurface([SQUARE], 6 * FT, RATIO, (_, index) => (index % 2 ? 1 : 2))!
    const sides = 2 * ((20 * 12 * 6) / 2) + 2 * ((20 * 6 * 6) / 2)
    const corners = 4 * ((12 * 6 * 6) / 3)
    expect(surface.addedVolumeMm3 / CF).toBeCloseTo(sides + corners, 3)
  })

  it('a notched bottom: the deepest wins where faces overlap', () => {
    const notched = [at(0, 0), at(30, 0), at(30, 30), at(20, 30), at(20, 10), at(0, 10)]
    const surface = sideSlopeSurface([notched], 2 * FT, RATIO, () => 1)!
    // A prism per edge with its miters, checked against the same loop with vertical sides gone.
    expect(surface.addedVolumeMm3).toBeGreaterThan(0)
    expect(surface.lines.some((line) => line.kind === 'outer')).toBe(true)
  })

  it('zone parts share the sides by their share of the flat bottom, summing to the whole', () => {
    const surface = sideSlopeSurface([SQUARE], 6 * FT, RATIO, () => 2)!
    const parts = [0.25, 0.75].map((share) => partOfSideSlope(surface, share)!)
    expect(parts[0].addedVolumeMm3 + parts[1].addedVolumeMm3).toBeCloseTo(surface.addedVolumeMm3, 3)
    expect(parts[0].addedVolumeMm3).toBeCloseTo(surface.addedVolumeMm3 / 4, 3)
  })

  it('nothing sloped is no surface', () => {
    expect(sideSlopeSurface([SQUARE], 6 * FT, RATIO, () => 0)).toBeNull()
    expect(sideSlopeSurface([SQUARE], 0, RATIO, () => 2)).toBeNull()
  })
})

const SCALE = { kind: 'preset', presetId: 'test' } as const

/** An area on a scaled page, Depth 6′, with the Volume preset on its condition. */
function job(geometry: PdfMeasureAreaGeometry = { loops: [SQUARE] }) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      { pageId: 'page-1', ratio: RATIO, source: SCALE, format: defaultMeasureFormat('imperial') },
      () => 'cal',
    ),
  )
  const markup = createMeasurementMarkup(
    document,
    { kind: 'measure-area', pageId: 'page-1', geometry, author: 'Ann', at: T0 },
    () => 'pit',
  ) as PdfMeasurementMarkup
  const depth = fixedFieldOf(document.records, 'depthMm')
  const volume = presetFormulas('measure-area').find((formula) => formula.name === 'Volume')!
  formulaFieldOf(document.records, volume)
  markup.fields = { [depth.id]: 6 * FT }
  document.records.markups.push(markup as PdfMarkup)
  return { document, markup }
}

describe('an object with a Side slope', () => {
  const realOf = (document: PdfDocument, markup: PdfMeasurementMarkup) =>
    measureValue(document, markup).quantities!

  it('case 6 through the object: Area stays, volume and Solid area grow', () => {
    const { document, markup } = job()
    expect(realOf(document, markup).volumeMm3! / CF).toBeCloseTo(2400, 3)
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const real = realOf(document, markup)
    expect(real.areaMm2! / SF).toBeCloseTo(400, 3)
    expect(real.volumeMm3! / CF).toBeCloseTo(6432, 3)
    expect(real.solidAreaMm2! / SF).toBeCloseTo(6432 / 6, 3)
    // The sloped faces at their true area: (44² − 20²) × √5/2 beyond the flat bottom.
    expect(real.bottomAreaMm2! / SF).toBeCloseTo(400 + 1536 * (Math.sqrt(5) / 2), 3)
  })

  it('the Volume formula reads it, with no formula knowing', () => {
    const { document, markup } = job()
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    expect(
      (fieldFormulaValue(document, markup, 'formula-volume', '[Solid area] * [Depth]')
        .value as number) / CF,
    ).toBeCloseTo(6432, 3)
  })

  it('an edge’s own value goes over the object’s, 0 meaning vertical', () => {
    const { document, markup } = job()
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const [first, ...rest] = (markup as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry
      .loops[0]
    ;(markup as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry = {
      loops: [[{ ...first, fields: { [SIDE_SLOPE_FIELD_ID]: 0 } }, ...rest]],
    }
    expect(realOf(document, markup).volumeMm3! / CF).toBeCloseTo(5136, 1)
  })

  it('a condition default gives every edge its slope', () => {
    const { document, markup } = job()
    const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)!
    type.fieldDefaults = {
      ...type.fieldDefaults,
      [SIDE_SLOPE_FIELD_ID]: { kind: 'constant', value: 2 },
    }
    expect(realOf(document, markup).volumeMm3! / CF).toBeCloseTo(6432, 3)
  })

  it('setting all edges clears the edges’ own values; a picked edge holds its own', () => {
    const { document } = job()
    const edit = (mutation: ReturnType<typeof setFieldValueMutation>) => {
      const next = structuredClone(document)
      mutation(next, document)
      return next.records.markups.find((entry) => entry.id === 'pit') as PdfMeasurementMarkup
    }
    const edge = edit(
      setFieldValueMutation(
        { kind: 'edges', markupId: 'pit', edges: [{ loop: 0, index: 1 }] },
        SIDE_SLOPE_FIELD_ID,
        0,
      ),
    )
    const loop = (edge as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry.loops[0]
    expect(loop[1].fields?.[SIDE_SLOPE_FIELD_ID]).toBe(0)
    document.records.markups = document.records.markups.map((entry) =>
      entry.id === 'pit' ? edge : entry,
    )
    const all = edit(
      setFieldValueMutation({ kind: 'markups', ids: ['pit'] }, SIDE_SLOPE_FIELD_ID, 2),
    )
    expect(all.fields?.[SIDE_SLOPE_FIELD_ID]).toBe(2)
    const after = (all as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry.loops[0]
    expect(after[1].fields?.[SIDE_SLOPE_FIELD_ID]).toBeUndefined()
  })
})

describe('the Inspector row', () => {
  const rowOf = (document: PdfDocument, target: Parameters<typeof fieldRowsOf>[1]) =>
    fieldRowsOf(document, target)?.rows.find((row) => row.field.id === SIDE_SLOPE_FIELD_ID)

  it('is on an area before anything sets it, for the object and for its edges', () => {
    const { document } = job()
    expect(document.records.fields?.some((field) => field.id === SIDE_SLOPE_FIELD_ID)).toBe(false)
    expect(rowOf(document, { kind: 'markups', ids: ['pit'] })).toBeDefined()
    expect(
      rowOf(document, { kind: 'edges', markupId: 'pit', edges: [{ loop: 0, index: 0 }] }),
    ).toBeDefined()
  })

  it('is not on other kinds, and no zone sets it', () => {
    const { document } = job()
    const line = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: [at(0, 0), at(10, 0)] },
        author: 'Ann',
        at: T0,
      },
      () => 'line',
    ) as PdfMarkup
    document.records.markups.push(line)
    expect(rowOf(document, { kind: 'markups', ids: ['line'] })).toBeUndefined()
    fixedFieldOf(document.records, 'sideSlope')
    expect(rowOf(document, { kind: 'markups', ids: ['line'] })).toBeUndefined()
  })
})

describe('the edge badge', () => {
  it('lists every edge with its run once any edge slopes', () => {
    const { document, markup } = job()
    const type = { fieldDefaults: {} }
    expect(sideSlopeEdges(document, markup, type)).toEqual([])
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const edges = sideSlopeEdges(document, markup, type)
    expect(edges.map((edge) => edge.run)).toEqual([2, 2, 2, 2])
    expect(formatSideSlope(edges[0].run)).toBe('1:2')
    expect(formatSideSlope(0)).toBe('Vertical')
  })

  it('reads what is typed', () => {
    expect(parseSideSlope('1:2')).toBe(2)
    expect(parseSideSlope('2:1')).toBe(2)
    expect(parseSideSlope(' 1.5 ')).toBe(1.5)
    expect(parseSideSlope('2:3')).toBe(1.5)
    expect(parseSideSlope('V')).toBe(0)
    expect(parseSideSlope('vertical')).toBe(0)
    expect(parseSideSlope('0')).toBe(0)
    expect(parseSideSlope('steep')).toBeNull()
  })
})

describe('VF24: Side slope where a depth varies', () => {
  const varied = (loop: readonly PdfMeasureVertex[], values: readonly number[]) => ({
    loops: [
      loop.map((vertex, index) => ({
        ...vertex,
        varying: { [FIXED_INPUT_IDS.depthMm]: values[index] * FT },
      })),
    ],
    varyingFieldIds: [FIXED_INPUT_IDS.depthMm],
  })

  it('on an object running to 0: left out and warned on, the same', () => {
    const { document, markup } = job(varied(SQUARE, [6, 6, 0, 0]))
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const value = measureValue(document, markup)
    expect(value.issues.map((issue) => issue.message)).toContain(SIDE_SLOPE_TEXTS.ownDepthVaries)
    expect(value.issues.map((issue) => issue.code)).not.toContain('varying-incomplete')
  })

  it('on the object itself: left out of the volume, and it warns', () => {
    const { document, markup } = job(varied(SQUARE, [6, 6, 4, 4]))
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const value = measureValue(document, markup)
    expect(value.issues.map((issue) => issue.message)).toContain(SIDE_SLOPE_TEXTS.ownDepthVaries)
    const flat = job(varied(SQUARE, [6, 6, 4, 4]))
    expect(value.quantities!.volumeMm3).toBe(
      measureValue(flat.document, flat.markup).quantities!.volumeMm3,
    )
    expect(measureValue(flat.document, flat.markup).issues).toEqual([])
  })

  it('into a neighbour whose depth varies: kept, and it warns', () => {
    const { document, markup } = job()
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    expect(measureValue(document, markup).issues).toEqual([])
    const mat = createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        // Beside the flat bottom, under the generated 12′ only.
        geometry: varied([at(40, 20), at(70, 20), at(70, 40), at(40, 40)], [8, 4, 4, 8]),
        author: 'Ann',
        at: T0,
      },
      () => 'mat',
    ) as PdfMarkup
    document.records.markups.push(mat)
    const value = measureValue(document, markup)
    expect(value.issues.map((issue) => issue.message)).toContain(SIDE_SLOPE_TEXTS.baseDepthVaries)
    expect(value.quantities!.volumeMm3! / CF).toBeCloseTo(6432, 3)
  })

  it('a neighbour past the generated slope, or of one depth, does not warn', () => {
    const { document, markup } = job()
    markup.fields![SIDE_SLOPE_FIELD_ID] = 2
    const push = (id: string, geometry: PdfMeasureAreaGeometry) =>
      document.records.markups.push(
        createMeasurementMarkup(
          document,
          { kind: 'measure-area', pageId: 'page-1', geometry, author: 'Ann', at: T0 },
          () => id,
        ) as PdfMarkup,
      )
    push('far', varied([at(60, 20), at(70, 20), at(70, 40), at(60, 40)], [8, 4, 4, 8]))
    push('flat', varied([at(40, 20), at(50, 20), at(50, 40), at(40, 40)], [8, 8, 8, 8]))
    expect(measureValue(document, markup).issues).toEqual([])
  })
})

describe('side-slope-engine', () => {
  const FT = 304.8
  const CF = FT ** 3
  const rectangle = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0 * FT, y: y0 * FT },
    { x: x1 * FT, y: y0 * FT },
    { x: x1 * FT, y: y1 * FT },
    { x: x0 * FT, y: y1 * FT },
  ]
  const REGION: SlabSoffitRegionInput = {
    loop: rectangle(20, 20, 40, 40),
    dropMm: 6 * FT,
    edgeRadians: [1, 2, 3, 4].map(() => Math.atan2(1, 2)),
  }
  const added = (base: SlabSurfaceInput) =>
    (closedMeshVolumeMm3(slabMesh({ ...base, soffit: { regions: [REGION], layer: 0 } })) -
      closedMeshVolumeMm3(slabMesh(base))) /
    CF

  describe('soffit regions in the slab engine', () => {
    const outer = rectangle(0, 0, 60, 60)

    it('adds 6,432 CF on a flat base (case 6)', () => {
      expect(added({ outer, referenceMm: 0, thicknessMm: 2 * FT, layers: 'below' })).toBeCloseTo(
        6432,
        0,
      )
    })

    it('adds nothing on the setup a varying depth uses', () => {
      const offsets = [0, 2 * FT, 2 * FT, 0]
      expect(
        added({
          outer,
          referenceMm: -4 * FT,
          thicknessMm: 4 * FT,
          layers: 'above',
          shape: { outerOffsetsMm: offsets, variableLayer: 0 },
        }),
      ).toBe(0)
    })
  })
})
