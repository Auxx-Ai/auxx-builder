/** A sheet's takeoff as 3D data. */
import { describe, expect, it } from 'vitest'
import type {
  Takeoff3dAreaSolid,
  Takeoff3dColumnSolid,
  Takeoff3dBandSolid,
} from '../../takeoff/contract/takeoff-3d'
import { testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import { REPEAT_FIELD_ID } from '../model/field'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import {
  PERIMETER_WALL_THICKNESS_MM,
  sheetHiddenMarkupIds,
  sheetTakeoffScene,
  takeoff3dEmptyMessage,
  type SheetTakeoffSceneInput,
} from './sheet-scene'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { addMeasurementTypeMutation } from '../commands/measurement-types'
import { setVaryingValueMutation } from '../commands/varying-fields'

const RATIO = 100
const REGION_RATIO = 50
const METRIC = defaultMeasureFormat('metric')

const square = (x: number, y: number, w: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]

let n = 0
const id = () => `id-${++n}`

const constant = (value: number) => ({ kind: 'constant' as const, value })

/** A page at 1:100 with a "Detail" region at 1:50 over x and y 200 to 300, and a second page bare. */
function sample(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [
      { sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 90 },
      { sourceIndex: 1, widthMm: 400, heightMm: 300, rotation: 0 },
    ],
  })
  const pageId = doc.pages[0].id
  const source = { kind: 'preset' as const, presetId: 'one' }
  doc.records.calibrations.push(
    createCalibration({ pageId, ratio: RATIO, source, format: METRIC }, id),
    createCalibration(
      {
        pageId,
        region: { name: 'Detail', outline: square(200, 200, 100) },
        ratio: REGION_RATIO,
        source,
        format: METRIC,
      },
      id,
    ),
  )
  doc.records.fields = [
    { id: 'input-depth', name: 'Depth', kind: 'length', order: 0 },
    { id: 'input-height', name: 'Height', kind: 'length', order: 1 },
    { id: 'input-deduct', name: 'Deduct', kind: 'length', order: 2 },
  ]
  const style = {
    ...defaultMeasurementType('measure-area').style,
    fillColor: '#112233',
    fillOpacity: 0.5,
  }
  doc.records.measurementTypes.push(
    {
      ...defaultMeasurementType('measure-area'),
      id: 'slab',
      name: 'Slab',
      style,
      fieldDefaults: { 'input-depth': constant(300) },
    },
    { ...defaultMeasurementType('measure-area'), id: 'bare', name: 'Bare slab' },
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'wall',
      name: 'Wall',
      drawAs: 'band',
      thicknessMm: 200,
      justification: 'left',
      fieldDefaults: { 'input-height': constant(3000), 'input-deduct': constant(500) },
    },
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'line',
      name: 'Line',
      fieldDefaults: { 'input-height': constant(3000) },
    },
    {
      ...defaultMeasurementType('measure-perimeter'),
      id: 'curb',
      name: 'Curb',
      fieldDefaults: { 'input-height': constant(600) },
    },
    {
      ...defaultMeasurementType('measure-count'),
      id: 'column',
      name: 'Column',
      countShape: 'rectangular',
      countWidthMm: 400,
      countLengthMm: 600,
      fieldDefaults: { 'input-height': constant(3000) },
    },
    {
      ...defaultMeasurementType('measure-count'),
      id: 'symbol',
      name: 'Outlet',
    } satisfies PdfMeasurementType,
  )
  return doc
}

function add<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  typeId: string,
  geometry: PdfMeasurementGeometryMap[K],
  page = doc.pages[0].id,
): PdfMeasurementMarkup {
  const markup = createMeasurementMarkup(
    doc,
    { kind, pageId: page, geometry, typeId, author: 'Test' },
    id,
  ) as PdfMeasurementMarkup
  doc.records.markups.push(markup)
  return markup
}

const inputOf = (
  doc: PdfDocument,
  more: Partial<SheetTakeoffSceneInput> = {},
): SheetTakeoffSceneInput => ({
  document: doc,
  page: doc.pages[0],
  calibrationId: null,
  hiddenMarkupIds: new Set(),
  ...more,
})

