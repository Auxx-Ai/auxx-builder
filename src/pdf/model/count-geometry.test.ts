/** Item groups through the count helpers: pure geometry. */
import { describe, expect, it } from 'vitest'
import {
  countGeometry,
  countGeometryKeepingItems,
  countGeometryWithItemsReset,
  countGeometryWithItemValues,
  countGeometryWithout,
  countGeometryWithPointAt,
  countGeometryWithValues,
  countItemGroupOf,
  countItemOwnHeightMm,
  countItemValues,
  countItemValuesOver,
  countPointValues,
  holdCountItemGroup,
} from './count-geometry'
import type { PdfCountItemGroup, PdfMeasureCountGeometry } from './measurement'
import { createPdfDocument } from './factory'
import { parsePdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'
import { DIMENSION_SNAP_DISTANCE_MM } from '../../geometry/dimension-line-snap'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import { pdfDimensionSnapDistanceMm } from './dimension-snap-distance'
import { defaultMeasurementTypeId } from './measurement-type'
import { cleanGeneratedLoop } from './generated-outline'
import type { PdfDocument } from './document'
import type { PdfImageGeometry } from './stamp'
import type { PdfMarkup } from './markup'

const points = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i * 10, y: 0 }))
const tall: PdfCountItemGroup = { id: 'tall', quantities: { heightMm: 4000 } }
const low: PdfCountItemGroup = { id: 'low', quantities: { heightMm: 2000 } }
const ids = () => {
  let n = 0
  return () => `new-${++n}`
}
const withHeight = (heightMm: number) => () => ({ quantities: { heightMm } })

describe('normalizing item groups', () => {
  it('leaves both fields out when nothing is held, so an old count saves as before', () => {
    expect(countGeometry(points(2))).toEqual({ points: points(2) })
    expect(countGeometry(points(2), { itemGroupIds: ['', ''], itemGroups: [tall] })).toEqual({
      points: points(2),
    })
    expect(countGeometry(points(2), countPointValues({ points: points(2) }))).toEqual({
      points: points(2),
    })
  })

  it('drops a group no item uses', () => {
    const geometry = countGeometry(points(2), {
      itemGroupIds: ['low', ''],
      itemGroups: [tall, low],
    })
    expect(geometry.itemGroups).toEqual([low])
    expect(geometry.itemGroupIds).toEqual(['low', ''])
  })

  it('returns an empty group’s items to the count', () => {
    const empty = { id: 'e', quantities: {}, fields: {} }
    expect(countGeometry(points(1), { itemGroupIds: ['e'], itemGroups: [empty] })).toEqual({
      points: points(1),
    })
  })

  it('merges groups of equal values into the first', () => {
    const geometry = countGeometry(points(3), {
      itemGroupIds: ['a', 'b', ''],
      itemGroups: [
        { id: 'a', fields: { levels: ['L1', 'L2', 'L3'] } },
        { id: 'b', fields: { levels: ['l1 ', 'L3', 'L2'] } },
      ],
    })
    expect(geometry.itemGroupIds).toEqual(['a', 'a', ''])
    expect(geometry.itemGroups?.map((group) => group.id)).toEqual(['a'])
  })

  it('reads an id no group has as the count’s', () => {
    expect(countGeometry(points(1), { itemGroupIds: ['ghost'], itemGroups: [tall] })).toEqual({
      points: points(1),
    })
  })

  it('takes missing ids as the count’s', () => {
    const geometry = countGeometry(points(3), { itemGroupIds: ['tall'], itemGroups: [tall] })
    expect(geometry.itemGroupIds).toEqual(['tall', '', ''])
  })
})

describe('item groups through the point edits', () => {
  const held: PdfMeasureCountGeometry = {
    points: points(3),
    rotations: [1, 0, 0],
    marks: ['A', 'B', ''],
    itemGroupIds: ['tall', 'low', 'tall'],
    itemGroups: [tall, low],
  }

  it('keeps them through a moved point and a mark', () => {
    expect(countGeometryWithPointAt(held, 1, { x: 5, y: 5 })).toMatchObject({
      itemGroupIds: held.itemGroupIds,
      itemGroups: held.itemGroups,
    })
    expect(countGeometryWithValues(held, [2], { mark: 'C' })).toMatchObject({
      marks: ['A', 'B', 'C'],
      itemGroupIds: held.itemGroupIds,
    })
  })

  it('removes an item’s id with it, and the group with its last item', () => {
    const left = countGeometryWithout(held, [1])
    expect(left.itemGroupIds).toEqual(['tall', 'tall'])
    expect(left.itemGroups).toEqual([tall])
    expect(countGeometryWithout(held, [0, 2]).itemGroups).toEqual([low])
    expect(countGeometryWithout(held, [0, 1, 2]).itemGroups).toBeUndefined()
  })

  it('keeps a group’s values whole when a count made from others meets the same id', () => {
    const list: PdfCountItemGroup[] = []
    expect(holdCountItemGroup(list, tall)).toBe('tall')
    expect(holdCountItemGroup(list, { ...tall, id: 'other' })).toBe('tall')
    expect(holdCountItemGroup(list, { ...low, id: 'tall' })).toBe('tall-2')
    expect(list.map((group) => group.id)).toEqual(['tall', 'tall-2'])
  })

  it('keeps groups over points written whole only while there is one point per item', () => {
    const moved = { points: points(3).map((p) => ({ ...p, y: 9 })) }
    expect(countGeometryKeepingItems(moved, held)).toMatchObject({
      points: moved.points,
      itemGroupIds: held.itemGroupIds,
    })
    const other = { points: points(1) }
    expect(countGeometryKeepingItems(other, held)).toEqual(other)
  })
})

describe('editing picked items', () => {
  const held = countGeometry(points(4), {
    itemGroupIds: ['tall', 'tall', 'low', ''],
    itemGroups: [tall, low],
  })

  it('changes a whole group in place and keeps its id', () => {
    const next = countGeometryWithItemValues(held, [0, 1], withHeight(5000), ids())
    expect(next.itemGroupIds).toEqual(held.itemGroupIds)
    expect(next.itemGroups).toEqual([{ id: 'tall', quantities: { heightMm: 5000 } }, low])
  })

  it('gives some of a group a new group', () => {
    const next = countGeometryWithItemValues(held, [0], withHeight(5000), ids())
    expect(next.itemGroupIds).toEqual(['new-1', 'tall', 'low', ''])
    expect(next.itemGroups).toEqual([tall, low, { id: 'new-1', quantities: { heightMm: 5000 } }])
  })

  it('joins a group that already holds the values', () => {
    const next = countGeometryWithItemValues(held, [0, 3], withHeight(2000), ids())
    expect(next.itemGroupIds).toEqual(['low', 'tall', 'low', 'low'])
    expect(next.itemGroups).toEqual([tall, low])
  })

  it('takes one new group for items of the count’s own and part of a group alike', () => {
    const next = countGeometryWithItemValues(held, [0, 3], withHeight(5000), ids())
    expect(next.itemGroupIds).toEqual(['new-1', 'tall', 'low', 'new-1'])
  })

  it('lets part of a group join what a whole group became in the same edit', () => {
    const next = countGeometryWithItemValues(held, [0, 2], withHeight(2000), ids())
    expect(next.itemGroupIds).toEqual(['low', 'tall', 'low', ''])
    const both = countGeometryWithItemValues(held, [0, 1, 3], withHeight(2000), ids())
    expect(both.itemGroups).toEqual([{ id: 'tall', quantities: { heightMm: 2000 } }])
    expect(both.itemGroupIds).toEqual(['tall', 'tall', 'tall', 'tall'])
  })

  it('returns items whose values end up empty to the count', () => {
    const whole = countGeometryWithItemValues(held, [0, 1], () => ({}), ids())
    expect(whole.itemGroupIds).toEqual(['', '', 'low', ''])
    expect(whole.itemGroups).toEqual([low])
    const some = countGeometryWithItemValues(held, [0], () => ({}), ids())
    expect(some.itemGroupIds).toEqual(['', 'tall', 'low', ''])
  })

  it('changes nothing for a value an item already holds, and ignores unknown indexes', () => {
    expect(countGeometryWithItemValues(held, [0], withHeight(4000), ids())).toEqual(held)
    expect(countGeometryWithItemValues(held, [9, -1, 1.5], withHeight(1), ids())).toEqual(held)
  })

  it('never reuses an id the count holds', () => {
    const repeats = ['tall', 'low', 'fresh']
    const next = countGeometryWithItemValues(held, [3], withHeight(7), () => repeats.shift()!)
    expect(next.itemGroupIds).toEqual(['tall', 'tall', 'low', 'fresh'])
  })

  it('resets some items, and drops a group left with none', () => {
    const some = countGeometryWithItemsReset(held, [0])
    expect(some.itemGroupIds).toEqual(['', 'tall', 'low', ''])
    expect(some.itemGroups).toEqual([tall, low])
    expect(countGeometryWithItemsReset(held, [0, 1]).itemGroups).toEqual([low])
    expect(countGeometryWithItemsReset(held, [0, 1, 2])).toEqual({ points: points(4) })
  })
})