describe('sheetTakeoffScene', () => {
  it('gives a varying depth to its points and folds, and none until it reads (VF-1)', () => {
    const doc = sample()
    const depth = 'input-depth'
    doc.records.fields = [
      ...(doc.records.fields ?? []).filter((field) => field.id !== depth),
      { id: depth, name: 'Depth', kind: 'length', order: 50 },
    ]
    const corners = [100, 200, 300, 200]
    const loop = square(10, 10, 20).map((point, at) => ({
      ...point,
      varying: { [depth]: corners[at]! },
    }))
    const area = add(doc, 'measure-area', 'slab', {
      loops: [loop],
      varyingFieldIds: [depth],
      folds: [{ a: { x: 10, y: 10 }, b: { x: 30, y: 30 } }],
    } as never)
    const solid = sheetTakeoffScene(inputOf(doc)).solids[0] as Takeoff3dAreaSolid
    const ids = solid.loops[0].map((point) => point.id)
    expect(ids.map((id) => solid.pointDepthsMm?.[id])).toEqual(corners)
    expect(solid.folds).toEqual([[ids[0], ids[2]]])
    expect(area.id).toBe(ids[0].split(':')[0])
    // One point set: incomplete, so no solid has its depths.
    const blank = sample()
    add(blank, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    const flat = sheetTakeoffScene(inputOf(blank)).solids[0] as Takeoff3dAreaSolid
    expect(flat.pointDepthsMm).toBeUndefined()
  })

  describe('a Depth that varies on a condition with no Depth of its own', () => {
    const FT = 304.8
    const edgesOf = (fieldId: string) =>
      square(10, 10, 20).map((point, at) => ({
        ...point,
        varying: { [fieldId]: [8 * FT, 8 * FT, 16 * FT, 16 * FT][at]! },
      }))
    const depthsOf = (scene: ReturnType<typeof sheetTakeoffScene>) => {
      const solid = scene.solids[0] as Takeoff3dAreaSolid
      return solid.loops[0].map((point) => solid.pointDepthsMm?.[point.id])
    }

    it('is listed until it reads complete, then draws, through the app’s commands', () => {
      const start = createPdfDocument({
        assetId: 'c'.repeat(64),
        fileName: 'Sheet.pdf',
        byteLength: 10,
        pageCount: 1,
        pages: [{ sourceIndex: 0, widthMm: 900, heightMm: 600, rotation: 0 }],
      })
      const pageId = start.pages[0].id
      start.records.calibrations.push(
        createCalibration(
          {
            pageId,
            ratio: 48,
            source: { kind: 'preset', presetId: 'one' },
            format: defaultMeasureFormat('imperial'),
          },
          id,
        ),
      )
      const history = new PdfHistory(start)
      let typeId = ''
      runPdfCommand(
        history,
        addMeasurementTypeMutation('measure-area', 'New area', {
          onAdded: (made: string) => (typeId = made),
        }),
      )
      const area = createMeasurementMarkup(
        history.document,
        {
          kind: 'measure-area',
          pageId,
          geometry: { loops: [square(100, 100, 80)] },
          typeId,
          author: 'Test',
        },
        id,
      )
      runPdfCommand(history, addMarkupsMutation([area]))
      const depth = history.document.records.fields?.find((field) => field.name === 'Thickness')?.id
      expect(depth).toBe('input-depth')
      const set = (indexes: number[], value: number | null) =>
        runPdfCommand(
          history,
          setVaryingValueMutation(
            {
              markupId: area.id,
              fieldId: depth!,
              points: indexes.map((index) => ({ loop: 0, index })),
            },
            value,
          ),
        )
      const listed = (reason: string) => [{ markupId: area.id, name: 'New area', reason }]

      expect(sheetTakeoffScene(inputOf(history.document)).notShown).toEqual(listed('no-size'))
      set([], null)
      expect(sheetTakeoffScene(inputOf(history.document)).notShown).toEqual(
        listed('varying-incomplete'),
      )
      set([0, 1], 8 * FT)
      expect(sheetTakeoffScene(inputOf(history.document)).notShown).toEqual(
        listed('varying-incomplete'),
      )
      set([2, 3], 16 * FT)
      const scene = sheetTakeoffScene(inputOf(history.document))
      expect(scene.notShown).toEqual([])
      expect(depthsOf(scene)).toEqual([8 * FT, 8 * FT, 16 * FT, 16 * FT])
      expect((scene.solids[0] as Takeoff3dAreaSolid).depthMm).toBeCloseTo(12 * FT, 6)
    })

    it('lists points off one plane until a fold settles them', () => {
      const doc = sample()
      const values = [8 * FT, 8 * FT, 16 * FT, 8 * FT]
      const loop = square(10, 10, 20).map((point, at) => ({
        ...point,
        varying: { 'input-depth': values[at]! },
      }))
      const area = add(doc, 'measure-area', 'bare', {
        loops: [loop],
        varyingFieldIds: ['input-depth'],
      } as never)
      expect(sheetTakeoffScene(inputOf(doc)).notShown).toEqual([
        { markupId: area.id, name: 'Bare slab', reason: 'varying-incomplete' },
      ])
      const folded = structuredClone(area)
      if (folded.kind === 'measure-area')
        folded.geometry.folds = [{ a: { x: 10, y: 30 }, b: { x: 30, y: 10 } }]
      doc.records.markups = doc.records.markups.map((each) => (each.id === area.id ? folded : each))
      const scene = sheetTakeoffScene(inputOf(doc))
      expect(scene.notShown).toEqual([])
      expect(depthsOf(scene)).toEqual(values)
    })

    it('reads a length field named Depth on an id of its own', () => {
      const doc = sample()
      doc.records.fields = [{ id: 'own-depth', name: 'Depth', kind: 'length', order: 0 }]
      add(doc, 'measure-area', 'bare', {
        loops: [edgesOf('own-depth')],
        varyingFieldIds: ['own-depth'],
      } as never)
      const scene = sheetTakeoffScene(inputOf(doc))
      expect(scene.notShown).toEqual([])
      expect(depthsOf(scene)).toEqual([8 * FT, 8 * FT, 16 * FT, 16 * FT])
    })

    it('reads it beside a blank fixed field a template named otherwise', () => {
      const doc = sample()
      doc.records.fields = [
        { id: 'input-depth', name: 'Thickness', kind: 'length', order: 0 },
        { id: 'own-depth', name: 'Depth', kind: 'length', order: 1 },
      ]
      add(doc, 'measure-area', 'bare', {
        loops: [edgesOf('own-depth')],
        varyingFieldIds: ['own-depth'],
      } as never)
      expect(depthsOf(sheetTakeoffScene(inputOf(doc)))).toEqual([8 * FT, 8 * FT, 16 * FT, 16 * FT])
    })

    it('takes another varying field for no depth (the plan’s open question 5)', () => {
      const doc = sample()
      doc.records.fields = [
        ...(doc.records.fields ?? []),
        { id: 'foam', name: 'Foam height', kind: 'length', order: 9 },
      ]
      const bare = add(doc, 'measure-area', 'bare', {
        loops: [edgesOf('foam')],
        varyingFieldIds: ['foam'],
      } as never)
      add(doc, 'measure-area', 'slab', {
        loops: [edgesOf('foam')],
        varyingFieldIds: ['foam'],
      } as never)
      const scene = sheetTakeoffScene(inputOf(doc))
      expect(scene.notShown).toEqual([{ markupId: bare.id, name: 'Bare slab', reason: 'no-size' }])
      const flat = scene.solids[0] as Takeoff3dAreaSolid
      expect(flat.depthMm).toBe(300)
      expect(flat.pointDepthsMm).toBeUndefined()
    })
  })

  it('gives a corner at 0 its 0, and blanks a point worked out below zero (VF36)', () => {
    const depth = 'input-depth'
    const doc = sample()
    doc.records.fields = [
      ...(doc.records.fields ?? []).filter((field) => field.id !== depth),
      { id: depth, name: 'Depth', kind: 'length', order: 50 },
    ]
    const withDepths = (corners: (number | undefined)[]) =>
      square(10, 10, 20).map((point, at) =>
        corners[at] === undefined ? point : { ...point, varying: { [depth]: corners[at]! } },
      )
    add(doc, 'measure-area', 'slab', {
      loops: [withDepths([300, 150, 0, 150])],
      varyingFieldIds: [depth],
    } as never)
    const solid = sheetTakeoffScene(inputOf(doc)).solids[0] as Takeoff3dAreaSolid
    const ids = solid.loops[0].map((point) => point.id)
    expect(ids.map((id) => solid.pointDepthsMm?.[id])).toEqual([300, 150, 0, 150])
    expect(solid.depthMm).toBeCloseTo(150, 6)

    const low = structuredClone(sample())
    low.records.fields = doc.records.fields
    add(low, 'measure-area', 'slab', {
      loops: [withDepths([300, 50, undefined, 50])],
      varyingFieldIds: [depth],
    } as never)
    const scene = sheetTakeoffScene(inputOf(low))
    expect((scene.solids[0] as Takeoff3dAreaSolid | undefined)?.pointDepthsMm).toBeUndefined()
  })

  it('makes an area with a depth a slab in real mm, Y up, with its holes', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'slab', {
      loops: [square(10, 10, 100), square(30, 30, 10), square(60, 60, 10)],
    })
    const scene = sheetTakeoffScene(inputOf(doc))
    expect(scene.notShown).toEqual([])
    const solid = scene.solids[0] as Takeoff3dAreaSolid
    expect(solid).toMatchObject({
      kind: 'area',
      markupId: area.id,
      conditionId: 'slab',
      name: 'Slab',
      depthMm: 300,
      color: '#112233',
    })
    expect(solid).not.toHaveProperty('opacity')
    expect(solid.pointDepthsMm).toBeUndefined()
    // Every hole leaves a hole here, whatever it holds.
    expect(solid.loops).toHaveLength(3)
    expect(solid.loops[0][2]).toMatchObject({ x: 11000, y: 11000 })
    expect(solid.loops[1][0]).toMatchObject({ x: 3000, y: 3000 })
    const ids = solid.loops.flat().map((point) => point.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(scene.sheet).toMatchObject({
      realMmPerPaperMm: RATIO,
      regionName: null,
      rotationDeg: 90,
      paperBox: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
    })
  })

  it('gives each filled part of an area its own solid and flattens arcs', () => {
    const doc = sample()
    const bowed = square(150, 10, 20).map((point, index) =>
      index === 0 ? { ...point, bulge: 0.5 } : point,
    )
    add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20), bowed] })
    const { solids } = sheetTakeoffScene(inputOf(doc))
    expect(solids).toHaveLength(2)
    expect((solids[1] as Takeoff3dAreaSolid).loops[0].length).toBeGreaterThan(4)
  })

  it('reads Depth by the one order: by hand over a zone over the condition', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    const depth = () => (sheetTakeoffScene(inputOf(doc)).solids[0] as Takeoff3dAreaSolid).depthMm
    expect(depth()).toBe(300)
    doc.records.markups.push(
      testZone({
        setId: 'zones',
        pageId: doc.pages[0].id,
        name: 'Pit',
        zoneFields: { 'input-depth': 900 },
        outline: square(0, 0, 100),
      }),
    )
    expect(depth()).toBe(900)
    doc.records.markups = doc.records.markups.map((markup) =>
      markup.id === area.id ? { ...markup, fields: { 'input-depth': 1200 } } : markup,
    ) as typeof doc.records.markups
    expect(depth()).toBe(1200)
  })

  it('still reads what a condition saves unconverted', () => {
    const doc = sample()
    const bare = doc.records.measurementTypes.find((type) => type.id === 'bare')!
    bare.quantities = { ...bare.quantities, depthMm: 150 }
    add(doc, 'measure-area', 'bare', { loops: [square(10, 10, 20)] })
    expect((sheetTakeoffScene(inputOf(doc)).solids[0] as Takeoff3dAreaSolid).depthMm).toBe(150)
  })

  it('lists an area with no depth, a Linear with no band and a Symbol count', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'bare', { loops: [square(10, 10, 20)] })
    const line = add(doc, 'measure-polylength', 'line', { points: square(10, 10, 20) })
    const symbol = add(doc, 'measure-count', 'symbol', { points: [{ x: 10, y: 10 }] })
    const scene = sheetTakeoffScene(inputOf(doc))
    expect(scene.solids).toEqual([])
    expect(scene.notShown).toEqual([
      { markupId: area.id, name: 'Bare slab', reason: 'no-size' },
      { markupId: line.id, name: 'Line', reason: 'no-size' },
      { markupId: symbol.id, name: 'Outlet', reason: 'unsupported' },
    ])
  })

  it('makes a band a wall on its centerline, Height net of Deduct', () => {
    const doc = sample()
    add(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 10, y: 10 },
        { x: 110, y: 10 },
      ],
    })
    const wall = sheetTakeoffScene(inputOf(doc)).solids[0] as Takeoff3dBandSolid
    expect(wall).toMatchObject({ kind: 'band', closed: false, thicknessMm: 200, heightMm: 2500 })
    // Left: the band lies to the path's right, so its centerline is 100 real mm below the path.
    expect(wall.path[0].x).toBeCloseTo(1000)
    expect(wall.path[0].y).toBeCloseTo(900)
    expect(wall.path[1].x).toBeCloseTo(11000)
  })

  it('makes each loop of a perimeter a closed wall of the plain thickness', () => {
    const doc = sample()
    add(doc, 'measure-perimeter', 'curb', { loops: [square(10, 10, 20), square(60, 10, 20)] })
    const { solids } = sheetTakeoffScene(inputOf(doc))
    expect(solids).toHaveLength(2)
    const wall = solids[0] as Takeoff3dBandSolid
    expect(wall).toMatchObject({
      closed: true,
      heightMm: 600,
      thicknessMm: PERIMETER_WALL_THICKNESS_MM,
    })
    expect(wall.path).toHaveLength(4)
  })

  it('makes a sized count columns, one solid per Height', () => {
    const doc = sample()
    doc.records.markups.push(
      testZone({
        setId: 'zones',
        pageId: doc.pages[0].id,
        name: 'High',
        zoneFields: { 'input-height': 5000 },
        outline: square(50, 0, 50),
      }),
    )
    add(doc, 'measure-count', 'column', {
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 60, y: 10 },
      ],
      rotations: [0.5, 0, 0],
    })
    const columns = sheetTakeoffScene(inputOf(doc)).solids as Takeoff3dColumnSolid[]
    expect(columns.map((column) => [column.heightMm, column.points.length])).toEqual([
      [3000, 2],
      [5000, 1],
    ])
    expect(columns[0].shape).toEqual({ kind: 'rectangular', widthMm: 400, lengthMm: 600 })
    expect(columns[0].points[0]).toEqual({ x: 1000, y: 1000, rotationRad: 0.5 })
  })

  it('shows the calibration named, else the page scale, and lists the rest', () => {
    const doc = sample()
    const [pageScale, detail] = doc.records.calibrations
    const onPage = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    const inRegion = add(doc, 'measure-area', 'slab', { loops: [square(210, 210, 20)] })
    const whole = sheetTakeoffScene(inputOf(doc))
    expect(whole.solids.map((solid) => solid.markupId)).toEqual([onPage.id])
    expect(whole.notShown).toEqual([
      { markupId: inRegion.id, name: 'Slab', reason: 'outside-region' },
    ])
    expect(whole.sheet).toMatchObject({ regionName: null, realMmPerPaperMm: RATIO })
    expect(sheetTakeoffScene(inputOf(doc, { calibrationId: pageScale.id })).key).toBe(whole.key)

    const scene = sheetTakeoffScene(inputOf(doc, { calibrationId: detail.id }))
    expect(scene.solids.map((solid) => solid.markupId)).toEqual([inRegion.id])
    expect(scene.notShown.map((entry) => entry.markupId)).toEqual([onPage.id])
    // Real coordinates at the region's own scale, its box the region's.
    expect((scene.solids[0] as Takeoff3dAreaSolid).loops[0][0]).toMatchObject({
      x: 10500,
      y: 10500,
    })
    expect(scene.sheet).toMatchObject({
      regionName: 'Detail',
      realMmPerPaperMm: REGION_RATIO,
      paperBox: { minX: 200, minY: 200, maxX: 300, maxY: 300 },
    })
    expect(scene.key).not.toBe(whole.key)
  })

  it('takes only the points of a count inside the region', () => {
    const doc = sample()
    add(doc, 'measure-count', 'column', {
      points: [
        { x: 10, y: 10 },
        { x: 250, y: 250 },
      ],
    })
    const [column] = sheetTakeoffScene(inputOf(doc)).solids as Takeoff3dColumnSolid[]
    expect(column.points).toHaveLength(1)
    expect(column.points[0].x).toBe(1000)
  })

  it('lists everything as uncalibrated on a page with no scale', () => {
    const doc = sample()
    const page = doc.pages[1]
    const area = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] }, page.id)
    const count = add(doc, 'measure-count', 'column', { points: [{ x: 10, y: 10 }] }, page.id)
    const scene = sheetTakeoffScene(inputOf(doc, { page }))
    expect(scene.solids).toEqual([])
    expect(scene.sheet.realMmPerPaperMm).toBeNull()
    expect(scene.notShown.map((entry) => [entry.markupId, entry.reason])).toEqual([
      [area.id, 'uncalibrated'],
      [count.id, 'uncalibrated'],
    ])
  })

  it('leaves out hidden markups unlisted and ignores markups that are no takeoff', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    const bare = add(doc, 'measure-area', 'bare', { loops: [square(50, 10, 20)] })
    add(doc, 'measure-length', 'default-measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 9, y: 0 },
      offsetMm: 0,
    })
    const scene = sheetTakeoffScene(inputOf(doc, { hiddenMarkupIds: new Set([area.id, bare.id]) }))
    expect(scene.solids).toEqual([])
    expect(scene.notShown).toEqual([])
  })

  it('draws a repeated markup once, with the sheet color or the Color by value given', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    doc.records.markups = doc.records.markups.map((markup) =>
      markup.id === area.id ? { ...markup, fields: { [REPEAT_FIELD_ID]: 9 } } : markup,
    ) as typeof doc.records.markups
    const sheet = sheetTakeoffScene(inputOf(doc))
    expect(sheet.solids).toHaveLength(1)
    expect(sheet.solids[0].color).toBe('#112233')
    const overrides = new Map([[area.id, '#aa0000']])
    const colored = sheetTakeoffScene(inputOf(doc, { colorOverrides: overrides }))
    expect(colored.solids[0]).toMatchObject({ color: '#aa0000', depthMm: 300 })
    expect(colored.revision).not.toBe(sheet.revision)
    // The cached solid keeps the sheet's color.
    expect(sheetTakeoffScene(inputOf(doc)).solids[0].color).toBe('#112233')
  })

  it('keeps its revision for the same input, reuses each markup, and follows a change', () => {
    const doc = sample()
    const area = add(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    add(doc, 'measure-area', 'slab', { loops: [square(50, 10, 20)] })
    const first = sheetTakeoffScene(inputOf(doc))
    const again = sheetTakeoffScene(inputOf(doc))
    expect(again.revision).toBe(first.revision)
    expect(again.key).toBe(first.key)
    expect(again.solids[0]).toBe(first.solids[0])
    doc.records.markups = doc.records.markups.map((markup) =>
      markup.id === area.id ? { ...markup, fields: { 'input-depth': 500 } } : markup,
    ) as typeof doc.records.markups
    const changed = sheetTakeoffScene(inputOf(doc))
    expect(changed.revision).not.toBe(first.revision)
    expect(changed.key).toBe(first.key)
    expect(changed.solids[1]).toBe(first.solids[1])
    // A new document with equal content reads the same.
    const copy = structuredClone(doc)
    expect(sheetTakeoffScene(inputOf(copy)).revision).toBe(changed.revision)
  })
})