describe('an item’s values in force', () => {
  const count = {
    overrides: { quantities: { heightMm: 3000 } },
    fields: { 'input-height': 3100 },
  }

  it('reads the count’s own without a group', () => {
    expect(countItemValuesOver(count, null)).toEqual({ heightMm: 3100 })
  })

  it('lets an item’s Height stand over the count’s, whichever way each is held', () => {
    const quantities = countItemValuesOver(count, { quantities: { heightMm: 4000 } })
    expect(quantities.heightMm).toBe(4000)
    const field = countItemValuesOver(count, { fields: { 'input-height': 4100 } })
    expect(field.heightMm).toBe(4100)
    expect(countItemOwnHeightMm(null)).toBeUndefined()
    expect(countItemOwnHeightMm({ quantities: { heightMm: 5 } })).toBe(5)
  })

  it('reads an item by its index', () => {
    const geometry = countGeometry(points(2), { itemGroupIds: ['', 'tall'], itemGroups: [tall] })
    expect(countItemGroupOf(geometry, 0)).toBeNull()
    expect(countItemGroupOf(geometry, 1)).toEqual(tall)
    expect(countItemGroupOf(geometry, 9)).toBeNull()
    const bare = { overrides: {}, geometry }
    expect(countItemValues(bare, 0)).toEqual({})
    expect(countItemValues(bare, 1)).toEqual({ heightMm: 4000 })
  })
})

describe('color-palettes', () => {
  const document = () =>
    createPdfDocument({
      assetId: 'c'.repeat(64),
      fileName: 'Sheet.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
    })

  const palettes = [{ id: 'p1', name: 'Site', colors: [{ color: '#123456', name: 'Ink' }] }]

  describe('PDF schema 7: color palettes', () => {
    it('round-trips palettes and refuses invalid ones', () => {
      const doc = { ...document(), colorPalettes: structuredClone(palettes) }
      expect(pdfDocumentErrors(doc)).toEqual([])
      expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
        status: 'ok',
        document: doc,
        upgraded: false,
      })
      expect(pdfDocumentErrors({ ...doc, colorPalettes: [] })).not.toEqual([])
      expect(
        pdfDocumentErrors({
          ...doc,
          colorPalettes: [{ ...palettes[0], colors: [{ color: '#ABCDEF' }] }],
        }),
      ).not.toEqual([])
    })
  })
})

describe('dimension-snap-distance', () => {
  describe('pdfDimensionSnapDistanceMm', () => {
    it('reads the type’s Snap distance, else the default', () => {
      const document = markupHistory().document
      const typeId = defaultMeasurementTypeId('measure-length')
      expect(pdfDimensionSnapDistanceMm(document, typeId)).toBe(DIMENSION_SNAP_DISTANCE_MM)
      expect(pdfDimensionSnapDistanceMm(document, undefined)).toBe(DIMENSION_SNAP_DISTANCE_MM)
      expect(pdfDimensionSnapDistanceMm(document, 'no-such-type')).toBe(DIMENSION_SNAP_DISTANCE_MM)
      const set = structuredClone(document)
      const type = set.records.measurementTypes.find((t) => t.id === typeId)!
      type.snapDistanceMm = DIMENSION_SNAP_DISTANCE_MM * 2
      expect(pdfDimensionSnapDistanceMm(set, typeId)).toBe(DIMENSION_SNAP_DISTANCE_MM * 2)
    })
  })
})

describe('generated-outline', () => {
  describe('cleanGeneratedLoop (SG-5)', () => {
    it('drops nodes on a straight line and doubled nodes', () => {
      const loop = [
        { x: 0, y: 0 },
        { x: 5, y: 0.05 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 10.1, y: 10 },
        { x: 0, y: 10 },
      ]
      expect(cleanGeneratedLoop(loop)).toHaveLength(4)
    })

    it('keeps arcs, edge data changes and at least three nodes', () => {
      const arc = [
        { x: 0, y: 0 },
        { x: 5, y: 0, bulge: 0.5 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ]
      expect(cleanGeneratedLoop(arc)).toHaveLength(4)
      const tagged = [
        { x: 0, y: 0 },
        { x: 5, y: 0, edgeTags: { wall: true } },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ]
      expect(cleanGeneratedLoop(tagged)).toHaveLength(4)
      const thin = [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 10, y: 0 },
      ]
      expect(cleanGeneratedLoop(thin)).toHaveLength(3)
    })
  })
})

describe('image-crop', () => {
  const document = () =>
    createPdfDocument({
      assetId: 'c'.repeat(64),
      fileName: 'Sheet.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
    })

  const image = (extra: Partial<PdfImageGeometry> = {}): PdfImageGeometry => ({
    box: { center: { x: 100, y: 100 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
    assetId: 'd'.repeat(64),
    mediaType: 'image/jpeg',
    pixelWidth: 400,
    pixelHeight: 200,
    ...extra,
  })

  const withImage = (geometry: PdfImageGeometry): PdfDocument => {
    const doc = document()
    doc.records.markups = [testMarkup('image', geometry, 'img', doc.pages[0].id)]
    return doc
  }

  describe('PDF schema 15: crop and flip of image markups', () => {
    it('round-trips a cropped and flipped image', () => {
      const doc = withImage(
        image({ crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 }, flipX: true, flipY: true }),
      )
      expect(pdfDocumentErrors(doc)).toEqual([])
      expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
        status: 'ok',
        document: doc,
        upgraded: false,
      })
    })

    it('refuses a crop outside the picture or without a size, and a flip that is not true', () => {
      const errors = (extra: Record<string, unknown>) =>
        pdfDocumentErrors(withImage({ ...image(), ...extra } as PdfImageGeometry)).join(' ')
      const crop = /needs a crop inside its picture/
      expect(errors({ crop: { x: 0.6, y: 0, width: 0.5, height: 1 } })).toMatch(crop)
      expect(errors({ crop: { x: -0.1, y: 0, width: 0.5, height: 1 } })).toMatch(crop)
      expect(errors({ crop: { x: 0, y: 0, width: 0, height: 1 } })).toMatch(crop)
      expect(errors({ crop: { x: 0, y: 0, width: 1, height: Number.NaN } })).toMatch(crop)
      expect(errors({ crop: { x: 0, y: 0, width: 1, height: 1, z: 1 } })).toMatch(crop)
      expect(errors({ crop: { x: 0, y: 0, width: 1, height: 1 } })).toBe('')
      expect(errors({ flipX: false })).toMatch(/saves a flip only when it is flipped/)
      expect(errors({ flipY: 1 })).toMatch(/saves a flip only when it is flipped/)
      expect(errors({ zoom: 2 })).not.toBe('')
    })
  })
})

describe('polyline-arcs', () => {
  const document = (markups: PdfMarkup[] = []): PdfDocument => {
    const doc = createPdfDocument({
      assetId: 'c'.repeat(64),
      fileName: 'Sheet.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
    })
    doc.pages[0].id = 'page-1'
    doc.records.markups = markups
    return doc
  }

  const POINTS = [
    { x: 10, y: 10 },
    { x: 30, y: 10, bulge: 0.4142 },
    { x: 40, y: 20 },
    { x: 40, y: 40 },
  ]
  const arcPolyline = () => testMarkup('polyline', { points: structuredClone(POINTS) }, 'pl')
  const arcPolygon = () =>
    testMarkup(
      'polygon',
      {
        points: [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
          { x: 30, y: 30, bulge: -0.5 },
        ],
      },
      'pg',
    )

  describe('PDF schema 11: arcs in polylines and polygons', () => {
    it('round-trips arcs and refuses invalid ones', () => {
      const doc = document([arcPolyline(), arcPolygon()])
      expect(pdfDocumentErrors(doc)).toEqual([])
      expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
        status: 'ok',
        document: doc,
        upgraded: false,
      })
      const broken = (points: unknown[], kind: 'polyline' | 'polygon' = 'polyline') =>
        pdfDocumentErrors(document([testMarkup(kind, { points } as never, 'x')]))
      // A polyline does not bend past its last point; a polygon's last holds the closing arc.
      expect(
        broken([
          { x: 0, y: 0 },
          { x: 5, y: 0, bulge: 0.5 },
        ]),
      ).not.toEqual([])
      expect(
        broken(
          [
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 5, y: 5, bulge: 0.5 },
          ],
          'polygon',
        ),
      ).toEqual([])
      expect(
        broken([
          { x: 0, y: 0, bulge: 0 },
          { x: 5, y: 0 },
        ]),
      ).not.toEqual([])
      expect(
        broken([
          { x: 0, y: 0, bulge: Number.NaN },
          { x: 5, y: 0 },
        ]),
      ).not.toEqual([])
      expect(
        broken([
          { x: 0, y: 0, curve: 1 },
          { x: 5, y: 0 },
        ]),
      ).not.toEqual([])
    })
  })
})