describe('a beam whose only size is a Beam depth', () => {
  const INCH = 25.4
  const path = [
    { x: 10, y: 10 },
    { x: 50, y: 10 },
  ]
  /** A Linear with Width and Beam depth fields, and `values` on its condition. */
  function beamDoc(values: Partial<PdfDocument['records']['measurementTypes'][number]>) {
    const doc = sample()
    doc.records.fields!.push(
      { id: 'beam-width', name: 'Width', kind: 'length', order: 3 },
      { id: 'beam-depth', name: 'Beam depth', kind: 'length', order: 4 },
    )
    doc.records.measurementTypes.push({
      ...defaultMeasurementType('measure-polylength'),
      id: 'beam',
      name: 'Beam',
      fieldDefaults: {
        'beam-depth': constant(24 * INCH),
        'input-deduct': constant(8 * INCH),
        'beam-width': constant(18 * INCH),
      },
      ...values,
    })
    return doc
  }
  const bandOf = (doc: PdfDocument) => {
    const beam = add(doc, 'measure-polylength', 'beam', { points: path })
    const scene = sheetTakeoffScene(inputOf(doc))
    expect(scene.notShown).toEqual([])
    const solid = scene.solids.find((each) => each.markupId === beam.id)
    if (solid?.kind !== 'band') throw new Error('The beam drew no band.')
    return solid
  }

  it('draws at Width by its depth less Deduct, drawn as a line', () => {
    expect(bandOf(beamDoc({}))).toMatchObject({
      thicknessMm: 18 * INCH,
      heightMm: 24 * INCH - 8 * INCH,
    })
  })

  it('takes a band’s own width over the Width field', () => {
    const doc = beamDoc({ drawAs: 'band', thicknessMm: 12 * INCH, justification: 'center' })
    expect(bandOf(doc)).toMatchObject({ thicknessMm: 12 * INCH, heightMm: 24 * INCH - 8 * INCH })
  })

  it('reads the field a band would read for its width', () => {
    const doc = beamDoc({ drawFrom: { band: 'wide' } })
    doc.records.fields!.push({ id: 'wide', name: 'Stem', kind: 'length', order: 5 })
    doc.records.measurementTypes.at(-1)!.fieldDefaults!.wide = constant(30 * INCH)
    expect(bandOf(doc)).toMatchObject({ thicknessMm: 30 * INCH })
  })

  it('leaves a Height ahead of the Beam depth, as it was', () => {
    const doc = beamDoc({})
    doc.records.measurementTypes.at(-1)!.fieldDefaults!['input-height'] = constant(40 * INCH)
    expect(bandOf(doc)).toMatchObject({ heightMm: 40 * INCH - 8 * INCH })
  })

  it('stays not shown with no depth, no width, or a depth Deduct takes all of', () => {
    for (const [fieldId, value] of [
      ['beam-depth', undefined],
      ['beam-width', undefined],
      ['beam-depth', constant(8 * INCH)],
    ] as const) {
      const doc = beamDoc({})
      const defaults = doc.records.measurementTypes.at(-1)!.fieldDefaults!
      if (value) defaults[fieldId] = value
      else delete defaults[fieldId]
      const beam = add(doc, 'measure-polylength', 'beam', { points: path })
      expect(sheetTakeoffScene(inputOf(doc)).notShown).toEqual([
        { markupId: beam.id, name: 'Beam', reason: 'no-size' },
      ])
    }
  })
})

describe('takeoff3dEmptyMessage', () => {
  it('says empty only when nothing was left out', () => {
    expect(takeoff3dEmptyMessage([])).toBe('No takeoff to show in 3D on this sheet.')
    const one = { markupId: 'a', name: 'Slab', reason: 'varying-incomplete' as const }
    expect(takeoff3dEmptyMessage([one])).toBe(
      'Slab is not shown in 3D. Its varying depth does not read yet: see the Inspector.',
    )
    expect(takeoff3dEmptyMessage([one, { ...one, markupId: 'b' }])).toBe(
      'None of the 2 objects on this sheet can be shown in 3D. See “2 not shown” above.',
    )
  })
})

describe('sheetHiddenMarkupIds', () => {
  const records = {
    markups: [
      { id: 'a', layerId: 'on' },
      { id: 'b', layerId: 'off' },
    ],
  }
  const layers = [
    { id: 'on', visible: true },
    { id: 'off', visible: false },
  ]
  const of = (hidden: ReadonlySet<string> | null) =>
    sheetHiddenMarkupIds({ layers, records } as never, hidden)

  it('adds what hidden layers hold to what the sheet hides (T10)', () => {
    expect([...of(new Set(['c']))].sort()).toEqual(['b', 'c'])
    expect([...of(null)]).toEqual(['b'])
    const hidden = new Set(['c'])
    expect(sheetHiddenMarkupIds({ layers: [layers[0]], records } as never, hidden)).toBe(hidden)
  })
})
